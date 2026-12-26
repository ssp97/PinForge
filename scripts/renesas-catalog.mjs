/**
 * Renesas RA Full Series Catalog Compiler (RA0 / RA2 / RA4 / RA6 / RA8)
 *
 * Upstream: Ac6Embedded/pinmapping-renesas (repackaged official renesas/fsp packs)
 * Parses every .mcu/.pinmapping/*.xml inside each FSP pack for exact physical package pinouts
 * and full peripheral multiplexing (capabilitylist).
 */

import fs from "node:fs";
import path from "node:path";
import {
  readZipEntries,
  classifyPackageType,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  parseXmlAttrs,
  sanitizeId,
} from "./catalog-common.mjs";

const RA_FAMILY_SPECS = {
  ra0: { core: "ARM Cortex-M23", freq: 32, flash: 64, ram: 12 },
  ra2a1: { core: "ARM Cortex-M23", freq: 48, flash: 256, ram: 32 },
  ra2a2: { core: "ARM Cortex-M23", freq: 48, flash: 512, ram: 48 },
  ra2e1: { core: "ARM Cortex-M23", freq: 48, flash: 128, ram: 16 },
  ra2e2: { core: "ARM Cortex-M23", freq: 48, flash: 64, ram: 8 },
  ra2e3: { core: "ARM Cortex-M23", freq: 48, flash: 64, ram: 16 },
  ra2l1: { core: "ARM Cortex-M23", freq: 48, flash: 256, ram: 32 },
  ra2l2: { core: "ARM Cortex-M23", freq: 48, flash: 128, ram: 16 },
  ra4c1: { core: "ARM Cortex-M33", freq: 80, flash: 512, ram: 96 },
  ra4e1: { core: "ARM Cortex-M33", freq: 100, flash: 512, ram: 128 },
  ra4e2: { core: "ARM Cortex-M33", freq: 100, flash: 128, ram: 40 },
  ra4l1: { core: "ARM Cortex-M33", freq: 80, flash: 512, ram: 64 },
  ra4m1: { core: "ARM Cortex-M4F", freq: 48, flash: 256, ram: 32 },
  ra4m2: { core: "ARM Cortex-M33", freq: 100, flash: 512, ram: 128 },
  ra4m3: { core: "ARM Cortex-M33", freq: 100, flash: 1024, ram: 128 },
  ra4t1: { core: "ARM Cortex-M33", freq: 100, flash: 256, ram: 40 },
  ra4w1: { core: "ARM Cortex-M4F (BLE 5.0)", freq: 48, flash: 512, ram: 96 },
  ra6e1: { core: "ARM Cortex-M33", freq: 200, flash: 1024, ram: 256 },
  ra6e2: { core: "ARM Cortex-M33", freq: 200, flash: 256, ram: 40 },
  ra6m1: { core: "ARM Cortex-M4F", freq: 120, flash: 512, ram: 256 },
  ra6m2: { core: "ARM Cortex-M4F", freq: 120, flash: 1024, ram: 384 },
  ra6m3: { core: "ARM Cortex-M4F", freq: 120, flash: 2048, ram: 640 },
  ra6m4: { core: "ARM Cortex-M33", freq: 200, flash: 1024, ram: 256 },
  ra6m5: { core: "ARM Cortex-M33", freq: 200, flash: 2048, ram: 512 },
  ra6t1: { core: "ARM Cortex-M4F", freq: 120, flash: 512, ram: 64 },
  ra6t2: { core: "ARM Cortex-M33", freq: 240, flash: 512, ram: 64 },
  ra6t3: { core: "ARM Cortex-M33", freq: 200, flash: 256, ram: 40 },
  ra8d1: { core: "ARM Cortex-M85", freq: 480, flash: 2048, ram: 1024 },
  ra8d2: { core: "ARM Cortex-M85 + M33", freq: 1000, flash: 1024, ram: 2048 },
  ra8e1: { core: "ARM Cortex-M85", freq: 360, flash: 1024, ram: 544 },
  ra8e2: { core: "ARM Cortex-M85", freq: 480, flash: 1024, ram: 672 },
  ra8m1: { core: "ARM Cortex-M85", freq: 480, flash: 2048, ram: 1024 },
  ra8m2: { core: "ARM Cortex-M85 + M33", freq: 1000, flash: 1024, ram: 2048 },
  ra8p1: { core: "ARM Cortex-M85 + Ethos-U55", freq: 1000, flash: 1024, ram: 2048 },
  ra8t1: { core: "ARM Cortex-M85", freq: 480, flash: 2048, ram: 1024 },
  ra8t2: { core: "ARM Cortex-M85", freq: 1000, flash: 1024, ram: 1024 },
};

