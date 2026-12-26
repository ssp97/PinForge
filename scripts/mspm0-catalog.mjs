/**
 * Texas Instruments MSPM0 Full Series Catalog Compiler
 *
 * Upstream: mspm0-rs/mspm0-data-generated (derived from TI SysConfig + MSPM0 SDK + SVD)
 * Produces exact physical package pinouts + full PF alternate functions for all MSPM0C/G/H/L & MSPS003 devices.
 */

import fs from "node:fs";
import path from "node:path";
import {
  classifyPackageType,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  sanitizeId,
} from "./catalog-common.mjs";

function maxFreqForMspm0(chipName) {
  const u = chipName.toUpperCase();
  if (u.startsWith("MSPM0G")) return 80;
  if (u.startsWith("MSPM0L") || u.startsWith("MSPM0H")) return 32;
  if (u.startsWith("MSPM0C") || u.startsWith("MSPS003")) return 24;
  return 32;
}

function seriesForMspm0(chipName) {
  const u = chipName.toUpperCase();
  if (u.startsWith("MSPM0G")) return "MSPM0G";
  if (u.startsWith("MSPM0L")) return "MSPM0L";
  if (u.startsWith("MSPM0C")) return "MSPM0C";
  if (u.startsWith("MSPM0H")) return "MSPM0H";
  if (u.startsWith("MSPS003")) return "MSPS003";
  return "MSPM0";
}

function mapMspm0Signal(instName, periphType, rawSig) {
  const sig = String(rawSig || "").toUpperCase();
  const inst = String(instName || "").toUpperCase();
  switch (periphType) {
    case "Uart":
      if (["TX", "RX", "CTS", "RTS"].includes(sig)) {
        return { instance: inst, signal: sig, ptype: "UART", category: "peripheral" };
      }
      return null;
    case "I2c":
      if (["SCL", "SDA"].includes(sig)) {
        return { instance: inst, signal: sig, ptype: "I2C", category: "peripheral" };
      }
      return null;
    case "Spi": {
      const norm =
        sig === "SCLK"
          ? "SCK"
          : sig === "PICO"
            ? "MOSI"
            : sig === "POCI"
              ? "MISO"
              : sig.startsWith("CS")
                ? "NSS"
                : sig;
      return { instance: inst, signal: norm, ptype: "SPI", category: "peripheral" };
    }
    case "Unicomm": {
      // TI UNICOMM can act as UART, I2C, or SPI
      if (["TX", "RX", "CTS", "RTS"].includes(sig)) {
        return { instance: `${inst}_UART`, signal: sig, ptype: "UART", category: "peripheral" };
      }
      if (["SCL", "SDA"].includes(sig)) {
        return { instance: `${inst}_I2C`, signal: sig, ptype: "I2C", category: "peripheral" };
      }
      if (sig === "PICO" || sig === "POCI" || sig === "SCLK" || sig.startsWith("CS")) {
        const norm =
          sig === "SCLK" ? "SCK" : sig === "PICO" ? "MOSI" : sig === "POCI" ? "MISO" : "NSS";
        return { instance: `${inst}_SPI`, signal: norm, ptype: "SPI", category: "peripheral" };
      }
      return null;
    }
    case "Canfd":
      if (sig === "CANTX" || sig === "CANRX") {
        return {
          instance: inst,
          signal: sig === "CANTX" ? "TX" : "RX",
          ptype: "CAN",
          category: "peripheral",
        };
      }
      return null;
    case "Usbfs":
      if (sig === "DM" || sig === "DP") {
        return { instance: inst, signal: sig, ptype: "USB_FS", category: "peripheral" };
      }
      return null;
    case "I2s":
      if (["BCLK", "WCLK", "MCLK", "AD0", "AD1"].includes(sig)) {
        const norm = sig === "BCLK" ? "CK" : sig === "WCLK" ? "WS" : sig;
        return { instance: inst, signal: norm, ptype: "I2S", category: "peripheral" };
      }
      return null;
    case "Tim": {
      const m = sig.match(/^CCP(\d+)(_CMPL)?$/);
      if (m) {
        const ch = parseInt(m[1], 10) + 1;
        return {
          instance: inst,
          signal: `CH${ch}${m[2] ? "N" : ""}`,
          ptype: "PWM",
          category: "peripheral",
        };
      }
      return null;
    }
    case "Adc":
      if (/^\d+$/.test(sig)) {
        return { instance: inst, signal: `IN${sig}`, ptype: "ADC", category: "analog" };
      }
      return null;
    case "Dac":
      return { instance: inst, signal: sig, ptype: "DAC", category: "analog" };
    case "Debugss":
      if (sig === "SWCLK" || sig === "SWDIO") {
        return { instance: "DEBUG", signal: sig, ptype: "DEBUG", category: "debug" };
      }
      return null;
    case "Sysctl":
      if (["HFXIN", "HFXOUT", "LFXIN", "LFXOUT", "CLK_OUT"].includes(sig)) {
        return { instance: "SYSCTL", signal: sig, ptype: "OSC", category: "crystal" };
      }
      return null;
    case "Lcd":
      return { instance: inst, signal: sig, ptype: "LCD", category: "peripheral" };
    default:
      return null;
  }
}

