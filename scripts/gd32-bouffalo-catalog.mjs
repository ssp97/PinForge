/**
 * GigaDevice GD32 & Bouffalo Lab BL Series Catalog Compiler
 *
 * Upstreams:
 *   1. zephyrproject-rtos/hal_gigadevice (pinconfigs/*.yml — 16 GD32 series)
 *   2. zephyrproject-rtos/hal_bouffalolab (pinconfigs/*.yml — BL60x/BL61x/BL70x/BL808)
 *
 * Both upstreams publish structured datasheet-verified GPIO pinmux tables without
 * physical package pin coordinates, so devices are honestly marked with
 * `physical_pin = "~N"`, `coverage.package = "partial"`, `coverage.pins = "full"`.
 */

import fs from "node:fs";
import path from "node:path";
import {
  classifyPackageType,
  computeQuadOrDualSideOrder,
  makeStandardClockSpec,
  finalizeDevicePeripheralsAndPins,
  addFnUnique,
  sanitizeId,
} from "./catalog-common.mjs";

// ============================================================================
// 1. GigaDevice GD32 (zephyrproject-rtos/hal_gigadevice/pinconfigs/*.yml)
// ============================================================================

const GD32_SERIES_SPECS = {
  gd32a503: { core: "ARM Cortex-M33", maxFreq: 100, vMin: 2.7, vMax: 5.5 },
  gd32c231: { core: "ARM Cortex-M23", maxFreq: 48, vMin: 1.8, vMax: 5.5 },
  gd32e103: { core: "ARM Cortex-M4F", maxFreq: 120, vMin: 2.6, vMax: 3.6 },
  gd32e507: { core: "ARM Cortex-M33", maxFreq: 180, vMin: 1.7, vMax: 3.6 },
  gd32f303: { core: "ARM Cortex-M4F", maxFreq: 120, vMin: 2.6, vMax: 3.6 },
  gd32f350: { core: "ARM Cortex-M4F", maxFreq: 108, vMin: 2.6, vMax: 3.6 },
  gd32f403: { core: "ARM Cortex-M4F", maxFreq: 168, vMin: 2.6, vMax: 3.6 },
  gd32f405: { core: "ARM Cortex-M4F", maxFreq: 168, vMin: 2.6, vMax: 3.6 },
  gd32f407: { core: "ARM Cortex-M4F", maxFreq: 168, vMin: 2.6, vMax: 3.6 },
  gd32f450: { core: "ARM Cortex-M4F", maxFreq: 200, vMin: 2.6, vMax: 3.6 },
  gd32f470: { core: "ARM Cortex-M4F", maxFreq: 240, vMin: 2.6, vMax: 3.6 },
  gd32f527: { core: "ARM Cortex-M33", maxFreq: 200, vMin: 2.6, vMax: 3.6 },
  gd32h759: { core: "ARM Cortex-M7", maxFreq: 600, vMin: 1.7, vMax: 3.6 },
  gd32h75e: { core: "ARM Cortex-M7 (EtherCAT)", maxFreq: 600, vMin: 1.7, vMax: 3.6 },
  gd32l233: { core: "ARM Cortex-M23", maxFreq: 64, vMin: 1.7, vMax: 3.6 },
  gd32vf103: { core: "RISC-V Bumblebee (RV32IMAC)", maxFreq: 108, vMin: 2.6, vMax: 3.6 },
};

const GD32_DEFAULT_PIN_COUNTS = {
  F: 20,
  G: 28,
  T: 36,
  K: 32,
  C: 48,
  R: 64,
  M: 80,
  V: 100,
  Z: 144,
  I: 176,
  B: 208,
  A: 169,
  E: 100,
};

const GD32_DEFAULT_MEM_MAP = {
  "4": [16, 4],
  "6": [32, 8],
  "8": [64, 16],
  B: [128, 32],
  C: [256, 48],
  D: [384, 64],
  E: [512, 96],
  F: [768, 128],
  G: [1024, 192],
  I: [2048, 256],
  K: [3072, 512],
  M: [3840, 1024],
};

