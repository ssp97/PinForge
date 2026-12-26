/**
 * TI MSP430 Ultra-Low-Power MCU Catalog Compiler
 *
 * Upstream: Official KiCad Symbol Library (`MCU_Texas_MSP430.kicad_symdir`),
 * whose symbols carry full datasheet physical pin numbers AND slash-delimited
 * peripheral multiplexing (USCI/eUSCI UART/SPI/I2C, Timer_A/B PWM, ADC/SD16,
 * USB, JTAG/SBW, XIN/XOUT).
 */

import path from "node:path";
import {
  loadKicadSymDir,
  classifyPackageType,
  extractPackageFromFootprint,
  computePinSideAndOrder,
  classifyPinKind,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  sanitizeId,
} from "./catalog-common.mjs";

function mapMsp430Token(rawTok) {
  const tok = String(rawTok || "")
    .trim()
    .replace(/^~\{(.+)\}$/, "$1");
  if (!tok) return null;

  // JTAG / SBW Debug
  if (/^(TCK|TMS|TDI|TDO|SBWTCK|SBWTDIO)$/.test(tok)) {
    return { instance: "DEBUG", signal: tok, ptype: "DEBUG", category: "debug" };
  }

  // Oscillators
  if (tok === "XIN" || tok === "XT2IN") return { instance: "OSC", signal: "OSC_IN", ptype: "OSC", category: "crystal" };
  if (tok === "XOUT" || tok === "XT2OUT") return { instance: "OSC", signal: "OSC_OUT", ptype: "OSC", category: "crystal" };

  // USCI / eUSCI A (UART + SPI)
  let m = tok.match(/^(UCA\d)(RXD|TXD|SOMI|SIMO|CLK|STE)$/);
  if (m) {
    const inst = m[1];
    const s = m[2];
    if (s === "RXD") return { instance: `${inst}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
    if (s === "TXD") return { instance: `${inst}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
    if (s === "SOMI") return { instance: `${inst}_SPI`, signal: "MISO", ptype: "SPI", category: "peripheral" };
    if (s === "SIMO") return { instance: `${inst}_SPI`, signal: "MOSI", ptype: "SPI", category: "peripheral" };
    if (s === "CLK") return { instance: `${inst}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (s === "STE") return { instance: `${inst}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
  }

  // USCI / eUSCI B (I2C + SPI)
  m = tok.match(/^(UCB\d)(SCL|SDA|SOMI|SIMO|CLK|STE)$/);
  if (m) {
    const inst = m[1];
    const s = m[2];
    if (s === "SCL") return { instance: `${inst}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral" };
    if (s === "SDA") return { instance: `${inst}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    if (s === "SOMI") return { instance: `${inst}_SPI`, signal: "MISO", ptype: "SPI", category: "peripheral" };
    if (s === "SIMO") return { instance: `${inst}_SPI`, signal: "MOSI", ptype: "SPI", category: "peripheral" };
    if (s === "CLK") return { instance: `${inst}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    if (s === "STE") return { instance: `${inst}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
  }

  // Legacy USART (MSP430F1xx/F2xx: UTXD0, URXD0, SIMO0, SOMI0, UCLK0, SCL, SDA)
  m = tok.match(/^U(TX|RX)D(\d)$/);
  if (m) return { instance: `USART${m[2]}`, signal: m[1], ptype: "UART", category: "peripheral" };
  m = tok.match(/^(SIMO|SOMI|UCLK|STE)(\d)$/);
  if (m) {
    const map = { SIMO: "MOSI", SOMI: "MISO", UCLK: "SCK", STE: "NSS" };
    return { instance: `SPI${m[2]}`, signal: map[m[1]], ptype: "SPI", category: "peripheral" };
  }
  if (tok === "SCL" || tok === "SDA") {
    return { instance: "I2C0", signal: tok, ptype: "I2C", category: "peripheral" };
  }

  // Timer_A / Timer_B PWM channels (`TA0.0`, `TA1.2`, `TB0.1`)
  m = tok.match(/^(T[AB]\d)\.(\d)$/);
  if (m) {
    return { instance: m[1], signal: `CH${m[2]}`, ptype: "PWM", category: "peripheral" };
  }

  // ADC channels (`A0`..`A15`, `ADC12_A0`)
  m = tok.match(/^A(\d{1,2})$/);
  if (m) {
    return { instance: "ADC0", signal: `CH${m[1]}`, ptype: "ADC", category: "analog" };
  }

  // USB FS on MSP430F55xx (`PU.0/DP`, `PU.1/DM`, `VBUS`)
  if (tok === "DP" || tok === "DM") {
    return { instance: "USB0", signal: tok, ptype: "USB_FS", category: "peripheral" };
  }

  return null;
}

function parseMsp430Desc(name, desc) {
  const d = String(desc || "");
  const flashM = d.match(/(\d+(?:\.\d+)?)\s*kB?\s*(?:Flash|FRAM)/i);
  const ramM = d.match(/(\d+(?:\.\d+)?)\s*(kB?|B)\s*(?:S?RAM|RAM)/i);
  const freqM = d.match(/(\d+)\s*MHz/i);

  let flashKb = flashM ? Math.round(parseFloat(flashM[1])) : 16;
  let ramKb = 1;
  if (ramM) {
    const val = parseFloat(ramM[1]);
    ramKb = ramM[2].toLowerCase().startsWith("k") ? Math.max(1, Math.round(val)) : Math.max(1, Math.round(val / 1024));
  }

  const u = name.toUpperCase();
  const series = u.startsWith("CC430")
    ? "CC430"
    : u.match(/^(MSP430(?:FR|AFE|[FG])\d)/)?.[1] || "MSP430";
  const maxFreq = freqM
    ? parseInt(freqM[1], 10)
    : series.startsWith("MSP430F5") || series === "CC430"
      ? 25
      : series.startsWith("MSP430FR")
        ? 16
        : series.startsWith("MSP430F1")
          ? 8
          : 16;

  return { series, flashKb, ramKb, maxFreq };
}

export function parseAllMsp430Devices(kicadSymsDir) {
  const symMap = loadKicadSymDir(path.join(kicadSymsDir, "MCU_Texas_MSP430.kicad_symdir"));
  if (symMap.size === 0) return [];

  const devices = [];
  const dedupeKeys = new Set();

  for (const sym of [...symMap.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!sym.pins || sym.pins.length < 8) continue;

    const specs = parseMsp430Desc(sym.name, sym.props.Description);
    const pkgName = extractPackageFromFootprint(sym.props.Footprint || sym.props.Description, sym.pins.length);
    const pkgType = classifyPackageType(pkgName);

    // Deduplicate identical part family + flash + package (e.g. tape/temp grades)
    const basePart = sym.name.replace(/x?[A-Z]{2,3}\d*$/, "");
    const dedupeKey = `${basePart}__${pkgName}__${specs.flashKb}`;
    if (dedupeKeys.has(dedupeKey)) continue;
    dedupeKeys.add(dedupeKey);

    const sortedPins = [...sym.pins]
      .filter((p) => p.number && p.number.toUpperCase() !== "EP")
      .sort((a, b) => {
        if (/^\d+$/.test(a.number) && /^\d+$/.test(b.number)) {
          return parseInt(a.number, 10) - parseInt(b.number, 10);
        }
        return a.number.localeCompare(b.number, undefined, { numeric: true });
      });

    const totalPins = sortedPins.length;
    const pins = [];
    const usedIds = new Set();
    const hsePins = [];

    for (let i = 0; i < totalPins; i++) {
      const p = sortedPins[i];
      const tokens = String(p.name || "")
        .split("/")
        .map((t) => t.trim())
        .filter(Boolean);
      const gpioTok = tokens.find((t) => /^P[0-9JU]\.\d$/i.test(t));
      const primary = gpioTok || tokens[0] || `PIN${p.number}`;
      const isGpio = Boolean(gpioTok);
      const kind = isGpio ? "gpio" : classifyPinKind(primary, p.type);
      const { side, order } = computePinSideAndOrder(p.number, i, totalPins, pkgType);

      let pinId = isGpio ? primary : `${primary.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${p.number}`;
      if (usedIds.has(pinId)) pinId = `${pinId}_${p.number}`;
      usedIds.add(pinId);

      const pinObj = {
        id: pinId,
        physical_pin: p.number,
        gpio_name: primary,
        side,
        order,
        kind,
        functions: [],
      };

      for (const tok of tokens) {
        const mapped = mapMsp430Token(tok);
        if (!mapped) continue;
        addFnUnique(pinObj, {
          signal: mapped.signal,
          peripheral_instance: mapped.instance,
          peripheral_type: mapped.ptype,
          category: mapped.category,
        });
        if (mapped.ptype === "OSC") hsePins.push(pinId);
      }

      if (isGpio && pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
        pinObj.is_strapping = true;
        pinObj.strapping_note = "JTAG / Spy-Bi-Wire 调试接口引脚";
      }
      pins.push(pinObj);
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    if (peripherals.length === 0) continue;

    const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");
    const coreLabel = specs.series === "CC430" ? "16-bit MSP430X + Sub-1GHz RF" : "16-bit MSP430 RISC";

    devices.push({
      id: sanitizeId(sym.name),
      part_number: sym.name,
      vendor: "TI",
      series: specs.series,
      core: coreLabel,
      max_freq_mhz: specs.maxFreq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: pkgType,
      pin_count: totalPins,
      flash_kb: specs.flashKb,
      ram_kb: specs.ramKb,
      voltage_min: 1.8,
      voltage_max: 3.6,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: "full",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "KiCad Official Symbols (MCU_Texas_MSP430)",
      summary: `TI ${sym.name} · ${coreLabel} · ${specs.maxFreq}MHz · ${specs.flashKb}KB Flash / ${specs.ramKb}KB RAM · ${pkgName}`,
      restrictions: [],
      peripherals,
      pins,
      clock_spec: makeStandardClockSpec({
        hsiMhz: Math.min(16, specs.maxFreq),
        lsiKhz: 32.768,
        hseMinMhz: 4,
        hseMaxMhz: specs.maxFreq,
        hseDefaultMhz: Math.min(8, specs.maxFreq),
        hsePins: [...new Set(hsePins)],
        lsePins: [],
        maxFreqMhz: specs.maxFreq,
        usbRequires48: hasUsb,
      }),
    });
  }

  return devices;
}