function getRaSpec(mcuKey) {
  const k = mcuKey.toLowerCase();
  if (RA_FAMILY_SPECS[k]) return RA_FAMILY_SPECS[k];
  if (k.startsWith("ra0")) return RA_FAMILY_SPECS.ra0;
  if (k.startsWith("ra2")) return { core: "ARM Cortex-M23", freq: 48, flash: 128, ram: 16 };
  if (k.startsWith("ra4")) return { core: "ARM Cortex-M33", freq: 100, flash: 512, ram: 128 };
  if (k.startsWith("ra6")) return { core: "ARM Cortex-M33", freq: 200, flash: 1024, ram: 256 };
  if (k.startsWith("ra8")) return { core: "ARM Cortex-M85", freq: 480, flash: 2048, ram: 1024 };
  return { core: "ARM Cortex-M33", freq: 100, flash: 256, ram: 64 };
}

function mapRenesasCapability(rawInst, rawSig) {
  const inst = rawInst.trim().toUpperCase().replace(/\s+/g, "_");
  const sig = rawSig.trim().toUpperCase();
  if (!inst || !sig) return null;

  // UART / SCI (Renesas SCI supports UART TXD/RXD, I2C SCL/SDA, SPI SCK)
  if (/^(SCI|SAU_UART|UARTA?)(\d+)$/.test(inst)) {
    const cleanInst = inst.replace(/^SAU_/, "");
    if (/^TXD\d*(_MOSI\d*)?$/.test(sig) || sig.startsWith("TXD")) {
      return { instance: cleanInst, signal: "TX", ptype: "UART", category: "peripheral" };
    }
    if (/^RXD\d*(_MISO\d*)?$/.test(sig) || sig.startsWith("RXD")) {
      return { instance: cleanInst, signal: "RX", ptype: "UART", category: "peripheral" };
    }
    if (/^CTS/.test(sig)) return { instance: cleanInst, signal: "CTS", ptype: "UART", category: "peripheral" };
    if (/^RTS/.test(sig)) return { instance: cleanInst, signal: "RTS", ptype: "UART", category: "peripheral" };
    if (/^SCK\d*$/.test(sig)) return { instance: cleanInst, signal: "CK", ptype: "UART", category: "peripheral" };
    if (/^SCL\d*$/.test(sig)) return { instance: `${cleanInst}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral" };
    if (/^SDA\d*$/.test(sig)) return { instance: `${cleanInst}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    return null;
  }

  // Dedicated I2C / I3C
  if (/^(IIC|IICA|I3C|SAU_I2C)(\d*)$/.test(inst)) {
    const cleanInst = inst.replace(/^SAU_/, "") || "IIC0";
    if (sig.startsWith("SCL") || sig.startsWith("SCLA")) return { instance: cleanInst, signal: "SCL", ptype: "I2C", category: "peripheral" };
    if (sig.startsWith("SDA") || sig.startsWith("SDAA")) return { instance: cleanInst, signal: "SDA", ptype: "I2C", category: "peripheral" };
    return null;
  }

  // Dedicated SPI
  if (/^(SPI|SAU_SPI)(\d*)$/.test(inst)) {
    const cleanInst = inst.replace(/^SAU_/, "") || "SPI0";
    if (sig.includes("RSPCK") || sig.startsWith("SCK")) return { instance: cleanInst, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (sig.includes("MOSI") || sig.startsWith("SO")) return { instance: cleanInst, signal: "MOSI", ptype: "SPI", category: "peripheral" };
    if (sig.includes("MISO") || sig.startsWith("SI")) return { instance: cleanInst, signal: "MISO", ptype: "SPI", category: "peripheral" };
    if (sig.includes("SSL") || sig.startsWith("SS")) return { instance: cleanInst, signal: "NSS", ptype: "SPI", category: "peripheral" };
    return null;
  }

  // CAN / CANFD
  if (/^CAN(FD)?(\d*)$/.test(inst)) {
    if (sig.includes("CTX") || sig.includes("TX")) return { instance: inst, signal: "TX", ptype: "CAN", category: "peripheral" };
    if (sig.includes("CRX") || sig.includes("RX")) return { instance: inst, signal: "RX", ptype: "CAN", category: "peripheral" };
    return null;
  }

  // USB HS / FS
  if (inst.includes("USB_HS") || inst === "USBHS") {
    if (sig.includes("DM")) return { instance: "USBHS", signal: "DM", ptype: "USB_HS", category: "peripheral" };
    if (sig.includes("DP")) return { instance: "USBHS", signal: "DP", ptype: "USB_HS", category: "peripheral" };
    return null;
  }
  if (inst.includes("USB_FS") || inst === "USBFS" || inst === "USB") {
    if (sig.includes("DM")) return { instance: "USBFS", signal: "DM", ptype: "USB_FS", category: "peripheral" };
    if (sig.includes("DP")) return { instance: "USBFS", signal: "DP", ptype: "USB_FS", category: "peripheral" };
    if (sig.includes("VBUS")) return { instance: "USBFS", signal: "VBUS", ptype: "USB_FS", category: "peripheral" };
    return null;
  }

  // Ethernet RMII
  if (inst.includes("ETHER") && inst.includes("RMII")) {
    const clean = sig.replace(/^(RMII\d?_|ET\d?_)/, "");
    const map = {
      TXD0: "TXD0",
      TXD1: "TXD1",
      RXD0: "RXD0",
      RXD1: "RXD1",
      TXD_EN: "TX_EN",
      CRS_DV: "CRS_DV",
      REF50CK: "REF_CLK",
      REF50CK0: "REF_CLK",
      MDC: "MDC",
      MDIO: "MDIO",
    };
    if (map[clean]) return { instance: "ETH0", signal: map[clean], ptype: "ETH", category: "peripheral" };
    return null;
  }

  // SDHI (SDIO)
  if (/^SDHI(\d*)$/.test(inst)) {
    const m = sig.match(/(CLK|CMD|DAT([0-3]))$/);
    if (m) return { instance: inst, signal: m[2] != null ? `D${m[2]}` : m[1], ptype: "SDIO", category: "peripheral" };
    return null;
  }

  // GPT / PWM
  if (/^GPT(\d+)$/.test(inst)) {
    const m = sig.match(/GTIOC\d+([AB])/);
    if (m) return { instance: inst, signal: m[1] === "A" ? "CH1" : "CH2", ptype: "PWM", category: "peripheral" };
    return null;
  }

  // ADC / DAC
  if (/^ADC(\d*)$/.test(inst) && /^AN\d+/.test(sig)) {
    return { instance: inst === "ADC" ? "ADC0" : inst, signal: sig, ptype: "ADC", category: "analog" };
  }
  if (/^DAC(\d*)$/.test(inst) && /^DA\d+/.test(sig)) {
    return { instance: inst === "DAC" ? "DAC0" : inst, signal: sig, ptype: "DAC", category: "analog" };
  }

  // I2S / SSI
  if (/^SSIE?(\d*)$/.test(inst)) {
    if (sig.includes("BCK")) return { instance: inst, signal: "CK", ptype: "I2S", category: "peripheral" };
    if (sig.includes("LRCK") || sig.includes("WS")) return { instance: inst, signal: "WS", ptype: "I2S", category: "peripheral" };
    if (sig.includes("TXD")) return { instance: inst, signal: "SDOUT", ptype: "I2S", category: "peripheral" };
    if (sig.includes("RXD")) return { instance: inst, signal: "SDIN", ptype: "I2S", category: "peripheral" };
    return null;
  }

  // QSPI / OSPI
  if (/^(QSPI|OSPI)(\d*)$/.test(inst)) {
    return { instance: inst, signal: sig, ptype: "QSPI", category: "peripheral" };
  }

  // LCD / GLCD
  if (inst === "GLCD" || inst === "SLCDC") {
    if (sig.includes("CLK") || sig.includes("TCON") || sig.includes("DATA0") || sig.includes("COM0") || sig.includes("SEG0")) {
      return { instance: inst, signal: sig, ptype: "LCD", category: "peripheral" };
    }
    return null;
  }

  // DEBUG / JTAG / SWD
  if (inst.includes("DEBUG") || inst.includes("JTAG") || inst.includes("SWD")) {
    if (["SWCLK", "SWDIO", "TCK", "TMS", "TDI", "TDO", "SWO"].includes(sig)) {
      return { instance: "DEBUG", signal: sig, ptype: "DEBUG", category: "debug" };
    }
    return null;
  }

  // CGC (Clock oscillators)
  if (inst === "CGC" && ["EXTAL", "XTAL", "XCIN", "XCOUT", "CLKOUT"].includes(sig)) {
    return { instance: "CGC", signal: sig, ptype: "OSC", category: "crystal" };
  }

  return null;
}

export function parseAllRenesasRaDevices(renesasExtractDir) {
  const packsDir = path.join(renesasExtractDir, "packs");
  if (!fs.existsSync(packsDir)) return [];

  const packFiles = fs.readdirSync(packsDir).filter((f) => f.endsWith(".pack")).sort();
  const devices = [];
  const seenIds = new Set();

  for (const packFile of packFiles) {
    // Filename e.g. Renesas.RA_mcu_ra4m1.6.7.0.pack
    const famM = packFile.match(/RA_mcu_([a-z0-9]+)\./i);
    const mcuKey = famM ? famM[1].toLowerCase() : "ra";
    const series = mcuKey.slice(0, 3).toUpperCase(); // RA0, RA2, RA4, RA6, RA8
    const spec = getRaSpec(mcuKey);

    let entries;
    try {
      entries = readZipEntries(path.join(packsDir, packFile));
    } catch {
      continue;
    }

    const pmEntries = entries.filter(
      (e) => e.name.includes(".pinmapping/") && e.name.endsWith(".xml") && !path.basename(e.name).startsWith("plugin")
    );
    for (const pmEntry of pmEntries) {
      const xml = pmEntry.readText();
      const devM = xml.match(/<device\s+([^>]+)>/);
      const pkgM = xml.match(/<package\s+([^>]+)>/);
      if (!devM || !pkgM) continue;
      const devAttrs = parseXmlAttrs(devM[1]);
      const pkgAttrs = parseXmlAttrs(pkgM[1]);

      const rawName = (devAttrs.name || path.basename(pmEntry.name, ".xml")).trim();
      // Normalize package name e.g. "48LQFP" -> "LQFP48", "100LGA" -> "LGA100", "176BGA" -> "BGA176"
      const rawPkg = (pkgAttrs.name || "LQFP64").trim();
      const pkgNormM = rawPkg.match(/^(\d+)([A-Za-z]+)$/);
      const pkgName = pkgNormM ? `${pkgNormM[2].toUpperCase()}${pkgNormM[1]}` : rawPkg.toUpperCase();
      const pkgType = classifyPackageType(pkgName);

      const id = sanitizeId(rawName);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      // 1. Parse pinLayout
      const layoutM = xml.match(/<pinLayout[^>]*>([\s\S]*?)<\/pinLayout>/);
      if (!layoutM) continue;
      const layoutPins = [];
      for (const pm of layoutM[1].matchAll(/<pin\s+([^>]+?)\/>/g)) {
        const pa = parseXmlAttrs(pm[1]);
        if (pa.name && pa.ref) layoutPins.push({ pos: pa.name, ref: pa.ref.toLowerCase() });
      }
      if (layoutPins.length === 0) continue;

      // 2. Parse port capabilities map: refId (e.g. "p000") -> { name: "P000", caps: string[] }
      const capsByRef = new Map();
      const capRe = /<property[^>]*id="([a-z0-9_]+)\.capabilitylist"[^>]*value="([^"]*)"/gi;
      for (const cm of xml.matchAll(capRe)) {
        const refId = cm[1].toLowerCase();
        const val = cm[2]
          .replace(/&#xA;|&#10;/gi, "\n")
          .replace(/&amp;/g, "&");
        const lines = val.split("\n").map((l) => l.trim()).filter(Boolean);
        capsByRef.set(refId, lines);
      }

      // Sort pins cleanly (numeric ascending or alphanumeric BGA)
      layoutPins.sort((a, b) => {
        if (/^\d+$/.test(a.pos) && /^\d+$/.test(b.pos)) return parseInt(a.pos, 10) - parseInt(b.pos, 10);
        return a.pos.localeCompare(b.pos, undefined, { numeric: true });
      });

      const pins = [];
      const usedIds = new Set();
      const hsePins = [];
      const lsePins = [];
      const totalPins = layoutPins.length;

      for (let i = 0; i < layoutPins.length; i++) {
        const lp = layoutPins[i];
        const refUpper = lp.ref.toUpperCase();
        const isPort = /^P[0-9A-F]\d{2}$/.test(refUpper);
        const kind = isPort ? "gpio" : classifyPinKind(refUpper);
        const { side, order } = computePinSideAndOrder(lp.pos, i, totalPins, pkgType);

        let pinId = isPort ? refUpper : `${refUpper}_${lp.pos}`;
        if (usedIds.has(pinId)) pinId = `${refUpper}_${lp.pos}`;
        usedIds.add(pinId);

        const pinObj = {
          id: pinId,
          physical_pin: lp.pos,
          gpio_name: refUpper,
          side,
          order,
          kind,
          functions: [],
        };

        const capLines = capsByRef.get(lp.ref) || [];
        for (const line of capLines) {
          const colon = line.indexOf(":");
          if (colon < 0) continue;
          const rInst = line.slice(0, colon).trim();
          const rSig = line.slice(colon + 1).trim();
          const mapped = mapRenesasCapability(rInst, rSig);
          if (mapped) {
            addFnUnique(pinObj, {
              signal: mapped.signal,
              peripheral_instance: mapped.instance,
              peripheral_type: mapped.ptype,
              category: mapped.category,
            });
            if (mapped.ptype === "OSC") {
              if (mapped.signal === "EXTAL" || mapped.signal === "XTAL") hsePins.push(pinId);
              if (mapped.signal === "XCIN" || mapped.signal === "XCOUT") lsePins.push(pinId);
            }
          }
        }

        // Dedicated non-port USB pins (USB_DM / USB_DP / USBHS_DM / USBHS_DP)
        if (!isPort) {
          if (refUpper === "USB_DM" || refUpper === "USB_DP") {
            addFnUnique(pinObj, { signal: refUpper.slice(4), peripheral_instance: "USBFS", peripheral_type: "USB_FS", category: "peripheral" });
          } else if (refUpper === "USBHS_DM" || refUpper === "USBHS_DP") {
            addFnUnique(pinObj, { signal: refUpper.slice(6), peripheral_instance: "USBHS", peripheral_type: "USB_HS", category: "peripheral" });
          }
        }

        if (isPort && pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "SWD / JTAG 调试接口引脚";
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS" || p.peripheral_type === "USB_HS");

      devices.push({
        id,
        part_number: rawName,
        vendor: "Renesas (瑞萨)",
        series,
        core: spec.core,
        max_freq_mhz: spec.freq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: totalPins,
        flash_kb: spec.flash,
        ram_kb: spec.ram,
        voltage_min: 1.6,
        voltage_max: 5.5,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "renesas/fsp v6.7.0 (pinmapping-renesas)",
        summary: `瑞萨 ${mcuKey.toUpperCase()} (${rawName}) · ${spec.core} · ${spec.freq}MHz · ${pkgName}`,
        restrictions: [],
        peripherals,
        pins,
        clock_spec: makeStandardClockSpec({
          hsiMhz: 24,
          lsiKhz: 32.768,
          hseMinMhz: 8,
          hseMaxMhz: 24,
          hseDefaultMhz: 24,
          hsePins: [...new Set(hsePins)],
          lsePins: [...new Set(lsePins)],
          maxFreqMhz: spec.freq,
          usbRequires48: hasUsb,
        }),
      });
    }
  }

  return devices;
}
