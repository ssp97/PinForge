/**
 * Espressif ESP32 Full-Series Catalog Compiler for PinForge
 *
 * Consumes two authoritative official Espressif upstream repositories:
 *   1. espressif/kicad-libraries
 *        - symbols/Espressif.kicad_sym (official SoC, WROOM/WROVER/MINI/SOLO/PICO module & DevKit symbols)
 *        - footprints/Espressif.pretty/*.kicad_mod (exact 2D physical pad positions)
 *   2. esp-rs/esp-hal (esp-metadata/devices/<chip>/{soc.toml, gpio.toml, clocks.toml})
 *        - official per-SoC peripheral inventory, IO_MUX functions, ADC/DAC/Touch/USB/LP channels,
 *          GPIO Matrix signal routability, strapping/input_only/flash/PSRAM pin limitations.
 */

import fs from "node:fs";
import path from "node:path";

// ============================================================================
// 1. Official ESP32 Family Metadata & Clock Tree Specifications
// ============================================================================

const ESP32_FAMILY_SPECS = {
  esp32: {
    series: "ESP32",
    core: "Dual Xtensa LX6",
    maxFreq: 240,
    ramKb: 520,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 4 (2.4GHz) + BT 4.2 / BLE",
    defaultXtalMhz: 40,
    xtalMinMhz: 26,
    xtalMaxMhz: 40,
    hasEmac: true,
    hasSdmmc: true,
    sdmmcViaMatrix: false,
    hasDac: true,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: false,
    uartCount: 3,
    i2cCount: 2,
    spiList: ["SPI2", "SPI3"],
    i2sCount: 2,
    twaiCount: 1,
    pwmChannels: 8,
    clock: {
      hsi_mhz: 8.0,
      lsi_khz: 150.0,
      hse_min_mhz: 26.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 240.0,
      max_ahb_mhz: 240.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 120],
      pllp_options: [2, 3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: false,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      0: "BOOT 启动模式 Strapping 脚（拉低进入串口下载模式）",
      2: "BOOT 启动模式 Strapping 脚（下载模式需浮空或拉低）",
      5: "SDIO 从机时序 Strapping 脚（默认上拉）",
      12: "MTDI / VDD_SDIO 内部 Flash 电压选择 Strapping 脚（拉高变为 1.8V，慎用外部上拉！）",
      15: "MTDO / 启动日志输出控制 Strapping 脚",
    },
  },
  esp32s2: {
    series: "ESP32-S2",
    core: "Xtensa LX7",
    maxFreq: 240,
    ramKb: 320,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 4 (2.4GHz)",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: false,
    sdmmcViaMatrix: false,
    hasDac: true,
    hasUsbFs: true,
    hasUsbHs: false,
    hasUsj: false,
    uartCount: 2,
    i2cCount: 2,
    spiList: ["SPI2", "SPI3"],
    i2sCount: 1,
    twaiCount: 1,
    pwmChannels: 8,
    clock: {
      hsi_mhz: 8.0,
      lsi_khz: 90.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 240.0,
      max_ahb_mhz: 240.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 120],
      pllp_options: [2, 3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      0: "BOOT 启动模式 Strapping 脚（拉低进入下载模式）",
      45: "VDD_SPI 电压选择 Strapping 脚（0=3.3V, 1=1.8V）",
      46: "BOOT / ROM 日志控制 Strapping 脚（仅输入，默认下拉）",
    },
  },
  esp32s3: {
    series: "ESP32-S3",
    core: "Dual Xtensa LX7",
    maxFreq: 240,
    ramKb: 512,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 4 (2.4GHz) + BLE 5.0",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: true,
    sdmmcViaMatrix: true,
    hasDac: false,
    hasUsbFs: true,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 3,
    i2cCount: 2,
    spiList: ["SPI2", "SPI3"],
    i2sCount: 2,
    twaiCount: 1,
    pwmChannels: 8,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 240.0,
      max_ahb_mhz: 240.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [2, 3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      0: "BOOT 启动模式 Strapping 脚（拉低进入下载模式）",
      3: "JTAG 信号源选择 Strapping 脚",
      45: "VDD_SPI 电压选择 Strapping 脚（0=3.3V, 1=1.8V）",
      46: "BOOT / ROM 打印控制 Strapping 脚（默认下拉）",
    },
  },
  esp32s31: {
    series: "ESP32-S31",
    core: "Dual RISC-V 32-bit",
    maxFreq: 320,
    ramKb: 512,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 6 + BLE 5.4 / BT + 802.15.4",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: true,
    hasSdmmc: true,
    sdmmcViaMatrix: false,
    hasDac: true,
    hasUsbFs: false,
    hasUsbHs: true,
    hasUsj: true,
    uartCount: 4,
    i2cCount: 2,
    spiList: ["SPI2", "SPI3"],
    i2sCount: 2,
    twaiCount: 2,
    pwmChannels: 8,
    clock: {
      hsi_mhz: 20.0,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 320.0,
      max_ahb_mhz: 160.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 960.0,
      pllm_range: [1, 10],
      plln_range: [8, 120],
      pllp_options: [2, 3, 4],
      pllq_options: [10, 16, 20],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {},
  },
  esp32c2: {
    series: "ESP32-C2",
    core: "RISC-V 32-bit",
    maxFreq: 120,
    ramKb: 272,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 4 (2.4GHz) + BLE 5.0",
    defaultXtalMhz: 40,
    xtalMinMhz: 26,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: false,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: false,
    uartCount: 2,
    i2cCount: 1,
    spiList: ["SPI2"],
    i2sCount: 0,
    twaiCount: 0,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 26.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 120.0,
      max_ahb_mhz: 120.0,
      max_apb1_mhz: 40.0,
      max_apb2_mhz: 40.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [4, 6],
      pllq_options: [10],
      usb_requires_48mhz: false,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      8: "BOOT 启动模式 Strapping 脚（下载模式需保持高电平）",
      9: "BOOT 下载模式 Strapping 脚（拉低进入串口下载模式）",
    },
  },
  esp32c3: {
    series: "ESP32-C3",
    core: "RISC-V 32-bit",
    maxFreq: 160,
    ramKb: 400,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 4 (2.4GHz) + BLE 5.0",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: false,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 2,
    i2cCount: 1,
    spiList: ["SPI2"],
    i2sCount: 1,
    twaiCount: 1,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 160.0,
      max_ahb_mhz: 160.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      2: "BOOT 启动模式 Strapping 脚（上电时不可下拉）",
      8: "BOOT / ROM 打印控制 Strapping 脚（下载模式需为高电平）",
      9: "BOOT 下载模式 Strapping 脚（拉低进入 USB/串口下载模式）",
    },
  },
  esp32c5: {
    series: "ESP32-C5",
    core: "RISC-V 32-bit",
    maxFreq: 240,
    ramKb: 384,
    vMin: 3.0,
    vMax: 3.6,
    radio: "双频 Wi-Fi 6 (2.4/5GHz) + BLE 5.0 + 802.15.4",
    defaultXtalMhz: 48,
    xtalMinMhz: 48,
    xtalMaxMhz: 48,
    hasEmac: false,
    hasSdmmc: true,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 2,
    i2cCount: 1,
    spiList: ["SPI2"],
    i2sCount: 1,
    twaiCount: 2,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 48.0,
      hse_max_mhz: 48.0,
      hse_default_mhz: 48.0,
      max_sysclk_mhz: 240.0,
      max_ahb_mhz: 80.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [2, 3, 4],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      2: "MTMS / 启动模式 Strapping 脚",
      7: "SDIO / 启动模式 Strapping 脚",
      27: "BOOT 启动模式 Strapping 脚",
      28: "BOOT 下载模式 Strapping 脚（拉低进入下载模式）",
    },
  },
  esp32c6: {
    series: "ESP32-C6",
    core: "RISC-V 32-bit",
    maxFreq: 160,
    ramKb: 512,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 6 (2.4GHz) + BLE 5.0 + Zigbee/Thread",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: true,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 2,
    i2cCount: 1,
    spiList: ["SPI2"],
    i2sCount: 1,
    twaiCount: 2,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 160.0,
      max_ahb_mhz: 160.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      4: "MTMS / SDIO 采样沿 Strapping 脚",
      5: "MTDI / SDIO 采样沿 Strapping 脚",
      8: "BOOT / ROM 打印控制 Strapping 脚（下载模式需为高电平）",
      9: "BOOT 下载模式 Strapping 脚（拉低进入下载模式）",
      15: "JTAG 信号源选择 Strapping 脚",
    },
  },
  esp32c61: {
    series: "ESP32-C61",
    core: "RISC-V 32-bit",
    maxFreq: 160,
    ramKb: 320,
    vMin: 3.0,
    vMax: 3.6,
    radio: "Wi-Fi 6 (2.4GHz) + BLE 5.0",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: false,
    hasSdmmc: true,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 3,
    i2cCount: 1,
    spiList: ["SPI2"],
    i2sCount: 1,
    twaiCount: 0,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 17.5,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 160.0,
      max_ahb_mhz: 160.0,
      max_apb1_mhz: 80.0,
      max_apb2_mhz: 80.0,
      vco_min_mhz: 320.0,
      vco_max_mhz: 480.0,
      pllm_range: [1, 10],
      plln_range: [8, 200],
      pllp_options: [3, 4, 6],
      pllq_options: [10],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      8: "BOOT 启动模式 Strapping 脚",
      9: "BOOT 下载模式 Strapping 脚（拉低进入下载模式）",
    },
  },
  esp32h2: {
    series: "ESP32-H2",
    core: "RISC-V 32-bit",
    maxFreq: 96,
    ramKb: 320,
    vMin: 3.0,
    vMax: 3.6,
    radio: "BLE 5.3 + Zigbee/Thread (802.15.4)",
    defaultXtalMhz: 32,
    xtalMinMhz: 32,
    xtalMaxMhz: 32,
    hasEmac: false,
    hasSdmmc: false,
    sdmmcViaMatrix: false,
    hasDac: false,
    hasUsbFs: false,
    hasUsbHs: false,
    hasUsj: true,
    uartCount: 2,
    i2cCount: 2,
    spiList: ["SPI2"],
    i2sCount: 1,
    twaiCount: 1,
    pwmChannels: 6,
    clock: {
      hsi_mhz: 8.0,
      lsi_khz: 136.0,
      hse_min_mhz: 32.0,
      hse_max_mhz: 32.0,
      hse_default_mhz: 32.0,
      max_sysclk_mhz: 96.0,
      max_ahb_mhz: 96.0,
      max_apb1_mhz: 32.0,
      max_apb2_mhz: 32.0,
      vco_min_mhz: 96.0,
      vco_max_mhz: 192.0,
      pllm_range: [1, 8],
      plln_range: [4, 48],
      pllp_options: [2, 3, 4],
      pllq_options: [4],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      2: "BOOT 启动模式 Strapping 脚",
      8: "BOOT 启动模式 Strapping 脚（下载模式需保持高电平）",
      9: "BOOT 下载模式 Strapping 脚（拉低进入下载模式）",
      25: "JTAG / 启动模式 Strapping 脚",
    },
  },
  esp32p4: {
    series: "ESP32-P4",
    core: "Dual RISC-V HP + LP",
    maxFreq: 400,
    ramKb: 768,
    vMin: 3.0,
    vMax: 3.6,
    radio: "高性能多媒体 MCU（无射频）",
    defaultXtalMhz: 40,
    xtalMinMhz: 40,
    xtalMaxMhz: 40,
    hasEmac: true,
    hasSdmmc: true,
    sdmmcViaMatrix: true,
    hasDac: false,
    hasUsbFs: true,
    hasUsbHs: true,
    hasUsj: true,
    uartCount: 5,
    i2cCount: 2,
    spiList: ["SPI2", "SPI3"],
    i2sCount: 3,
    twaiCount: 3,
    pwmChannels: 8,
    clock: {
      hsi_mhz: 20.0,
      lsi_khz: 136.0,
      hse_min_mhz: 40.0,
      hse_max_mhz: 40.0,
      hse_default_mhz: 40.0,
      max_sysclk_mhz: 400.0,
      max_ahb_mhz: 200.0,
      max_apb1_mhz: 100.0,
      max_apb2_mhz: 100.0,
      vco_min_mhz: 400.0,
      vco_max_mhz: 960.0,
      pllm_range: [1, 10],
      plln_range: [10, 120],
      pllp_options: [1, 2, 3, 4],
      pllq_options: [10, 12, 16, 20],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    },
    strappingNotes: {
      34: "BOOT / ROM 打印控制 Strapping 脚",
      35: "BOOT 下载模式 Strapping 脚（拉低进入下载模式）",
      36: "BOOT 模式 Strapping 脚",
      37: "BOOT 模式 Strapping 脚",
      38: "BOOT 模式 Strapping 脚",
    },
  },
};