export function parseAllMspm0Devices(mspm0Dir) {
  const dataDir = path.join(mspm0Dir, "data");
  if (!fs.existsSync(dataDir)) return [];

  const devices = [];
  const files = fs.readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort();

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf8"));
    const chipName = String(raw.name || file.replace(/\.json$/i, "")).toUpperCase();
    const series = seriesForMspm0(chipName);
    const maxFreq = maxFreqForMspm0(chipName);

    let flashKb = 0;
    let ramKb = 0;
    for (const m of raw.memory || []) {
      const mn = String(m.name || "").toUpperCase();
      if (mn === "FLASH" || mn === "MAIN") flashKb += Number(m.length) || 0;
      else if (mn === "RAM" || mn === "SRAM") ramKb += Number(m.length) || 0;
    }

    // Build per-GPIO alternate functions from raw.peripherals
    const afByGpio = new Map(); // "PA0" -> AlternateFunction[]
    for (const [instName, periph] of Object.entries(raw.peripherals || {})) {
      if (!periph.pins || periph.pins.length === 0) continue;
      for (const p of periph.pins) {
        const mapped = mapMspm0Signal(instName, periph.type, p.signal);
        if (!mapped) continue;
        const gpio = String(p.pin || "").toUpperCase();
        if (!afByGpio.has(gpio)) afByGpio.set(gpio, []);
        afByGpio.get(gpio).push({
          signal: mapped.signal,
          peripheral_instance: mapped.instance,
          peripheral_type: mapped.ptype,
          category: mapped.category,
          note: p.pf ? `PF${p.pf}` : undefined,
        });
      }
    }

    const seenPkgPart = new Set();
    for (const pkg of raw.packages || []) {
      const partNumber = String(pkg.chip || `${chipName}_${pkg.package}`).toUpperCase();
      if (seenPkgPart.has(partNumber)) continue;
      seenPkgPart.add(partNumber);

      const pkgName = String(pkg.name || pkg.package || "QFN32");
      const pkgType = classifyPackageType(pkgName);
      const rawPins = [...(pkg.pins || [])].sort((a, b) => {
        const na = parseInt(a.position, 10);
        const nb = parseInt(b.position, 10);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return String(a.position).localeCompare(String(b.position), undefined, { numeric: true });
      });
      const pinCount = rawPins.length;
      if (pinCount === 0) continue;

      const pins = [];
      const hsePins = [];
      const lsePins = [];
      const usedPinIds = new Set();

      for (let i = 0; i < rawPins.length; i++) {
        const rp = rawPins[i];
        const pos = String(rp.position);
        const sigs = (rp.signals || []).map((s) => String(s).trim()).filter(Boolean);
        const gpioSig = sigs.find((s) => /^P[A-D]\d+$/i.test(s));
        const primaryName = gpioSig ? gpioSig.toUpperCase() : sigs[0] || `PIN${pos}`;
        const isGpio = Boolean(gpioSig);
        const kind = isGpio ? "gpio" : classifyPinKind(primaryName);
        const { side, order } = computePinSideAndOrder(pos, i, pinCount, pkgType);

        let pinId = isGpio ? primaryName : `${primaryName}_${pos}`;
        if (usedPinIds.has(pinId)) pinId = `${primaryName}_${pos}`;
        usedPinIds.add(pinId);

        const pinObj = {
          id: pinId,
          physical_pin: pos,
          gpio_name: primaryName,
          side,
          order,
          kind,
          functions: [],
        };

        if (isGpio) {
          // Attach all mapped peripheral signals for every GPIO alias on this physical pin
          for (const g of sigs.filter((s) => /^P[A-D]\d+$/i.test(s))) {
            for (const fn of afByGpio.get(g.toUpperCase()) || []) {
              addFnUnique(pinObj, fn);
              if (fn.signal === "HFXIN" || fn.signal === "HFXOUT") hsePins.push(pinId);
              if (fn.signal === "LFXIN" || fn.signal === "LFXOUT") lsePins.push(pinId);
            }
          }
          // Mark SWD / NRST / BSL strapping pins
          if (pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
            pinObj.is_strapping = true;
            pinObj.strapping_note = "SWD 调试引脚（复用需注意烧录通道）";
          }
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");
      const clockSpec = makeStandardClockSpec({
        hsiMhz: 32,
        lsiKhz: 32.768,
        hseMinMhz: 4,
        hseMaxMhz: 48,
        hseDefaultMhz: 32,
        hsePins: [...new Set(hsePins)],
        lsePins: [...new Set(lsePins)],
        maxFreqMhz: maxFreq,
        maxApb1Mhz: maxFreq,
        maxApb2Mhz: maxFreq,
        usbRequires48: hasUsb,
      });

      const restrictions = [];
      if (raw.datasheet_url) restrictions.push(`官方数据手册: ${raw.datasheet_url}`);

      devices.push({
        id: sanitizeId(partNumber),
        part_number: partNumber,
        vendor: "TI",
        series,
        core: "ARM Cortex-M0+",
        max_freq_mhz: maxFreq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: pinCount,
        flash_kb: flashKb,
        ram_kb: ramKb,
        voltage_min: 1.62,
        voltage_max: 3.6,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "mspm0-rs/mspm0-data-generated (TI SysConfig)",
        summary: `TI ${series} · Cortex-M0+ · ${maxFreq}MHz · ${flashKb}KB Flash / ${ramKb}KB RAM · ${pkgName}`,
        restrictions,
        peripherals,
        pins,
        clock_spec: clockSpec,
      });
    }
  }

  return devices;
}