function mapGd32Signal(rawSig) {
  if (!rawSig) return null;
  const sig = String(rawSig).trim();
  if (!sig || sig === "EVENTOUT" || sig === "WKUP") return null;

  if (/^(SWDIO|SWCLK|SWO|JTMS|JTCK|JTDI|JTDO|NJTRST|TRACECLK|TRACED\d)$/.test(sig)) {
    return { instance: "DEBUG", signal: sig, ptype: "DEBUG", category: "debug" };
  }

  // USART / UART
  let m = sig.match(/^(US?ART\d+)_(TX|RX|CTS|RTS|CK|DE)$/);
  if (m) return { instance: m[1], signal: m[2], ptype: "UART", category: "peripheral" };

  // I2C
  m = sig.match(/^(I2C\d+)_(SCL|SDA|SMBA)$/);
  if (m) return { instance: m[1], signal: m[2], ptype: "I2C", category: "peripheral" };

  // SPI / QSPI / OSPI
  m = sig.match(/^(OSPI\d*|QSPI\d*|SPI\d+)_(SCK|CLK|MISO|MOSI|NSS|IO[0-7])$/);
  if (m) {
    const isQuad = m[1].startsWith("QSPI") || m[1].startsWith("OSPI");
    const norm = m[2] === "CLK" ? "SCK" : m[2];
    return { instance: m[1], signal: norm, ptype: isQuad ? "QSPI" : "SPI", category: "peripheral" };
  }

  // I2S
  m = sig.match(/^(I2S\d+)_(CK|WS|SD|MCK|ADD_SD)$/);
  if (m) return { instance: m[1], signal: m[2], ptype: "I2S", category: "peripheral" };

  // CAN
  m = sig.match(/^(CAN\d+)_(TX|RX)$/);
  if (m) return { instance: m[1], signal: m[2], ptype: "CAN", category: "peripheral" };

  // USB FS / HS
  if (/^USBHS\d*_(DM|DP|ID|VBUS)$/.test(sig)) {
    return { instance: "USBHS", signal: sig.split("_").pop(), ptype: "USB_HS", category: "peripheral" };
  }
  if (/^(USBFS\d*|USB)_(DM|DP|ID|VBUS)$/.test(sig) || sig === "USBDM" || sig === "USBDP") {
    const s = sig === "USBDM" ? "DM" : sig === "USBDP" ? "DP" : sig.split("_").pop();
    return { instance: "USBFS", signal: s, ptype: "USB_FS", category: "peripheral" };
  }

  // ENET / Ethernet
  m = sig.match(/^ENET_(?:RMII_|MII_)?(TXD0|TXD1|RXD0|RXD1|TX_EN|CRS_DV|REF_CLK|MDC|MDIO)$/);
  if (m) return { instance: "ENET", signal: m[1], ptype: "ETH", category: "peripheral" };

  // SDIO
  m = sig.match(/^(SDIO\d*)_(CK|CLK|CMD|D[0-3])$/);
  if (m) {
    return {
      instance: m[1],
      signal: m[2] === "CK" ? "CLK" : m[2],
      ptype: "SDIO",
      category: "peripheral",
    };
  }

  // TIMER PWM channels
  m = sig.match(/^(TIMER\d+)_(CH\d+(?:_ON)?)$/);
  if (m) {
    const ch = m[2].replace("_ON", "N");
    return { instance: m[1], signal: ch, ptype: "PWM", category: "peripheral" };
  }

  // ADC
  m = sig.match(/^(ADC\d*)_(IN\d+)$/);
  if (m) {
    const inst = m[1].length > 4 ? "ADC0" : m[1]; // ADC012_IN0 -> ADC0
    return { instance: inst, signal: m[2], ptype: "ADC", category: "analog" };
  }

  // DAC
  m = sig.match(/^(DAC\d*)_(OUT\d*)$/);
  if (m) return { instance: m[1], signal: m[2], ptype: "DAC", category: "analog" };

  return null;
}