// ============================================================================
// 2. Parse esp-metadata/devices/<chip>/gpio.toml
// ============================================================================

function parseInlineMap(str) {
  const out = {};
  const re = /(\d+)\s*=\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    out[Number(m[1])] = m[2];
  }
  return out;
}

function parseEspMetadata(espHalDir) {
  const devicesDir = path.join(espHalDir, "esp-metadata", "devices");
  const result = new Map();
  if (!fs.existsSync(devicesDir)) return result;

  for (const chipKey of fs.readdirSync(devicesDir)) {
    const dir = path.join(devicesDir, chipKey);
    const gpioPath = path.join(dir, "gpio.toml");
    const socPath = path.join(dir, "soc.toml");
    if (!fs.existsSync(gpioPath) || !fs.existsSync(socPath)) continue;

    const gpioText = fs.readFileSync(gpioPath, "utf8");
    const pinsByNum = new Map();

    // Parse each `{ pin = N, ... }` entry inside `pins = [ ... ]`
    const pinsBlockMatch = gpioText.match(/pins\s*=\s*\[([\s\S]*?)\n\]/);
    if (pinsBlockMatch) {
      const lines = pinsBlockMatch[1].split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.replace(/#.*$/, "").trim();
        const pm = line.match(/^\{\s*pin\s*=\s*(\d+)/);
        if (!pm) continue;
        const pinNum = Number(pm[1]);
        const fnMatch = line.match(/functions\s*=\s*\{([^}]*)\}/);
        const anaMatch = line.match(/analog\s*=\s*\{([^}]*)\}/);
        const lpMatch = line.match(/lp\s*=\s*\{([^}]*)\}/);
        const limMatch = line.match(/limitations\s*=\s*\[([^\]]*)\]/);

        const functions = fnMatch ? parseInlineMap(fnMatch[1]) : {};
        const analog = anaMatch ? parseInlineMap(anaMatch[1]) : {};
        const lp = lpMatch ? parseInlineMap(lpMatch[1]) : {};
        const limitations = limMatch
          ? [...limMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
          : [];

        pinsByNum.set(pinNum, {
          pinNum,
          functions: Object.values(functions),
          analog: Object.values(analog),
          lp: Object.values(lp),
          limitations,
        });
      }
    }

    result.set(chipKey, {
      chipKey,
      pinsByNum,
    });
  }

  return result;
}

// ============================================================================
// 3. Parse espressif/kicad-libraries Symbols & Footprints
// ============================================================================

function expandKicadPinNumber(raw) {
  const s = String(raw || "").trim();
  const bracket = s.match(/^\[(.*)\]$/);
  const inner = bracket ? bracket[1] : s;
  const out = [];
  for (const part of inner.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)-(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let k = a; k <= b; k++) out.push(String(k));
    } else {
      out.push(trimmed);
    }
  }
  return out;
}

function parseEspKicadSymbols(symPath) {
  const text = fs.readFileSync(symPath, "utf8");
  const rawSymbols = new Map();

  const re = /^\s{1,4}\(symbol\s+"([^"]+)"/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const name = m[1];
    if (/_\d+_\d+$/.test(name)) continue;
    const start = m.index + m[0].indexOf("(");
    let depth = 0;
    let i = start;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        i++;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\") i++;
          i++;
        }
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    const block = text.slice(start, i + 1);
    const ext = block.match(/\(extends\s+"([^"]+)"\)/)?.[1] || null;
    const footprint = block.match(/\(property\s+"Footprint"\s+"([^"]*)"/)?.[1] || "";
    const description = block.match(/\(property\s+"Description"\s+"([^"]*)"/)?.[1] || "";

    const pinsByNum = new Map();
    const pinRe =
      /\(pin\s+(\w+)\s+\w+\s+\(at\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\)[\s\S]*?\(name\s+"([^"]*)"[\s\S]*?\(number\s+"([^"]*)"/g;
    let pm;
    while ((pm = pinRe.exec(block)) !== null) {
      const pinType = pm[1];
      const pinName = pm[5].trim();
      const nums = expandKicadPinNumber(pm[6]);
      for (const num of nums) {
        if (!pinsByNum.has(num)) {
          pinsByNum.set(num, { number: num, name: pinName, type: pinType });
        }
      }
    }

    rawSymbols.set(name, {
      name,
      extendsName: ext,
      footprint,
      description,
      pinsByNum,
    });
  }

  // Resolve `(extends "...")` inheritance
  for (const sym of rawSymbols.values()) {
    if (sym.extendsName && rawSymbols.has(sym.extendsName)) {
      const parent = rawSymbols.get(sym.extendsName);
      if (sym.pinsByNum.size === 0) {
        sym.pinsByNum = new Map(parent.pinsByNum);
      }
      if (!sym.footprint) sym.footprint = parent.footprint;
      if (!sym.description) sym.description = parent.description;
    }
  }

  return rawSymbols;
}

function parseKicadFootprintPads(fpFilePath) {
  if (!fpFilePath || !fs.existsSync(fpFilePath)) return null;
  const txt = fs.readFileSync(fpFilePath, "utf8");
  const pads = new Map();
  const re = /\(pad\s+"([^"]*)"\s+\w+\s+\w+\s+\(at\s+([-\d.]+)\s+([-\d.]+)/g;
  let m;
  while ((m = re.exec(txt)) !== null) {
    const num = m[1].trim();
    if (!num) continue;
    if (!pads.has(num)) {
      pads.set(num, { number: num, x: Number(m[2]), y: Number(m[3]) });
    }
  }
  return pads.size > 0 ? [...pads.values()] : null;
}

// ============================================================================
// 4. Device Classification, Variants, & Layout Geometry
// ============================================================================

function inferChipKey(symName) {
  const u = symName.toUpperCase();
  if (u.startsWith("ESP8266") || u.startsWith("ESP8285")) return null;
  if (u.startsWith("ESP8684") || u.startsWith("ESP32-C2")) return "esp32c2";
  if (u.startsWith("ESP8685") || u.startsWith("ESP32-C3")) return "esp32c3";
  if (u.startsWith("ESP32-C61")) return "esp32c61";
  if (u.startsWith("ESP32-C6")) return "esp32c6";
  if (u.startsWith("ESP32-C5")) return "esp32c5";
  if (u.startsWith("ESP32-H2")) return "esp32h2";
  if (u.startsWith("ESP32-P4")) return "esp32p4";
  if (u.startsWith("ESP32-S31")) return "esp32s31";
  if (u.startsWith("ESP32-S3")) return "esp32s3";
  if (u.startsWith("ESP32-S2")) return "esp32s2";
  if (u.startsWith("ESP32")) return "esp32";
  return null;
}

function inferCategory(partNumber) {
  const u = partNumber.toUpperCase();
  if (u.includes("DEVKIT") || u.includes("SAOLA")) return "dev_board";
  if (u.includes("WROOM") || u.includes("WROVER") || u.includes("MINI") || u.includes("SOLO")) {
    return "module_core";
  }
  return "mcu_soc";
}

function makeOctalPsramReservations(reason) {
  return [
    { pin_id: "GPIO35", reason },
    { pin_id: "GPIO36", reason },
    { pin_id: "GPIO37", reason },
  ];
}

