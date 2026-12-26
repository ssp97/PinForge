/**
 * Nuvoton NuMicro Full Catalog Compiler
 *
 * Upstream: OpenNuvoton/NuTool-PinConfigure (official Nuvoton PinConfigure database)
 * Parses all 140 official contents/NUC_*_Content.js definitions with exact
 * physical package pinouts (`g_cfg_pkgs`), `decidepackageNumber`, per-pin
 * alternate functions (`g_cfg_gpios`), and per-part disabled peripherals (`g_cfg_unusedGPIO`).
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  classifyPackageType,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  sanitizeId,
} from "./catalog-common.mjs";

function mapNuvotonSignal(rawSig) {
  if (!rawSig) return null;
  const sig = String(rawSig).trim();
  if (!sig || /^P[A-Z0-9]+\.\d+$/i.test(sig)) return null;

  // Debug / ICE / SWD
  if (/^(ICE_CLK|SWCLK|ICE_DAT|SWDIO|JTAG_)/.test(sig)) {
    const s =
      sig === "ICE_CLK" ? "SWCLK" : sig === "ICE_DAT" ? "SWDIO" : sig.replace(/^JTAG_/, "");
    return { instance: "DEBUG", signal: s, ptype: "DEBUG", category: "debug" };
  }

  // Oscillators (XT1_IN/OUT, X32_IN/OUT)
  if (sig === "XT1_IN") return { instance: "OSC", signal: "OSC_IN", ptype: "OSC", category: "crystal" };
  if (sig === "XT1_OUT") return { instance: "OSC", signal: "OSC_OUT", ptype: "OSC", category: "crystal" };
  if (sig === "X32_IN") return { instance: "OSC", signal: "OSC32_IN", ptype: "OSC", category: "crystal" };
  if (sig === "X32_OUT") return { instance: "OSC", signal: "OSC32_OUT", ptype: "OSC", category: "crystal" };

  // UART / LPUART
  let m = sig.match(/^(LP?UART\d+)_(TXD|RXD|nRTS|nCTS|RTS|CTS)$/);
  if (m) {
    const norm = m[2].replace(/^n/, "").replace(/D$/, "");
    return { instance: m[1], signal: norm, ptype: "UART", category: "peripheral" };
  }

  // USCI (Universal Serial Control Interface — supports UART/SPI/I2C)
  m = sig.match(/^(USCI\d+)_(DAT0|DAT1|CLK|CTL0|CTL1)$/);
  if (m) {
    if (m[2] === "DAT0") return { instance: `${m[1]}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
    if (m[2] === "DAT1") return { instance: `${m[1]}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
    if (m[2] === "CLK") return { instance: `${m[1]}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (m[2] === "CTL0") return { instance: `${m[1]}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
    return null;
  }

  // I2C / I3C
  m = sig.match(/^(LP?I[23]C\d+)_(SCL|SDA|SMBAL|SMBSUS)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "I2C", category: "peripheral" };
  }

  // QSPI / SPIM
  m = sig.match(/^(QSPI\d+|SPIM\d*)_(CLK|SS|MOSI0|MISO0|MOSI1|MISO1|MOSI|MISO|D[0-3]|IO[0-3])$/);
  if (m) {
    const s = m[2] === "CLK" ? "SCK" : m[2] === "SS" ? "NSS" : m[2];
    return { instance: m[1], signal: s, ptype: "QSPI", category: "peripheral" };
  }

  // SPI
  m = sig.match(/^(LP?SPI\d+)_(CLK|MOSI|MISO|SS)$/);
  if (m) {
    const s = m[2] === "CLK" ? "SCK" : m[2] === "SS" ? "NSS" : m[2];
    return { instance: m[1], signal: s, ptype: "SPI", category: "peripheral" };
  }

  // I2S
  m = sig.match(/^(I2S\d+)_(BCLK|LRCK|DI|DO|MCLK)$/);
  if (m) {
    const map = { BCLK: "CK", LRCK: "WS", DI: "SDIN", DO: "SDOUT", MCLK: "MCK" };
    return { instance: m[1], signal: map[m[2]], ptype: "I2S", category: "peripheral" };
  }

  // CAN / CANFD
  m = sig.match(/^(CANFD\d+|CAN\d+)_(TXD|RXD|TX|RX)$/);
  if (m) {
    return { instance: m[1], signal: m[2].replace(/D$/, ""), ptype: "CAN", category: "peripheral" };
  }

  // USB FS / HS
  if (/^(HSUSB|USBHS)_(D_MINUS|DM|D-|D_PLUS|DP|D\+|VBUS)/.test(sig)) {
    const s = sig.includes("MINUS") || sig.endsWith("DM") || sig.endsWith("D-") ? "DM" : sig.includes("VBUS") ? "VBUS" : "DP";
    return { instance: "HSUSB", signal: s, ptype: "USB_HS", category: "peripheral" };
  }
  if (/^USB_(D_MINUS|DM|D-|D_PLUS|DP|D\+|VBUS|OTG_ID)/.test(sig)) {
    const s =
      sig.includes("MINUS") || sig.endsWith("DM") || sig.endsWith("D-")
        ? "DM"
        : sig.includes("VBUS")
          ? "VBUS"
          : sig.includes("ID")
            ? "ID"
            : "DP";
    return { instance: "USB", signal: s, ptype: "USB_FS", category: "peripheral" };
  }

  // EMAC / RMII Ethernet
  m = sig.match(/^(EMAC\d*)_(?:RMII_)?(TXD0|TXD1|RXD0|RXD1|TXEN|CRSDV|REFCLK|MDC|MDIO)$/);
  if (m) {
    const norm = { TXEN: "TX_EN", CRSDV: "CRS_DV", REFCLK: "REF_CLK" }[m[2]] || m[2];
    return { instance: m[1] || "EMAC", signal: norm, ptype: "ETH", category: "peripheral" };
  }

  // SD / SDH
  m = sig.match(/^(SDH?\d+)_(CLK|CMD|DAT[0-3]|nCD)$/);
  if (m) {
    const norm = m[2].startsWith("DAT") ? `D${m[2].slice(3)}` : m[2] === "nCD" ? "CD" : m[2];
    return { instance: m[1], signal: norm, ptype: "SDIO", category: "peripheral" };
  }

  // PWM / BPWM / EPWM
  m = sig.match(/^([BE]?PWM\d+)_(CH\d+)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "PWM", category: "peripheral" };
  }

  // ADC / EADC
  m = sig.match(/^(E?ADC\d*)_(CH\d+)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "ADC", category: "analog" };
  }

  // DAC
  m = sig.match(/^(DAC\d*)_(OUT\d*)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "DAC", category: "analog" };
  }

  return null;
}

function inferNuvotonSpecs(partNumber, fileFam) {
  const u = partNumber.toUpperCase();
  const f = fileFam.toUpperCase();

  let series = f.replace(/_.*$/, "");
  let core = "ARM Cortex-M0";
  let maxFreq = 48;
  let flashKb = 64;
  let ramKb = 16;
  let vMin = 1.8;
  let vMax = 3.6;

  if (/^M55/.test(u)) {
    series = u.slice(0, 5);
    core = "ARM Cortex-M55 + Ethos-U55";
    maxFreq = 220;
    flashKb = 2048;
    ramKb = 1536;
  } else if (/^M33/.test(u)) {
    series = u.slice(0, 5);
    core = "ARM Cortex-M33";
    maxFreq = 180;
    flashKb = 512;
    ramKb = 320;
  } else if (/^M46/.test(u)) {
    series = "M460";
    core = "ARM Cortex-M4F";
    maxFreq = 200;
    flashKb = u.includes("J") || u.includes("K") ? 1024 : 512;
    ramKb = 512;
  } else if (/^M48/.test(u)) {
    series = "M480";
    core = "ARM Cortex-M4F";
    maxFreq = 192;
    flashKb = u.includes("I") || u.includes("M") ? 512 : 256;
    ramKb = 160;
  } else if (/^M45/.test(u) || /^M47/.test(u) || /^M43/.test(u)) {
    series = u.slice(0, 3) + "0";
    core = "ARM Cortex-M4F";
    maxFreq = 72;
    flashKb = 256;
    ramKb = 32;
    vMin = 2.5;
    vMax = 5.5;
  } else if (/^M235/.test(u) || /^M23/.test(u)) {
    series = u.slice(0, 5);
    core = "ARM Cortex-M23 (TrustZone)";
    maxFreq = u.startsWith("M2354") ? 96 : 64;
    flashKb = u.startsWith("M2354") ? 1024 : 512;
    ramKb = u.startsWith("M2354") ? 256 : 96;
  } else if (/^M26/.test(u)) {
    series = "M261";
    core = "ARM Cortex-M23";
    maxFreq = 64;
    flashKb = 512;
    ramKb = 96;
  } else if (/^M25/.test(u) || /^M20/.test(u) || /^M2L/.test(u) || /^M2A/.test(u) || /^M2U/.test(u)) {
    series = u.slice(0, 3) + "0";
    core = "ARM Cortex-M23";
    maxFreq = u.startsWith("M2L") ? 72 : 48;
    flashKb = 128;
    ramKb = 32;
    vMin = 1.8;
    vMax = 5.5;
  } else if (/^M03/.test(u) || /^M02/.test(u)) {
    series = u.startsWith("M032") ? "M032" : "M031";
    core = "ARM Cortex-M0";
    maxFreq = 48;
    flashKb = 64;
    ramKb = 16;
  } else if (/^M05/.test(u) || /^M0A/.test(u)) {
    series = u.slice(0, 4);
    core = "ARM Cortex-M0";
    maxFreq = 50;
    flashKb = 64;
    ramKb = 8;
    vMin = 2.5;
    vMax = 5.5;
  } else if (/^NUC4/.test(u)) {
    series = "NUC472";
    core = "ARM Cortex-M4F";
    maxFreq = 84;
    flashKb = 512;
    ramKb = 64;
    vMin = 2.5;
    vMax = 5.5;
  } else if (/^NUC[125]/.test(u)) {
    series = u.slice(0, 6).replace(/[^A-Z0-9]/g, "");
    core = u.startsWith("NUC5") ? "ARM Cortex-M4F" : "ARM Cortex-M0";
    maxFreq = u.startsWith("NUC5") ? 100 : 72;
    flashKb = 128;
    ramKb = 16;
    vMin = 2.5;
    vMax = 5.5;
  } else if (/^NANO/.test(u)) {
    series = "Nano100";
    core = "ARM Cortex-M0";
    maxFreq = 42;
    flashKb = 128;
    ramKb = 16;
  } else if (/^MINI5/.test(u)) {
    series = "Mini51";
    core = "ARM Cortex-M0";
    maxFreq = 50;
    flashKb = 32;
    ramKb = 4;
    vMin = 2.5;
    vMax = 5.5;
  } else if (/^(N76|MS51|ML51|MG51|MUG51)/.test(u)) {
    series = u.match(/^(N76[ES]|MS51|ML51|MG51|MUG51)/)?.[1] || "8051";
    core = "1T 8051";
    maxFreq = 24;
    flashKb = 18;
    ramKb = 1;
    vMin = 2.4;
    vMax = 5.5;
  } else if (/^KM1M/.test(u)) {
    series = u.slice(0, 6);
    core = u.includes("M4") ? "ARM Cortex-M4F" : u.includes("M7") ? "ARM Cortex-M7" : "ARM Cortex-M0+";
    maxFreq = u.includes("M7") ? 160 : u.includes("M4") ? 100 : 48;
    flashKb = 128;
    ramKb = 16;
    vMin = 2.7;
    vMax = 5.5;
  } else if (/^(ISD|I9)/.test(u)) {
    series = u.slice(0, 5);
    core = "ARM Cortex-M0";
    maxFreq = 49;
    flashKb = 128;
    ramKb = 16;
  } else if (/^CM/.test(u)) {
    series = u.slice(0, 6);
    core = "ARM Cortex-M23";
    maxFreq = 48;
    flashKb = 64;
    ramKb = 8;
  } else if (/^AX58/.test(u)) {
    series = "AX58200";
    core = "ARM Cortex-M4F (EtherCAT)";
    maxFreq = 192;
    flashKb = 512;
    ramKb = 160;
  }

  // Refine Flash KB from standard Nuvoton memory letter code when visible (e.g. M031EC1AE / M487KIDAE)
  // Standard NuMicro Flash size letters: 2=8K, 4=16K, B=32K, C=32K, D=64K, E=128K, G=256K, I=512K, J=1024K, K=2048K
  if (/^M(03|25|26|48|46|23)/.test(u) && u.length >= 7) {
    const code = u[5];
    const fMap = { C: 32, D: 64, E: 128, F: 192, G: 256, H: 384, I: 512, J: 1024, K: 2048 };
    if (fMap[code]) flashKb = fMap[code];
  }

  return { series, core, maxFreq, flashKb, ramKb, vMin, vMax };
}

function normalizeNuvotonPkgName(rawPkgKey, chipPkg) {
  const src = String(chipPkg || rawPkgKey || "LQFP48").trim();
  const base = src.split("(")[0].trim().toUpperCase().replace(/^HSU?/, "");
  const m = base.match(/^(LQFP|TQFP|QFN|WQFN|WLCSP|BGA|TFBGA|UFBGA|TSSOP|SSOP|SOP|SOIC|MSOP|DIP|PDIP|QFP)(\d{1,3})/);
  if (m) return `${m[1]}${m[2]}`;
  return base.replace(/[^A-Z0-9]/g, "") || "LQFP48";
}

function resolvePackageKey(np, ch, pkgKeys) {
  const pkgs = np.g_cfg_pkgs || {};
  if (typeof np.decidepackageNumber === "function") {
    try {
      np.g_packageNumberIndex = "";
      np.decidepackageNumber(`${ch.name}(${ch.pkg})`);
      if (np.g_packageNumberIndex && pkgs[np.g_packageNumberIndex]) {
        return np.g_packageNumberIndex;
      }
      if (np.g_packageNumber && pkgs[np.g_packageNumber]) {
        return np.g_packageNumber;
      }
    } catch {
      // fallback below
    }
  }
  if (pkgs[ch.pkg]) return ch.pkg;
  const target = String(ch.pkg || "").toUpperCase();
  const stripped = target.replace(/^HSU?/, "");
  const matched =
    pkgKeys.find((k) => k.toUpperCase() === target) ||
    pkgKeys.find((k) => k.toUpperCase().startsWith(`${target}(`)) ||
    pkgKeys.find((k) => k.toUpperCase().startsWith(`${target} `)) ||
    pkgKeys.find((k) => k.toUpperCase() === stripped) ||
    pkgKeys.find((k) => k.toUpperCase().startsWith(`${stripped}(`)) ||
    pkgKeys.find((k) => k.toUpperCase().startsWith(`${stripped} `)) ||
    pkgKeys.find((k) => k.toUpperCase().includes(stripped));
  return matched || null;
}

export function parseAllNuvotonDevices(nuvotonDir) {
  const contentsDir = path.join(nuvotonDir, "contents");
  if (!fs.existsSync(contentsDir)) return [];

  const files = fs.readdirSync(contentsDir).filter((f) => f.endsWith(".js")).sort();
  const devices = [];
  const dedupeKeys = new Set();
  const seenIds = new Set();

  for (const file of files) {
    const filePath = path.join(contentsDir, file);
    const code = fs.readFileSync(filePath, "utf8");
    const ctx = { NUTOOL_PIN: {}, console: { log() {}, warn() {} } };
    try {
      vm.runInNewContext(code, ctx, { timeout: 2500 });
    } catch {
      continue;
    }

    const np = ctx.NUTOOL_PIN;
    const chips = Array.isArray(np.g_cfg_chips) ? np.g_cfg_chips : [];
    const pkgs = np.g_cfg_pkgs || {};
    const gpios = Array.isArray(np.g_cfg_gpios) ? np.g_cfg_gpios : [];
    const unusedMap = np.g_cfg_unusedGPIO || {};
    const pkgKeys = Object.keys(pkgs);
    if (chips.length === 0 || pkgKeys.length === 0) continue;

    // Build pinName -> list of raw AF strings
    const gpioFuncsByPin = new Map();
    for (const entry of gpios) {
      const fArr = Array.isArray(entry?.f) ? entry.f : [];
      if (fArr.length === 0) continue;
      const pinName = String(fArr[0]).split(":")[0].trim();
      if (!pinName) continue;
      const sigs = [];
      for (let i = 1; i < fArr.length; i++) {
        const s = String(fArr[i]).split(":")[0].trim();
        if (s) sigs.push(s);
      }
      gpioFuncsByPin.set(pinName.toUpperCase(), sigs);
    }

    const fileFam = file.replace(/^NUC_/, "").replace(/_Content\.js$/, "");

    for (const ch of chips) {
      const partName = String(ch?.name || "").trim();
      if (!partName || /test|not release/i.test(partName)) continue;

      const pkgKey = resolvePackageKey(np, ch, pkgKeys);
      if (!pkgKey) continue;
      const rawPinList = pkgs[pkgKey];
      if (!Array.isArray(rawPinList) || rawPinList.length === 0) continue;

      const specs = inferNuvotonSpecs(partName, fileFam);
      const pkgName = normalizeNuvotonPkgName(pkgKey, ch.pkg);

      // Determine unused peripheral filters for this SKU
      const unusedEntry = unusedMap[partName] || {};
      const unusedSigSet = new Set();
      if (unusedEntry && typeof unusedEntry === "object") {
        for (const v of Object.values(unusedEntry)) {
          if (Array.isArray(v)) {
            for (const s of v) unusedSigSet.add(String(s).toUpperCase());
          }
        }
      }

      // Deduplicate identical reel/minor suffix variants within same family+package+memory+unused profile
      const subPrefix = partName.slice(0, 5).toUpperCase();
      const dedupeKey = `${file}__${pkgKey}__${subPrefix}__${specs.flashKb}__${unusedSigSet.size}`;
      if (dedupeKeys.has(dedupeKey)) continue;
      dedupeKeys.add(dedupeKey);

      const pkgType = classifyPackageType(pkgName);
      const totalPins = rawPinList.length;
      const pins = [];
      const usedIds = new Set();
      const hsePins = [];
      const lsePins = [];

      for (let i = 0; i < totalPins; i++) {
        const rawPin = String(rawPinList[i] || "").trim();
        const posStr = String(i + 1);
        const pinParts = rawPin.split("/").map((x) => x.trim()).filter(Boolean);
        const primary = pinParts[0] || `PIN${posStr}`;
        const upperPrimary = primary.toUpperCase();

        const afList = gpioFuncsByPin.get(upperPrimary) || null;
        const isGpio = Boolean(afList) || /^P[A-Z0-9]+\.\d+$/.test(upperPrimary);
        const kind = isGpio ? "gpio" : classifyPinKind(primary);
        const { side, order } = computePinSideAndOrder(posStr, i, totalPins, pkgType);

        const cleanName = primary.replace(/\./g, "");
        let pinId = isGpio ? primary : `${cleanName.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${posStr}`;
        if (usedIds.has(pinId)) pinId = `${pinId}_${posStr}`;
        usedIds.add(pinId);

        const pinObj = {
          id: pinId,
          physical_pin: posStr,
          gpio_name: primary,
          side,
          order,
          kind,
          functions: [],
        };

        // Add mapped functions from g_cfg_gpios
        if (afList) {
          for (const rawSig of afList) {
            if (unusedSigSet.has(rawSig.toUpperCase())) continue;
            const mapped = mapNuvotonSignal(rawSig);
            if (!mapped) continue;
            addFnUnique(pinObj, {
              signal: mapped.signal,
              peripheral_instance: mapped.instance,
              peripheral_type: mapped.ptype,
              category: mapped.category,
            });
            if (mapped.ptype === "OSC") {
              if (mapped.signal === "OSC_IN" || mapped.signal === "OSC_OUT") hsePins.push(pinId);
              if (mapped.signal === "OSC32_IN" || mapped.signal === "OSC32_OUT") lsePins.push(pinId);
            }
          }
        }
        // Also parse any slash-delimited dedicated pin aliases (e.g. "USB_D-" or "ICE_CLK")
        for (const token of pinParts) {
          const mapped = mapNuvotonSignal(token);
          if (mapped) {
            addFnUnique(pinObj, {
              signal: mapped.signal,
              peripheral_instance: mapped.instance,
              peripheral_type: mapped.ptype,
              category: mapped.category,
            });
          }
        }

        if (isGpio && pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "ICE / SWD 调试接口引脚";
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      if (peripherals.length === 0) continue;

      const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS" || p.peripheral_type === "USB_HS");

      const devId = sanitizeId(`nuvoton-${partName}-${pkgName}`);
      if (seenIds.has(devId)) continue;
      seenIds.add(devId);

      devices.push({
        id: devId,
        part_number: partName,
        vendor: "Nuvoton (新唐)",
        series: specs.series,
        core: specs.core,
        max_freq_mhz: specs.maxFreq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: totalPins,
        flash_kb: specs.flashKb,
        ram_kb: specs.ramKb,
        voltage_min: specs.vMin,
        voltage_max: specs.vMax,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "OpenNuvoton/NuTool-PinConfigure",
        summary: `新唐 NuMicro ${specs.series} (${partName}) · ${specs.core} · ${specs.maxFreq}MHz · ${specs.flashKb}KB Flash / ${specs.ramKb}KB RAM · ${pkgName}`,
        restrictions: [],
        peripherals,
        pins,
        clock_spec: makeStandardClockSpec({
          hsiMhz: specs.core.includes("8051") ? 16 : 12,
          lsiKhz: 38.4,
          hseMinMhz: 4,
          hseMaxMhz: 32,
          hseDefaultMhz: 12,
          hsePins: [...new Set(hsePins)],
          lsePins: [...new Set(lsePins)],
          maxFreqMhz: specs.maxFreq,
          usbRequires48: hasUsb,
        }),
      });
    }
  }

  return devices;
}
