/**
 * Infineon ModusToolbox Full Catalog Compiler
 * (PSoC 4 / PSoC 6 / PSoC Edge / PSoC Control / XMC1000 / XMC4000 / AIROC)
 *
 * Upstream: Infineon/device-db (official ModusToolbox central device database)
 * Decodes official hobto_4.0/pins.cydata (raw deflate XML at byte offset 29)
 * fused with per-device base/view.xml & studio_5.0/view.xml.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  classifyPackageType,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  parseXmlAttrs,
  sanitizeId,
} from "./catalog-common.mjs";

function decodeCydataXml(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 32) return null;
  // Standard header: "PSOCCREATORDATAFILE..." with raw deflate stream at offset 29
  for (const off of [29, 28, 30, 27]) {
    try {
      const txt = zlib.inflateRawSync(buf.slice(off)).toString("utf8");
      if (txt.includes("<Pins")) return txt;
    } catch {
      // try next offset
    }
  }
  return null;
}

function mapInfineonFixedFunc(block, inst, signal) {
  const b = (block || "").toLowerCase();
  const s = (signal || "").toLowerCase();
  const idx = inst ?? "0";

  if (b === "scb") {
    if (s === "uart_tx") return { instance: `SCB${idx}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
    if (s === "uart_rx") return { instance: `SCB${idx}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
    if (s === "uart_cts") return { instance: `SCB${idx}_UART`, signal: "CTS", ptype: "UART", category: "peripheral" };
    if (s === "uart_rts") return { instance: `SCB${idx}_UART`, signal: "RTS", ptype: "UART", category: "peripheral" };
    if (s === "i2c_scl") return { instance: `SCB${idx}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral" };
    if (s === "i2c_sda") return { instance: `SCB${idx}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    if (s === "spi_clk") return { instance: `SCB${idx}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (s === "spi_mosi") return { instance: `SCB${idx}_SPI`, signal: "MOSI", ptype: "SPI", category: "peripheral" };
    if (s === "spi_miso") return { instance: `SCB${idx}_SPI`, signal: "MISO", ptype: "SPI", category: "peripheral" };
    if (s.startsWith("spi_select")) return { instance: `SCB${idx}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
    return null;
  }

  // XMC USIC (Universal Serial Interface Channel)
  if (b === "usic") {
    const chM = s.match(/^c([01])_(.+)$/);
    if (!chM) return null;
    const ch = chM[1];
    const sig = chM[2];
    const base = `USIC${idx}_CH${ch}`;
    if (sig === "dout0") return { instance: `${base}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
    if (sig.startsWith("dx0")) return { instance: `${base}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
    if (sig === "sclkout") return { instance: `${base}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (sig.startsWith("selo0")) return { instance: `${base}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
    return null;
  }

  if (b === "i3c") {
    if (s.includes("scl")) return { instance: `I3C${idx}`, signal: "SCL", ptype: "I2C", category: "peripheral" };
    if (s.includes("sda")) return { instance: `I3C${idx}`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    return null;
  }

  if (b === "tcpwm" || b === "ccu4" || b === "ccu8") {
    if (s === "line" || s === "line_compl" || /^out\d+$/.test(s)) {
      const sigName = s === "line" ? "CH1" : s === "line_compl" ? "CH1N" : `CH${(parseInt(s.slice(3), 10) % 4) + 1}`;
      return { instance: `${b.toUpperCase()}${idx}`, signal: sigName, ptype: "PWM", category: "peripheral" };
    }
    return null;
  }

  if (b === "can" || b === "canfd") {
    if (s.includes("tx")) return { instance: `CAN${idx}`, signal: "TX", ptype: "CAN", category: "peripheral" };
    if (s.includes("rx")) return { instance: `CAN${idx}`, signal: "RX", ptype: "CAN", category: "peripheral" };
    return null;
  }

  if (b === "usbhs") {
    if (s.includes("dm")) return { instance: "USBHS0", signal: "DM", ptype: "USB_HS", category: "peripheral" };
    if (s.includes("dp")) return { instance: "USBHS0", signal: "DP", ptype: "USB_HS", category: "peripheral" };
    return null;
  }

  if (b === "usb") {
    if (s.includes("dm")) return { instance: "USB0", signal: "DM", ptype: "USB_FS", category: "peripheral" };
    if (s.includes("dp")) return { instance: "USB0", signal: "DP", ptype: "USB_FS", category: "peripheral" };
    return null;
  }

  if (b === "eth") {
    if (s.includes("txd0")) return { instance: `ETH${idx}`, signal: "TXD0", ptype: "ETH", category: "peripheral" };
    if (s.includes("txd1")) return { instance: `ETH${idx}`, signal: "TXD1", ptype: "ETH", category: "peripheral" };
    if (s.includes("rxd0")) return { instance: `ETH${idx}`, signal: "RXD0", ptype: "ETH", category: "peripheral" };
    if (s.includes("rxd1")) return { instance: `ETH${idx}`, signal: "RXD1", ptype: "ETH", category: "peripheral" };
    if (s.includes("tx_en") || s.includes("txen")) return { instance: `ETH${idx}`, signal: "TX_EN", ptype: "ETH", category: "peripheral" };
    if (s.includes("crs_dv") || s.includes("rxdv")) return { instance: `ETH${idx}`, signal: "CRS_DV", ptype: "ETH", category: "peripheral" };
    if (s.includes("rmii") && s.includes("clk")) return { instance: `ETH${idx}`, signal: "REF_CLK", ptype: "ETH", category: "peripheral" };
    if (s.includes("mdc")) return { instance: `ETH${idx}`, signal: "MDC", ptype: "ETH", category: "peripheral" };
    if (s.includes("mdio")) return { instance: `ETH${idx}`, signal: "MDIO", ptype: "ETH", category: "peripheral" };
    return null;
  }

  if (b === "sdhc" || b === "sdmmc") {
    if (s.includes("clk")) return { instance: `SDHC${idx}`, signal: "CLK", ptype: "SDIO", category: "peripheral" };
    if (s.includes("cmd")) return { instance: `SDHC${idx}`, signal: "CMD", ptype: "SDIO", category: "peripheral" };
    if (s.includes("dat") || s.includes("data")) return { instance: `SDHC${idx}`, signal: "D0", ptype: "SDIO", category: "peripheral" };
    return null;
  }

  if (b === "smif") {
    if (s === "spi_clk") return { instance: `SMIF${idx}`, signal: "SCK", ptype: "QSPI", category: "peripheral" };
    if (s.startsWith("spi_data") || s.startsWith("spi_select")) {
      return { instance: `SMIF${idx}`, signal: s.replace(/^spi_/, "").toUpperCase(), ptype: "QSPI", category: "peripheral" };
    }
    return null;
  }

  if (b === "audioss" || b === "tdm") {
    if (s.includes("sck")) return { instance: `I2S${idx}`, signal: "CK", ptype: "I2S", category: "peripheral" };
    if (s.includes("ws") || s.includes("fsync")) return { instance: `I2S${idx}`, signal: "WS", ptype: "I2S", category: "peripheral" };
    if (s.includes("sdo") || s.includes("tx_sd")) return { instance: `I2S${idx}`, signal: "SDOUT", ptype: "I2S", category: "peripheral" };
    if (s.includes("sdi") || s.includes("rx_sd")) return { instance: `I2S${idx}`, signal: "SDIN", ptype: "I2S", category: "peripheral" };
    return null;
  }

  if (b === "vadc" || b === "pass") {
    if (s.startsWith("sarmux") || /^g\d+ch\d+$/.test(s)) {
      return { instance: `ADC${idx}`, signal: s.toUpperCase(), ptype: "ADC", category: "analog" };
    }
    return null;
  }

  if (b === "dac") {
    return { instance: `DAC${idx}`, signal: s.toUpperCase(), ptype: "DAC", category: "analog" };
  }

  if (b === "cpuss" || b === "debug600" || b === "m0seccpuss") {
    if (s.includes("swclk")) return { instance: "DEBUG", signal: "SWCLK", ptype: "DEBUG", category: "debug" };
    if (s.includes("swdio")) return { instance: "DEBUG", signal: "SWDIO", ptype: "DEBUG", category: "debug" };
    return null;
  }

  if (b === "srss" || b === "scu") {
    if (s === "eco_in" || s === "xtal1") return { instance: "SRSS", signal: "OSC_IN", ptype: "OSC", category: "crystal" };
    if (s === "eco_out" || s === "xtal2") return { instance: "SRSS", signal: "OSC_OUT", ptype: "OSC", category: "crystal" };
    if (s === "wco_in" || s === "rtc_xtal1") return { instance: "SRSS", signal: "OSC32_IN", ptype: "OSC", category: "crystal" };
    if (s === "wco_out" || s === "rtc_xtal2") return { instance: "SRSS", signal: "OSC32_OUT", ptype: "OSC", category: "crystal" };
    return null;
  }

  if (b === "gfxss" || b === "lcd") {
    if (s.includes("dphy_clk") || s.includes("dphy_data") || s === "com") {
      return { instance: b.toUpperCase(), signal: s.toUpperCase(), ptype: "LCD", category: "peripheral" };
    }
  }

  return null;
}

function parseCydataPinsAndPackages(xml) {
  // 1. Parse <Pads>
  const padsByNum = new Map();
  const padsBlockM = xml.match(/<Pads>([\s\S]*?)<\/Pads>/);
  if (!padsBlockM) return null;

  const padRe = /<Pad\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/Pad>)/g;
  for (const pm of padsBlockM[1].matchAll(padRe)) {
    const attrs = parseXmlAttrs(pm[1]);
    const body = pm[2] || "";
    const funcs = [];
    for (const fm of body.matchAll(/<FixedFunction\s+([^>]*?)\/>/g)) {
      const fa = parseXmlAttrs(fm[1]);
      const mapped = mapInfineonFixedFunc(fa.block, fa.inst, fa.signal);
      if (mapped) funcs.push(mapped);
    }
    padsByNum.set(String(attrs.number), {
      number: String(attrs.number),
      name: attrs.name || `PAD${attrs.number}`,
      type: (attrs.type || "").toUpperCase(),
      funcs,
    });
  }

  // 2. Parse <Packages>
  const pkgsByName = new Map();
  const pkgsBlockM = xml.match(/<Packages>([\s\S]*?)<\/Packages>/);
  if (!pkgsBlockM) return null;

  const pkgRe = /<Package\s+([^>]+)>([\s\S]*?)<\/Package>/g;
  for (const m of pkgsBlockM[1].matchAll(pkgRe)) {
    const pa = parseXmlAttrs(m[1]);
    const body = m[2];
    const pkgPins = [];
    const pinRe = /<Pin\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/Pin>)/g;
    for (const pinM of body.matchAll(pinRe)) {
      const pinAttrs = parseXmlAttrs(pinM[1]);
      const pinBody = pinM[2] || "";
      const padRefs = [];
      for (const pr of pinBody.matchAll(/<Pad\s+([^>]*?)\/>/g)) {
        const pra = parseXmlAttrs(pr[1]);
        if (pra.number) padRefs.push(String(pra.number));
      }
      pkgPins.push({
        position: String(pinAttrs.position || ""),
        name: String(pinAttrs.name || ""),
        padRefs,
      });
    }
    if (pa.name && pkgPins.length > 0) {
      pkgsByName.set(pa.name, { name: pa.name, layout: pa.layout || "", pins: pkgPins });
    }
  }

  return { padsByNum, pkgsByName };
}

function parsePartMeta(partDir) {
  const baseXmlPath = path.join(partDir, "base", "view.xml");
  if (!fs.existsSync(baseXmlPath)) return null;
  const baseXml = fs.readFileSync(baseXmlPath, "utf8");
  const getTag = (t) => baseXml.match(new RegExp(`<${t}>([^<]*)</${t}>`))?.[1]?.trim() || "";

  const mcu = getTag("mcu") || "ARM Cortex-M4";
  const flashBytes = parseInt(getTag("flash"), 10) || 0;
  const ramBytes = parseInt(getTag("ram"), 10) || 0;
  const pkg = getTag("package");
  const minV = (parseInt(getTag("minvoltage"), 10) || 1700) / 1000;
  const maxV = (parseInt(getTag("maxvoltage"), 10) || 3600) / 1000;

  let series = "";
  let speedMhz = 0;
  let availability = "Active";
  let flashKbStudio = 0;
  let ramKbStudio = 0;

  const studioPath = path.join(partDir, "studio_5.0", "view.xml");
  if (fs.existsSync(studioPath)) {
    const sXml = fs.readFileSync(studioPath, "utf8");
    const getParam = (k) => sXml.match(new RegExp(`<Param\\s+name="${k}"\\s+value="([^"]*)"`))?.[1] || "";
    series = getParam("DeviceSeries");
    speedMhz = parseInt(getParam("Speed_MHz"), 10) || 0;
    availability = getParam("PartAvailability") || "Active";
    flashKbStudio = parseInt(getParam("Flash_KB"), 10) || 0;
    ramKbStudio = parseInt(getParam("SRAM_KB"), 10) || 0;
  }

  return {
    mcu,
    flashKb: flashKbStudio || Math.round(flashBytes / 1024),
    ramKb: ramKbStudio || Math.round(ramBytes / 1024),
    pkg,
    minV: minV >= 1 && minV <= 5 ? minV : 1.7,
    maxV: maxV >= 1.5 && maxV <= 6 ? maxV : 3.6,
    series,
    speedMhz,
    availability,
  };
}

function normalizeInfineonSeries(cat, die, rawSeries) {
  if (rawSeries) {
    const s = rawSeries.replace(/\s+/g, "");
    if (/^PSoC/i.test(s)) return s.replace(/^psoc/i, "PSoC");
    if (/^XMC/i.test(s)) return s.toUpperCase();
    return s;
  }
  if (cat === "XMC") return die.toUpperCase();
  if (cat === "MXS40" || cat === "MXS40Sv2") return "PSoC6";
  if (cat === "MXS22") return "PSoCEdge";
  if (cat === "PSC1") return "PSoCControl";
  if (cat === "M0S8") return die.startsWith("CCG") ? "EZ-PD" : "PSoC4";
  return cat;
}

function inferInfineonSpeed(cat, mcu, speedMhz) {
  if (speedMhz > 0) return speedMhz;
  if (cat === "MXS22") return 400;
  if (cat === "MXS40" || cat === "MXS40Sv2") return 150;
  if (cat === "PSC1") return 180;
  if (mcu.includes("M4")) return 144;
  if (mcu.includes("M33")) return 150;
  return 48;
}

function normalizeInfineonPkgName(rawPkg) {
  const m = String(rawPkg || "").match(/^(\d+)-([A-Za-z0-9_]+)$/);
  if (m) return `${m[2].toUpperCase()}${m[1]}`;
  return String(rawPkg || "QFN48").toUpperCase();
}

export function parseAllInfineonDevices(ifxDir) {
  const devicesRoot = path.join(ifxDir, "devices");
  if (!fs.existsSync(devicesRoot)) return [];

  const targetCats = ["M0S8", "MXS40", "MXS40Sv2", "MXS22", "PSC1", "XMC"];
  const devices = [];
  const dedupeSpecs = new Set();

  for (const cat of targetCats) {
    const catDir = path.join(devicesRoot, cat);
    if (!fs.existsSync(catDir)) continue;

    for (const die of fs.readdirSync(catDir).sort()) {
      const dieDir = path.join(catDir, die);
      if (!fs.statSync(dieDir).isDirectory() || die.startsWith("studio")) continue;

      const cydataPath = path.join(dieDir, "hobto_4.0", "pins.cydata");
      if (!fs.existsSync(cydataPath)) continue;

      const xml = decodeCydataXml(cydataPath);
      if (!xml) continue;
      const parsedDie = parseCydataPinsAndPackages(xml);
      if (!parsedDie) continue;

      // Scan part directories inside this die
      const partDirs = fs
        .readdirSync(dieDir)
        .filter((x) => !x.startsWith("hobto") && !x.startsWith("studio") && fs.statSync(path.join(dieDir, x)).isDirectory())
        .sort();

      for (const partName of partDirs) {
        const meta = parsePartMeta(path.join(dieDir, partName));
        if (!meta || !meta.pkg) continue;
        // Skip explicitly obsolete/removed SKUs
        if (/obsolete|discontinued|eol/i.test(meta.availability)) continue;

        const pkgDef = parsedDie.pkgsByName.get(meta.pkg);
        if (!pkgDef || pkgDef.pins.length === 0) continue;

        const series = normalizeInfineonSeries(cat, die, meta.series);
        const maxFreq = inferInfineonSpeed(cat, meta.mcu, meta.speedMhz);
        const pkgName = normalizeInfineonPkgName(meta.pkg);

        // Deduplicate tape/reel/grade SKUs that share identical (die, series, pkg, flash, ram, freq)
        const dedupeKey = `${die}__${series}__${pkgName}__${meta.flashKb}__${meta.ramKb}__${maxFreq}`;
        if (dedupeSpecs.has(dedupeKey)) continue;
        dedupeSpecs.add(dedupeKey);

        const pkgType = classifyPackageType(pkgName);
        const sortedPins = [...pkgDef.pins]
          .filter((p) => p.position && p.position.toUpperCase() !== "EP")
          .sort((a, b) => {
            if (/^\d+$/.test(a.position) && /^\d+$/.test(b.position)) {
              return parseInt(a.position, 10) - parseInt(b.position, 10);
            }
            return a.position.localeCompare(b.position, undefined, { numeric: true });
          });

        const pins = [];
        const usedIds = new Set();
        const hsePins = [];
        const lsePins = [];
        const totalPins = sortedPins.length;

        for (let i = 0; i < sortedPins.length; i++) {
          const pkPin = sortedPins[i];
          const pads = pkPin.padRefs.map((n) => parsedDie.padsByNum.get(n)).filter(Boolean);
          const gpioPad = pads.find((p) => p.type === "GPIO" || /^P\d+\.\d+$/.test(p.name));
          const primaryName = gpioPad
            ? gpioPad.name
            : (pkPin.name || pads[0]?.name || `PIN${pkPin.position}`).replace(/\[(\d+)\]/, ".$1");
          const isGpio = Boolean(gpioPad);
          const kind = isGpio
            ? "gpio"
            : pads[0]?.type === "PWR"
              ? "power"
              : pads[0]?.type === "GND"
                ? "ground"
                : classifyPinKind(primaryName);
          const { side, order } = computePinSideAndOrder(pkPin.position, i, totalPins, pkgType);

          let pinId = isGpio ? primaryName : `${primaryName.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${pkPin.position}`;
          if (usedIds.has(pinId)) pinId = `${pinId}_${pkPin.position}`;
          usedIds.add(pinId);

          const pinObj = {
            id: pinId,
            physical_pin: pkPin.position,
            gpio_name: primaryName,
            side,
            order,
            kind,
            functions: [],
          };

          for (const pad of pads) {
            for (const fn of pad.funcs) {
              addFnUnique(pinObj, {
                signal: fn.signal,
                peripheral_instance: fn.instance,
                peripheral_type: fn.ptype,
                category: fn.category,
              });
              if (fn.ptype === "OSC") {
                if (fn.signal === "OSC_IN" || fn.signal === "OSC_OUT") hsePins.push(pinId);
                if (fn.signal === "OSC32_IN" || fn.signal === "OSC32_OUT") lsePins.push(pinId);
              }
            }
          }
          if (isGpio && pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
            pinObj.is_strapping = true;
            pinObj.strapping_note = "SWD / JTAG 调试接口引脚";
          }
          pins.push(pinObj);
        }

        const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
        if (peripherals.length === 0) continue;

        const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS" || p.peripheral_type === "USB_HS");
        const coreLabel = meta.mcu
          .replace(/^CortexM0p$/i, "ARM Cortex-M0+")
          .replace(/^CortexM0$/i, "ARM Cortex-M0")
          .replace(/^CortexM4$/i, "ARM Cortex-M4F")
          .replace(/^CortexM33$/i, "ARM Cortex-M33")
          .replace(/^CortexM55$/i, "ARM Cortex-M55");

        devices.push({
          id: sanitizeId(partName),
          part_number: partName,
          vendor: "Infineon (英飞凌)",
          series,
          core: coreLabel,
          max_freq_mhz: maxFreq,
          category: "mcu_soc",
          package_name: pkgName,
          package_type: pkgType,
          pin_count: totalPins,
          flash_kb: meta.flashKb,
          ram_kb: meta.ramKb,
          voltage_min: Number(meta.minV.toFixed(2)),
          voltage_max: Number(meta.maxV.toFixed(2)),
          internal_mcu: null,
          variants: [],
          coverage: {
            package: "full",
            pins: "full",
            conflict_rules: "full",
            clock_tree: "full",
          },
          data_source: "Infineon/device-db (ModusToolbox)",
          summary: `英飞凌 ${series} (${partName}) · ${coreLabel} · ${maxFreq}MHz · ${meta.flashKb}KB Flash / ${meta.ramKb}KB RAM · ${pkgName}`,
          restrictions: [],
          peripherals,
          pins,
          clock_spec: makeStandardClockSpec({
            hsiMhz: 8,
            lsiKhz: 32.768,
            hseMinMhz: 4,
            hseMaxMhz: 35,
            hseDefaultMhz: 16,
            hsePins: [...new Set(hsePins)],
            lsePins: [...new Set(lsePins)],
            maxFreqMhz: maxFreq,
            usbRequires48: hasUsb,
          }),
        });
      }
    }
  }

  // Also parse official Infineon wireless modules (`modules/<MOD>/module_1.0/view.xml`)
  // whose external pins directly map to a known Infineon PSoC die `pins.cydata`
  const modulesRoot = path.join(ifxDir, "modules");
  const cybleView = path.join(modulesRoot, "CYBLE-416045-02", "module_1.0", "view.xml");
  const psoc6BleCydata = path.join(devicesRoot, "MXS40", "PSoC6ABLE2", "hobto_4.0", "pins.cydata");
  if (fs.existsSync(cybleView) && fs.existsSync(psoc6BleCydata)) {
    const xml = decodeCydataXml(psoc6BleCydata);
    const parsedDie = xml ? parseCydataPinsAndPackages(xml) : null;
    if (parsedDie) {
      const padsByName = new Map();
      for (const pad of parsedDie.padsByNum.values()) {
        padsByName.set(pad.name.toUpperCase(), pad);
      }
      const modXml = fs.readFileSync(cybleView, "utf8");
      const extPins = [];
      for (const em of modXml.matchAll(/<ExternalPin\s+([^>]+?)\/>/g)) {
        const a = parseXmlAttrs(em[1]);
        if (a.position && a.name) extPins.push({ position: a.position, name: a.name });
      }
      extPins.sort((a, b) => parseInt(a.position, 10) - parseInt(b.position, 10));
      const pins = [];
      const usedIds = new Set();
      const totalPins = extPins.length;
      for (let i = 0; i < totalPins; i++) {
        const ep = extPins[i];
        const normName = ep.name.replace(/\[(\d+)\]/, ".$1");
        const diePad = padsByName.get(normName.toUpperCase()) || null;
        const isGpio = Boolean(diePad && (diePad.type === "GPIO" || /^P\d+\.\d+$/.test(normName)));
        const kind = isGpio ? "gpio" : classifyPinKind(normName);
        const { side, order } = computePinSideAndOrder(ep.position, i, totalPins, "QFN");
        let pinId = isGpio ? normName : `${normName.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${ep.position}`;
        if (usedIds.has(pinId)) pinId = `${pinId}_${ep.position}`;
        usedIds.add(pinId);
        const pinObj = {
          id: pinId,
          physical_pin: ep.position,
          gpio_name: normName,
          side,
          order,
          kind,
          functions: [],
        };
        if (diePad) {
          for (const fn of diePad.funcs) {
            addFnUnique(pinObj, {
              signal: fn.signal,
              peripheral_instance: fn.instance,
              peripheral_type: fn.ptype,
              category: fn.category,
            });
          }
        }
        if (isGpio && pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "SWD / JTAG 调试接口引脚";
        }
        pins.push(pinObj);
      }
      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      if (peripherals.length > 0) {
        devices.push({
          id: "cyble-416045-02",
          part_number: "CYBLE-416045-02",
          vendor: "Infineon (英飞凌)",
          series: "PSoC6",
          core: "Dual ARM Cortex-M4F + Cortex-M0+ (BLE 5.0 Module)",
          max_freq_mhz: 150,
          category: "module_core",
          package_name: "SMT43",
          package_type: "QFN",
          pin_count: totalPins,
          flash_kb: 1024,
          ram_kb: 288,
          voltage_min: 1.7,
          voltage_max: 3.6,
          internal_mcu: "CY8C6347BZI-BLD53",
          variants: [],
          coverage: {
            package: "full",
            pins: "full",
            conflict_rules: "full",
            clock_tree: "full",
          },
          data_source: "Infineon/device-db (ModusToolbox Module)",
          summary: "英飞凌 EZ-BLE PSoC 6 官方蓝牙 5.0 模组 (CYBLE-416045-02) · 43-SMT · 1MB Flash / 288KB SRAM",
          restrictions: ["官方 EZ-BLE 模组内置 32MHz/32.768kHz 晶振与板载天线，引脚直接映射内部 PSoC 63 BLE 芯片。"],
          peripherals,
          pins,
          clock_spec: makeStandardClockSpec({
            hsiMhz: 8,
            lsiKhz: 32.768,
            hseMinMhz: 4,
            hseMaxMhz: 35,
            hseDefaultMhz: 32,
            hsePins: [],
            lsePins: [],
            maxFreqMhz: 150,
            usbRequires48: false,
          }),
        });
      }
    }
  }

  return devices;
}