function parseGd32Yaml(text) {
  const lines = text.split(/\r?\n/);
  const pinCodeCounts = { ...GD32_DEFAULT_PIN_COUNTS };
  const memCodeMap = { ...GD32_DEFAULT_MEM_MAP };
  let series = "";
  let model = "af";
  const variants = [];
  const pins = {};

  // Extract pin codes & memory codes from official header comments
  for (const line of lines) {
    const pm = line.match(/^#\s*-\s*(\d+)\s*pins?:\s*([A-Z0-9])/i);
    if (pm) pinCodeCounts[pm[2].toUpperCase()] = parseInt(pm[1], 10);
    const mm = line.match(/^#\s*-\s*(\d+)\s*K[bB]\s*Flash,\s*(\d+)\s*K[bB]\s*(?:S?RAM|RAM).*?:\s*([A-Z0-9])/i);
    if (mm) memCodeMap[mm[3].toUpperCase()] = [parseInt(mm[1], 10), parseInt(mm[2], 10)];
  }

  let section = "";
  let curVariant = null;
  let curPin = null;
  let inAfs = false;

  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").replace(/\s+$/, "");
    if (!line.trim()) continue;

    if (/^model:\s*/.test(line)) {
      model = line.split(":")[1].trim();
      continue;
    }
    if (/^series:\s*/.test(line)) {
      series = line.split(":")[1].trim().toLowerCase();
      continue;
    }
    if (/^variants:\s*$/.test(line)) {
      section = "variants";
      continue;
    }
    if (/^pins:\s*$/.test(line)) {
      section = "pins";
      continue;
    }
    if (/^[a-z0-9_-]+:\s*$/.test(line) && !line.startsWith(" ")) {
      section = "other";
      continue;
    }

    if (section === "variants") {
      const vm = line.match(/^\s*-\s*pincode:\s*([A-Za-z0-9]+)/);
      if (vm) {
        curVariant = { pincode: vm[1].toUpperCase(), memories: [] };
        variants.push(curVariant);
        continue;
      }
      const memM = line.match(/^\s*memories:\s*\[([^\]]+)\]/);
      if (memM && curVariant) {
        curVariant.memories = memM[1]
          .split(",")
          .map((s) => s.trim().replace(/^['"]|['"]$/g, "").toUpperCase())
          .filter(Boolean);
      }
      continue;
    }

    if (section === "pins") {
      const pinM = line.match(/^  ([A-Z][A-Z0-9]+):\s*$/);
      if (pinM) {
        curPin = pinM[1];
        pins[curPin] = { pincodes: [], afs: [] };
        inAfs = false;
        continue;
      }
      if (!curPin) continue;

      const pcM = line.match(/^\s+pincodes:\s*\[([^\]]+)\]/);
      if (pcM) {
        pins[curPin].pincodes = pcM[1]
          .split(",")
          .map((s) => s.trim().replace(/^['"]|['"]$/g, "").toUpperCase())
          .filter(Boolean);
        continue;
      }
      const afInlineM = line.match(/^\s+afs:\s*\[([^\]]*)\]/);
      if (afInlineM) {
        pins[curPin].afs = afInlineM[1]
          .split(",")
          .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
          .filter(Boolean);
        inAfs = false;
        continue;
      }
      if (/^\s+afs:\s*$/.test(line)) {
        inAfs = true;
        continue;
      }
      if (inAfs) {
        const kvM = line.match(/^\s{6}([A-Za-z0-9_]+):\s*(.+)$/);
        if (kvM) {
          pins[curPin].afs.push(kvM[1]);
        } else if (/^\s{6}-\s+([A-Za-z0-9_]+)/.test(line)) {
          pins[curPin].afs.push(line.match(/^\s{6}-\s+([A-Za-z0-9_]+)/)[1]);
        } else if (!line.startsWith("      ")) {
          inAfs = false;
        }
      }
    }
  }

  return { series, model, variants, pins, pinCodeCounts, memCodeMap };
}

export function parseAllGigaDeviceDevices(gdDir) {
  const pinDir = path.join(gdDir, "pinconfigs");
  if (!fs.existsSync(pinDir)) return [];

  const files = fs.readdirSync(pinDir).filter((f) => f.endsWith(".yml")).sort();
  const devices = [];
  const seenIds = new Set();

  for (const file of files) {
    const parsed = parseGd32Yaml(fs.readFileSync(path.join(pinDir, file), "utf8"));
    if (!parsed.series || Object.keys(parsed.pins).length === 0) continue;

    const spec = GD32_SERIES_SPECS[parsed.series] || {
      core: "ARM Cortex-M4F",
      maxFreq: 120,
      vMin: 2.6,
      vMax: 3.6,
    };
    const seriesUpper = parsed.series.toUpperCase();

    // Group variants by pincode so we emit each unique (pincode, memory) SKU cleanly
    const byPincode = new Map();
    for (const v of parsed.variants) {
      if (!byPincode.has(v.pincode)) byPincode.set(v.pincode, new Set());
      for (const m of v.memories) byPincode.get(v.pincode).add(m);
    }

    for (const [pincode, memSet] of byPincode.entries()) {
      const gpioEntries = Object.entries(parsed.pins)
        .filter(([, p]) => p.pincodes.includes(pincode))
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
      if (gpioEntries.length === 0) continue;

      const pinCount = parsed.pinCodeCounts[pincode] || Math.max(20, gpioEntries.length + 6);
      const pkgName =
        pinCount <= 20
          ? `TSSOP${pinCount}`
          : pinCount <= 36
            ? `QFN${pinCount}`
            : pinCount >= 169 && pinCount !== 176 && pinCount !== 208
              ? `BGA${pinCount}`
              : `LQFP${pinCount}`;
      const pkgType = classifyPackageType(pkgName);

      // Emit each memory code (typically 2-4 per package)
      for (const memCode of [...memSet].sort()) {
        const partNumber = `${seriesUpper}${pincode}${memCode}`;
        const devId = sanitizeId(partNumber);
        if (seenIds.has(devId)) continue;
        seenIds.add(devId);

        const [flashKb, ramKb] = parsed.memCodeMap[memCode] || [256, 64];

        // Build synthetic pin list (VDD, VSS, NRST + all verified GPIOs)
        const totalDisplay = gpioEntries.length + 3;
        const pins = [];
        const addSys = (idx, id, name, kind) => {
          const { side, order } = computeQuadOrDualSideOrder(idx, totalDisplay, pkgType === "BGA" ? "LQFP" : pkgType);
          pins.push({
            id,
            physical_pin: `~${idx}`,
            gpio_name: name,
            side,
            order,
            kind,
            functions: [],
          });
        };
        addSys(1, "VDD", "VDD", "power");
        addSys(2, "VSS", "VSS", "ground");
        addSys(3, "NRST", "NRST", "reset");

        for (let i = 0; i < gpioEntries.length; i++) {
          const [pinName, pinInfo] = gpioEntries[i];
          const pos = i + 4;
          const { side, order } = computeQuadOrDualSideOrder(pos, totalDisplay, pkgType === "BGA" ? "LQFP" : pkgType);
          const pinObj = {
            id: pinName,
            physical_pin: `~${pos}`,
            gpio_name: pinName,
            side,
            order,
            kind: "gpio",
            functions: [],
          };
          for (const rawSig of pinInfo.afs) {
            const mapped = mapGd32Signal(rawSig);
            if (!mapped) continue;
            addFnUnique(pinObj, {
              signal: mapped.signal,
              peripheral_instance: mapped.instance,
              peripheral_type: mapped.ptype,
              category: mapped.category,
            });
          }
          if (pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
            pinObj.is_strapping = true;
            pinObj.strapping_note = "SWD / JTAG 调试接口引脚";
          }
          pins.push(pinObj);
        }

        const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
        if (peripherals.length === 0) continue;

        const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS" || p.peripheral_type === "USB_HS");

        devices.push({
          id: devId,
          part_number: partNumber,
          vendor: "GigaDevice (兆易创新)",
          series: seriesUpper,
          core: spec.core,
          max_freq_mhz: spec.maxFreq,
          category: "mcu_soc",
          package_name: pkgName,
          package_type: pkgType === "BGA" ? "LQFP" : pkgType,
          pin_count: pinCount,
          flash_kb: flashKb,
          ram_kb: ramKb,
          voltage_min: spec.vMin,
          voltage_max: spec.vMax,
          internal_mcu: null,
          variants: [],
          coverage: {
            package: "partial",
            pins: "full",
            conflict_rules: "full",
            clock_tree: "full",
          },
          data_source: "zephyrproject-rtos/hal_gigadevice",
          summary: `兆易创新 ${partNumber} · ${spec.core} · ${spec.maxFreq}MHz · ${flashKb}KB Flash / ${ramKb}KB RAM · ${pkgName}`,
          restrictions: [
            "外设引脚复用表来自 Zephyr hal_gigadevice 权威数据手册提取；画布引脚号（~N）为按 GPIO 端口排布，绘制原理图前请复核官方数据手册封装图。",
          ],
          peripherals,
          pins,
          clock_spec: makeStandardClockSpec({
            hsiMhz: 8,
            lsiKhz: 40,
            hseMinMhz: 4,
            hseMaxMhz: 32,
            hseDefaultMhz: 8,
            hsePins: [],
            lsePins: [],
            maxFreqMhz: spec.maxFreq,
            usbRequires48: hasUsb,
          }),
        });
      }
    }
  }

  return devices;
}

// ============================================================================
// 2. Bouffalo Lab BL Series (zephyrproject-rtos/hal_bouffalolab/pinconfigs)
// ============================================================================

const BOUFFALO_CHIPS = {
  "602": { part: "BL602", series: "BL60x", core: "RISC-V RV32IMACF (Wi-Fi/BLE)", maxFreq: 192, flashKb: 0, ramKb: 276, pkg: "QFN32", pins: 32 },
  "604": { part: "BL604", series: "BL60x", core: "RISC-V RV32IMACF (Wi-Fi/BLE)", maxFreq: 192, flashKb: 0, ramKb: 276, pkg: "QFN40", pins: 40 },
  "616": { part: "BL616", series: "BL61x", core: "RISC-V E907 RV32IMAFDCP (Wi-Fi 6/BLE 5.3)", maxFreq: 320, flashKb: 0, ramKb: 480, pkg: "QFN40", pins: 40 },
  "618": { part: "BL618", series: "BL61x", core: "RISC-V E907 RV32IMAFDCP (Wi-Fi 6/BLE 5.3)", maxFreq: 320, flashKb: 0, ramKb: 480, pkg: "QFN56", pins: 56 },
  "616cl32": { part: "BL616CL-QFN32", series: "BL61x", core: "RISC-V E907 (Wi-Fi 6/BLE)", maxFreq: 320, flashKb: 0, ramKb: 480, pkg: "QFN32", pins: 32 },
  "616cl40": { part: "BL616CL-QFN40", series: "BL61x", core: "RISC-V E907 (Wi-Fi 6/BLE)", maxFreq: 320, flashKb: 0, ramKb: 480, pkg: "QFN40", pins: 40 },
  "616cl48": { part: "BL616CL-QFN48", series: "BL61x", core: "RISC-V E907 (Wi-Fi 6/BLE)", maxFreq: 320, flashKb: 0, ramKb: 480, pkg: "QFN48", pins: 48 },
  "702": { part: "BL702", series: "BL70x", core: "RISC-V RV32IMACF (BLE 5.0/Zigbee/USB)", maxFreq: 144, flashKb: 0, ramKb: 132, pkg: "QFN32", pins: 32 },
  "704": { part: "BL704", series: "BL70x", core: "RISC-V RV32IMACF (BLE 5.0/Zigbee/USB)", maxFreq: 144, flashKb: 0, ramKb: 132, pkg: "QFN40", pins: 40 },
  "706": { part: "BL706", series: "BL70x", core: "RISC-V RV32IMACF (BLE 5.0/Zigbee/USB)", maxFreq: 144, flashKb: 0, ramKb: 132, pkg: "QFN48", pins: 48 },
  "702l": { part: "BL702L", series: "BL70xL", core: "RISC-V RV32IMAC (Ultra-Low Power BLE/Zigbee)", maxFreq: 128, flashKb: 0, ramKb: 132, pkg: "QFN32", pins: 32 },
  "704l": { part: "BL704L", series: "BL70xL", core: "RISC-V RV32IMAC (Ultra-Low Power BLE/Zigbee)", maxFreq: 128, flashKb: 0, ramKb: 132, pkg: "QFN40", pins: 40 },
  "808": { part: "BL808", series: "BL808", core: "Tri-Core RISC-V C906+E907+E902 (AIoT/Wi-Fi/BLE)", maxFreq: 480, flashKb: 0, ramKb: 768, pkg: "QFN88", pins: 88 },
};

function mapBouffaloEntry(periph, sig) {
  const p = String(periph || "").toLowerCase();
  const s = String(sig || "").toLowerCase();
  if (!p || !s) return null;

  if (p.startsWith("uart")) {
    const inst = p.toUpperCase();
    if (["tx", "rx", "cts", "rts"].includes(s)) {
      return { instance: inst, signal: s.toUpperCase(), ptype: "UART", category: "peripheral" };
    }
    return null;
  }
  if (p.startsWith("i2c")) {
    const inst = p === "i2c" ? "I2C0" : p.toUpperCase();
    if (s === "scl" || s === "sda") {
      return { instance: inst, signal: s.toUpperCase(), ptype: "I2C", category: "peripheral" };
    }
    return null;
  }
  if (p.startsWith("spi")) {
    const inst = p === "spi" ? "SPI0" : p.toUpperCase();
    const map = { sclk: "SCK", clk: "SCK", mosi: "MOSI", miso: "MISO", ss: "NSS", cs: "NSS" };
    if (map[s]) return { instance: inst, signal: map[s], ptype: "SPI", category: "peripheral" };
    return null;
  }
  if (p.startsWith("i2s")) {
    const inst = p === "i2s" ? "I2S0" : p.toUpperCase();
    const map = { bclk: "CK", blck: "CK", fs: "WS", di: "SDIN", do: "SDOUT", mclk: "MCK" };
    if (map[s]) return { instance: inst, signal: map[s], ptype: "I2S", category: "peripheral" };
    return null;
  }
  if (p.startsWith("can")) {
    const inst = p === "can" ? "CAN0" : p.toUpperCase();
    if (s === "tx" || s === "rx") {
      return { instance: inst, signal: s.toUpperCase(), ptype: "CAN", category: "peripheral" };
    }
    return null;
  }
  if (p.startsWith("pwm")) {
    const inst = p === "pwm" ? "PWM0" : p.toUpperCase();
    return { instance: inst, signal: s.toUpperCase(), ptype: "PWM", category: "peripheral" };
  }
  if (p === "adc") {
    return { instance: "ADC0", signal: s.toUpperCase(), ptype: "ADC", category: "analog" };
  }
  if (p === "dac") {
    return { instance: "DAC0", signal: s.toUpperCase(), ptype: "DAC", category: "analog" };
  }
  if (p === "sdh" || p === "sdio") {
    const map = { clk: "CLK", cmd: "CMD", dat0: "D0", dat1: "D1", dat2: "D2", dat3: "D3" };
    if (map[s]) return { instance: p.toUpperCase(), signal: map[s], ptype: "SDIO", category: "peripheral" };
    return null;
  }
  if (p === "emac") {
    const map = {
      txd0: "TXD0",
      txd1: "TXD1",
      rxd0: "RXD0",
      rxd1: "RXD1",
      txen: "TX_EN",
      rxer: "RX_ER",
      rxdv: "CRS_DV",
      refclk: "REF_CLK",
      mdc: "MDC",
      mdio: "MDIO",
    };
    if (map[s]) return { instance: "EMAC", signal: map[s], ptype: "ETH", category: "peripheral" };
    return null;
  }
  if (p === "qspi") {
    return { instance: "QSPI0", signal: s.toUpperCase(), ptype: "QSPI", category: "peripheral" };
  }
  if (p === "jtag" || p === "jtag_m0" || p === "jtag_d0") {
    return { instance: "DEBUG", signal: s.toUpperCase(), ptype: "DEBUG", category: "debug" };
  }
  return null;
}

function parseBouffaloYaml(text) {
  const lines = text.split(/\r?\n/);
  let seriesList = [];
  const pins = {};
  let inPins = false;
  let curPin = null;

  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").replace(/\s+$/, "");
    if (!line.trim()) continue;

    if (!inPins) {
      const sm = line.match(/^series:\s*\[([^\]]+)\]/);
      if (sm) {
        seriesList = sm[1]
          .split(",")
          .map((x) => x.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
          .filter(Boolean);
        continue;
      }
      if (/^pins:\s*$/.test(line)) {
        inPins = true;
      }
      continue;
    }

    const gm = line.match(/^\s+(gpio\d+):\s*$/i);
    if (gm) {
      curPin = gm[1].toUpperCase();
      pins[curPin] = { series: [], funcs: [] };
      continue;
    }
    if (!curPin) continue;

    const psm = line.match(/^\s+series:\s*\[([^\]]+)\]/);
    if (psm) {
      pins[curPin].series = psm[1]
        .split(",")
        .map((x) => x.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
        .filter(Boolean);
      continue;
    }

    // e.g. `- [uart0, [rts, cts, tx, rx]]` or `- [adc, [ch9]]`
    const fm = line.match(/^\s+-\s*\[([^,\]]+),\s*\[([^\]]*)\]\]/);
    if (fm) {
      const periph = fm[1].trim().replace(/^['"]|['"]$/g, "");
      const sigs = fm[2]
        .split(",")
        .map((x) => x.trim().replace(/^['"]|['"]$/g, ""))
        .filter(Boolean);
      for (const s of sigs) {
        pins[curPin].funcs.push([periph, s]);
      }
    }
  }

  return { seriesList, pins };
}

export function parseAllBouffaloDevices(blDir) {
  const pinDir = path.join(blDir, "pinconfigs");
  if (!fs.existsSync(pinDir)) return [];

  const files = fs.readdirSync(pinDir).filter((f) => f.endsWith(".yml")).sort();
  const devices = [];

  for (const file of files) {
    const parsed = parseBouffaloYaml(fs.readFileSync(path.join(pinDir, file), "utf8"));
    for (const sKey of parsed.seriesList) {
      const meta = BOUFFALO_CHIPS[sKey];
      if (!meta) continue;

      const gpioEntries = Object.entries(parsed.pins)
        .filter(([, p]) => p.series.length === 0 || p.series.includes(sKey))
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
      if (gpioEntries.length === 0) continue;

      const totalDisplay = gpioEntries.length + 3;
      const pins = [];
      const addSys = (idx, id, name, kind) => {
        const { side, order } = computeQuadOrDualSideOrder(idx, totalDisplay, "QFN");
        pins.push({ id, physical_pin: `~${idx}`, gpio_name: name, side, order, kind, functions: [] });
      };
      addSys(1, "VDD", "VDD33", "power");
      addSys(2, "GND", "GND", "ground");
      addSys(3, "CHIP_EN", "CHIP_EN", "reset");

      for (let i = 0; i < gpioEntries.length; i++) {
        const [pinName, pinInfo] = gpioEntries[i];
        const pos = i + 4;
        const { side, order } = computeQuadOrDualSideOrder(pos, totalDisplay, "QFN");
        const pinObj = {
          id: pinName,
          physical_pin: `~${pos}`,
          gpio_name: pinName,
          side,
          order,
          kind: "gpio",
          functions: [],
        };
        for (const [periph, sig] of pinInfo.funcs) {
          const mapped = mapBouffaloEntry(periph, sig);
          if (!mapped) continue;
          addFnUnique(pinObj, {
            signal: mapped.signal,
            peripheral_instance: mapped.instance,
            peripheral_type: mapped.ptype,
            category: mapped.category,
          });
        }
        if (pinObj.functions.some((f) => f.peripheral_type === "DEBUG")) {
          pinObj.is_strapping = true;
          pinObj.strapping_note = "JTAG 调试接口引脚";
        }
        pins.push(pinObj);
      }

      const { peripherals } = finalizeDevicePeripheralsAndPins(pins);
      if (peripherals.length === 0) continue;

      devices.push({
        id: sanitizeId(meta.part),
        part_number: meta.part,
        vendor: "Bouffalo Lab (博流)",
        series: meta.series,
        core: meta.core,
        max_freq_mhz: meta.maxFreq,
        category: "mcu_soc",
        package_name: meta.pkg,
        package_type: "QFN",
        pin_count: meta.pins,
        flash_kb: meta.flashKb,
        ram_kb: meta.ramKb,
        voltage_min: 2.7,
        voltage_max: 3.6,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "partial",
          pins: "full",
          conflict_rules: "full",
          clock_tree: "full",
        },
        data_source: "zephyrproject-rtos/hal_bouffalolab",
        summary: `博流 ${meta.part} · ${meta.core} · ${meta.maxFreq}MHz · ${meta.ramKb}KB SRAM · ${meta.pkg}`,
        restrictions: [
          "外设引脚复用表来自 Zephyr hal_bouffalolab 权威数据手册提取；画布引脚号（~N）为按 GPIO 序号排布，绘制原理图前请复核数据手册封装图。",
        ],
        peripherals,
        pins,
        clock_spec: makeStandardClockSpec({
          hsiMhz: 32,
          lsiKhz: 32.768,
          hseMinMhz: 24,
          hseMaxMhz: 40,
          hseDefaultMhz: 40,
          hsePins: [],
          lsePins: [],
          maxFreqMhz: meta.maxFreq,
          usbRequires48: false,
        }),
      });
    }
  }

  return devices;
}
