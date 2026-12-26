/**
 * HPMicro (先楫 RISC-V), SiFli (思澈科技 SF32LB), and Puya (普冉 PY32/MS32) Catalog Compiler
 *
 * Upstreams:
 *   - hpmicro/hpm-data (official HPMicro MCU YAML + IOC pinmux JSON)
 *   - OpenSiFli/SiliconSchema (official SiFli chip.yaml + common/pinmux + pinr)
 *   - py32-rs/py32-data + KiCad MCU_Puya (Puya PY32/MS32 chips + die AF tables)
 */

import fs from "node:fs";
import path from "node:path";
import {
  loadKicadSymDir,
  classifyPackageType,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  sanitizeId,
} from "./catalog-common.mjs";

// ============================================================================
// 1. SiFli (思澈科技 OpenSiFli/SiliconSchema)
// ============================================================================

function parseSifliPinmuxYaml(yamlText) {
  // Returns Map<padName, Array<{ function, select, pinr }>>
  const map = new Map();
  let curPad = null;
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "");
    const padM = line.match(/^\s{2}([A-Z0-9_]+):\s*$/);
    if (padM) {
      curPad = padM[1];
      if (!map.has(curPad)) map.set(curPad, []);
      continue;
    }
    if (curPad) {
      const itemM = line.match(/^\s{4}-\s*\{([^}]+)\}/);
      if (itemM) {
        const obj = {};
        for (const pair of itemM[1].split(",")) {
          const [k, v] = pair.split(":").map((s) => s.trim());
          if (k) obj[k] = v;
        }
        if (obj.function) {
          map.get(curPad).push({
            function: obj.function.replace(/^["']|["']$/g, ""),
            select: obj.select,
            pinr: obj.pinr === "true",
          });
        }
      }
    }
  }
  return map;
}

function parseSifliPinrYaml(yamlText) {
  // Returns Map<category, Array<{ instance, signals }>> e.g. UART -> [{instance:'USART1', signals:['TX','RX','CTS','RTS']}]
  const groups = { UART: [], I2C: [], TIM: [] };
  let curReg = null;
  let curFields = [];
  const flush = () => {
    if (!curReg) return;
    const base = curReg.replace(/_PINR$/, "");
    if (/^U?S?ART\d+$/.test(base)) {
      const sigs = curFields.map((f) => (f === "TXD" ? "TX" : f === "RXD" ? "RX" : f));
      groups.UART.push({ instance: base, signals: sigs.length ? sigs : ["TX", "RX"] });
    } else if (/^I2C\d+$/.test(base)) {
      groups.I2C.push({ instance: base, signals: curFields.length ? curFields : ["SCL", "SDA"] });
    } else if (/^(?:GP|A|B)?TIM\d+$/.test(base)) {
      groups.TIM.push({ instance: base, signals: curFields.slice(0, 4) });
    }
    curReg = null;
    curFields = [];
  };
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "");
    const regM = line.match(/^\s{2}([A-Z0-9_]+_PINR):\s*$/);
    if (regM) {
      flush();
      curReg = regM[1];
      continue;
    }
    if (curReg) {
      const fldM = line.match(/^\s{6}([A-Z0-9_]+):\s*\{/);
      if (fldM) curFields.push(fldM[1]);
    }
  }
  flush();
  return groups;
}

function mapSifliDirectFunction(fnName, sel) {
  const f = fnName.toUpperCase();
  const note = sel != null ? `FUNC${sel}` : undefined;
  if (f.startsWith("GPIO_")) return null;
  if (/^(USART|UART)(\d+)_(TXD|RXD|TX|RX|CTS|RTS)$/.test(f)) {
    const m = f.match(/^(U?S?ART\d+)_(.+)$/);
    const s = m[2] === "TXD" ? "TX" : m[2] === "RXD" ? "RX" : m[2];
    return { instance: m[1], signal: s, ptype: "UART", category: "peripheral", note };
  }
  if (/^I2C(\d+)_(SCL|SDA)$/.test(f)) {
    const m = f.match(/^(I2C\d+)_(.+)$/);
    return { instance: m[1], signal: m[2], ptype: "I2C", category: "peripheral", note };
  }
  if (/^SPI(\d+)_(CLK|SCK|DI|DO|CS|DIO|MOSI|MISO)$/.test(f)) {
    const m = f.match(/^(SPI\d+)_(.+)$/);
    const sigMap = { CLK: "SCK", SCK: "SCK", DO: "MOSI", MOSI: "MOSI", DI: "MISO", MISO: "MISO", CS: "NSS", DIO: "MOSI" };
    return { instance: m[1], signal: sigMap[m[2]] || m[2], ptype: "SPI", category: "peripheral", note };
  }
  if (/^SD(\d+)_(CLK|CMD|DIO\d|DAT\d)$/.test(f)) {
    const m = f.match(/^(SD\d+)_(.+)$/);
    const s = m[2].replace(/^DIO/, "D").replace(/^DAT/, "D");
    return { instance: `SDMMC${m[1].slice(2)}`, signal: s, ptype: "SDIO", category: "peripheral", note };
  }
  if (/^I2S(\d+)_/.test(f)) {
    const m = f.match(/^(I2S\d+)_(.+)$/);
    const s = m[2].includes("BCK") || m[2].includes("BCLK") ? "CK" : m[2].includes("LRCK") ? "WS" : m[2];
    return { instance: m[1], signal: s, ptype: "I2S", category: "peripheral", note };
  }
  if (/^(?:GP|A|B)TIM(\d+)_CH(\d+)/.test(f)) {
    const m = f.match(/^((?:GP|A|B)TIM\d+)_(CH\d+N?)/);
    return { instance: m[1], signal: m[2], ptype: "PWM", category: "peripheral", note };
  }
  if (/^LCDC(\d+)_/.test(f)) {
    const m = f.match(/^(LCDC\d+)_(.+)$/);
    return { instance: m[1], signal: m[2], ptype: "LCD", category: "peripheral", note };
  }
  if (/^MPI(\d+)_/.test(f)) {
    const m = f.match(/^(MPI\d+)_(.+)$/);
    return { instance: m[1], signal: m[2], ptype: "QSPI", category: "peripheral", note };
  }
  if (/^CAN(\d+)_(TX|RX)/.test(f)) {
    const m = f.match(/^(CAN\d+)_(TX|RX)/);
    return { instance: m[1], signal: m[2], ptype: "CAN", category: "peripheral", note };
  }
  if (f === "SWCLK" || f === "SWDIO" || f.startsWith("SWD_") || f.startsWith("JTAG_")) {
    const s = f.replace(/^(SWD_|JTAG_)/, "");
    return { instance: "DEBUG", signal: s, ptype: "DEBUG", category: "debug", note };
  }
  if (f.includes("USB_DP") || f.includes("USB_DM")) {
    return { instance: "USB0", signal: f.includes("DP") ? "DP" : "DM", ptype: "USB_FS", category: "peripheral", note };
  }
  if (/^GPADC_CH(\d+)/.test(f)) {
    const m = f.match(/^GPADC_CH(\d+)/);
    return { instance: "GPADC", signal: `IN${m[1]}`, ptype: "ADC", category: "analog", note };
  }
  return null;
}

