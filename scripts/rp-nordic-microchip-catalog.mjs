/**
 * Raspberry Pi (RP2040 / RP2350 / RP2354 + Pico / Pico 2),
 * Nordic Semiconductor (nRF51 / nRF52 / nRF53 / nRF91),
 * and Microchip (AVR ATmega/ATtiny + SAM D/E/L/V) Catalog Compiler
 *
 * Upstreams:
 *   - modm-io/modm-devices (official-derived XML peripherals & GPIO AF definitions)
 *   - kicad/libraries/kicad-symbols (official KiCad physical package pinouts)
 */

import fs from "node:fs";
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
  parseXmlAttrs,
  sanitizeId,
} from "./catalog-common.mjs";

// ============================================================================
// Shared modm-devices XML parser
// ============================================================================

function parseModmGpioSignals(xmlText) {
  // Returns Map<pinKey, Array<{driver, instance, name, af, function, index, deviceFilter}>>
  const gpioStart = xmlText.indexOf('<driver name="gpio"');
  if (gpioStart < 0) return new Map();
  const gpioEnd = xmlText.indexOf("</driver>", gpioStart);
  const block = gpioEnd > gpioStart ? xmlText.slice(gpioStart, gpioEnd) : xmlText.slice(gpioStart);

  const byPin = new Map();
  const gpioRe = /<gpio\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/gpio>)/g;
  for (const m of block.matchAll(gpioRe)) {
    const attrs = parseXmlAttrs(m[1]);
    const body = m[2] || "";
    const port = (attrs.port || "").toUpperCase();
    const pin = String(attrs.pin ?? attrs.name ?? "");
    if (!pin) continue;

    let pinKey;
    if (port === "BANK0") {
      pinKey = `GPIO${parseInt(pin, 10)}`;
    } else if (/^\d+$/.test(port)) {
      pinKey = `P${port}.${String(parseInt(pin, 10)).padStart(2, "0")}`;
    } else if (/^[A-Z]$/.test(port)) {
      // AVR uses PA0..PD7; SAM uses PA00..PD31
      pinKey = `P${port}${pin}`;
    } else {
      pinKey = `${port}${pin}`;
    }

    const sigs = byPin.get(pinKey) || [];
    for (const sm of body.matchAll(/<signal\s+([^>]*?)\/>/g)) {
      sigs.push(parseXmlAttrs(sm[1]));
    }
    byPin.set(pinKey, sigs);
  }
  return byPin;
}

function parseModmDeviceHeader(xmlText) {
  const devM = xmlText.match(/<device\s+([^>]+)>/);
  const devAttrs = devM ? parseXmlAttrs(devM[1]) : {};
  const coreM = xmlText.match(/<driver\s+name="core"\s+([^>]+)>/);
  const coreAttrs = coreM ? parseXmlAttrs(coreM[1]) : {};
  const fcpuM = xmlText.match(/<fcpu\s+value="(\d+)"/);
  const memories = [];
  for (const mm of xmlText.matchAll(/<memory\s+([^>]+)\/>/g)) {
    memories.push(parseXmlAttrs(mm[1]));
  }
  const drivers = new Set();
  for (const dm of xmlText.matchAll(/<driver\s+([^>]+)>/g)) {
    const da = parseXmlAttrs(dm[1]);
    if (da.name) {
      const inst = da.instance ? `${da.name}${da.instance}` : da.name;
      drivers.add(inst.toLowerCase());
    }
  }
  return {
    devAttrs,
    coreType: coreAttrs.type || "",
    fcpuHz: fcpuM ? parseInt(fcpuM[1], 10) : 0,
    memories,
    drivers,
  };
}

// ============================================================================
// 1. Raspberry Pi (RP2040 / RP2350 / RP2354 + Pico / Pico 2)
// ============================================================================

function mapRpSignal(sig) {
  const drv = (sig.driver || "").toLowerCase();
  const name = (sig.name || "").toLowerCase();
  const inst = sig.instance ?? "";
  const afNote = sig.af != null ? `F${sig.af}` : undefined;

  if (drv === "uart") {
    const s = name.toUpperCase();
    if (["TX", "RX", "CTS", "RTS"].includes(s)) {
      return { instance: `UART${inst}`, signal: s, ptype: "UART", category: "peripheral", note: afNote };
    }
  }
  if (drv === "spi") {
    const norm = name === "sck" ? "SCK" : name === "tx" ? "MOSI" : name === "rx" ? "MISO" : name === "cs" ? "NSS" : name.toUpperCase();
    return { instance: `SPI${inst}`, signal: norm, ptype: "SPI", category: "peripheral", note: afNote };
  }
  if (drv === "i2c") {
    const s = name.toUpperCase();
    if (s === "SCL" || s === "SDA") {
      return { instance: `I2C${inst}`, signal: s, ptype: "I2C", category: "peripheral", note: afNote };
    }
  }
  if (drv === "pwm") {
    const s = name === "a" ? "CH1" : name === "b" ? "CH2" : name.toUpperCase();
    return { instance: `PWM${inst}`, signal: s, ptype: "PWM", category: "peripheral", note: afNote };
  }
  if (drv === "pio") {
    return { instance: `PIO${inst}`, signal: "IO", ptype: "PIO", category: "peripheral", note: afNote };
  }
  if (drv === "adc") {
    const ch = name.replace(/^in/i, "");
    return { instance: "ADC0", signal: `IN${ch}`, ptype: "ADC", category: "analog", note: afNote };
  }
  if (drv === "hstx") {
    return { instance: "HSTX", signal: name.toUpperCase(), ptype: "LCD", category: "peripheral", note: afNote };
  }
  if (drv === "jtag") {
    return { instance: "DEBUG", signal: name.toUpperCase(), ptype: "DEBUG", category: "debug", note: afNote };
  }
  return null;
}