function buildOfficialModuleVariants(partNumber, chipKey) {
  const u = partNumber.toUpperCase();
  const ramKb = ESP32_FAMILY_SPECS[chipKey].ramKb;
  const v = (id, name, flash_kb, psram_kb, internal_occupied_pins = [], notes = []) => ({
    id,
    name,
    flash_kb,
    ram_kb: ramKb,
    psram_kb,
    internal_occupied_pins,
    notes,
  });

  if (u.startsWith("ESP32-S3-WROOM-1")) {
    const r8Msg = "该引脚已连接模组内部 Octal PSRAM，无法分配给外部信号。";
    return [
      v("N4", `${partNumber}-N4 (4MB Quad Flash / 无 PSRAM)`, 4096, 0, [], ["GPIO35/36/37 可自由分配给外部外设"]),
      v("N8", `${partNumber}-N8 (8MB Quad Flash / 无 PSRAM)`, 8192, 0, [], ["GPIO35/36/37 可自由分配给外部外设"]),
      v("N16", `${partNumber}-N16 (16MB Quad Flash / 无 PSRAM)`, 16384, 0, [], ["GPIO35/36/37 可自由分配给外部外设"]),
      v("N8R2", `${partNumber}-N8R2 (8MB Flash + 2MB Quad PSRAM)`, 8192, 2048, [], ["Quad PSRAM 复用内部 SPI 总线，GPIO35/36/37 仍可用"]),
      v("N8R8", `${partNumber}-N8R8 (8MB Flash + 8MB Octal PSRAM)`, 8192, 8192, makeOctalPsramReservations(r8Msg), ["Octal PSRAM 内部占用 GPIO35 / GPIO36 / GPIO37，不可外部分配"]),
      v("N16R8", `${partNumber}-N16R8 (16MB Flash + 8MB Octal PSRAM)`, 16384, 8192, makeOctalPsramReservations(r8Msg), ["Octal PSRAM 内部占用 GPIO35 / GPIO36 / GPIO37，不可外部分配"]),
    ];
  }

  if (u.startsWith("ESP32-S3-WROOM-2")) {
    const octMsg = "该引脚已连接模组内部 1.8V Octal Flash / Octal PSRAM，无法分配给外部信号。";
    return [
      v("N16R8V", `${partNumber}-N16R8V (16MB Octal Flash + 8MB Octal PSRAM, 1.8V)`, 16384, 8192, makeOctalPsramReservations(octMsg), ["全系采用 1.8V Octal Flash + Octal PSRAM，内部占用 GPIO35/36/37"]),
      v("N32R8V", `${partNumber}-N32R8V (32MB Octal Flash + 8MB Octal PSRAM, 1.8V)`, 32768, 8192, makeOctalPsramReservations(octMsg), ["全系采用 1.8V Octal Flash + Octal PSRAM，内部占用 GPIO35/36/37"]),
      v("N32R16V", `${partNumber}-N32R16V (32MB Octal Flash + 16MB Octal PSRAM, 1.8V)`, 32768, 16384, makeOctalPsramReservations(octMsg), ["全系采用 1.8V Octal Flash + Octal PSRAM，内部占用 GPIO35/36/37"]),
    ];
  }

  if (u.startsWith("ESP32-S3-MINI-1")) {
    return [
      v("N8", `${partNumber}-N8 (8MB Flash / 无 PSRAM)`, 8192, 0, [], ["封装内集成 8MB Flash"]),
      v("N4R2", `${partNumber}-N4R2 (4MB Flash + 2MB Quad PSRAM)`, 4096, 2048, [], ["封装内集成 4MB Flash + 2MB Quad PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-WROOM-32")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["内置 ESP32-D0WD-V3 与 4MB SPI Flash"]),
      v("N8", `${partNumber}-N8 (8MB Flash)`, 8192, 0, [], ["内置 ESP32-D0WD-V3 与 8MB SPI Flash"]),
      v("N16", `${partNumber}-N16 (16MB Flash)`, 16384, 0, [], ["内置 ESP32-D0WD-V3 与 16MB SPI Flash"]),
    ];
  }

  if (u.startsWith("ESP32-WROVER-")) {
    return [
      v("N4R8", `${partNumber}-N4R8 (4MB Flash + 8MB PSRAM)`, 4096, 8192, [], ["内置 8MB PSRAM，GPIO16/GPIO17 内部连接 PSRAM 未引出"]),
      v("N8R8", `${partNumber}-N8R8 (8MB Flash + 8MB PSRAM)`, 8192, 8192, [], ["内置 8MB PSRAM，GPIO16/GPIO17 内部连接 PSRAM 未引出"]),
      v("N16R8", `${partNumber}-N16R8 (16MB Flash + 8MB PSRAM)`, 16384, 8192, [], ["内置 8MB PSRAM，GPIO16/GPIO17 内部连接 PSRAM 未引出"]),
    ];
  }

  if (u.startsWith("ESP32-MINI-1")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash, 85°C)`, 4096, 0, [], ["基于 ESP32-U4WDH SiP"]),
      v("H4", `${partNumber}-H4 (4MB Flash, 105°C 高温版)`, 4096, 0, [], ["支持 105°C 工业温度范围"]),
    ];
  }

  if (u.startsWith("ESP32-PICO-MINI-02")) {
    return [
      v("N8R2", `${partNumber} (8MB Flash + 2MB PSRAM)`, 8192, 2048, [], ["基于 ESP32-PICO-V3-02 SiP，内置 8MB Flash + 2MB PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-S2-MINI-2") || u.startsWith("ESP32-S2-SOLO")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["4MB 内置 SPI Flash"]),
      v("N4R2", `${partNumber}-N4R2 (4MB Flash + 2MB PSRAM)`, 4096, 2048, [], ["4MB Flash + 2MB PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-S2-MINI-1") || u.startsWith("ESP32-S2-WROOM")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["4MB SPI Flash"]),
    ];
  }

  if (u.startsWith("ESP32-S2-WROVER")) {
    return [
      v("N4R2", `${partNumber}-N4R2 (4MB Flash + 2MB PSRAM)`, 4096, 2048, [], ["4MB Flash + 2MB PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-C3-MINI-1") || u.startsWith("ESP32-C3-WROOM-02")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash, 85°C)`, 4096, 0, [], ["内置 4MB Flash"]),
      v("H4", `${partNumber}-H4 (4MB Flash, 105°C 高温版)`, 4096, 0, [], ["支持 105°C 工业温度范围"]),
    ];
  }

  if (u.startsWith("ESP8684-WROOM-02")) {
    return [
      v("N2", `${partNumber}-N2 (2MB Flash, 85°C)`, 2048, 0, [], ["基于 ESP32-C2 (ESP8684)，内置 2MB Flash"]),
      v("N4", `${partNumber}-N4 (4MB Flash, 85°C)`, 4096, 0, [], ["基于 ESP32-C2 (ESP8684)，内置 4MB Flash"]),
      v("H4", `${partNumber}-H4 (4MB Flash, 105°C 高温版)`, 4096, 0, [], ["支持 105°C 工业温度范围"]),
    ];
  }

  if (u.startsWith("ESP32-C5-WROOM-1") || u.startsWith("ESP32-C5-MINI-1")) {
    const psramNote = "该引脚在带 PSRAM 规格中内部连接 PSRAM CS，不可外部分配。";
    const psramRes = [{ pin_id: "GPIO15", reason: psramNote }];
    return [
      v("N4", `${partNumber}-N4 (4MB Flash / 无 PSRAM)`, 4096, 0, [], ["双频 Wi-Fi 6 + BLE 5.0 + 802.15.4"]),
      v("N8", `${partNumber}-N8 (8MB Flash / 无 PSRAM)`, 8192, 0, [], ["双频 Wi-Fi 6 + BLE 5.0 + 802.15.4"]),
      v("N8R4", `${partNumber}-N8R4 (8MB Flash + 4MB PSRAM)`, 8192, 4096, psramRes, ["含 4MB PSRAM"]),
      v("N16R8", `${partNumber}-N16R8 (16MB Flash + 8MB PSRAM)`, 16384, 8192, psramRes, ["含 8MB PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-C6-WROOM-1")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["Wi-Fi 6 + BLE 5.0 + Zigbee/Thread"]),
      v("N8", `${partNumber}-N8 (8MB Flash)`, 8192, 0, [], ["Wi-Fi 6 + BLE 5.0 + Zigbee/Thread"]),
      v("N16", `${partNumber}-N16 (16MB Flash)`, 16384, 0, [], ["Wi-Fi 6 + BLE 5.0 + Zigbee/Thread"]),
    ];
  }

  if (u.startsWith("ESP32-C6-MINI-1")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash, 85°C)`, 4096, 0, [], ["Wi-Fi 6 + BLE 5.0 + Zigbee/Thread 超小模组"]),
      v("H4", `${partNumber}-H4 (4MB Flash, 105°C 高温版)`, 4096, 0, [], ["支持 105°C 工业温度范围"]),
    ];
  }

  if (u.startsWith("ESP32-C61-WROOM-1")) {
    return [
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["Wi-Fi 6 + BLE 5.0"]),
      v("N8R2", `${partNumber}-N8R2 (8MB Flash + 2MB PSRAM)`, 8192, 2048, [], ["8MB Flash + 2MB PSRAM"]),
    ];
  }

  if (u.startsWith("ESP32-H2-MINI-1") || u.startsWith("ESP32-H2-WROOM-02C")) {
    return [
      v("N2", `${partNumber}-N2 (2MB Flash)`, 2048, 0, [], ["BLE 5.3 + Zigbee/Thread 模组"]),
      v("N4", `${partNumber}-N4 (4MB Flash)`, 4096, 0, [], ["BLE 5.3 + Zigbee/Thread 模组"]),
    ];
  }

  if (u.startsWith("ESP32-S31-WROOM-")) {
    return [
      v("N8R8", `${partNumber}-N8R8 (8MB Flash + 8MB PSRAM)`, 8192, 8192, [], ["双核 RISC-V + Wi-Fi 6 + BLE 5.4 + 802.15.4"]),
      v("N16R8", `${partNumber}-N16R8 (16MB Flash + 8MB PSRAM)`, 16384, 8192, [], ["双核 RISC-V + Wi-Fi 6 + BLE 5.4 + 802.15.4"]),
    ];
  }

  return [];
}

function inferDefaultFlashKb(partNumber, category, variants) {
  if (variants.length > 0) return variants[0].flash_kb;
  const u = partNumber.toUpperCase();
  if (u.includes("FH4") || u.includes("U4WDH") || u.includes("PICO-V3") || u.includes("ESP8685") || u.includes("WROOM-06")) {
    return 4096;
  }
  if (u.includes("S3-PICO-1")) return 8192;
  if (u.includes("ESP8684")) return 2048;
  if (category === "dev_board") return 8192;
  if (category === "module_core") return 4096;
  return 0; // External SPI Flash on bare SoC
}

function inferInternalMcu(partNumber, chipKey, category) {
  if (category === "mcu_soc") return null;
  const u = partNumber.toUpperCase();
  if (category === "dev_board") {
    if (u.startsWith("ESP32-S3-DEVKITC")) return "ESP32-S3-WROOM-1";
    if (u.startsWith("ESP32-C3-DEVKITC-02")) return "ESP32-C3-WROOM-02";
    if (u.startsWith("ESP32-C3-DEVKITM-1")) return "ESP32-C3-MINI-1";
    if (u.startsWith("ESP32-C5-DEVKITC")) return "ESP32-C5-WROOM-1";
    if (u.startsWith("ESP32-C6-DEVKITC-1")) return "ESP32-C6-WROOM-1";
    if (u.startsWith("ESP32-C6-DEVKITM-1")) return "ESP32-C6-MINI-1";
    if (u.startsWith("ESP32-S2-DEVKITC-1")) return "ESP32-S2-SOLO";
    if (u.startsWith("ESP32-S2-DEVKITM")) return "ESP32-S2-MINI-1";
    if (u.startsWith("ESP32-S2-SAOLA")) return "ESP32-S2-WROVER";
    if (u.startsWith("ESP32-DEVKITM-1")) return "ESP32-MINI-1";
    if (u.startsWith("ESP32-DEVKITC")) return "ESP32-WROOM-32E";
  }
  const map = {
    esp32: u.includes("PICO") ? "ESP32-PICO-V3-02 (SiP)" : u.includes("MINI") ? "ESP32-U4WDH (QFN-48)" : "ESP32-D0WD-V3 (QFN-48)",
    esp32s2: u.includes("MINI") ? "ESP32-S2FN4R2 (QFN-56)" : "ESP32-S2 (QFN-56)",
    esp32s3: u.includes("MINI") ? "ESP32-S3FN8 (QFN-56)" : "ESP32-S3 (QFN-56)",
    esp32s31: "ESP32-S31 (QFN-80)",
    esp32c2: "ESP8684 / ESP32-C2 (QFN-24)",
    esp32c3: u.includes("ESP8685") ? "ESP8685 / ESP32-C3 (QFN-28)" : "ESP32-C3 (QFN-32)",
    esp32c5: "ESP32-C5 (QFN-48)",
    esp32c6: "ESP32-C6 (QFN-40)",
    esp32c61: "ESP32-C61 (QFN-40)",
    esp32h2: "ESP32-H2 (QFN-32)",
    esp32p4: "ESP32-P4 (QFN-104)",
  };
  return map[chipKey] || ESP32_FAMILY_SPECS[chipKey].series;
}

// ============================================================================
// 5. Physical Pad Layout Engine (from official .kicad_mod geometry)
// ============================================================================

function computeEspPadLayout(fpPads, symPinsByNum, category, footprintStr) {
  // Determine whether a pad is an internal/thermal ground pad to exclude from perimeter ring
  const isThermalGndName = (nm) => {
    const u = (nm || "").toUpperCase();
    return u === "GND_THERMAL" || u === "EPAD" || u === "EP";
  };

  if (!fpPads || fpPads.length === 0) {
    // Fallback for bare QFN/LGA symbols using standard KiCad Package_DFN_QFN footprints
    const entries = [...symPinsByNum.values()]
      .filter((p) => /^\d+$/.test(p.number))
      .sort((a, b) => Number(a.number) - Number(b.number));
    const maxNum = entries.length > 0 ? Number(entries[entries.length - 1].number) : 0;
    const hasEpad =
      entries.length > 0 &&
      (maxNum === 25 || maxNum === 29 || maxNum === 33 || maxNum === 41 || maxNum === 49 || maxNum === 57 || maxNum === 81 || maxNum === 105) &&
      entries[entries.length - 1].name.toUpperCase().includes("GND");
    const perimeter = hasEpad ? entries.slice(0, -1) : entries;
    const total = perimeter.length;
    const perSide = Math.ceil(total / 4);
    const placed = [];
    for (let idx = 0; idx < perimeter.length; idx++) {
      const p = perimeter[idx];
      let side = "left";
      let order = idx;
      if (idx < perSide) {
        side = "left";
        order = idx;
      } else if (idx < perSide * 2) {
        side = "bottom";
        order = idx - perSide;
      } else if (idx < perSide * 3) {
        side = "right";
        order = perSide * 3 - 1 - idx;
      } else {
        side = "top";
        order = total - 1 - idx;
      }
      placed.push({ number: p.number, side, order });
    }
    return { placed, hasEpad, innerLgaCount: 0, totalPhysicalPads: entries.length };
  }

  // Geometry-driven classification from official .kicad_mod pad (x, y)
  const xs = fpPads.map((p) => p.x);
  const ys = fpPads.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  // Check if pads lie strictly on 2 vertical rails (DevKits, WROVER-E, C3-WROOM-02, C6-WROOM-1, etc.)
  const edgeTol = 0.32;
  let hasEpad = false;
  const left = [];
  const right = [];
  const bottom = [];
  const top = [];
  const innerFunctional = [];

  // Identify corner mechanical GND pads on MINI modules (e.g., pads 50-53 at exact outer corners with same name GND)
  // and thermal pads in the interior.
  for (const pad of fpPads) {
    const symPin = symPinsByNum.get(pad.number);
    const pinName = symPin ? symPin.name : "NC";
    const isGnd = pinName.toUpperCase() === "GND" || isThermalGndName(pinName);

    const dxL = Math.abs(pad.x - minX);
    const dxR = Math.abs(pad.x - maxX);
    const dyT = Math.abs(pad.y - minY);
    const dyB = Math.abs(pad.y - maxY);

    const onL = dxL <= edgeTol;
    const onR = dxR <= edgeTol;
    const onT = dyT <= edgeTol;
    const onB = dyB <= edgeTol;

    // Strictly interior pad
    if (!onL && !onR && !onT && !onB) {
      if (isGnd) {
        hasEpad = true;
      } else {
        innerFunctional.push(pad);
      }
      continue;
    }

    // Corner mechanical shield GND pad (both on vertical AND horizontal outer corner simultaneously on MINI modules)
    if ((onL || onR) && (onT || onB) && isGnd && category === "module_core" && fpPads.length >= 50) {
      // Only treat as mechanical corner GND pad if there are already pads along that edge
      const nearSameY = fpPads.filter((o) => o !== pad && Math.abs(o.y - pad.y) <= 0.15).length;
      const nearSameX = fpPads.filter((o) => o !== pad && Math.abs(o.x - pad.x) <= 0.15).length;
      if (nearSameY <= 1 && nearSameX <= 1) {
        hasEpad = true;
        continue;
      }
    }

    // Decide edge by minimum distance, preferring Left/Right when only 2 columns exist
    const minHoriz = Math.min(dxL, dxR);
    const minVert = Math.min(dyT, dyB);

    // Count how many pads sit strictly in the middle of top/bottom edges
    if (onL && !onT && !onB) {
      left.push(pad);
    } else if (onR && !onT && !onB) {
      right.push(pad);
    } else if (onB && !onL && !onR) {
      bottom.push(pad);
    } else if (onT && !onL && !onR) {
      top.push(pad);
    } else {
      // Tie-break at corners: assign to the edge that has a collinear neighbor
      const horizCollinear = fpPads.filter((o) => o !== pad && Math.abs(o.y - pad.y) <= 0.15).length;
      const vertCollinear = fpPads.filter((o) => o !== pad && Math.abs(o.x - pad.x) <= 0.15).length;
      if (vertCollinear >= horizCollinear) {
        if (dxL <= dxR) left.push(pad);
        else right.push(pad);
      } else if (minVert <= minHoriz) {
        if (dyB <= dyT) bottom.push(pad);
        else top.push(pad);
      } else {
        if (dxL <= dxR) left.push(pad);
        else right.push(pad);
      }
    }
  }

  // Sort each edge in PackageSvgCanvas coordinate order:
  // Left & Right: top-to-bottom (y ascending)
  // Top & Bottom: left-to-right (x ascending)
  left.sort((a, b) => a.y - b.y || Number(a.number) - Number(b.number));
  right.sort((a, b) => a.y - b.y || Number(a.number) - Number(b.number));
  bottom.sort((a, b) => a.x - b.x || Number(a.number) - Number(b.number));
  top.sort((a, b) => a.x - b.x || Number(a.number) - Number(b.number));

  // If there are functional inner LGA pads (e.g. ESP32-S31-WROOM-1 pads 42..61), append them to top edge
  if (innerFunctional.length > 0) {
    innerFunctional.sort((a, b) => Number(a.number) - Number(b.number));
    for (const ip of innerFunctional) top.push(ip);
  }

  const placed = [];
  left.forEach((p, idx) => placed.push({ number: p.number, side: "left", order: idx }));
  bottom.forEach((p, idx) => placed.push({ number: p.number, side: "bottom", order: idx }));
  right.forEach((p, idx) => placed.push({ number: p.number, side: "right", order: idx }));
  top.forEach((p, idx) => placed.push({ number: p.number, side: "top", order: idx }));

  return {
    placed,
    hasEpad,
    innerLgaCount: innerFunctional.length,
    totalPhysicalPads: fpPads.length,
  };
}

// ============================================================================
// 6. Pin Classification & Peripheral Signal Attachment (IO_MUX + GPIO Matrix)
// ============================================================================

function buildSignalToGpioMap(meta) {
  const map = new Map();
  if (!meta) return map;
  // Pass 1: unique IO_MUX function 0 / primary analog names -> gpioNum
  const counts = new Map();
  const candidates = [];
  for (const gm of meta.pinsByNum.values()) {
    for (const fn of gm.functions) {
      const u = fn.toUpperCase();
      counts.set(u, (counts.get(u) || 0) + 1);
      candidates.push([u, gm.pinNum]);
    }
    for (const ana of gm.analog) {
      const u = ana.toUpperCase();
      counts.set(u, (counts.get(u) || 0) + 1);
      candidates.push([u, gm.pinNum]);
    }
  }
  for (const [sig, num] of candidates) {
    if (counts.get(sig) === 1 && !map.has(sig)) {
      map.set(sig, num);
    }
  }
  // Common KiCad symbol aliases for USB Serial/JTAG & SDIO
  if (map.has("USJ_DM") && !map.has("USB_D-")) map.set("USB_D-", map.get("USJ_DM"));
  if (map.has("USJ_DP") && !map.has("USB_D+")) map.set("USB_D+", map.get("USJ_DP"));
  if (map.has("SD1_DATA0") && !map.has("SDIO_DATA0")) map.set("SDIO_DATA0", map.get("SD1_DATA0"));
  if (map.has("SD1_DATA1") && !map.has("SDIO_DATA1")) map.set("SDIO_DATA1", map.get("SD1_DATA1"));
  if (map.has("SD1_DATA2") && !map.has("SDIO_DATA2")) map.set("SDIO_DATA2", map.get("SD1_DATA2"));
  if (map.has("SD1_DATA3") && !map.has("SDIO_DATA3")) map.set("SDIO_DATA3", map.get("SD1_DATA3"));
  if (map.has("SD1_CLK") && !map.has("SDIO_CLK")) map.set("SDIO_CLK", map.get("SD1_CLK"));
  if (map.has("SD1_CMD") && !map.has("SDIO_CMD")) map.set("SDIO_CMD", map.get("SD1_CMD"));
  return map;
}

function extractGpioNum(rawName, chipKey, sigToGpioMap) {
  const u = (rawName || "").toUpperCase();
  const m = u.match(/\b(?:GPIO|IO)(\d{1,2})\b/);
  if (m) return Number(m[1]);
  // Reverse lookup from esp-metadata unique IO_MUX / analog signal names (e.g. ESP32-C61, ESP32-S31)
  if (sigToGpioMap) {
    // Skip dedicated SPI flash pins marked "/NC" on C61 SoC (SPIHD/NC, SPICLK/NC, etc.) or pure flash pads
    if (u.includes("/NC") || /^FLASH_/.test(u)) return null;
    for (const tok of u.split("/")) {
      const t = tok.trim();
      if (!t || /^SPIC|^SPI[DQHWM]/.test(t)) continue;
      if (sigToGpioMap.has(t)) return sigToGpioMap.get(t);
    }
  }
  return null;
}

function classifyEspNonGpioKind(rawName, symType) {
  const u = (rawName || "").toUpperCase();
  if (u === "GND" || u === "GND_THERMAL" || u === "VSS" || u === "AGND") return "ground";
  if (
    u === "3V3" ||
    u === "5V" ||
    u.startsWith("VDD") ||
    u.startsWith("VCCA") ||
    u.startsWith("VBAT") ||
    u.startsWith("VREF") ||
    u === "CAP1" ||
    u === "CAP2" ||
    u === "FB_DCDC" ||
    u === "EN_DCDC"
  ) {
    return "power";
  }
  if (u.includes("CHIP_PU") || u.includes("CHIP_EN") || u === "EN" || u === "RST" || u === "RESET") {
    return "reset";
  }
  if (u === "XTAL_P" || u === "XTAL_N" || u === "XTAL_32K_P" || u === "XTAL_32K_N") {
    return "clock";
  }
  if (u === "USB-DP" || u === "USB-DM" || u === "USB_DP" || u === "USB_DM") {
    return "gpio"; // Dedicated USB 2.0 HS differential pair (assignable to USB_OTG_HS!)
  }
  if (/^(DSI|CSI)_(CLK[PN]|DATA[PN]\d)$/.test(u) || /^SDIO_(CMD|CLK|DATA[0-3])$/.test(u)) {
    return "gpio"; // Dedicated high-speed peripheral interface pin
  }
  if (symType === "power_in" || symType === "power_out") return "power";
  return "special";
}

function dedupePushAf(funcs, af) {
  const key = `${af.peripheral_instance}|${af.signal}|${af.remap_group || ""}`;
  if (!funcs._seen) funcs._seen = new Set();
  if (funcs._seen.has(key)) return;
  funcs._seen.add(key);
  funcs.push(af);
}

function attachHardwareSignals(pin, gpioMeta, rawName, familySpec, activePeripheralsMap) {
  const ensurePeriph = (inst, ptype, caps, signals, opts = {}) => {
    if (!activePeripheralsMap.has(inst)) {
      activePeripheralsMap.set(inst, {
        instance: inst,
        peripheral_type: ptype,
        capabilities: caps,
        signals,
        remap_groups: [],
        requires_hse: Boolean(opts.requires_hse),
        required_clock_mhz: opts.required_clock_mhz ?? null,
        clock_tolerance_pct: opts.clock_tolerance_pct ?? null,
        note: opts.note || null,
        _sigSet: new Set(signals.map((s) => s.name)),
      });
    }
    return activePeripheralsMap.get(inst);
  };

  const addSigToSpec = (spec, sigName, required = false, modeTag = null) => {
    if (!spec._sigSet.has(sigName)) {
      spec._sigSet.add(sigName);
      spec.signals.push(modeTag ? { name: sigName, required, mode_tag: modeTag } : { name: sigName, required });
    }
  };

  const u = (rawName || "").toUpperCase();

  // Dedicated USB 2.0 HS pads on ESP32-P4 / ESP32-S31
  if (u === "USB-DP" || u === "USB_DP") {
    dedupePushAf(pin.functions, { signal: "DP", peripheral_instance: "USB_OTG_HS", peripheral_type: "USB_HS", category: "peripheral" });
    ensurePeriph("USB_OTG_HS", "USB_HS", ["host", "device", "builtin_phy", "hs"], [
      { name: "DP", required: true },
      { name: "DM", required: true },
    ], { requires_hse: true, required_clock_mhz: 48.0, clock_tolerance_pct: 0.25, note: "内置 USB 2.0 High-Speed PHY" });
    return;
  }
  if (u === "USB-DM" || u === "USB_DM") {
    dedupePushAf(pin.functions, { signal: "DM", peripheral_instance: "USB_OTG_HS", peripheral_type: "USB_HS", category: "peripheral" });
    ensurePeriph("USB_OTG_HS", "USB_HS", ["host", "device", "builtin_phy", "hs"], [
      { name: "DP", required: true },
      { name: "DM", required: true },
    ], { requires_hse: true, required_clock_mhz: 48.0, clock_tolerance_pct: 0.25, note: "内置 USB 2.0 High-Speed PHY" });
    return;
  }

  // Dedicated SDIO pads on ESP32-S31
  if (/^SDIO_(CMD|CLK|DATA[0-3])$/.test(u)) {
    const sig = u.replace("SDIO_", "").replace("DATA", "D");
    dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "SDMMC0", peripheral_type: "SDIO", category: "peripheral" });
    ensurePeriph("SDMMC0", "SDIO", ["4bit", "1bit", "sdio"], [
      { name: "CMD", required: true },
      { name: "CLK", required: true },
      { name: "D0", required: true },
      { name: "D1", required: true, mode_tag: "4bit" },
      { name: "D2", required: true, mode_tag: "4bit" },
      { name: "D3", required: true, mode_tag: "4bit" },
    ], { note: "专用高速 SDIO/SDMMC 接口" });
    return;
  }

  // Dedicated MIPI DSI / CSI pads on ESP32-P4
  if (/^DSI_(CLK[PN]|DATA[PN][01])$/.test(u)) {
    const sig = u.replace("DSI_", "");
    dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "MIPI_DSI", peripheral_type: "MIPI_DSI", category: "peripheral" });
    const sp = ensurePeriph("MIPI_DSI", "MIPI_DSI", ["2lane", "display"], [], { note: "MIPI-DSI 2-Lane 显示接口" });
    addSigToSpec(sp, sig, true);
    return;
  }
  if (/^CSI_(CLK[PN]|DATA[PN][01])$/.test(u)) {
    const sig = u.replace("CSI_", "");
    dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "MIPI_CSI", peripheral_type: "MIPI_CSI", category: "peripheral" });
    const sp = ensurePeriph("MIPI_CSI", "MIPI_CSI", ["2lane", "camera"], [], { note: "MIPI-CSI 2-Lane 摄像头接口" });
    addSigToSpec(sp, sig, true);
    return;
  }

  if (!gpioMeta) return;

  // 1. Analog / USB / 32K XTAL functions from esp-metadata
  for (const ana of gpioMeta.analog) {
    const au = ana.toUpperCase();
    // ADC1_CHx / ADC2_CHx
    const adcM = au.match(/^(ADC[12])_CH(\d+)$/);
    if (adcM) {
      const inst = adcM[1];
      const sig = `IN${adcM[2]}`;
      dedupePushAf(pin.functions, { signal: sig, peripheral_instance: inst, peripheral_type: "ADC", category: "peripheral" });
      const sp = ensurePeriph(inst, "ADC", ["adc", "12bit"], [], { note: inst === "ADC2" ? "Wi-Fi 启用时 ADC2 受限" : "12-bit SAR ADC" });
      addSigToSpec(sp, sig, false);
      continue;
    }
    // DAC1 / DAC2
    const dacM = au.match(/^DAC_?(\d+)$/);
    if (dacM) {
      const sig = `OUT${dacM[1]}`;
      dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "DAC", peripheral_type: "DAC", category: "peripheral" });
      const sp = ensurePeriph("DAC", "DAC", ["dac", "8bit"], [], { note: "内置 8-bit 模拟 DAC" });
      addSigToSpec(sp, sig, false);
      continue;
    }
    // TOUCHx
    const touchM = au.match(/^TOUCH(\d+)$/);
    if (touchM) {
      const sig = `CH${touchM[1]}`;
      dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "TOUCH", peripheral_type: "TOUCH", category: "peripheral" });
      const sp = ensurePeriph("TOUCH", "TOUCH", ["touch", "capacitive"], [], { note: "电容式触摸感应通道" });
      addSigToSpec(sp, sig, false);
      continue;
    }
    // 32.768 kHz Crystal
    if (au === "XTAL_32K_P" || au === "32K_XP") {
      dedupePushAf(pin.functions, { signal: "OSC32_IN", peripheral_instance: "OSC_LSE", peripheral_type: "OSC", category: "crystal" });
      ensurePeriph("OSC_LSE", "OSC", ["lse", "crystal"], [
        { name: "OSC32_IN", required: true },
        { name: "OSC32_OUT", required: true },
      ], { note: "外部 32.768 kHz 低速晶振" });
      continue;
    }
    if (au === "XTAL_32K_N" || au === "32K_XN") {
      dedupePushAf(pin.functions, { signal: "OSC32_OUT", peripheral_instance: "OSC_LSE", peripheral_type: "OSC", category: "crystal" });
      ensurePeriph("OSC_LSE", "OSC", ["lse", "crystal"], [
        { name: "OSC32_IN", required: true },
        { name: "OSC32_OUT", required: true },
      ], { note: "外部 32.768 kHz 低速晶振" });
      continue;
    }
    // USB OTG FS
    if (au === "USB_FS_DM" || au === "USB_FS_DP") {
      const sig = au.endsWith("DP") ? "DP" : "DM";
      dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "USB_OTG_FS", peripheral_type: "USB_FS", category: "peripheral" });
      ensurePeriph("USB_OTG_FS", "USB_FS", ["host", "device", "builtin_phy", "fs"], [
        { name: "DP", required: true },
        { name: "DM", required: true },
      ], { requires_hse: false, required_clock_mhz: 48.0, clock_tolerance_pct: 0.25, note: "内置 USB OTG FS PHY" });
      // On ESP32-S3, USB_FS pins also host USB Serial/JTAG
      if (gpioMeta.limitations.includes("usb_jtag")) {
        dedupePushAf(pin.functions, { signal: sig === "DP" ? "USB_DP" : "USB_DM", peripheral_instance: "DEBUG_USB_JTAG", peripheral_type: "DEBUG", category: "debug" });
        ensurePeriph("DEBUG_USB_JTAG", "DEBUG", ["jtag", "usb_jtag", "swd"], [
          { name: "USB_DP", required: true },
          { name: "USB_DM", required: true },
        ], { note: "内置 USB Serial/JTAG 调试与下载" });
      }
      continue;
    }
    // USB Serial/JTAG (C3, C5, C6, C61, H2, P4, S31)
    if (au === "USJ_DM" || au === "USJ_DP") {
      const sig = au.endsWith("DP") ? "DP" : "DM";
      dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "USB_JTAG", peripheral_type: "USB_FS", category: "peripheral" });
      ensurePeriph("USB_JTAG", "USB_FS", ["device", "builtin_phy", "fs", "usb_jtag"], [
        { name: "DP", required: true },
        { name: "DM", required: true },
      ], { requires_hse: false, required_clock_mhz: 48.0, clock_tolerance_pct: 0.25, note: "内置 USB Serial/JTAG 控制器" });
      dedupePushAf(pin.functions, { signal: sig === "DP" ? "USB_DP" : "USB_DM", peripheral_instance: "DEBUG_USB_JTAG", peripheral_type: "DEBUG", category: "debug" });
      ensurePeriph("DEBUG_USB_JTAG", "DEBUG", ["jtag", "usb_jtag", "swd"], [
        { name: "USB_DP", required: true },
        { name: "USB_DM", required: true },
      ], { note: "内置 USB Serial/JTAG 调试与下载" });
      continue;
    }
  }

  // 2. Hardware IO_MUX direct functions (JTAG, EMAC RMII, Native SDIO, Native UART0, Native SPI2)
  for (const fn of gpioMeta.functions) {
    const fu = fn.toUpperCase();
    // JTAG
    if (fu === "MTCK" || fu === "MTDI" || fu === "MTDO" || fu === "MTMS") {
      dedupePushAf(pin.functions, { signal: fu, peripheral_instance: "DEBUG_JTAG", peripheral_type: "DEBUG", category: "debug" });
      ensurePeriph("DEBUG_JTAG", "DEBUG", ["jtag", "swd"], [
        { name: "MTCK", required: true },
        { name: "MTMS", required: true },
        { name: "MTDI", required: true },
        { name: "MTDO", required: true },
      ], { note: "标准 4 线 JTAG 硬件调试接口" });
      continue;
    }
    // EMAC RMII (ESP32, ESP32-P4, ESP32-S31)
    if (familySpec.hasEmac && (fu.startsWith("EMAC_") || fu === "REF_50M_CLK")) {
      const rmiiMap = {
        EMAC_TXEN: "TX_EN",
        EMAC_TX_EN: "TX_EN",
        EMAC_TXD0: "TXD0",
        EMAC_TXD1: "TXD1",
        EMAC_RXD0: "RXD0",
        EMAC_RXD1: "RXD1",
        EMAC_RX_DV: "CRS_DV",
        EMAC_RXDV: "CRS_DV",
        EMAC_TX_CLK: "REF_CLK",
        EMAC_RMII_CLK: "REF_CLK",
        EMAC_CLK_OUT: "REF_CLK",
        EMAC_CLK_180: "REF_CLK",
        EMAC_CLK_OUT_180: "REF_CLK",
        REF_50M_CLK: "REF_CLK",
        EMAC_MDC: "MDC",
        EMAC_MDIO: "MDIO",
      };
      const mapped = rmiiMap[fu];
      if (mapped) {
        dedupePushAf(pin.functions, { signal: mapped, peripheral_instance: "EMAC", peripheral_type: "ETH", category: "peripheral" });
        ensurePeriph("EMAC", "ETH", ["rmii", "100m", "eth"], [
          { name: "TX_EN", required: true },
          { name: "TXD0", required: true },
          { name: "TXD1", required: true },
          { name: "RXD0", required: true },
          { name: "RXD1", required: true },
          { name: "CRS_DV", required: true },
          { name: "REF_CLK", required: true },
          { name: "MDC", required: false },
          { name: "MDIO", required: false },
        ], { note: "100M RMII 以太网 MAC（需外接 PHY）" });
      }
      continue;
    }
    // Native SDIO / SDMMC (ESP32 HS2/SD2, C5/C6/C61 SDIO, S31 SD1/SD2)
    if (familySpec.hasSdmmc && !familySpec.sdmmcViaMatrix) {
      const sdM = fu.match(/^(?:SDIO|SD1|SD2|HS2)_C?(CMD|CLK|DATA([0-3]))$/);
      if (sdM) {
        const sig = sdM[2] !== undefined ? `D${sdM[2]}` : sdM[1];
        dedupePushAf(pin.functions, { signal: sig, peripheral_instance: "SDMMC0", peripheral_type: "SDIO", category: "peripheral" });
        ensurePeriph("SDMMC0", "SDIO", ["4bit", "1bit", "sdio"], [
          { name: "CMD", required: true },
          { name: "CLK", required: true },
          { name: "D0", required: true },
          { name: "D1", required: true, mode_tag: "4bit" },
          { name: "D2", required: true, mode_tag: "4bit" },
          { name: "D3", required: true, mode_tag: "4bit" },
        ], { note: "IO_MUX 硬件 SDIO/SDMMC 接口" });
      }
    }
  }

  // 3. LP (Low-Power) Peripherals (LP_I2C0, LP_UART0)
  for (const lpFn of gpioMeta.lp) {
    const lu = lpFn.toUpperCase();
    if (lu.includes("LP_I2C_SDA") || lu.includes("SAR_I2C_SDA")) {
      dedupePushAf(pin.functions, { signal: "SDA", peripheral_instance: "LP_I2C0", peripheral_type: "I2C", category: "peripheral" });
      ensurePeriph("LP_I2C0", "I2C", ["master", "lp"], [{ name: "SCL", required: true }, { name: "SDA", required: true }], { note: "低功耗协处理器 I2C" });
    } else if (lu.includes("LP_I2C_SCL") || lu.includes("SAR_I2C_SCL")) {
      dedupePushAf(pin.functions, { signal: "SCL", peripheral_instance: "LP_I2C0", peripheral_type: "I2C", category: "peripheral" });
      ensurePeriph("LP_I2C0", "I2C", ["master", "lp"], [{ name: "SCL", required: true }, { name: "SDA", required: true }], { note: "低功耗协处理器 I2C" });
    } else if (lu.includes("LP_UART_TXD")) {
      dedupePushAf(pin.functions, { signal: "TX", peripheral_instance: "LP_UART0", peripheral_type: "UART", category: "peripheral" });
      ensurePeriph("LP_UART0", "UART", ["tx_rx", "lp"], [{ name: "TX", required: true }, { name: "RX", required: true }], { note: "低功耗协处理器 UART" });
    } else if (lu.includes("LP_UART_RXD")) {
      dedupePushAf(pin.functions, { signal: "RX", peripheral_instance: "LP_UART0", peripheral_type: "UART", category: "peripheral" });
      ensurePeriph("LP_UART0", "UART", ["tx_rx", "lp"], [{ name: "TX", required: true }, { name: "RX", required: true }], { note: "低功耗协处理器 UART" });
    }
  }
}

function attachGpioMatrixSignals(pins, familySpec, activePeripheralsMap) {
  // Build peripheral specs for all GPIO-Matrix routable peripherals
  const matrixEntries = [];

  for (let i = 0; i < familySpec.uartCount; i++) {
    const inst = `UART${i}`;
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "UART",
      capabilities: ["tx_rx", "uart", "gpio_matrix"],
      signals: [
        { name: "TX", required: true },
        { name: "RX", required: true },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: i === 0 ? "默认 ROM 启动/下载串口（支持 GPIO 矩阵任意重映射）" : "支持 ESP32 GPIO 矩阵任意重映射",
    });
    matrixEntries.push({ inst, ptype: "UART", signal: "TX", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "UART", signal: "RX", inputOnlyOk: true });
  }

  for (let i = 0; i < familySpec.i2cCount; i++) {
    const inst = `I2C${i}`;
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "I2C",
      capabilities: ["master", "slave", "i2c", "gpio_matrix"],
      signals: [
        { name: "SCL", required: true },
        { name: "SDA", required: true },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: "支持 ESP32 GPIO 矩阵任意重映射（需双向 IO）",
    });
    matrixEntries.push({ inst, ptype: "I2C", signal: "SCL", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "I2C", signal: "SDA", inputOnlyOk: false });
  }

  for (const inst of familySpec.spiList) {
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "SPI",
      capabilities: ["master", "slave", "spi", "gpio_matrix"],
      signals: [
        { name: "SCK", required: true },
        { name: "MOSI", required: true },
        { name: "MISO", required: true },
        { name: "NSS", required: false },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: inst === "SPI2" ? "通用高速 FSPI/HSPI（IO_MUX 直连速率最高，亦支持 GPIO 矩阵）" : "支持 ESP32 GPIO 矩阵任意重映射",
    });
    matrixEntries.push({ inst, ptype: "SPI", signal: "SCK", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "SPI", signal: "MOSI", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "SPI", signal: "MISO", inputOnlyOk: true });
    matrixEntries.push({ inst, ptype: "SPI", signal: "NSS", inputOnlyOk: false });
  }

  for (let i = 0; i < familySpec.i2sCount; i++) {
    const inst = `I2S${i}`;
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "I2S",
      capabilities: ["audio", "i2s", "gpio_matrix"],
      signals: [
        { name: "BCLK", required: true },
        { name: "WS", required: true },
        { name: "DOUT", required: true },
        { name: "DIN", required: false },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: "支持 ESP32 GPIO 矩阵任意重映射",
    });
    matrixEntries.push({ inst, ptype: "I2S", signal: "BCLK", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "I2S", signal: "WS", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "I2S", signal: "DOUT", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "I2S", signal: "DIN", inputOnlyOk: true });
  }

  for (let i = 0; i < familySpec.twaiCount; i++) {
    const inst = `TWAI${i}`;
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "CAN",
      capabilities: ["can", "twai", "gpio_matrix"],
      signals: [
        { name: "TX", required: true },
        { name: "RX", required: true },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: "兼容 CAN 2.0B (TWAI)，支持 GPIO 矩阵任意重映射",
    });
    matrixEntries.push({ inst, ptype: "CAN", signal: "TX", inputOnlyOk: false });
    matrixEntries.push({ inst, ptype: "CAN", signal: "RX", inputOnlyOk: true });
  }

  // LEDC PWM (provide 4-ch LEDC0, plus LEDC1 on 8-ch chips so 2ch/4ch requirements solve cleanly)
  const ledcGroups = familySpec.pwmChannels >= 8 ? 2 : 1;
  for (let g = 0; g < ledcGroups; g++) {
    const inst = `LEDC${g}`;
    activePeripheralsMap.set(inst, {
      instance: inst,
      peripheral_type: "PWM",
      capabilities: ["4ch", "2ch", "pwm", "gpio_matrix"],
      signals: [
        { name: "CH1", required: true },
        { name: "CH2", required: false },
        { name: "CH3", required: false },
        { name: "CH4", required: false },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: "LEDC 硬件 PWM 通道，支持 GPIO 矩阵任意输出脚",
    });
    for (let ch = 1; ch <= 4; ch++) {
      matrixEntries.push({ inst, ptype: "PWM", signal: `CH${ch}`, inputOnlyOk: false });
    }
  }

  // GPIO-Matrix SDMMC on ESP32-S3 / ESP32-P4
  if (familySpec.hasSdmmc && familySpec.sdmmcViaMatrix) {
    activePeripheralsMap.set("SDMMC0", {
      instance: "SDMMC0",
      peripheral_type: "SDIO",
      capabilities: ["4bit", "1bit", "sdio", "gpio_matrix"],
      signals: [
        { name: "CMD", required: true },
        { name: "CLK", required: true },
        { name: "D0", required: true },
        { name: "D1", required: true, mode_tag: "4bit" },
        { name: "D2", required: true, mode_tag: "4bit" },
        { name: "D3", required: true, mode_tag: "4bit" },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: "支持通过 GPIO 矩阵灵活映射 SDMMC 4-bit / 1-bit 引脚",
    });
    for (const sig of ["CMD", "CLK", "D0", "D1", "D2", "D3"]) {
      matrixEntries.push({ inst: "SDMMC0", ptype: "SDIO", signal: sig, inputOnlyOk: false });
    }
  }

  // EMAC MDC/MDIO on ESP32 / ESP32-P4 / ESP32-S31 can be routed via GPIO Matrix
  if (familySpec.hasEmac && activePeripheralsMap.has("EMAC")) {
    matrixEntries.push({ inst: "EMAC", ptype: "ETH", signal: "MDC", inputOnlyOk: false });
    matrixEntries.push({ inst: "EMAC", ptype: "ETH", signal: "MDIO", inputOnlyOk: false });
  }

  // Attach matrix signals to every assignable GPIO pin (skipping dedicated non-GPIO USB_HS/DSI/CSI/SDIO pads)
  for (const pin of pins) {
    if (pin.kind !== "gpio" || pin.unrouted || pin.internal_use) continue;
    if (!pin._isTrueGpio) continue;
    for (const entry of matrixEntries) {
      if (pin.input_only && !entry.inputOnlyOk) continue;
      dedupePushAf(pin.functions, {
        signal: entry.signal,
        peripheral_instance: entry.inst,
        peripheral_type: entry.ptype,
        category: "peripheral",
      });
    }
  }
}

// ============================================================================
// 7. Build Complete Espressif Device Catalog
// ============================================================================

// Official U.FL / IPEX antenna module siblings backed by official footprints in Espressif.pretty
const OFFICIAL_UFL_SIBLINGS = [
  { partNumber: "ESP32-WROOM-32UE", baseSymbol: "ESP32-WROOM-E", fpFile: "ESP32-WROOM-32UE.kicad_mod" },
  { partNumber: "ESP32-WROVER-IE", baseSymbol: "ESP32-WROVER-E", fpFile: "ESP32-WROVER-E.kicad_mod" },
  { partNumber: "ESP32-MINI-1U", baseSymbol: "ESP32-MINI-1", fpFile: "ESP32-MINI-1U.kicad_mod" },
  { partNumber: "ESP32-PICO-MINI-02U", baseSymbol: "ESP32-PICO-MINI-02", fpFile: "ESP32-PICO-MINI-02U.kicad_mod" },
  { partNumber: "ESP32-S2-MINI-1U", baseSymbol: "ESP32-S2-MINI-1", fpFile: "ESP32-S2-MINI-1U.kicad_mod" },
  { partNumber: "ESP32-S2-SOLO-2U", baseSymbol: "ESP32-S2-SOLO", fpFile: "ESP32-S2-SOLO-2U.kicad_mod" },
  { partNumber: "ESP32-S3-WROOM-1U", baseSymbol: "ESP32-S3-WROOM-1", fpFile: "ESP32-S3-WROOM-1U.kicad_mod" },
  { partNumber: "ESP32-S3-MINI-1U", baseSymbol: "ESP32-S3-MINI-1", fpFile: "ESP32-S3-MINI-1U.kicad_mod" },
  { partNumber: "ESP32-C3-WROOM-02U", baseSymbol: "ESP32-C3-WROOM-02", fpFile: "ESP32-C3-WROOM-02U.kicad_mod" },
  { partNumber: "ESP32-C6-WROOM-1U", baseSymbol: "ESP32-C6-WROOM-1", fpFile: "ESP32-C6-WROOM-1U.kicad_mod" },
  { partNumber: "ESP32-C6-MINI-1U", baseSymbol: "ESP32-C6-MINI-1/U", fpFile: "ESP32-C6-MINI-1U.kicad_mod" },
  { partNumber: "ESP32-H2-MINI-1U", baseSymbol: "ESP32-H2-MINI-1", fpFile: "ESP32-H2-MINI-1U.kicad_mod" },
  { partNumber: "ESP8684-WROOM-02UC", baseSymbol: "ESP8684-WROOM-02C/U", fpFile: "ESP8684-WROOM-02UC.kicad_mod" },
];

// Canonical part-number & ID overrides for clean naming + backward compatibility
const SYMBOL_CANONICAL_OVERRIDES = new Map([
  ["ESP32-WROOM-E", { id: "esp32-wroom-32e", partNumber: "ESP32-WROOM-32E" }],
  ["ESP32-S3-WROOM-1", { id: "esp32-s3-wroom-1", partNumber: "ESP32-S3-WROOM-1" }],
  ["ESP32-C3-MINI-1", { id: "esp32-c3-mini-1", partNumber: "ESP32-C3-MINI-1" }],
  ["ESP32-S3-DevKitC", { id: "esp32-s3-devkitc-1", partNumber: "ESP32-S3-DevKitC-1" }],
  ["ESP32-C6-MINI-1/U", { id: "esp32-c6-mini-1", partNumber: "ESP32-C6-MINI-1" }],
  ["ESP8684-WROOM-02C/U", { id: "esp8684-wroom-02c", partNumber: "ESP8684-WROOM-02C" }],
]);

function buildSingleEspDevice({ partNumber, id, sym, fpPads, chipKey, meta, isUfl }) {
  const familySpec = ESP32_FAMILY_SPECS[chipKey];
  const category = inferCategory(partNumber);
  const layout = computeEspPadLayout(fpPads, sym.pinsByNum, category, sym.footprint);

  const variants = category === "module_core" ? buildOfficialModuleVariants(partNumber, chipKey) : [];
  const flashKb = inferDefaultFlashKb(partNumber, category, variants);
  const internalMcu = inferInternalMcu(partNumber, chipKey, category);

  const isSiPWithFlash =
    category !== "mcu_soc" ||
    /FH4|U4WDH|PICO|ESP8685|ESP8684/i.test(partNumber);

  const pins = [];
  const activePeripheralsMap = new Map();
  const seenGpioNums = new Set();
  const usedPinIds = new Set();
  const sigToGpioMap = buildSignalToGpioMap(meta);
  const hsePins = [];
  let lseInPin = null;
  let lseOutPin = null;

  const uniquePinId = (base) => {
    if (!usedPinIds.has(base)) {
      usedPinIds.add(base);
      return base;
    }
    let k = 2;
    while (usedPinIds.has(`${base}_${k}`)) k++;
    const next = `${base}_${k}`;
    usedPinIds.add(next);
    return next;
  };

  for (const item of layout.placed) {
    const symPin = sym.pinsByNum.get(item.number);
    const rawName = symPin ? symPin.name : "NC";
    const symType = symPin ? symPin.type : "no_connect";

    const gpioNum = extractGpioNum(rawName, chipKey, sigToGpioMap);
    const gpioMeta = gpioNum !== null && meta ? meta.pinsByNum.get(gpioNum) : null;
    const isTrueGpio = gpioNum !== null;

    let kind = isTrueGpio ? "gpio" : classifyEspNonGpioKind(rawName, symType);
    const gpioLabel = isTrueGpio ? `GPIO${gpioNum}` : rawName.split("/")[0].trim();
    const pinId = uniquePinId(isTrueGpio ? `GPIO${gpioNum}` : gpioLabel.replace(/[^A-Za-z0-9_+-]/g, "_"));

    if (isTrueGpio) seenGpioNums.add(gpioNum);

    const limitations = gpioMeta ? gpioMeta.limitations : [];
    const isInputOnly = limitations.includes("input_only");
    const isStrapping = limitations.includes("strapping");
    let strappingNote = null;
    if (isStrapping) {
      strappingNote =
        familySpec.strappingNotes[gpioNum] ||
        `GPIO${gpioNum} 为启动配置 Strapping 引脚，上电复位时请留意电平状态`;
    } else if (isInputOnly) {
      strappingNote = "该引脚为纯输入脚（Input Only），无输出驱动及内部上下拉";
    }

    // Detect if a pin is wired to in-package SPI Flash on SiP chips or modules that still expose flash pads
    let internalUse = null;
    if (
      isSiPWithFlash &&
      isTrueGpio &&
      limitations.includes("spi_flash") &&
      (category === "module_core" || /U4WDH|PICO-V3|C6FH4|ESP8685/i.test(partNumber))
    ) {
      internalUse = "内部连接 SPI Flash，不可外部分配";
    }

    const funcs = [];
    if (kind === "gpio" && !internalUse) {
      if (isTrueGpio) {
        dedupePushAf(funcs, { signal: "GPIO", peripheral_instance: "GPIO", peripheral_type: "GPIO", category: "gpio" });
      }
    }

    // External main crystal XTAL_P / XTAL_N on bare SoCs
    if (kind === "clock") {
      const u = rawName.toUpperCase();
      if (u === "XTAL_P") {
        hsePins[0] = pinId;
        dedupePushAf(funcs, { signal: "OSC_IN", peripheral_instance: "OSC_HSE", peripheral_type: "OSC", category: "crystal" });
      } else if (u === "XTAL_N") {
        hsePins[1] = pinId;
        dedupePushAf(funcs, { signal: "OSC_OUT", peripheral_instance: "OSC_HSE", peripheral_type: "OSC", category: "crystal" });
      }
    }

    const pinObj = {
      id: pinId,
      physical_pin: item.number,
      gpio_name: gpioLabel,
      internal_mcu_pin: category !== "mcu_soc" ? (isTrueGpio ? `GPIO${gpioNum}` : rawName) : null,
      side: item.side,
      order: item.order,
      kind,
      is_strapping: isStrapping,
      strapping_note: strappingNote,
      unrouted: false,
      internal_use: internalUse,
      input_only: isInputOnly,
      functions: funcs,
      _isTrueGpio: isTrueGpio,
    };

    if (kind === "gpio" && !internalUse) {
      attachHardwareSignals(pinObj, gpioMeta, rawName, familySpec, activePeripheralsMap);
      if (gpioMeta) {
        if (gpioMeta.analog.some((a) => /XTAL_32K_P|32K_XP/i.test(a))) lseInPin = pinId;
        if (gpioMeta.analog.some((a) => /XTAL_32K_N|32K_XN/i.test(a))) lseOutPin = pinId;
      }
    }

    pins.push(pinObj);
  }

  // Register OSC_HSE peripheral on bare SoCs that expose XTAL_P / XTAL_N
  const validHsePins = hsePins.filter(Boolean);
  if (validHsePins.length === 2) {
    activePeripheralsMap.set("OSC_HSE", {
      instance: "OSC_HSE",
      peripheral_type: "OSC",
      capabilities: ["hse", "crystal"],
      signals: [
        { name: "OSC_IN", required: true },
        { name: "OSC_OUT", required: true },
      ],
      remap_groups: [],
      requires_hse: false,
      required_clock_mhz: null,
      clock_tolerance_pct: null,
      note: `${familySpec.defaultXtalMhz} MHz 外部主晶振`,
    });
  }

  // For modules & dev boards, add unrouted / internal-flash SoC GPIOs to PinSide::Unrouted
  // so the "内部芯片视图" and "焊盘映射表" show the full SoC mapping!
  if (category !== "mcu_soc" && meta) {
    let unroutedOrder = 0;
    const allChipGpios = [...meta.pinsByNum.values()].sort((a, b) => a.pinNum - b.pinNum);
    for (const gm of allChipGpios) {
      if (seenGpioNums.has(gm.pinNum)) continue;
      const gName = `GPIO${gm.pinNum}`;
      const isFlash = gm.limitations.includes("spi_flash");
      const isPsram =
        gm.limitations.includes("spi_psram") ||
        (partNumber.toUpperCase().includes("WROVER") && (gm.pinNum === 16 || gm.pinNum === 17));
      const internalReason = isFlash
        ? "模组内部 SPI Flash"
        : isPsram
          ? "模组内部 SPI PSRAM"
          : null;
      pins.push({
        id: uniquePinId(gName),
        physical_pin: "—",
        gpio_name: gName,
        internal_mcu_pin: internalReason ? `${gName} (${internalReason})` : `${gName} (未引出至外部焊盘)`,
        side: "unrouted",
        order: unroutedOrder++,
        kind: internalReason ? "special" : "gpio",
        is_strapping: gm.limitations.includes("strapping"),
        strapping_note: null,
        unrouted: true,
        internal_use: internalReason,
        input_only: gm.limitations.includes("input_only"),
        functions: [],
        _isTrueGpio: false,
      });
    }
  }

  // Attach GPIO Matrix peripheral functions to all assignable GPIOs
  attachGpioMatrixSignals(pins, familySpec, activePeripheralsMap);

  // Clean internal helper fields & filter out any peripheral with 0 realizable signals on this package
  const realizableByInst = new Map();
  for (const p of pins) {
    delete p._isTrueGpio;
    if (p.functions._seen) delete p.functions._seen;
    if (p.unrouted || p.internal_use) continue;
    for (const f of p.functions) {
      if (f.peripheral_instance === "GPIO") continue;
      if (!realizableByInst.has(f.peripheral_instance)) realizableByInst.set(f.peripheral_instance, new Set());
      realizableByInst.get(f.peripheral_instance).add(f.signal);
    }
  }

  const peripherals = [];
  for (const spec of activePeripheralsMap.values()) {
    delete spec._sigSet;
    const availSigs = realizableByInst.get(spec.instance);
    if (!availSigs || availSigs.size === 0) continue;
    const keptSignals = spec.signals.filter((s) => availSigs.has(s.name));
    if (keptSignals.length === 0) continue;
    // If any required signal is missing on this package/module (e.g. partial EMAC or partial OSC_LSE), drop incomplete instance
    const hasAllRequired = spec.signals.every((s) => !s.required || availSigs.has(s.name));
    if (!hasAllRequired) continue;
    spec.signals = keptSignals;
    peripherals.push(spec);
  }

  // Also remove any pin AFs pointing to peripherals dropped above (zero-orphan guarantee!)
  const keptInsts = new Set(peripherals.map((p) => p.instance));
  for (const p of pins) {
    p.functions = p.functions.filter(
      (f) => f.peripheral_instance === "GPIO" || keptInsts.has(f.peripheral_instance)
    );
  }

  // Package type & human-readable package name
  let packageType = "QFN";
  let packageName = "";
  const fpClean = (sym.footprint || "").split(":")[1] || "";
  if (category === "dev_board") {
    packageType = "DUAL";
    packageName = `${layout.placed.length}-Pin 双排开发板`;
  } else if (category === "module_core") {
    packageType = "MODULE_CASTELLATED";
    const antLabel = isUfl || /U$|UE$|IE$/i.test(partNumber) ? "外置天线 U.FL/IPEX" : "板载 PCB 天线";
    packageName = `SMD-${layout.totalPhysicalPads} 官方模组 (${antLabel})`;
  } else {
    const qfnM = fpClean.match(/(W?QFN|LGA)-(\d+)/i);
    const dimM = fpClean.match(/(\d+(?:\.\d+)?x\d+(?:\.\d+)?mm)/i);
    if (qfnM) {
      packageName = `${qfnM[1].toUpperCase()}-${qfnM[2]}${dimM ? ` (${dimM[1]})` : ""}`;
    } else if (partNumber.startsWith("ESP32-P4")) {
      packageName = "QFN-104 (10×10mm)";
    } else {
      packageName = `QFN-${layout.placed.length}`;
    }
  }

  const restrictions = [];
  if (layout.hasEpad) {
    restrictions.push("底部带有裸露散热/接地焊盘（EPAD），PCB 设计时必须可靠接地（GND）。");
  }
  if (layout.innerLgaCount > 0) {
    restrictions.push(`该模组底部包含 ${layout.innerLgaCount} 个内圈 LGA 焊盘（画布中显示于顶边便于规划，布局时请参考官方封装手册）。`);
  }
  if (category === "module_core") {
    restrictions.push(`模组内部已集成 ${familySpec.defaultXtalMhz}MHz 主晶振与 SPI Flash，可直接上电运行。`);
  }
  if (chipKey === "esp32") {
    restrictions.push("GPIO34 / GPIO35 / GPIO36 / GPIO39 为纯输入脚（Input Only），不支持输出驱动及内部上下拉。");
  }
  if (partNumber.toUpperCase().startsWith("ESP32-S3-WROOM-1")) {
    restrictions.push("选择 N8R8 / N16R8 (Octal PSRAM) 规格后，GPIO35 / GPIO36 / GPIO37 将被内部 PSRAM 占用。");
  }
  if (partNumber.toUpperCase().startsWith("ESP32-S3-WROOM-2")) {
    restrictions.push("全系采用 1.8V Octal Flash + Octal PSRAM，GPIO35 / GPIO36 / GPIO37 被内部占用不可外部分配。");
  }
  if (partNumber.toUpperCase().includes("WROVER")) {
    restrictions.push("内部已集成 SPI PSRAM（GPIO16/17 内部占用未引出）。");
  }
  if (partNumber.toUpperCase().startsWith("ESP32-C5-DEVKITC-1_V1.1")) {
    restrictions.push("当搭载带 PSRAM 的模组时，排针 Pin 27 (GPIO15) 不可用。");
  }

  const lsePins = lseInPin && lseOutPin ? [lseInPin, lseOutPin] : [];
  const clockSpec = {
    ...familySpec.clock,
    hse_pins: category === "mcu_soc" ? validHsePins : [],
    lse_pins: lsePins,
  };

  const gpioAvailCount = pins.filter((p) => !p.unrouted && !p.internal_use && p.kind === "gpio").length;
  const aliasTag =
    partNumber.toUpperCase().startsWith("ESP8684")
      ? " (ESP32-C2)"
      : partNumber.toUpperCase().startsWith("ESP8685")
        ? " (ESP32-C3 SiP)"
        : "";
  const catCn =
    category === "dev_board" ? "官方开发板" : category === "module_core" ? "官方无线模组" : "官方 SoC";

  return {
    id,
    part_number: partNumber,
    vendor: "Espressif",
    series: familySpec.series,
    core: familySpec.core,
    max_freq_mhz: familySpec.maxFreq,
    category,
    package_name: packageName,
    package_type: packageType,
    pin_count: layout.totalPhysicalPads,
    flash_kb: flashKb,
    ram_kb: familySpec.ramKb,
    voltage_min: familySpec.vMin,
    voltage_max: familySpec.vMax,
    internal_mcu: internalMcu,
    variants,
    coverage: {
      package: "full",
      pins: "full",
      conflict_rules: "full",
      clock_tree: "full",
    },
    data_source: "espressif/kicad-libraries + esp-rs/esp-hal",
    summary: `乐鑫${catCn}${aliasTag} · ${familySpec.radio} · ${familySpec.maxFreq}MHz · ${gpioAvailCount} 可用 IO（支持 GPIO 矩阵全映射）`,
    restrictions,
    peripherals,
    pins,
    clock_spec: clockSpec,
  };
}

export function parseAllEspressifDevices(kicadDir, espHalDir) {
  const symPath = path.join(kicadDir, "symbols", "Espressif.kicad_sym");
  const fpDir = path.join(kicadDir, "footprints", "Espressif.pretty");
  if (!fs.existsSync(symPath)) {
    console.warn(`[warn] Espressif.kicad_sym not found at ${symPath}, skipping Espressif catalog.`);
    return [];
  }

  const metaByChip = parseEspMetadata(espHalDir);
  const symbols = parseEspKicadSymbols(symPath);
  const devices = [];
  const emittedPartNumbers = new Set();

  const resolveFpPads = (fpName) => {
    if (!fpName) return null;
    const base = fpName.includes(":") ? fpName.split(":")[1] : fpName;
    const file = base.endsWith(".kicad_mod") ? base : `${base}.kicad_mod`;
    const full = path.join(fpDir, file);
    return parseKicadFootprintPads(full);
  };

  // 1. Emit every official ESP32 SoC, Module, and DevKit from Espressif.kicad_sym
  for (const sym of symbols.values()) {
    const chipKey = inferChipKey(sym.name);
    if (!chipKey) continue; // Skip legacy ESP8266 / ESP8285

    const override = SYMBOL_CANONICAL_OVERRIDES.get(sym.name);
    const partNumber = override ? override.partNumber : sym.name;
    const id = override
      ? override.id
      : partNumber.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

    if (emittedPartNumbers.has(partNumber)) continue;
    emittedPartNumbers.add(partNumber);

    const fpPads = resolveFpPads(sym.footprint);
    const dev = buildSingleEspDevice({
      partNumber,
      id,
      sym,
      fpPads,
      chipKey,
      meta: metaByChip.get(chipKey) || null,
      isUfl: /U$|UE$|IE$/i.test(partNumber),
    });
    devices.push(dev);
  }

  // 2. Emit official U.FL / IPEX external-antenna module siblings backed by official .kicad_mod footprints
  for (const sib of OFFICIAL_UFL_SIBLINGS) {
    if (emittedPartNumbers.has(sib.partNumber)) continue;
    const baseSym = symbols.get(sib.baseSymbol);
    if (!baseSym) continue;
    const chipKey = inferChipKey(sib.partNumber);
    if (!chipKey) continue;

    emittedPartNumbers.add(sib.partNumber);
    const id = sib.partNumber.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const fpPads = resolveFpPads(sib.fpFile);
    const dev = buildSingleEspDevice({
      partNumber: sib.partNumber,
      id,
      sym: baseSym,
      fpPads,
      chipKey,
      meta: metaByChip.get(chipKey) || null,
      isUfl: true,
    });
    devices.push(dev);
  }

  return devices;
}