function parseSifliChipYaml(yamlText) {
  const modelM = yamlText.match(/^model_id:\s*(\S+)/m);
  const sharedM = yamlText.match(/^shared_pinmux:\s*(\S+)/m);
  const docM = yamlText.match(/en:\s*"([^"]+)"/) || yamlText.match(/zh:\s*"([^"]+)"/);

  // Parse variants + YAML anchors (&ANCHOR / *ANCHOR)
  const anchors = new Map();
  const variants = [];
  const varIdx = yamlText.indexOf("\nvariants:");
  if (varIdx < 0) return { modelId: modelM?.[1] || "", sharedPinmux: sharedM?.[1] || "", docUrl: docM?.[1] || null, variants };

  const lines = yamlText.slice(varIdx).split(/\r?\n/);
  let cur = null;
  let inPins = false;
  let curAnchor = null;
  let inMem = false;
  let curMem = null;

  const flushMem = () => {
    if (cur && curMem) cur.memory.push(curMem);
    curMem = null;
  };
  const flushVar = () => {
    flushMem();
    if (cur) {
      if (curAnchor) anchors.set(curAnchor, cur.pins);
      variants.push(cur);
    }
    cur = null;
    inPins = false;
    curAnchor = null;
    inMem = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "");
    const pnM = line.match(/^\s{2}-\s+part_number:\s*(\S+)/);
    if (pnM) {
      flushVar();
      cur = { part_number: pnM[1], description: "", package: "", memory: [], pins: [] };
      continue;
    }
    if (!cur) continue;
    const descM = line.match(/^\s{4}description:\s*"([^"]*)"/);
    if (descM) { cur.description = descM[1]; inPins = false; inMem = false; continue; }
    const pkgM = line.match(/^\s{4}package:\s*(\S+)/);
    if (pkgM) { cur.package = pkgM[1]; inPins = false; inMem = false; continue; }
    if (/^\s{4}memory:\s*$/.test(line)) { inMem = true; inPins = false; continue; }
    const pinsAliasM = line.match(/^\s{4}pins:\s*\*(\S+)/);
    if (pinsAliasM) {
      inPins = false;
      inMem = false;
      cur.pins = anchors.get(pinsAliasM[1]) || [];
      continue;
    }
    const pinsAnchorM = line.match(/^\s{4}pins:\s*(?:&(\S+))?\s*$/);
    if (pinsAnchorM) {
      flushMem();
      inMem = false;
      inPins = true;
      curAnchor = pinsAnchorM[1] || null;
      cur.pins = [];
      continue;
    }
    if (inMem) {
      const mStart = line.match(/^\s{6}-\s+mpi:\s*(\S+)/);
      if (mStart) { flushMem(); curMem = { mpi: mStart[1], type: "", size: 0 }; continue; }
      if (curMem) {
        const tm = line.match(/^\s{8}type:\s*(\S+)/);
        if (tm) curMem.type = tm[1];
        const sm = line.match(/^\s{8}size:\s*(\d+)/);
        if (sm) curMem.size = parseInt(sm[1], 10);
      }
    }
    if (inPins) {
      const pM = line.match(/^\s{6}-\s*\{number:\s*"?([^",}]+)"?,\s*pad:\s*([^,}]+)\}/);
      if (pM) {
        cur.pins.push({ number: pM[1].trim(), pad: pM[2].trim().replace(/^["']|["']$/g, "") });
      }
    }
  }
  flushVar();
  return {
    modelId: modelM?.[1] || "",
    sharedPinmux: sharedM?.[1] || "",
    docUrl: docM?.[1] || null,
    variants,
  };
}

export function parseAllSifliDevices(schemaDir) {
  const chipsRoot = path.join(schemaDir, "chips");
  if (!fs.existsSync(chipsRoot)) return [];

  const pinmuxCache = new Map();
  const pinrCache = new Map();
  const loadPinmux = (key) => {
    if (!pinmuxCache.has(key)) {
      const pmPath = path.join(schemaDir, "common", "pinmux", key, "pinmux.yaml");
      const prPath = path.join(schemaDir, "common", "pinmux", key, "pinr.yaml");
      pinmuxCache.set(key, fs.existsSync(pmPath) ? parseSifliPinmuxYaml(fs.readFileSync(pmPath, "utf8")) : new Map());
      pinrCache.set(key, fs.existsSync(prPath) ? parseSifliPinrYaml(fs.readFileSync(prPath, "utf8")) : { UART: [], I2C: [], TIM: [] });
    }
    return { pinmux: pinmuxCache.get(key), pinr: pinrCache.get(key) };
  };

  const devices = [];
  for (const dir of fs.readdirSync(chipsRoot).sort()) {
    const yamlPath = path.join(chipsRoot, dir, "chip.yaml");
    if (!fs.existsSync(yamlPath)) continue;
    const chip = parseSifliChipYaml(fs.readFileSync(yamlPath, "utf8"));
    const series = chip.modelId.replace(/[_xX]+$/, "").toUpperCase();
    const sharedKey = chip.sharedPinmux || series.toLowerCase();
    const { pinmux, pinr } = loadPinmux(sharedKey);

    const maxFreq = series.includes("58") || series.includes("56") || series.includes("57") ? 240 : 240;
    const core =
      series.includes("58") || series.includes("56") || series.includes("57")
        ? "Dual ARM Cortex-M33 (HCPU + LCPU)"
        : "Dual ARM Cortex-M33 (STAR-MC1)";

    for (const v of chip.variants) {
      if (!v.pins || v.pins.length === 0) continue;
      // Extract nice package name from KiCad-style footprint string
      const pkgM = v.package.match(/(QFN|BGA|WLCSP|LQFP)[-_]?(\d+)/i);
      const pkgName = pkgM ? `${pkgM[1].toUpperCase()}${pkgM[2]}` : v.package || "QFN68";
      const pkgType = classifyPackageType(pkgName);

      // Compute embedded Flash & PSRAM sizes
      let flashKb = 0;
      let psramKb = 0;
      for (const m of v.memory || []) {
        const kb = Math.round((m.size || 0) / 1024);
        if (m.type === "nor" || m.type === "nand" || m.type === "flash") flashKb += kb;
        else if (m.type === "psram") psramKb += kb;
      }
      const sramKb = series.includes("58") ? 2048 : series.includes("56") || series.includes("57") ? 1024 : 512;

      // Drop central thermal GND pad on numeric QFN-1EP (e.g. pin 69 on QFN68)
      const isNumeric = v.pins.every((p) => /^\d+$/.test(p.number));
      const hasEp = v.package.includes("1EP") && isNumeric && v.pins.length % 2 === 1;
      const perimeterPins = hasEp ? v.pins.slice(0, -1) : v.pins;
      const totalPins = perimeterPins.length;

      const pins = [];
      const usedIds = new Set();
      const hsePins = [];
      const lsePins = [];

      for (let i = 0; i < perimeterPins.length; i++) {
        const sp = perimeterPins[i];
        const pad = sp.pad;
        const isGpio = /^P[A-Z]R?\d{2}$/.test(pad);
        const kind = isGpio ? "gpio" : classifyPinKind(pad);
        const { side, order } = computePinSideAndOrder(sp.number, i, totalPins, pkgType);

        let pinId = isGpio ? pad : `${pad}_${sp.number}`;
        if (usedIds.has(pinId)) pinId = `${pad}_${sp.number}`;
        usedIds.add(pinId);

        const pinObj = {
          id: pinId,
          physical_pin: sp.number,
          gpio_name: pad,
          side,
          order,
          kind,
          functions: [],
        };

        if (isGpio) {
          const muxList = pinmux.get(pad) || [];
          for (const entry of muxList) {
            if (entry.pinr) {
              const cat = entry.function.toUpperCase();
              if (cat === "UART" || cat === "USART") {
                for (const u of pinr.UART.slice(0, 3)) {
                  for (const s of ["TX", "RX"]) {
                    addFnUnique(pinObj, {
                      signal: s,
                      peripheral_instance: u.instance,
                      peripheral_type: "UART",
                      category: "peripheral",
                      note: "PINR 路由",
                    });
                  }
                }
              } else if (cat === "I2C") {
                for (const ic of pinr.I2C.slice(0, 3)) {
                  for (const s of ["SCL", "SDA"]) {
                    addFnUnique(pinObj, {
                      signal: s,
                      peripheral_instance: ic.instance,
                      peripheral_type: "I2C",
                      category: "peripheral",
                      note: "PINR 路由",
                    });
                  }
                }
              } else if (cat === "TIM" || cat === "GPTIM") {
                for (const t of pinr.TIM.slice(0, 2)) {
                  addFnUnique(pinObj, {
                    signal: "CH1",
                    peripheral_instance: t.instance,
                    peripheral_type: "PWM",
                    category: "peripheral",
                    note: "PINR 路由",
                  });
                }
              }
            } else {
              const mapped = mapSifliDirectFunction(entry.function, entry.select);
              if (mapped) {
                addFnUnique(pinObj, {
                  signal: mapped.signal,
                  peripheral_instance: mapped.instance,
                  peripheral_type: mapped.ptype,
                  category: mapped.category,
                  note: mapped.note,
                });
              }
            }
          }
        } else {
          const u = pad.toUpperCase();
          if (u === "USB_DP" || u === "USB_DM") {
            addFnUnique(pinObj, { signal: u.slice(4), peripheral_instance: "USB0", peripheral_type: "USB_FS", category: "peripheral" });
          } else if (u.includes("XTAL48M")) {
            hsePins.push(pinId);
            addFnUnique(pinObj, { signal: u.includes("XI") ? "OSC_IN" : "OSC_OUT", peripheral_instance: "OSC", peripheral_type: "OSC", category: "crystal" });
          } else if (u.includes("XTAL32K")) {
            lsePins.push(pinId);
            addFnUnique(pinObj, { signal: u.includes("XI") ? "OSC32_IN" : "OSC32_OUT", peripheral_instance: "OSC", peripheral_type: "OSC", category: "crystal" });
          }
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");
      const restrictions = [];
      if (v.description) restrictions.push(`合封存储: ${v.description}`);
      if (psramKb > 0) restrictions.push(`合封 PSRAM: ${Math.round(psramKb / 1024)}MB`);
      if (chip.docUrl) restrictions.push(`官方规格书: ${chip.docUrl}`);

      devices.push({
        id: sanitizeId(v.part_number),
        part_number: v.part_number,
        vendor: "SiFli (思澈)",
        series,
        core,
        max_freq_mhz: maxFreq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: totalPins,
        flash_kb: flashKb,
        ram_kb: sramKb + psramKb,
        voltage_min: 1.7,
        voltage_max: 3.6,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "OpenSiFli/SiliconSchema",
        summary: `思澈 ${v.part_number} · ${core} · ${maxFreq}MHz · ${v.description || `${sramKb}KB SRAM`} · ${pkgName}`,
        restrictions,
        peripherals,
        pins,
        clock_spec: makeStandardClockSpec({
          hsiMhz: 48,
          lsiKhz: 32.768,
          hseMinMhz: 48,
          hseMaxMhz: 48,
          hseDefaultMhz: 48,
          hsePins,
          lsePins,
          maxFreqMhz: maxFreq,
          usbRequires48: hasUsb,
        }),
      });
    }
  }

  return devices;
}

// ============================================================================
// 2. HPMicro (先楫半导体 hpmicro/hpm-data)
// ============================================================================

function mapHpmAlt(alt) {
  const mod = String(alt.module || "").toUpperCase();
  const inst = String(alt.instance || "").toUpperCase();
  const func = String(alt.func || "").toUpperCase();
  const note = alt.index != null ? `ALT${alt.index}` : undefined;

  if (mod === "UART") {
    const s = func === "TXD" ? "TX" : func === "RXD" ? "RX" : func === "RTSN" ? "RTS" : func === "CTSN" ? "CTS" : null;
    if (s) return { instance: inst, signal: s, ptype: "UART", category: "peripheral", note };
  }
  if (mod === "I2C") {
    if (func === "SCL" || func === "SDA") return { instance: inst, signal: func, ptype: "I2C", category: "peripheral", note };
  }
  if (mod === "SPI") {
    const map = { SCLK: "SCK", MOSI: "MOSI", MISO: "MISO", CSN: "NSS", "CS[0]": "NSS" };
    if (map[func]) return { instance: inst, signal: map[func], ptype: "SPI", category: "peripheral", note };
  }
  if (mod === "CAN" || mod === "MCAN") {
    if (func === "TXD" || func === "RXD") {
      return { instance: inst, signal: func === "TXD" ? "TX" : "RX", ptype: "CAN", category: "peripheral", note };
    }
  }
  if (mod === "PWM" || mod === "GPTMR" || mod === "PWMV2") {
    const m = func.match(/^(?:P|COMP)\[(\d+)\]$/);
    if (m && parseInt(m[1], 10) < 4) {
      return { instance: inst, signal: `CH${parseInt(m[1], 10) + 1}`, ptype: "PWM", category: "peripheral", note };
    }
  }
  if (mod === "ETH" || mod === "ENET") {
    if (/^(TXD[01]|RXD[01]|TXEN|RXDV|REFCLK|MDC|MDIO)$/.test(func)) {
      const s = func === "REFCLK" ? "REF_CLK" : func;
      return { instance: inst, signal: s, ptype: "ETH", category: "peripheral", note };
    }
  }
  if (mod === "SDC" || mod === "SDXC") {
    const m = func.match(/^(CLK|CMD|DATA\[([0-3])\])$/);
    if (m) {
      return { instance: inst, signal: m[2] != null ? `D${m[2]}` : m[1], ptype: "SDIO", category: "peripheral", note };
    }
  }
  if (mod === "I2S") {
    const m = { BCLK: "CK", FCLK: "WS", MCLK: "MCK", "TXD[0]": "SDOUT", "RXD[0]": "SDIN" };
    if (m[func]) return { instance: inst, signal: m[func], ptype: "I2S", category: "peripheral", note };
  }
  if (mod === "XPI") {
    return { instance: inst, signal: func.replace(/[\[\]]/g, ""), ptype: "QSPI", category: "peripheral", note };
  }
  if (mod === "DIS" || mod === "LCDC") {
    if (/^(CLK|HSYNC|VSYNC|DE)$/.test(func)) return { instance: inst, signal: func, ptype: "LCD", category: "peripheral", note };
  }
  if (mod === "JTAG" || (mod === "SOC" && func.startsWith("JTAG"))) {
    return { instance: "DEBUG", signal: func, ptype: "DEBUG", category: "debug", note };
  }
  return null;
}

function parseHpmChipYaml(yamlText) {
  const name = yamlText.match(/^name:\s*(\S+)/m)?.[1] || "";
  const family = yamlText.match(/^family:\s*(.+)/m)?.[1]?.trim() || "HPM";
  const subFamily = yamlText.match(/^sub_family:\s*(.+)/m)?.[1]?.trim() || "";
  const ipCore = yamlText.match(/ip-core:\s*(.+)/)?.[1]?.trim() || "Andes D25F RISC-V";

  const packages = [];
  const pkgBlockM = yamlText.match(/^packages:\s*\r?\n((?:[ \t]+.*\r?\n?)*)/m);
  if (pkgBlockM) {
    let cur = null;
    for (const line of pkgBlockM[1].split(/\r?\n/)) {
      const nm = line.match(/^\s+-\s+name:\s*(\S+)/);
      if (nm) {
        if (cur) packages.push(cur);
        cur = { name: nm[1], package: "", pins: 0 };
        continue;
      }
      if (!cur) continue;
      const pm = line.match(/^\s+package:\s*(\S+)/);
      if (pm) cur.package = pm[1];
      const pinM = line.match(/^\s+pins:\s*(\d+)/);
      if (pinM) cur.pins = parseInt(pinM[1], 10);
    }
    if (cur) packages.push(cur);
  }

  let flashKb = 0;
  let ramKb = 0;
  const memBlockM = yamlText.match(/^memory:\s*\r?\n((?:[ \t]+.*\r?\n?)*)/m);
  if (memBlockM) {
    let curKind = "";
    for (const line of memBlockM[1].split(/\r?\n/)) {
      const km = line.match(/^\s+kind:\s*(\S+)/);
      if (km) curKind = km[1].toLowerCase();
      const sm = line.match(/^\s+size:\s*(\d+)\s*([KMG]?)/i);
      if (sm) {
        let val = parseInt(sm[1], 10);
        const unit = sm[2].toUpperCase();
        if (unit === "M") val *= 1024;
        else if (unit === "") val = Math.round(val / 1024);
        if (curKind === "flash") flashKb += val;
        else if (curKind === "ram") ramKb += val;
      }
    }
  }

  const includes = [...yamlText.matchAll(/"\.\.\/family\/([^"]+)"/g)].map((m) => m[1]);
  return { name, family, subFamily, ipCore, packages, flashKb, ramKb, includes };
}

function hpmMaxFreq(chipName) {
  const u = chipName.toUpperCase();
  if (u.startsWith("HPM67") || u.startsWith("HPM64")) return 816;
  if (u.startsWith("HPM68") || u.startsWith("HPM6E") || u.startsWith("HPM6P")) return 600;
  if (u.startsWith("HPM62") || u.startsWith("HPM63")) return 600;
  if (u.startsWith("HPM53") || u.startsWith("HPM5E")) return 480;
  return 480;
}

function hpmPinmuxFileForChip(chipName) {
  const u = chipName.toUpperCase();
  if (u.startsWith("HPM53") || u.startsWith("HPM5E")) return "HPM5361.json";
  if (u.startsWith("HPM62")) return "HPM6284.json";
  if (u.startsWith("HPM63")) return "HPM6364.json";
  if (u.startsWith("HPM67") || u.startsWith("HPM64")) return "HPM6750.json";
  if (u.startsWith("HPM68")) return "HPM6880.json";
  if (u.startsWith("HPM6E") || u.startsWith("HPM6P")) return "HPM6E80.json";
  return null;
}

export function parseAllHpmDevices(hpmDir) {
  const chipsDir = path.join(hpmDir, "data", "chips");
  const pinmuxDir = path.join(hpmDir, "data", "pinmux");
  if (!fs.existsSync(chipsDir)) return [];

  const pmCache = new Map();
  const loadPm = (file) => {
    if (!file) return null;
    if (!pmCache.has(file)) {
      const fp = path.join(pinmuxDir, file);
      pmCache.set(file, fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, "utf8")) : null);
    }
    return pmCache.get(file);
  };

  const devices = [];
  for (const file of fs.readdirSync(chipsDir).filter((f) => f.endsWith(".yaml")).sort()) {
    const chip = parseHpmChipYaml(fs.readFileSync(path.join(chipsDir, file), "utf8"));
    if (!chip.name) continue;
    const pm = loadPm(hpmPinmuxFileForChip(chip.name));
    if (!pm || !Array.isArray(pm.data)) continue;

    const seriesMatch = chip.name.match(/^(HPM[0-9A-Z]{2})/);
    const series = seriesMatch ? `${seriesMatch[1]}00` : "HPM";
    const maxFreq = hpmMaxFreq(chip.name);
    const hasUsbHs = true; // All HPM53xx/6xxx feature built-in USB 2.0 HS OTG PHY

    // Pick primary largest package per chip (since hpm-data pinmux JSON is die-level pads)
    const primaryPkg =
      [...chip.packages].sort((a, b) => (b.pins || 0) - (a.pins || 0))[0] || {
        name: chip.name,
        package: "LQFP100",
        pins: pm.data.length,
      };
    const pkgName = primaryPkg.package || "LQFP100";
    const pkgType = classifyPackageType(pkgName);
    const padList = pm.data;
    const totalPins = padList.length;

    const pins = [];
    for (let i = 0; i < padList.length; i++) {
      const pad = padList[i];
      const padName = String(pad.name || `PAD${i}`);
      const { side, order } = computePinSideAndOrder(String(i + 1), i, totalPins, pkgType === "BGA" ? "LQFP" : pkgType);
      const pinObj = {
        id: padName,
        physical_pin: `~${i + 1}`,
        gpio_name: padName,
        side,
        order,
        kind: "gpio",
        functions: [],
      };
      for (const alt of Object.values(pad.alts || {})) {
        const mapped = mapHpmAlt(alt);
        if (mapped) {
          addFnUnique(pinObj, {
            signal: mapped.signal,
            peripheral_instance: mapped.instance,
            peripheral_type: mapped.ptype,
            category: mapped.category,
            note: mapped.note,
          });
        }
      }
      pins.push(pinObj);
    }

    // Add dedicated USB HS PHY pins (HPM series has dedicated USB0_DM/DP pins)
    if (hasUsbHs) {
      pins.push(
        {
          id: "USB0_DM",
          physical_pin: "~USB_DM",
          gpio_name: "USB0_DM",
          side: "bottom",
          order: totalPins + 1,
          kind: "special",
          functions: [{ signal: "DM", peripheral_instance: "USB0", peripheral_type: "USB_HS", category: "peripheral" }],
        },
        {
          id: "USB0_DP",
          physical_pin: "~USB_DP",
          gpio_name: "USB0_DP",
          side: "bottom",
          order: totalPins + 2,
          kind: "special",
          functions: [{ signal: "DP", peripheral_instance: "USB0", peripheral_type: "USB_HS", category: "peripheral" }],
        }
      );
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    const allPkgs = chip.packages.map((p) => `${p.name} (${p.package})`).join(" / ");

    devices.push({
      id: sanitizeId(chip.name),
      part_number: chip.name,
      vendor: "HPMicro (先楫)",
      series,
      core: `${chip.ipCore} (RV32)`,
      max_freq_mhz: maxFreq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: pkgType === "BGA" ? "LQFP" : pkgType,
      pin_count: pins.length,
      flash_kb: chip.flashKb,
      ram_kb: chip.ramKb,
      voltage_min: 3.0,
      voltage_max: 3.6,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: "partial",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "hpmicro/hpm-data (官方 IOC Pinmux)",
      summary: `先楫 ${chip.name} · ${chip.ipCore} · ${maxFreq}MHz · ${chip.flashKb}KB Flash / ${chip.ramKb}KB RAM · ${pkgName}`,
      restrictions: [
        "引脚号标注 ~ 为芯片 Pad 逻辑顺序（上游 hpm-data 暂未附带单封装物理脚号，请以官方数据手册引脚表为准）",
        allPkgs ? `该型号官方封装: ${allPkgs}` : null,
      ].filter(Boolean),
      peripherals,
      pins,
      clock_spec: makeStandardClockSpec({
        hsiMhz: 24,
        lsiKhz: 32,
        hseMinMhz: 24,
        hseMaxMhz: 24,
        hseDefaultMhz: 24,
        maxFreqMhz: maxFreq,
        maxApb1Mhz: Math.min(200, Math.floor(maxFreq / 2)),
        maxApb2Mhz: Math.min(200, Math.floor(maxFreq / 2)),
        usbRequires48: true,
      }),
    });
  }
  return devices;
}

// ============================================================================
// 3. Puya (普冉半导体 py32-rs/py32-data + KiCad MCU_Puya)
// ============================================================================

function parsePy32AfYaml(yamlText) {
  // Returns Map<pinName, Array<{ instance, signal, af }>>
  const byPin = new Map();
  let curInst = null;
  let curItem = null;
  const flush = () => {
    if (curInst && curItem && curItem.pin && curItem.signal) {
      const p = curItem.pin.toUpperCase();
      if (!byPin.has(p)) byPin.set(p, []);
      byPin.get(p).push({ instance: curInst, signal: curItem.signal.toUpperCase(), af: curItem.af });
    }
    curItem = null;
  };
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const instM = rawLine.match(/^([A-Z0-9_]+):\s*$/);
    if (instM) {
      flush();
      curInst = instM[1];
      continue;
    }
    const startM = rawLine.match(/^\s*-\s+(\w+):\s*(\S+)/);
    if (startM) {
      flush();
      curItem = { [startM[1]]: startM[2] };
      continue;
    }
    const kvM = rawLine.match(/^\s+(\w+):\s*(\S+)/);
    if (kvM && curItem) {
      curItem[kvM[1]] = kvM[2];
    }
  }
  flush();
  return byPin;
}

function mapPy32Af(inst, sig, af) {
  const note = af != null ? `AF${af}` : undefined;
  if (/^U?S?ART\d+$/.test(inst)) {
    if (["TX", "RX", "CTS", "RTS", "CK"].includes(sig)) return { instance: inst, signal: sig, ptype: "UART", category: "peripheral", note };
  }
  if (/^I2C\d+$/.test(inst)) {
    if (sig === "SCL" || sig === "SDA") return { instance: inst, signal: sig, ptype: "I2C", category: "peripheral", note };
  }
  if (/^SPI\d+$/.test(inst)) {
    if (["SCK", "MISO", "MOSI", "NSS"].includes(sig)) return { instance: inst, signal: sig, ptype: "SPI", category: "peripheral", note };
  }
  if (/^TIM\d+$/.test(inst)) {
    if (/^CH[1-4]N?$/.test(sig)) return { instance: inst, signal: sig, ptype: "PWM", category: "peripheral", note };
  }
  if (/^CAN\d*$/.test(inst)) {
    if (sig === "TX" || sig === "RX") return { instance: inst, signal: sig, ptype: "CAN", category: "peripheral", note };
  }
  if (/^USB/.test(inst)) {
    if (sig === "DM" || sig === "DP") return { instance: inst, signal: sig, ptype: "USB_FS", category: "peripheral", note };
  }
  if (/^ADC\d*$/.test(inst)) {
    return { instance: inst, signal: sig, ptype: "ADC", category: "analog", note };
  }
  if (inst === "RCC" && (sig === "MCO" || sig.startsWith("OSC"))) {
    return { instance: "RCC", signal: sig, ptype: "OSC", category: "crystal", note };
  }
  if (inst === "SYS" && (sig === "SWCLK" || sig === "SWDIO")) {
    return { instance: "DEBUG", signal: sig, ptype: "DEBUG", category: "debug", note };
  }
  return null;
}

export function parseAllPuyaDevices(py32Dir, kicadDir) {
  const chipsDir = path.join(py32Dir, "data", "chips");
  const genericsDir = path.join(py32Dir, "data", "generics");
  const seriesDir = path.join(py32Dir, "data", "series");
  const diesDir = path.join(py32Dir, "data", "dies");
  if (!fs.existsSync(chipsDir)) return [];

  const kicadSyms = loadKicadSymDir(path.join(kicadDir, "MCU_Puya.kicad_symdir"));

  // Load series -> { die, disabled }
  const seriesMap = new Map();
  for (const f of fs.readdirSync(seriesDir).filter((x) => x.endsWith(".yaml"))) {
    const txt = fs.readFileSync(path.join(seriesDir, f), "utf8");
    const die = txt.match(/^die:\s*(\S+)/m)?.[1] || "";
    const disabled = new Set();
    const dm = txt.match(/^disabled_peripherals:\s*\r?\n((?:-\s*\S+\r?\n?)*)/m);
    if (dm) {
      for (const m of dm[1].matchAll(/^-\s*(\S+)/gm)) disabled.add(m[1].toUpperCase());
    }
    seriesMap.set(f.replace(/\.yaml$/i, ""), { die, disabled });
  }

  // Load generics -> { series, flashKb, ramKb }
  const genericMap = new Map();
  for (const f of fs.readdirSync(genericsDir).filter((x) => x.endsWith(".yaml"))) {
    const txt = fs.readFileSync(path.join(genericsDir, f), "utf8");
    const series = txt.match(/^series:\s*(\S+)/m)?.[1] || "";
    let flashKb = 0;
    let ramKb = 0;
    let curKind = "";
    for (const line of txt.split(/\r?\n/)) {
      const km = line.match(/kind:\s*(\S+)/);
      if (km) curKind = km[1];
      const sm = line.match(/size:\s*(\d+)/);
      if (sm) {
        const kb = Math.round(parseInt(sm[1], 10) / 1024);
        if (curKind === "flash") flashKb += kb;
        else if (curKind === "ram") ramKb += kb;
      }
    }
    genericMap.set(f.replace(/\.yaml$/i, ""), { series, flashKb, ramKb });
  }

  // Load dies/*/af.yaml
  const dieAfMap = new Map();
  for (const d of fs.readdirSync(diesDir)) {
    const afPath = path.join(diesDir, d, "af.yaml");
    if (fs.existsSync(afPath)) {
      dieAfMap.set(d, parsePy32AfYaml(fs.readFileSync(afPath, "utf8")));
    }
  }

  const devices = [];
  for (const file of fs.readdirSync(chipsDir).filter((x) => x.endsWith(".yaml")).sort()) {
    const txt = fs.readFileSync(path.join(chipsDir, file), "utf8");
    const name = txt.match(/^name:\s*(\S+)/m)?.[1] || file.replace(/\.yaml$/i, "");
    const generic = txt.match(/^generic:\s*(\S+)/m)?.[1] || "";
    const genInfo = genericMap.get(generic);
    if (!genInfo) continue;
    const serInfo = seriesMap.get(genInfo.series);
    if (!serInfo || !dieAfMap.has(serInfo.die)) continue;

    const maxFreq = parseInt(txt.match(/MaxCLKMHz:\s*'?(\d+)'?/)?.[1] || "0", 10) || (genInfo.series.includes("403") ? 144 : genInfo.series.includes("07") ? 72 : 48);
    const core = genInfo.series.includes("403") ? "ARM Cortex-M4F" : "ARM Cortex-M0+";
    const flashKb = parseInt(txt.match(/FlashkB:\s*'?(\d+)'?/)?.[1] || "0", 10) || genInfo.flashKb || 32;
    const ramKb = parseInt(txt.match(/SRAMkB:\s*'?(\d+)'?/)?.[1] || "0", 10) || genInfo.ramKb || 4;
    const pkgTypeRaw = txt.match(/package:\s*(\S+)/)?.[1] || "TSSOP20";
    const fullPart = txt.match(/-\s+name:\s*(\S+)/)?.[1] || name;

    const afByPin = dieAfMap.get(serInfo.die);
    const kicadSym =
      kicadSyms.get(fullPart) ||
      kicadSyms.get(name) ||
      [...kicadSyms.values()].find((s) => fullPart.startsWith(s.name) || s.name.startsWith(name)) ||
      null;
    const pkgName = kicadSym ? pkgTypeRaw : pkgTypeRaw;
    const pkgType = classifyPackageType(pkgName);

    const pins = [];
    const usedIds = new Set();

    if (kicadSym && kicadSym.pins.length > 0) {
      const sorted = [...kicadSym.pins].sort((a, b) => parseInt(a.number, 10) - parseInt(b.number, 10));
      for (let i = 0; i < sorted.length; i++) {
        const kp = sorted[i];
        const gm = kp.name.match(/\b(P[A-F]\d{1,2})\b/i);
        const isGpio = Boolean(gm);
        const gpioName = isGpio ? gm[1].toUpperCase() : kp.name;
        const kind = isGpio ? "gpio" : classifyPinKind(kp.name, kp.type);
        const { side, order } = computePinSideAndOrder(kp.number, i, sorted.length, pkgType);
        let pinId = isGpio ? gpioName : `${kp.name}_${kp.number}`;
        if (usedIds.has(pinId)) pinId = `${pinId}_${kp.number}`;
        usedIds.add(pinId);
        const pinObj = { id: pinId, physical_pin: kp.number, gpio_name: gpioName, side, order, kind, functions: [] };
        if (isGpio) {
          for (const entry of afByPin.get(gpioName) || []) {
            if (serInfo.disabled.has(entry.instance.toUpperCase())) continue;
            const mapped = mapPy32Af(entry.instance, entry.signal, entry.af);
            if (mapped) addFnUnique(pinObj, { signal: mapped.signal, peripheral_instance: mapped.instance, peripheral_type: mapped.ptype, category: mapped.category, note: mapped.note });
          }
        }
        pins.push(pinObj);
      }
    } else {
      const gpioList = [...afByPin.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const total = gpioList.length;
      for (let i = 0; i < gpioList.length; i++) {
        const g = gpioList[i];
        const { side, order } = computePinSideAndOrder(String(i + 1), i, total, pkgType === "BGA" ? "LQFP" : pkgType);
        const pinObj = { id: g, physical_pin: `~${i + 1}`, gpio_name: g, side, order, kind: "gpio", functions: [] };
        for (const entry of afByPin.get(g) || []) {
          if (serInfo.disabled.has(entry.instance.toUpperCase())) continue;
          const mapped = mapPy32Af(entry.instance, entry.signal, entry.af);
          if (mapped) addFnUnique(pinObj, { signal: mapped.signal, peripheral_instance: mapped.instance, peripheral_type: mapped.ptype, category: mapped.category, note: mapped.note });
        }
        pins.push(pinObj);
      }
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");

    devices.push({
      id: sanitizeId(name),
      part_number: name,
      vendor: "Puya (普冉)",
      series: genInfo.series,
      core,
      max_freq_mhz: maxFreq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: pkgType === "BGA" ? "LQFP" : pkgType,
      pin_count: pins.length,
      flash_kb: flashKb,
      ram_kb: ramKb,
      voltage_min: 1.7,
      voltage_max: 5.5,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: kicadSym ? "full" : "partial",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: kicadSym ? "py32-rs/py32-data + KiCad MCU_Puya" : "py32-rs/py32-data",
      summary: `普冉 ${name} · ${core} · ${maxFreq}MHz · ${flashKb}KB Flash / ${ramKb}KB RAM · ${pkgName}`,
      restrictions: kicadSym
        ? []
        : ["引脚号标注 ~ 为芯片逻辑 GPIO 顺序（上游 py32-data 暂未附带物理封装脚位，请对照数据手册核对封装脚号）"],
      peripherals,
      pins,
      clock_spec: makeStandardClockSpec({
        hsiMhz: 24,
        lsiKhz: 32.768,
        hseMinMhz: 4,
        hseMaxMhz: 32,
        hseDefaultMhz: 8,
        maxFreqMhz: maxFreq,
        usbRequires48: hasUsb,
      }),
    });
  }
  return devices;
}