const RP_SOC_SPECS = [
  {
    symName: "RP2040",
    id: "rp2040",
    partNumber: "RP2040",
    series: "RP2040",
    modmFile: "rp2040.xml",
    core: "Dual ARM Cortex-M0+",
    maxFreq: 133,
    flashKb: 0,
    ramKb: 264,
    adcGpios: [26, 27, 28, 29],
    summary: "Raspberry Pi RP2040 · 双核 Cortex-M0+ · 133MHz · 264KB SRAM · 8×PIO · QFN-56",
  },
  {
    symName: "RP2350A",
    id: "rp2350a",
    partNumber: "RP2350A",
    series: "RP2350",
    modmFile: "rp2350_4.xml",
    core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
    maxFreq: 150,
    flashKb: 0,
    ramKb: 520,
    adcGpios: [26, 27, 28, 29],
    summary: "Raspberry Pi RP2350A · 双核 Cortex-M33 / Hazard3 RISC-V · 150MHz · 520KB SRAM · 12×PIO · QFN-60",
  },
  {
    symName: "RP2350B",
    id: "rp2350b",
    partNumber: "RP2350B",
    series: "RP2350",
    modmFile: "rp2350_4.xml",
    core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
    maxFreq: 150,
    flashKb: 0,
    ramKb: 520,
    adcGpios: [40, 41, 42, 43, 44, 45, 46, 47],
    summary: "Raspberry Pi RP2350B · 双核 Cortex-M33 / Hazard3 RISC-V · 150MHz · 520KB SRAM · 48 GPIO · QFN-80",
  },
  {
    symName: "RP2354A",
    id: "rp2354a",
    partNumber: "RP2354A",
    series: "RP2350",
    modmFile: "rp2350_4.xml",
    core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
    maxFreq: 150,
    flashKb: 2048,
    ramKb: 520,
    adcGpios: [26, 27, 28, 29],
    summary: "Raspberry Pi RP2354A · 双核 Cortex-M33 / Hazard3 RISC-V · 150MHz · 内置 2MB Flash / 520KB SRAM · QFN-60",
  },
  {
    symName: "RP2354B",
    id: "rp2354b",
    partNumber: "RP2354B",
    series: "RP2350",
    modmFile: "rp2350_4.xml",
    core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
    maxFreq: 150,
    flashKb: 2048,
    ramKb: 520,
    adcGpios: [40, 41, 42, 43, 44, 45, 46, 47],
    summary: "Raspberry Pi RP2354B · 双核 Cortex-M33 / Hazard3 RISC-V · 150MHz · 内置 2MB Flash / 520KB SRAM · 48 GPIO · QFN-80",
  },
];

function buildRpGpioFunctions(gpioNum, modmSigs, adcGpios) {
  const fns = [];
  for (const s of modmSigs.get(`GPIO${gpioNum}`) || []) {
    const mapped = mapRpSignal(s);
    if (mapped) {
      fns.push({
        signal: mapped.signal,
        peripheral_instance: mapped.instance,
        peripheral_type: mapped.ptype,
        category: mapped.category,
        note: mapped.note,
      });
    }
  }
  const adcIdx = adcGpios.indexOf(gpioNum);
  if (adcIdx >= 0) {
    fns.push({
      signal: `IN${adcIdx}`,
      peripheral_instance: "ADC0",
      peripheral_type: "ADC",
      category: "analog",
    });
  }
  return fns;
}

export function parseAllRaspberryPiDevices(modmDir, kicadDir) {
  const rpSymDir = path.join(kicadDir, "MCU_RaspberryPi.kicad_symdir");
  const modSymDir = path.join(kicadDir, "MCU_Module.kicad_symdir");
  const rpSyms = loadKicadSymDir(rpSymDir);
  const modSyms = loadKicadSymDir(modSymDir);
  const rpModmCache = new Map();
  const loadModm = (file) => {
    if (!rpModmCache.has(file)) {
      const fp = path.join(modmDir, "devices", "rp", file);
      rpModmCache.set(file, fs.existsSync(fp) ? parseModmGpioSignals(fs.readFileSync(fp, "utf8")) : new Map());
    }
    return rpModmCache.get(file);
  };

  const devices = [];

  for (const spec of RP_SOC_SPECS) {
    const sym = rpSyms.get(spec.symName);
    if (!sym) continue;
    const modmSigs = loadModm(spec.modmFile);
    const pkgName = extractPackageFromFootprint(sym.props.Footprint, sym.pins.length);
    const pkgType = classifyPackageType(pkgName);

    // Separate central thermal pad (last pin when 1EP e.g. 57 on QFN56, 61 on QFN60, 81 on QFN80)
    const numericPins = sym.pins
      .map((p) => ({ ...p, num: parseInt(p.number, 10) }))
      .sort((a, b) => a.num - b.num);
    const hasEp = (sym.props.Footprint || "").includes("1EP") && numericPins.length % 2 === 1;
    const perimeterPins = hasEp ? numericPins.slice(0, -1) : numericPins;
    const totalPins = perimeterPins.length;

    const pins = [];
    const usedIds = new Set();
    const hsePins = [];

    for (let i = 0; i < perimeterPins.length; i++) {
      const kp = perimeterPins[i];
      const rawName = kp.name.replace(/^~\{(.+)\}$/, "$1");
      const gpioMatch = rawName.match(/^GPIO(\d+)$/i);
      const isGpio = Boolean(gpioMatch);
      const kind = isGpio ? "gpio" : classifyPinKind(rawName, kp.type);
      const { side, order } = computePinSideAndOrder(kp.number, i, totalPins, pkgType);

      let pinId = isGpio ? `GPIO${gpioMatch[1]}` : `${rawName}_${kp.number}`;
      if (usedIds.has(pinId)) pinId = `${rawName}_${kp.number}`;
      usedIds.add(pinId);

      const pinObj = {
        id: pinId,
        physical_pin: kp.number,
        gpio_name: rawName,
        side,
        order,
        kind,
        functions: [],
      };

      if (isGpio) {
        const gNum = parseInt(gpioMatch[1], 10);
        for (const fn of buildRpGpioFunctions(gNum, modmSigs, spec.adcGpios)) {
          addFnUnique(pinObj, fn);
        }
      } else {
        const u = rawName.toUpperCase();
        if (u === "USB_DM" || u === "USB_DP") {
          addFnUnique(pinObj, {
            signal: u === "USB_DM" ? "DM" : "DP",
            peripheral_instance: "USB0",
            peripheral_type: "USB_FS",
            category: "peripheral",
          });
        } else if (u === "SWCLK" || u === "SWD" || u === "SWDIO") {
          addFnUnique(pinObj, {
            signal: u === "SWD" ? "SWDIO" : u,
            peripheral_instance: "DEBUG",
            peripheral_type: "DEBUG",
            category: "debug",
          });
        } else if (u === "XIN" || u === "XOUT") {
          hsePins.push(pinId);
          addFnUnique(pinObj, {
            signal: u === "XIN" ? "OSC_IN" : "OSC_OUT",
            peripheral_instance: "OSC",
            peripheral_type: "OSC",
            category: "crystal",
          });
        } else if (u.startsWith("QSPI_")) {
          addFnUnique(pinObj, {
            signal: u.replace("QSPI_", ""),
            peripheral_instance: "QSPI0",
            peripheral_type: "QSPI",
            category: "peripheral",
          });
          pinObj.internal_use = spec.flashKb > 0 ? "内部 QSPI Flash" : "外部 XIP QSPI Flash";
        }
      }

      pins.push(pinObj);
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    const clockSpec = makeStandardClockSpec({
      hsiMhz: 12,
      lsiKhz: 32,
      hseMinMhz: 5,
      hseMaxMhz: 15,
      hseDefaultMhz: 12,
      hsePins,
      maxFreqMhz: spec.maxFreq,
      maxApb1Mhz: spec.maxFreq,
      maxApb2Mhz: spec.maxFreq,
      usbRequires48: true,
    });

    const restrictions = [
      hasEp ? "底部中心散热焊盘 (EP) 须可靠接地" : null,
      spec.flashKb === 0 ? "片上无内置 Flash，需外挂 QSPI Flash 启动" : "片上封装内集成 2MB QSPI Flash",
      sym.props.Datasheet ? `官方数据手册: ${sym.props.Datasheet}` : null,
    ].filter(Boolean);

    devices.push({
      id: spec.id,
      part_number: spec.partNumber,
      vendor: "Raspberry Pi",
      series: spec.series,
      core: spec.core,
      max_freq_mhz: spec.maxFreq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: pkgType,
      pin_count: totalPins,
      flash_kb: spec.flashKb,
      ram_kb: spec.ramKb,
      voltage_min: 1.8,
      voltage_max: 3.3,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: "full",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "modm-io/modm-devices + KiCad MCU_RaspberryPi",
      summary: spec.summary,
      restrictions,
      peripherals,
      pins,
      clock_spec: clockSpec,
    });
  }

  // Official Raspberry Pi Pico & Pico 2 boards (40-pin DIP / castellated header)
  const picoBoards = [
    {
      symName: "RaspberryPi_Pico",
      id: "raspberry-pi-pico",
      partNumber: "Raspberry Pi Pico",
      series: "RP2040",
      modmFile: "rp2040.xml",
      internalMcu: "RP2040",
      core: "Dual ARM Cortex-M0+",
      maxFreq: 133,
      flashKb: 2048,
      ramKb: 264,
      wireless: false,
      summary: "Raspberry Pi Pico 官方开发板 · RP2040 · 2MB Flash / 264KB SRAM · 40-pin 邮票孔",
    },
    {
      symName: "RaspberryPi_Pico_W",
      id: "raspberry-pi-pico-w",
      partNumber: "Raspberry Pi Pico W",
      series: "RP2040",
      modmFile: "rp2040.xml",
      internalMcu: "RP2040",
      core: "Dual ARM Cortex-M0+",
      maxFreq: 133,
      flashKb: 2048,
      ramKb: 264,
      wireless: true,
      summary: "Raspberry Pi Pico W 官方开发板 · RP2040 + CYW43439 Wi-Fi/BLE · 2MB Flash · 40-pin",
    },
    {
      symName: "RaspberryPi_Pico",
      id: "raspberry-pi-pico-2",
      partNumber: "Raspberry Pi Pico 2",
      series: "RP2350",
      modmFile: "rp2350_4.xml",
      internalMcu: "RP2350A",
      core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
      maxFreq: 150,
      flashKb: 4096,
      ramKb: 520,
      wireless: false,
      summary: "Raspberry Pi Pico 2 官方开发板 · RP2350A · 4MB Flash / 520KB SRAM · 40-pin 邮票孔",
    },
    {
      symName: "RaspberryPi_Pico_W",
      id: "raspberry-pi-pico-2-w",
      partNumber: "Raspberry Pi Pico 2 W",
      series: "RP2350",
      modmFile: "rp2350_4.xml",
      internalMcu: "RP2350A",
      core: "Dual ARM Cortex-M33 / Hazard3 RISC-V",
      maxFreq: 150,
      flashKb: 4096,
      ramKb: 520,
      wireless: true,
      summary: "Raspberry Pi Pico 2 W 官方开发板 · RP2350A + CYW43439 Wi-Fi/BLE · 4MB Flash · 40-pin",
    },
  ];

  for (const b of picoBoards) {
    const sym = modSyms.get(b.symName);
    if (!sym) continue;
    const modmSigs = loadModm(b.modmFile);
    const adcGpios = [26, 27, 28, 29];
    const sorted = [...sym.pins]
      .filter((p) => /^\d+$/.test(p.number))
      .sort((a, b2) => parseInt(a.number, 10) - parseInt(b2.number, 10));
    const pins = [];
    const usedIds = new Set();
    const brokenOutGpios = new Set();

    for (let i = 0; i < sorted.length; i++) {
      const kp = sorted[i];
      const rawName = kp.name.replace(/^~\{(.+)\}$/, "$1");
      const gm = rawName.match(/^GPIO(\d+)/i);
      const isGpio = Boolean(gm);
      const kind = isGpio ? "gpio" : classifyPinKind(rawName, kp.type);
      const { side, order } = computePinSideAndOrder(kp.number, i, sorted.length, "DUAL");
      let pinId = isGpio ? `GPIO${gm[1]}` : `${rawName}_${kp.number}`;
      if (usedIds.has(pinId)) pinId = `${rawName}_${kp.number}`;
      usedIds.add(pinId);

      const pinObj = {
        id: pinId,
        physical_pin: kp.number,
        gpio_name: isGpio ? `GPIO${gm[1]}` : rawName,
        internal_mcu_pin: isGpio ? `GPIO${gm[1]}` : null,
        side,
        order,
        kind,
        functions: [],
      };
      if (isGpio) {
        const gNum = parseInt(gm[1], 10);
        brokenOutGpios.add(gNum);
        for (const fn of buildRpGpioFunctions(gNum, modmSigs, adcGpios)) {
          addFnUnique(pinObj, fn);
        }
      }
      pins.push(pinObj);
    }

    // Add unrouted internal board GPIOs (GPIO23/24/25/29)
    const internalBoardNotes = b.wireless
      ? {
          23: "板载 CYW43439 无线芯片供电使能 (WL_ON)",
          24: "板载 CYW43439 SPI 数据/中断 (WL_D)",
          25: "板载 CYW43439 SPI 片选 (WL_CS)",
          29: "板载 CYW43439 SPI 时钟 / VSYS ADC",
        }
      : {
          23: "板载 RT6150 SMPS 模式控制",
          24: "板载 VBUS 检测",
          25: "板载绿色状态 LED",
          29: "板载 VSYS/3 电压检测 (ADC3)",
        };
    for (const [gStr, reason] of Object.entries(internalBoardNotes)) {
      const gNum = parseInt(gStr, 10);
      if (brokenOutGpios.has(gNum)) continue;
      pins.push({
        id: `GPIO${gNum}`,
        physical_pin: "INT",
        gpio_name: `GPIO${gNum}`,
        internal_mcu_pin: `GPIO${gNum}`,
        side: "unrouted",
        order: 100 + gNum,
        kind: "gpio",
        unrouted: true,
        internal_use: reason,
        functions: [],
      });
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    devices.push({
      id: b.id,
      part_number: b.partNumber,
      vendor: "Raspberry Pi",
      series: b.series,
      core: b.core,
      max_freq_mhz: b.maxFreq,
      category: "dev_board",
      package_name: "DIP40-Castellated",
      package_type: "DUAL",
      pin_count: sorted.length,
      flash_kb: b.flashKb,
      ram_kb: b.ramKb,
      voltage_min: 1.8,
      voltage_max: 5.5,
      internal_mcu: b.internalMcu,
      variants: [],
      coverage: {
        package: "full",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "modm-io/modm-devices + KiCad MCU_Module",
      summary: b.summary,
      restrictions: [
        "板载 Micro-USB (USB0) 及 3-pin SWD 调试接口已引出至板端",
        b.wireless ? "GPIO23/24/25/29 已用于板载 CYW43439 Wi-Fi/BLE 模组" : "GPIO23/24/25/29 为板载电源/LED 内部占用",
      ],
      peripherals,
      pins,
      clock_spec: makeStandardClockSpec({
        hsiMhz: 12,
        lsiKhz: 32,
        hseMinMhz: 12,
        hseMaxMhz: 12,
        hseDefaultMhz: 12,
        maxFreqMhz: b.maxFreq,
        usbRequires48: true,
      }),
    });
  }

  return devices;
}

// ============================================================================
// 2. Nordic Semiconductor (nRF51 / nRF52 / nRF53 / nRF91)
// ============================================================================

const NORDIC_SPECS = [
  { sym: "nRF51x22-QFxx", id: "nrf51822-qfaa", part: "nRF51822-QFAA", series: "nRF51", core: "ARM Cortex-M0", freq: 16, flash: 256, ram: 16, uarts: 1, spis: 2, i2cs: 2, pwms: 0, usb: false, qspi: false, i2s: false },
  { sym: "nRF52810-QCxx", id: "nrf52810-qcaa", part: "nRF52810-QCAA", series: "nRF52", core: "ARM Cortex-M4", freq: 64, flash: 192, ram: 24, uarts: 1, spis: 1, i2cs: 1, pwms: 1, usb: false, qspi: false, i2s: false },
  { sym: "nRF52810-QFxx", id: "nrf52810-qfaa", part: "nRF52810-QFAA", series: "nRF52", core: "ARM Cortex-M4", freq: 64, flash: 192, ram: 24, uarts: 1, spis: 1, i2cs: 1, pwms: 1, usb: false, qspi: false, i2s: false },
  { sym: "nRF52811-QCxx", id: "nrf52811-qcaa", part: "nRF52811-QCAA", series: "nRF52", core: "ARM Cortex-M4", freq: 64, flash: 192, ram: 24, uarts: 1, spis: 1, i2cs: 1, pwms: 1, usb: false, qspi: false, i2s: false },
  { sym: "nRF52820-QDxx", id: "nrf52820-qdaa", part: "nRF52820-QDAA", series: "nRF52", core: "ARM Cortex-M4", freq: 64, flash: 256, ram: 32, uarts: 1, spis: 2, i2cs: 2, pwms: 0, usb: true, qspi: false, i2s: false },
  { sym: "nRF52832-QFxx", id: "nrf52832-qfaa", part: "nRF52832-QFAA", series: "nRF52", core: "ARM Cortex-M4F", freq: 64, flash: 512, ram: 64, uarts: 1, spis: 3, i2cs: 2, pwms: 3, usb: false, qspi: false, i2s: true },
  { sym: "nRF52833_QDxx", id: "nrf52833-qdaa", part: "nRF52833-QDAA", series: "nRF52", core: "ARM Cortex-M4F", freq: 64, flash: 512, ram: 128, uarts: 2, spis: 4, i2cs: 2, pwms: 4, usb: true, qspi: false, i2s: true },
  { sym: "nRF52833_QIxx", id: "nrf52833-qiaa", part: "nRF52833-QIAA", series: "nRF52", core: "ARM Cortex-M4F", freq: 64, flash: 512, ram: 128, uarts: 2, spis: 4, i2cs: 2, pwms: 4, usb: true, qspi: false, i2s: true },
  { sym: "nRF52840", id: "nrf52840", part: "nRF52840-QIAA", series: "nRF52", core: "ARM Cortex-M4F", freq: 64, flash: 1024, ram: 256, uarts: 2, spis: 4, i2cs: 2, pwms: 4, usb: true, qspi: true, i2s: true },
  { sym: "nRF5340-QKxx", id: "nrf5340-qkaa", part: "nRF5340-QKAA", series: "nRF53", core: "Dual ARM Cortex-M33", freq: 128, flash: 1024, ram: 512, uarts: 4, spis: 4, i2cs: 4, pwms: 4, usb: true, qspi: true, i2s: true },
  { sym: "nRF9151-LAxx", id: "nrf9151-laca", part: "nRF9151-LACA", series: "nRF91", core: "ARM Cortex-M33 (LTE-M/NB-IoT/DECT)", freq: 64, flash: 1024, ram: 256, uarts: 4, spis: 4, i2cs: 4, pwms: 4, usb: false, qspi: false, i2s: true },
  { sym: "nRF9160-SIxA", id: "nrf9160-sica", part: "nRF9160-SICA", series: "nRF91", core: "ARM Cortex-M33 (LTE-M/NB-IoT)", freq: 64, flash: 1024, ram: 256, uarts: 4, spis: 4, i2cs: 4, pwms: 4, usb: false, qspi: false, i2s: true },
];

export function parseAllNordicDevices(_modmDir, kicadDir) {
  const syms = loadKicadSymDir(path.join(kicadDir, "MCU_Nordic.kicad_symdir"));
  const devices = [];

  for (const spec of NORDIC_SPECS) {
    const sym = syms.get(spec.sym);
    if (!sym) continue;

    const pkgName = extractPackageFromFootprint(sym.props.Footprint, sym.pins.length);
    const pkgType = classifyPackageType(pkgName);
    const rawPins = [...sym.pins]
      .filter((p) => {
        const u = p.name.toUpperCase();
        // Exclude central EP pad if numbered EP or last numeric 1EP
        if (p.number.toUpperCase() === "EP") return false;
        if (u === "EP" || u === "EPAD") return false;
        return true;
      })
      .sort((a, b) => {
        const na = parseInt(a.number, 10);
        const nb = parseInt(b.number, 10);
        if (/^\d+$/.test(a.number) && /^\d+$/.test(b.number)) return na - nb;
        return a.number.localeCompare(b.number, undefined, { numeric: true });
      });

    // Drop trailing thermal GND pad on numeric 1EP QFN packages (e.g. pin 49 on QFN48)
    const isNumeric = rawPins.every((p) => /^\d+$/.test(p.number));
    const hasEp = (sym.props.Footprint || "").includes("1EP") && isNumeric && rawPins.length % 2 === 1;
    const perimeterPins = hasEp ? rawPins.slice(0, -1) : rawPins;
    const totalPins = perimeterPins.length;

    const pins = [];
    const usedIds = new Set();
    const hsePins = [];
    const lsePins = [];

    for (let i = 0; i < perimeterPins.length; i++) {
      const kp = perimeterPins[i];
      const rawName = kp.name.replace(/^~\{(.+)\}$/, "$1");
      const gpioMatch = rawName.match(/\bP([01])\.(\d{2})\b/i);
      const isGpio = Boolean(gpioMatch);
      const gpioName = isGpio ? `P${gpioMatch[1]}.${gpioMatch[2]}` : rawName;
      const kind = isGpio ? "gpio" : classifyPinKind(rawName, kp.type);
      const { side, order } = computePinSideAndOrder(kp.number, i, totalPins, pkgType);

      let pinId = isGpio ? gpioName : `${rawName.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${kp.number}`;
      if (usedIds.has(pinId)) pinId = `${pinId}_${kp.number}`;
      usedIds.add(pinId);

      const pinObj = {
        id: pinId,
        physical_pin: kp.number,
        gpio_name: gpioName,
        side,
        order,
        kind,
        functions: [],
      };

      const upper = rawName.toUpperCase();
      if (isGpio) {
        // Hardware-fixed analog / NFC / XL1/XL2 / RESET annotations directly from official symbol name
        const ainMatch = upper.match(/\bAIN(\d+)\b/);
        if (ainMatch) {
          addFnUnique(pinObj, {
            signal: `AIN${ainMatch[1]}`,
            peripheral_instance: "SAADC",
            peripheral_type: "ADC",
            category: "analog",
          });
        }
        if (upper.includes("XL1") || upper.includes("XL2")) {
          lsePins.push(pinId);
          addFnUnique(pinObj, {
            signal: upper.includes("XL1") ? "OSC32_IN" : "OSC32_OUT",
            peripheral_instance: "LFCLK",
            peripheral_type: "OSC",
            category: "crystal",
          });
        }
        if (upper.includes("NFC1") || upper.includes("NFC2")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "默认配置为 NFC 天线引脚，用作 GPIO 需在 UICR.NFCPINS 中关闭 NFC";
        }
        if (upper.includes("RESET")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "复用 nRESET 复位脚，作 GPIO 需在 UICR.PSELRESET 解除绑定";
        }

        // Nordic PSEL full crossbar: every GPIO can route UARTE, SPIM/SPIS, TWIM/TWIS, PWM, I2S, QSPI
        for (let u = 0; u < spec.uarts; u++) {
          for (const s of ["TX", "RX", "RTS", "CTS"]) {
            addFnUnique(pinObj, {
              signal: s,
              peripheral_instance: `UARTE${u}`,
              peripheral_type: "UART",
              category: "peripheral",
              note: "PSEL 任意矩阵",
            });
          }
        }
        for (let sIdx = 0; sIdx < spec.spis; sIdx++) {
          for (const s of ["SCK", "MOSI", "MISO", "NSS"]) {
            addFnUnique(pinObj, {
              signal: s,
              peripheral_instance: `SPIM${sIdx}`,
              peripheral_type: "SPI",
              category: "peripheral",
              note: "PSEL 任意矩阵",
            });
          }
        }
        for (let iIdx = 0; iIdx < spec.i2cs; iIdx++) {
          for (const s of ["SCL", "SDA"]) {
            addFnUnique(pinObj, {
              signal: s,
              peripheral_instance: `TWIM${iIdx}`,
              peripheral_type: "I2C",
              category: "peripheral",
              note: "PSEL 任意矩阵",
            });
          }
        }
        for (let pIdx = 0; pIdx < spec.pwms; pIdx++) {
          addFnUnique(pinObj, {
            signal: "CH1",
            peripheral_instance: `PWM${pIdx}`,
            peripheral_type: "PWM",
            category: "peripheral",
            note: "PSEL 任意矩阵",
          });
        }
        if (spec.i2s) {
          for (const s of ["CK", "WS", "SDIN", "SDOUT", "MCK"]) {
            addFnUnique(pinObj, {
              signal: s,
              peripheral_instance: "I2S0",
              peripheral_type: "I2S",
              category: "peripheral",
              note: "PSEL 任意矩阵",
            });
          }
        }
        if (spec.qspi) {
          for (const s of ["SCK", "CSN", "IO0", "IO1", "IO2", "IO3"]) {
            addFnUnique(pinObj, {
              signal: s,
              peripheral_instance: "QSPI0",
              peripheral_type: "QSPI",
              category: "peripheral",
              note: "PSEL 矩阵",
            });
          }
        }
      } else {
        if (upper === "D-" || upper === "USB_D-" || upper === "USBDM") {
          addFnUnique(pinObj, {
            signal: "DM",
            peripheral_instance: "USBD",
            peripheral_type: "USB_FS",
            category: "peripheral",
          });
        } else if (upper === "D+" || upper === "USB_D+" || upper === "USBDP") {
          addFnUnique(pinObj, {
            signal: "DP",
            peripheral_instance: "USBD",
            peripheral_type: "USB_FS",
            category: "peripheral",
          });
        } else if (upper === "SWDCLK" || upper === "SWDIO") {
          addFnUnique(pinObj, {
            signal: upper,
            peripheral_instance: "DEBUG",
            peripheral_type: "DEBUG",
            category: "debug",
          });
        } else if (upper === "XC1" || upper === "XC2") {
          hsePins.push(pinId);
          addFnUnique(pinObj, {
            signal: upper === "XC1" ? "OSC_IN" : "OSC_OUT",
            peripheral_instance: "HFCLK",
            peripheral_type: "OSC",
            category: "crystal",
          });
        }
      }

      pins.push(pinObj);
    }

    const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
    const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");
    const clockSpec = makeStandardClockSpec({
      hsiMhz: 64,
      lsiKhz: 32.768,
      hseMinMhz: 32,
      hseMaxMhz: 32,
      hseDefaultMhz: 32,
      hsePins,
      lsePins,
      maxFreqMhz: spec.freq,
      maxApb1Mhz: spec.freq,
      maxApb2Mhz: spec.freq,
      usbRequires48: hasUsb,
    });

    devices.push({
      id: spec.id,
      part_number: spec.part,
      vendor: "Nordic",
      series: spec.series,
      core: spec.core,
      max_freq_mhz: spec.freq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: pkgType,
      pin_count: totalPins,
      flash_kb: spec.flash,
      ram_kb: spec.ram,
      voltage_min: 1.7,
      voltage_max: 5.5,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: "full",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "modm-io/modm-devices + KiCad MCU_Nordic",
      summary: `Nordic ${spec.part} · ${spec.core} · ${spec.freq}MHz · ${spec.flash}KB Flash / ${spec.ram}KB RAM · ${pkgName}`,
      restrictions: [
        "Nordic 外设支持 PSEL 全矩阵映射；靠近射频 ANT 引脚的低频 GPIO 建议避免高速翻转 (>10kHz)",
        sym.props.Datasheet ? `官方资料: ${sym.props.Datasheet}` : null,
      ].filter(Boolean),
      peripherals,
      pins,
      clock_spec: clockSpec,
    });
  }

  return devices;
}

// ============================================================================
// 3. Microchip (AVR ATmega / ATtiny + SAM D / E / L / V)
// ============================================================================

function mapAvrSignal(sig) {
  const drv = (sig.driver || "").toLowerCase();
  const name = (sig.name || "").toLowerCase();
  const inst = sig.instance ?? "";

  if (drv === "usart" || drv === "uart") {
    if (name === "txd" || name === "tx") return { instance: `USART${inst}`, signal: "TX", ptype: "UART", category: "peripheral" };
    if (name === "rxd" || name === "rx") return { instance: `USART${inst}`, signal: "RX", ptype: "UART", category: "peripheral" };
    if (name === "xck") return { instance: `USART${inst}`, signal: "CK", ptype: "UART", category: "peripheral" };
  }
  if (drv === "spi") {
    const map = { sck: "SCK", mosi: "MOSI", miso: "MISO", ss: "NSS" };
    if (map[name]) return { instance: `SPI${inst}`, signal: map[name], ptype: "SPI", category: "peripheral" };
  }
  if (drv === "twi" || drv === "i2c") {
    if (name === "scl" || name === "sda") return { instance: `TWI${inst}`, signal: name.toUpperCase(), ptype: "I2C", category: "peripheral" };
  }
  if (drv === "usi") {
    if (name === "scl" || name === "sda") return { instance: "USI_I2C", signal: name.toUpperCase(), ptype: "I2C", category: "peripheral" };
    if (name === "di" || name === "do" || name === "usck") {
      const m = { di: "MISO", do: "MOSI", usck: "SCK" };
      return { instance: "USI_SPI", signal: m[name], ptype: "SPI", category: "peripheral" };
    }
  }
  if (drv === "tc" && name.startsWith("oc")) {
    return { instance: `TC${inst}`, signal: name.toUpperCase(), ptype: "PWM", category: "peripheral" };
  }
  if (drv === "adc" && /^\d+$/.test(name)) {
    return { instance: "ADC0", signal: `IN${name}`, ptype: "ADC", category: "analog" };
  }
  if (drv === "can") {
    if (name === "txcan" || name === "tx") return { instance: `CAN${inst}`, signal: "TX", ptype: "CAN", category: "peripheral" };
    if (name === "rxcan" || name === "rx") return { instance: `CAN${inst}`, signal: "RX", ptype: "CAN", category: "peripheral" };
  }
  if (drv === "usb" && (name === "dm" || name === "dp" || name === "d-" || name === "d+")) {
    return { instance: "USB0", signal: name.includes("m") || name.includes("-") ? "DM" : "DP", ptype: "USB_FS", category: "peripheral" };
  }
  return null;
}

function mapSamSignals(sig) {
  const drv = (sig.driver || "").toLowerCase();
  const name = (sig.name || "").toLowerCase();
  const inst = sig.instance ?? "";
  const fnTag = sig.function ? `MUX_${sig.function.toUpperCase()}` : undefined;
  const idx = sig.index ?? "";
  const out = [];

  if (drv === "sercom") {
    const padIdx = parseInt(idx, 10);
    // Microchip SERCOM: PAD0/PAD1 can be I2C SDA/SCL; PAD0..3 serve UART & SPI
    if (padIdx === 0) {
      out.push({ instance: `SERCOM${inst}_UART`, signal: "TX", ptype: "UART", category: "peripheral", note: `${fnTag || ""} PAD0`.trim() });
      out.push({ instance: `SERCOM${inst}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral", note: `${fnTag || ""} PAD0`.trim() });
      out.push({ instance: `SERCOM${inst}_SPI`, signal: "MOSI", ptype: "SPI", category: "peripheral", note: `${fnTag || ""} PAD0`.trim() });
    } else if (padIdx === 1) {
      out.push({ instance: `SERCOM${inst}_UART`, signal: "RX", ptype: "UART", category: "peripheral", note: `${fnTag || ""} PAD1`.trim() });
      out.push({ instance: `SERCOM${inst}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral", note: `${fnTag || ""} PAD1`.trim() });
      out.push({ instance: `SERCOM${inst}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral", note: `${fnTag || ""} PAD1`.trim() });
    } else if (padIdx === 2) {
      out.push({ instance: `SERCOM${inst}_UART`, signal: "RX", ptype: "UART", category: "peripheral", note: `${fnTag || ""} PAD2`.trim() });
      out.push({ instance: `SERCOM${inst}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral", note: `${fnTag || ""} PAD2`.trim() });
    } else if (padIdx === 3) {
      out.push({ instance: `SERCOM${inst}_UART`, signal: "RX", ptype: "UART", category: "peripheral", note: `${fnTag || ""} PAD3`.trim() });
      out.push({ instance: `SERCOM${inst}_SPI`, signal: "MISO", ptype: "SPI", category: "peripheral", note: `${fnTag || ""} PAD3`.trim() });
    }
    return out;
  }
  if (drv === "usart" || drv === "uart") {
    if (name === "txd" || name === "utxd") out.push({ instance: `UART${inst}`, signal: "TX", ptype: "UART", category: "peripheral", note: fnTag });
    if (name === "rxd" || name === "urxd") out.push({ instance: `UART${inst}`, signal: "RX", ptype: "UART", category: "peripheral", note: fnTag });
  } else if (drv === "twihs" || drv === "twi") {
    if (name === "twck") out.push({ instance: `TWI${inst}`, signal: "SCL", ptype: "I2C", category: "peripheral", note: fnTag });
    if (name === "twd") out.push({ instance: `TWI${inst}`, signal: "SDA", ptype: "I2C", category: "peripheral", note: fnTag });
  } else if (drv === "spi") {
    const m = { spck: "SCK", mosi: "MOSI", miso: "MISO", npcs: "NSS" };
    if (m[name]) out.push({ instance: `SPI${inst}`, signal: m[name], ptype: "SPI", category: "peripheral", note: fnTag });
  } else if (drv === "tcc" || drv === "tc" || drv === "pwm") {
    if (name === "wo" || name.startsWith("pwmh") || name.startsWith("pwml") || name.startsWith("tio")) {
      out.push({ instance: `${drv.toUpperCase()}${inst}`, signal: `CH${(parseInt(idx, 10) || 0) + 1}`, ptype: "PWM", category: "peripheral", note: fnTag });
    }
  } else if (drv === "adc" && (name === "ain" || name === "ad")) {
    out.push({ instance: `ADC${inst}`, signal: `IN${idx}`, ptype: "ADC", category: "analog", note: fnTag });
  } else if (drv === "dac" && (name === "vout" || name === "dacc")) {
    out.push({ instance: `DAC${inst}`, signal: `OUT${idx}`, ptype: "DAC", category: "analog", note: fnTag });
  } else if (drv === "usb" && (name === "dm" || name === "dp")) {
    out.push({ instance: `USB${inst}`, signal: name.toUpperCase(), ptype: "USB_FS", category: "peripheral", note: fnTag });
  } else if ((drv === "can" || drv === "mcan") && (name === "tx" || name === "rx" || name === "cantx" || name === "canrx")) {
    out.push({ instance: `CAN${inst}`, signal: name.includes("tx") ? "TX" : "RX", ptype: "CAN", category: "peripheral", note: fnTag });
  } else if (drv === "sdhc" || drv === "hsmci") {
    const m = { sdck: "CLK", sdcmd: "CMD", sddat: `D${idx}`, mcck: "CLK", mccda: "CMD", mcda: `D${idx}` };
    if (m[name]) out.push({ instance: `SDHC${inst}`, signal: m[name], ptype: "SDIO", category: "peripheral", note: fnTag });
  } else if (drv === "gmac") {
    const s = name.replace(/^g/, "").toUpperCase();
    if (["TXEN", "TXD0", "TXD1", "RXD0", "RXD1", "RXDV", "CRS_DV", "MDC", "MDIO", "TXCK"].includes(s) || s === "TXD" || s === "RXD") {
      const sigName = s === "TXD" || s === "RXD" ? `${s}${idx}` : s === "TXCK" ? "REF_CLK" : s;
      out.push({ instance: "ETH0", signal: sigName, ptype: "ETH", category: "peripheral", note: fnTag });
    }
  } else if (drv === "i2s") {
    const m = { sck: "CK", fs: "WS", sd: "SD", mck: "MCK" };
    if (m[name]) out.push({ instance: `I2S${inst}`, signal: m[name], ptype: "I2S", category: "peripheral", note: fnTag });
  } else if (drv === "qspi") {
    out.push({ instance: "QSPI0", signal: `${name.toUpperCase()}${idx}`, ptype: "QSPI", category: "peripheral", note: fnTag });
  } else if (drv === "oscctrl" || drv === "osc32kctrl" || drv === "sysctrl") {
    if (name.includes("xin") || name.includes("xout")) {
      out.push({ instance: "OSC", signal: name.toUpperCase(), ptype: "OSC", category: "crystal", note: fnTag });
    }
  }
  return out;
}

function buildModmLookup(modmSubDir, platform) {
  const entries = [];
  if (!fs.existsSync(modmSubDir)) return entries;
  for (const file of fs.readdirSync(modmSubDir)) {
    if (!file.endsWith(".xml")) continue;
    const text = fs.readFileSync(path.join(modmSubDir, file), "utf8");
    const hdr = parseModmDeviceHeader(text);
    const gpioMap = parseModmGpioSignals(text);
    // Extract all valid base names from filename + naming-schema tokens
    const baseTokens = [];
    if (platform === "avr") {
      const fam = hdr.devAttrs.family || "";
      const names = (hdr.devAttrs.name || "").split("|").filter(Boolean);
      const types = (hdr.devAttrs.type || "").split("|");
      for (const n of names) {
        for (const t of types.length ? types : [""]) {
          baseTokens.push(`at${fam}${n}${t}`.toLowerCase());
          if (fam === "90") baseTokens.push(`at90${t}${n}`.toLowerCase());
        }
      }
    } else if (platform === "sam") {
      const seriesList = (hdr.devAttrs.series || "").split("|").filter(Boolean);
      for (const s of seriesList) {
        baseTokens.push(`atsam${s}`.toLowerCase());
        baseTokens.push(`sam${s}`.toLowerCase());
      }
    }
    entries.push({ file, hdr, gpioMap, baseTokens });
  }
  return entries;
}

function inferMicrochipSpecs(partName, modmEntry, platform) {
  const u = partName.toUpperCase();
  let flashKb = 32;
  let ramKb = 2;
  let freq = 16;
  let core = "AVR 8-bit";
  let series = "AVR";

  if (platform === "avr") {
    series = u.startsWith("ATTINY") ? "ATtiny" : u.startsWith("ATMEGA") ? "ATmega" : "AVR";
    freq = modmEntry?.hdr.fcpuHz ? Math.round(modmEntry.hdr.fcpuHz / 1e6) : 16;
    // Parse flash size from ATmega328 -> 32KB, ATmega2560 -> 256KB, ATtiny85 -> 8KB
    const fm = u.match(/^AT(?:MEGA|TINY|90(?:CAN|USB|PWM))(\d+)/);
    if (fm) {
      const code = fm[1];
      const knownFlash = [
        ["2560", 256, 8], ["2561", 256, 8], ["1280", 128, 8], ["1281", 128, 8], ["1284", 128, 16], ["128", 128, 4],
        ["640", 64, 8], ["644", 64, 4], ["64", 64, 4], ["328", 32, 2], ["324", 32, 2], ["32", 32, 2],
        ["168", 16, 1], ["164", 16, 1], ["16", 16, 1], ["88", 8, 1], ["85", 8, 0.5], ["84", 8, 0.5], ["8", 8, 1],
        ["48", 4, 0.5], ["45", 4, 0.25], ["44", 4, 0.25], ["25", 2, 0.125], ["24", 2, 0.125], ["13", 1, 0.064], ["10", 1, 0.032],
      ];
      for (const [pref, fl, rm] of knownFlash) {
        if (code.startsWith(pref)) {
          flashKb = fl;
          ramKb = Math.max(1, Math.round(rm));
          break;
        }
      }
    }
  } else {
    // Microchip SAM: ATSAMD21G18A -> series SAMD21, flash code 18 => 256KB
    const sm = u.match(/^AT?(SAM[A-Z]\d{2})([A-Z])(\d{2})/);
    series = sm ? sm[1] : "SAM";
    const flashCode = sm ? parseInt(sm[3], 10) : 18;
    const flashMap = { 13: 8, 14: 16, 15: 32, 16: 64, 17: 128, 18: 256, 19: 512, 20: 1024, 21: 2048 };
    flashKb = flashMap[flashCode] || 256;
    if (series.startsWith("SAMD5") || series.startsWith("SAME5")) {
      core = "ARM Cortex-M4F";
      freq = 120;
      ramKb = flashKb >= 1024 ? 256 : flashKb >= 512 ? 192 : 128;
    } else if (series.startsWith("SAME7") || series.startsWith("SAMS7") || series.startsWith("SAMV7")) {
      core = "ARM Cortex-M7";
      freq = 300;
      ramKb = flashKb >= 2048 ? 384 : 256;
    } else if (series.startsWith("SAMG")) {
      core = "ARM Cortex-M4F";
      freq = 120;
      ramKb = 160;
    } else {
      core = "ARM Cortex-M0+";
      freq = 48;
      ramKb = Math.max(4, Math.min(32, Math.floor(flashKb / 8)));
    }
  }
  return { flashKb, ramKb, freq, core, series };
}

export function parseAllMicrochipDevices(modmDir, kicadDir) {
  const avrModm = buildModmLookup(path.join(modmDir, "devices", "avr"), "avr");
  const samModm = buildModmLookup(path.join(modmDir, "devices", "sam"), "sam");

  const sources = [
    { dir: "MCU_Microchip_ATmega.kicad_symdir", platform: "avr", modm: avrModm },
    { dir: "MCU_Microchip_ATtiny.kicad_symdir", platform: "avr", modm: avrModm },
    { dir: "MCU_Microchip_SAMD.kicad_symdir", platform: "sam", modm: samModm },
    { dir: "MCU_Microchip_SAME.kicad_symdir", platform: "sam", modm: samModm },
    { dir: "MCU_Microchip_SAML.kicad_symdir", platform: "sam", modm: samModm },
    { dir: "MCU_Microchip_SAMV.kicad_symdir", platform: "sam", modm: samModm },
  ];

  const devices = [];
  const dedupeKeySet = new Set();

  for (const src of sources) {
    const syms = loadKicadSymDir(path.join(kicadDir, src.dir));
    for (const sym of [...syms.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      if (!sym.pins || sym.pins.length < 6) continue;
      const lowerName = sym.name.toLowerCase();

      // Match modm-devices XML by longest matching base token
      let matched = null;
      let bestLen = 0;
      for (const entry of src.modm) {
        for (const tok of entry.baseTokens) {
          if (lowerName.startsWith(tok) && tok.length > bestLen) {
            bestLen = tok.length;
            matched = entry;
          }
        }
      }
      if (!matched) continue;

      const pkgName = extractPackageFromFootprint(sym.props.Footprint, sym.pins.length);
      const pkgType = classifyPackageType(pkgName);
      const specs = inferMicrochipSpecs(sym.name, matched, src.platform);

      // Deduplicate speed/temp/reel suffixes that share identical (basePart, package)
      const basePart = sym.name.replace(/[-_](?:8|10|16|20)?[A-Z]{1,4}$/i, "").toUpperCase();
      const dedupeKey = `${basePart}__${pkgName}`;
      if (dedupeKeySet.has(dedupeKey)) continue;
      dedupeKeySet.add(dedupeKey);

      // Clean perimeter pins (drop central EP pad on 1EP QFN)
      const sortedPins = [...sym.pins]
        .filter((p) => p.number.toUpperCase() !== "EP")
        .sort((a, b) => {
          const na = parseInt(a.number, 10);
          const nb = parseInt(b.number, 10);
          if (/^\d+$/.test(a.number) && /^\d+$/.test(b.number)) return na - nb;
          return a.number.localeCompare(b.number, undefined, { numeric: true });
        });
      const isNum = sortedPins.every((p) => /^\d+$/.test(p.number));
      const hasEp = (sym.props.Footprint || "").includes("1EP") && isNum && sortedPins.length % 2 === 1;
      const perimeterPins = hasEp ? sortedPins.slice(0, -1) : sortedPins;
      const totalPins = perimeterPins.length;

      const pins = [];
      const usedIds = new Set();
      const hsePins = [];
      const lsePins = [];

      for (let i = 0; i < perimeterPins.length; i++) {
        const kp = perimeterPins[i];
        const rawName = kp.name.replace(/^~\{(.+)\}$/, "$1");
        const gpioMatch = rawName.match(/\b(P[A-K]\d{1,2})\b/i);
        const isGpio = Boolean(gpioMatch);
        const gpioName = isGpio ? gpioMatch[1].toUpperCase() : rawName;
        const kind = isGpio ? "gpio" : classifyPinKind(rawName, kp.type);
        const { side, order } = computePinSideAndOrder(kp.number, i, totalPins, pkgType);

        let pinId = isGpio ? gpioName : `${rawName.replace(/[^A-Za-z0-9_.+-]/g, "_")}_${kp.number}`;
        if (usedIds.has(pinId)) pinId = `${pinId}_${kp.number}`;
        usedIds.add(pinId);

        const pinObj = {
          id: pinId,
          physical_pin: kp.number,
          gpio_name: gpioName,
          side,
          order,
          kind,
          functions: [],
        };

        if (isGpio) {
          // Lookup both exact (PA00) and unpadded (PA0) keys in modm gpioMap
          const port = gpioName[1];
          const pnum = parseInt(gpioName.slice(2), 10);
          const pad2 = `P${port}${String(pnum).padStart(2, "0")}`;
          const pad1 = `P${port}${pnum}`;
          const rawSigs = matched.gpioMap.get(pad2) || matched.gpioMap.get(pad1) || [];
          for (const s of rawSigs) {
            if (src.platform === "avr") {
              const mapped = mapAvrSignal(s);
              if (mapped) {
                addFnUnique(pinObj, {
                  signal: mapped.signal,
                  peripheral_instance: mapped.instance,
                  peripheral_type: mapped.ptype,
                  category: mapped.category,
                });
              }
            } else {
              for (const mapped of mapSamSignals(s)) {
                addFnUnique(pinObj, {
                  signal: mapped.signal,
                  peripheral_instance: mapped.instance,
                  peripheral_type: mapped.ptype,
                  category: mapped.category,
                  note: mapped.note,
                });
                if (mapped.ptype === "OSC") {
                  if (mapped.signal.includes("32")) lsePins.push(pinId);
                  else hsePins.push(pinId);
                }
              }
            }
          }
          // Check symbol-name annotations (XTAL1/2, RESET, SWCLK/SWDIO)
          const u = rawName.toUpperCase();
          if (u.includes("XTAL1") || u.includes("XTAL2")) {
            hsePins.push(pinId);
            addFnUnique(pinObj, {
              signal: u.includes("XTAL1") ? "OSC_IN" : "OSC_OUT",
              peripheral_instance: "OSC",
              peripheral_type: "OSC",
              category: "crystal",
            });
          }
          if (u.includes("RESET")) {
            pinObj.is_strapping = true;
            pinObj.strapping_note = "复用 RESET 复位脚，作 GPIO 需配置熔丝位";
          }
        } else {
          const u = rawName.toUpperCase();
          if (u === "D-" || u === "USB_D-") {
            addFnUnique(pinObj, { signal: "DM", peripheral_instance: "USB0", peripheral_type: "USB_FS", category: "peripheral" });
          } else if (u === "D+" || u === "USB_D+") {
            addFnUnique(pinObj, { signal: "DP", peripheral_instance: "USB0", peripheral_type: "USB_FS", category: "peripheral" });
          }
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      if (peripherals.length === 0) continue;

      const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS");
      const clockSpec = makeStandardClockSpec({
        hsiMhz: src.platform === "avr" ? 8 : 48,
        lsiKhz: 32.768,
        hseMinMhz: 1,
        hseMaxMhz: src.platform === "avr" ? 20 : 32,
        hseDefaultMhz: src.platform === "avr" ? 16 : 12,
        hsePins: [...new Set(hsePins)],
        lsePins: [...new Set(lsePins)],
        maxFreqMhz: specs.freq,
        maxApb1Mhz: specs.freq,
        maxApb2Mhz: specs.freq,
        usbRequires48: hasUsb,
      });

      devices.push({
        id: sanitizeId(sym.name),
        part_number: sym.name,
        vendor: "Microchip",
        series: specs.series,
        core: specs.core,
        max_freq_mhz: specs.freq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: totalPins,
        flash_kb: specs.flashKb,
        ram_kb: specs.ramKb,
        voltage_min: src.platform === "avr" ? 1.8 : 1.62,
        voltage_max: src.platform === "avr" ? 5.5 : 3.63,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "modm-io/modm-devices + KiCad MCU_Microchip",
        summary: `Microchip ${sym.name} · ${specs.core} · ${specs.freq}MHz · ${specs.flashKb}KB Flash / ${specs.ramKb}KB RAM · ${pkgName}`,
        restrictions: [
          src.platform === "sam" ? "SERCOM 串行引擎支持按 PAD 配置为 UART / I2C / SPI" : null,
          sym.props.Datasheet ? `官方数据手册: ${sym.props.Datasheet}` : null,
        ].filter(Boolean),
        peripherals,
        pins,
        clock_spec: clockSpec,
      });
    }
  }

  return devices;
}
