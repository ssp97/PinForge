#!/usr/bin/env node
/**
 * PinForge Offline MCU Catalog Compiler
 *
 * Consumes:
 *   1. STMicroelectronics/STM32_open_pin_data (MCU XMLs + official board .ioc files)
 *   2. ch32-rs/ch32-data (WCH CH32/CH57x/CH58x/CH59x/CH64x YAML + CSV specs)
 *
 * Outputs compact, lazy-loadable embedded assets into src-tauri/data/:
 *   - catalog_index.json.gz  (lightweight DeviceSummary index for instant UI filtering)
 *   - catalog_shards.bin     (header + per-series gzipped CompactDevice shards)
 *
 * Usage:
 *   node scripts/update-catalog.mjs          # build from local .cache/upstream (clones if missing)
 *   node scripts/update-catalog.mjs --pull   # git pull latest upstream repos first, then rebuild
 */

import { curatedWch, STM32_CANONICAL_ID_MAP, parseAttrMap, expandRefName, parseSimpleYaml } from "./catalog-input.mjs";
import { buildClocks } from "./build-clocks.mjs";
import { frequencyLimit } from "./clock-profiles.mjs";
import { WCH_EXTRA_VARIANTS, WCH_EXTRA_SERIES } from "./wch-extra-data.mjs";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseAllEspressifDevices } from "./espressif-catalog.mjs";
import { parseAllMspm0Devices } from "./mspm0-catalog.mjs";
import {
  parseAllRaspberryPiDevices,
  parseAllNordicDevices,
  parseAllMicrochipDevices,
} from "./rp-nordic-microchip-catalog.mjs";
import {
  parseAllSifliDevices,
  parseAllHpmDevices,
  parseAllPuyaDevices,
} from "./hpm-sifli-py32-catalog.mjs";
import { parseAllRenesasRaDevices } from "./renesas-catalog.mjs";
import { parseAllInfineonDevices } from "./infineon-catalog.mjs";
import { parseAllNuvotonDevices } from "./nuvoton-catalog.mjs";
import { parseAllGigaDeviceDevices, parseAllBouffaloDevices } from "./gd32-bouffalo-catalog.mjs";
import { parseAllNxpDevices } from "./nxp-catalog.mjs";
import { parseAllMsp430Devices } from "./msp430-catalog.mjs";
import { collectCmsisRadarSnapshot, buildRadarSnapshot } from "./check-upstreams.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(ROOT, ".cache", "upstream");
const STM32_DIR = path.join(CACHE_DIR, "STM32_open_pin_data");
const CH32_DIR = path.join(CACHE_DIR, "ch32-data");
const SCHPCB_DIR = path.join(CACHE_DIR, "schpcb_lib");
const ESP_KICAD_DIR = path.join(CACHE_DIR, "espressif-kicad-libraries");
const ESP_HAL_DIR = path.join(CACHE_DIR, "esp-hal");
const MSPM0_DIR = path.join(CACHE_DIR, "mspm0-data-generated");
const HPM_DIR = path.join(CACHE_DIR, "hpm-data");
const SIFLI_DIR = path.join(CACHE_DIR, "SiliconSchema");
const PY32_DIR = path.join(CACHE_DIR, "py32-data");
const RENESAS_REPO_DIR = path.join(CACHE_DIR, "pinmapping-renesas");
const RENESAS_EXTRACT_DIR = path.join(CACHE_DIR, "renesas-ra-pinmapping");
const INFINEON_DIR = path.join(CACHE_DIR, "infineon-device-db");
const MODM_DIR = path.join(CACHE_DIR, "modm-devices");
const KICAD_SYMS_DIR = path.join(CACHE_DIR, "kicad-symbols");
const NUVOTON_DIR = path.join(CACHE_DIR, "NuTool-PinConfigure");
const GD32_DIR = path.join(CACHE_DIR, "hal_gigadevice");
const BOUFFALO_DIR = path.join(CACHE_DIR, "hal_bouffalolab");
const NXP_DIR = path.join(CACHE_DIR, "hal_nxp");
const OUT_DIR = path.join(ROOT, "src-tauri", "data");

const DO_PULL = process.argv.includes("--pull");

// Hand-curated IDs in src-tauri/src/catalog.rs that we preserve directly (avoid duplicate rows)
const HAND_CURATED_SKIP_CH32 = new Set(curatedWch.map(d=>String(d.part_number).toUpperCase()));
function runGit(cmd, cwd) {
  execSync(cmd, { cwd, stdio: "inherit" });
}

function ensureUpstreamRepos() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const repos = [
    {
      name: "STM32_open_pin_data",
      dir: STM32_DIR,
      url: "https://github.com/STMicroelectronics/STM32_open_pin_data.git",
    },
    {
      name: "ch32-data",
      dir: CH32_DIR,
      url: "https://github.com/ch32-rs/ch32-data.git",
    },
    {
      name: "schpcb_lib",
      dir: SCHPCB_DIR,
      url: "https://github.com/openwch/schpcb_lib.git",
    },
    {
      name: "espressif-kicad-libraries",
      dir: ESP_KICAD_DIR,
      url: "https://github.com/espressif/kicad-libraries.git",
      sparse: ["symbols", "footprints"],
    },
    {
      name: "esp-hal",
      dir: ESP_HAL_DIR,
      url: "https://github.com/esp-rs/esp-hal.git",
      sparse: ["esp-metadata"],
    },
    {
      name: "mspm0-data-generated",
      dir: MSPM0_DIR,
      url: "https://github.com/mspm0-rs/mspm0-data-generated.git",
    },
    {
      name: "hpm-data",
      dir: HPM_DIR,
      url: "https://github.com/hpmicro/hpm-data.git",
    },
    {
      name: "SiliconSchema",
      dir: SIFLI_DIR,
      url: "https://github.com/OpenSiFli/SiliconSchema.git",
    },
    {
      name: "py32-data",
      dir: PY32_DIR,
      url: "https://github.com/py32-rs/py32-data.git",
    },
    {
      name: "pinmapping-renesas",
      dir: RENESAS_REPO_DIR,
      url: "https://github.com/Ac6Embedded/pinmapping-renesas.git",
    },
    {
      name: "infineon-device-db",
      dir: INFINEON_DIR,
      url: "https://github.com/Infineon/device-db.git",
      sparse: ["devices", "modules"],
    },
    {
      name: "modm-devices",
      dir: MODM_DIR,
      url: "https://github.com/modm-io/modm-devices.git",
    },
    {
      name: "kicad-symbols",
      dir: KICAD_SYMS_DIR,
      url: "https://gitlab.com/kicad/libraries/kicad-symbols.git",
      sparse: [
        "MCU_Nordic.kicad_symdir",
        "MCU_RaspberryPi.kicad_symdir",
        "MCU_Puya.kicad_symdir",
        "MCU_Module.kicad_symdir",
        "MCU_Microchip_ATmega.kicad_symdir",
        "MCU_Microchip_ATtiny.kicad_symdir",
        "MCU_Microchip_SAMD.kicad_symdir",
        "MCU_Microchip_SAME.kicad_symdir",
        "MCU_Microchip_SAML.kicad_symdir",
        "MCU_Microchip_SAMV.kicad_symdir",
        "MCU_Texas_MSP430.kicad_symdir",
      ],
    },
    {
      name: "NuTool-PinConfigure",
      dir: NUVOTON_DIR,
      url: "https://github.com/OpenNuvoton/NuTool-PinConfigure.git",
      sparse: ["contents", "NUC_NuTool_Configuration.js", "PartNumID.cpp"],
    },
    {
      name: "hal_gigadevice",
      dir: GD32_DIR,
      url: "https://github.com/zephyrproject-rtos/hal_gigadevice.git",
      sparse: ["pinconfigs"],
    },
    {
      name: "hal_bouffalolab",
      dir: BOUFFALO_DIR,
      url: "https://github.com/zephyrproject-rtos/hal_bouffalolab.git",
      sparse: ["pinconfigs"],
    },
    {
      name: "hal_nxp",
      dir: NXP_DIR,
      url: "https://github.com/zephyrproject-rtos/hal_nxp.git",
      sparse: ["dts/nxp"],
    },
  ];
  for (const r of repos) {
    if (!fs.existsSync(r.dir)) {
      console.log(`[sync] Cloning ${r.name}...`);
      if (r.sparse) {
        runGit(`git clone --depth 1 --filter=blob:none --sparse ${r.url} "${r.dir}"`, CACHE_DIR);
        runGit(`git sparse-checkout set ${r.sparse.join(" ")}`, r.dir);
      } else {
        runGit(`git clone --depth 1 ${r.url} "${r.dir}"`, CACHE_DIR);
      }
    } else if (DO_PULL) {
      console.log(`[sync] Pulling latest ${r.name}...`);
      runGit("git pull --ff-only", r.dir);
    }
  }
}

function getGitRev(dir) {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: dir, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

// ============================================================================
// Package classification & pin layout helpers
// ============================================================================

function classifyPackageType(pkgName) {
  const u = (pkgName || "").toUpperCase();
  if (
    u.includes("BGA") ||
    u.includes("WLCSP") ||
    u.includes("CSP") ||
    u.includes("LGA") ||
    u.includes("FBGA")
  ) {
    return "BGA";
  }
  if (
    u.includes("TSSOP") ||
    u.includes("SSOP") ||
    u.includes("QSOP") ||
    u.includes("SOIC") ||
    u.includes("MSOP") ||
    u.includes("SOP") ||
    u.includes("SO8") ||
    u.includes("DIP")
  ) {
    return "DUAL";
  }
  if (u.includes("QFN") || u.includes("DFN") || u.includes("QFPN")) {
    return "QFN";
  }
  return "LQFP";
}

function parsePinCountFromPackage(pkgName, fallbackCount) {
  const sot = String(pkgName || "").match(/SOT23-(\d+)/i);
  const m = sot || (pkgName || "").match(/(\d+)/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 4 && n <= 600) return n;
  }
  return fallbackCount;
}

function computeQuadOrDualSideOrder(posNum, totalPins, pkgType) {
  if (pkgType === "DUAL") {
    const half = Math.ceil(totalPins / 2);
    if (posNum <= half) {
      return { side: "left", order: posNum };
    }
    return { side: "right", order: Math.max(1, totalPins + 1 - posNum) };
  }
  // Standard 4-sided counter-clockwise LQFP / QFN
  const perSide = Math.ceil(totalPins / 4);
  if (posNum <= perSide) {
    return { side: "left", order: posNum };
  }
  if (posNum <= perSide * 2) {
    return { side: "bottom", order: posNum - perSide };
  }
  if (posNum <= perSide * 3) {
    return { side: "right", order: Math.max(1, perSide * 3 + 1 - posNum) };
  }
  return { side: "top", order: Math.max(1, perSide * 4 + 1 - posNum) };
}

function normalizeGpioName(rawName) {
  // e.g. "PC14-OSC32_IN (PC14)" or "PH0-OSC_IN" or "PA13 (JTMS/SWDIO)" -> "PC14", "PH0", "PA13"
  const m = rawName.match(/^(P[A-Z]\d{1,2})\b/);
  if (m) return m[1];
  const paren = rawName.match(/\((P[A-Z]\d{1,2})\)/);
  if (paren) return paren[1];
  return rawName.trim();
}

function classifyPinKind(xmlType, rawName) {
  const t = (xmlType || "").toLowerCase();
  const u = (rawName || "").toUpperCase();
  if (t === "power" || /^(VDD|VDDA|VBAT|VREF|VCAP|VBUS|VSW|VFB|VPP|VDDIO|VDDUSB|VDDMMC|VLCD|VSMPS|VDDSMPS|VDDRF|VDDD)/.test(u)) {
    if (u.startsWith("VSS") || u === "GND" || u === "AGND" || u === "PGND" || u === "EPAD") {
      return "ground";
    }
    return "power";
  }
  if (u.startsWith("VSS") || u === "GND") return "ground";
  if (t === "reset" || u === "NRST" || u === "RESET" || u === "RST") return "reset";
  if (t === "boot" || u.startsWith("BOOT")) return "boot";
  if (t === "monoio" || t === "nc") return "special";
  if (u.includes("OSC_IN") || u.includes("OSC_OUT") || u.includes("OSC32")) {
    if (/^P[A-Z]\d+/.test(u)) return "gpio";
    return "clock";
  }
  if (t === "i/o" || /^P[A-Z]\d+/.test(u)) return "gpio";
  if (u.startsWith("ANA") || u.includes("VREF") || u.includes("ADC")) return "analog";
  return "special";
}

// ============================================================================
// STM32 signal parser & peripheral aggregator
// ============================================================================

function parseStm32Signal(rawSig) {
  if (!rawSig || rawSig === "GPIO") return null;

  // Debug / SYS
  if (
    rawSig.startsWith("SYS_JT") ||
    rawSig.startsWith("SYS_SW") ||
    rawSig.startsWith("DEBUG_") ||
    rawSig === "SYS_TRACED0" ||
    rawSig === "SYS_TRACECLK"
  ) {
    const sig = rawSig.replace(/^(SYS_|DEBUG_)/, "");
    return {
      instance: "DEBUG",
      signal: sig,
      ptype: "DEBUG",
      category: "debug",
    };
  }

  // RCC oscillators
  if (
    rawSig.startsWith("RCC_OSC") ||
    rawSig.startsWith("RCC_MCO") ||
    rawSig === "RCC_CK_IN"
  ) {
    const sig = rawSig.replace(/^RCC_/, "");
    return {
      instance: "RCC",
      signal: sig,
      ptype: "RCC",
      category: "crystal",
    };
  }

  // USB OTG HS / FS / DRD / UCPD
  if (rawSig.startsWith("USB_OTG_HS_")) {
    const sig = rawSig.slice("USB_OTG_HS_".length);
    return { instance: "USB_OTG_HS", signal: sig, ptype: "USB_HS", category: "peripheral" };
  }
  if (rawSig.startsWith("USB_OTG_FS_")) {
    const sig = rawSig.slice("USB_OTG_FS_".length);
    return { instance: "USB_OTG_FS", signal: sig, ptype: "USB_FS", category: "peripheral" };
  }
  if (rawSig.startsWith("USB_DRD_FS_")) {
    const sig = rawSig.slice("USB_DRD_FS_".length);
    return { instance: "USB_DRD_FS", signal: sig, ptype: "USB_FS", category: "peripheral" };
  }
  if (rawSig.startsWith("USB_") && !rawSig.startsWith("USBPD_")) {
    const sig = rawSig.slice("USB_".length);
    return { instance: "USB", signal: sig, ptype: "USB_FS", category: "peripheral" };
  }

  // Ethernet
  if (rawSig.startsWith("ETH_") || rawSig.startsWith("ETH1_") || rawSig.startsWith("ETH2_")) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "ETH",
      category: "peripheral",
    };
  }

  // SDIO / SDMMC
  if (/^(SDIO|SDMMC\d*)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "SDIO",
      category: "peripheral",
    };
  }

  // UART / USART / LPUART
  if (/^(USART\d+|UART\d+|LPUART\d+)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "UART",
      category: "peripheral",
    };
  }

  // I2C / FMPI2C / I3C
  if (/^(I2C\d+|FMPI2C\d+|I3C\d+)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "I2C",
      category: "peripheral",
    };
  }

  // SPI / QSPI / OCTOSPI / XSPI
  if (/^(SPI\d+|QUADSPI\d*|OCTOSPI\d*|OCTOSPIM_P\d|XSPI\d*)_/.test(rawSig)) {
    const m = rawSig.match(/^(OCTOSPIM_P\d+|QUADSPI\d*|OCTOSPI\d*|XSPI\d*|SPI\d+)_(.+)$/);
    if (m) {
      return {
        instance: m[1],
        signal: m[2],
        ptype: "SPI",
        category: "peripheral",
      };
    }
  }

  // CAN / FDCAN
  if (/^(FD)?CAN\d*_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "CAN",
      category: "peripheral",
    };
  }

  // Timers (PWM channels)
  if (/^(LPTIM\d+|TIM\d+|HRTIM\d*)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    const sig = rawSig.slice(idx + 1);
    if (/^CH\d+N?$|^OUT\d*$|^CHA\d|^CHB\d/.test(sig)) {
      return {
        instance: rawSig.slice(0, idx),
        signal: sig,
        ptype: "PWM",
        category: "peripheral",
      };
    }
    return null; // skip ETR/BKIN noise to keep compact & clean
  }

  // ADC / DAC
  if (/^ADC\d*_IN/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "ADC",
      category: "peripheral",
    };
  }
  if (/^DAC\d*_OUT/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "DAC",
      category: "peripheral",
    };
  }

  // I2S / SAI / DCMI / LTDC / FSMC / FMC
  if (/^(I2S\d+|SAI\d+)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "I2S",
      category: "peripheral",
    };
  }
  if (/^(DCMI|PSSI)_/.test(rawSig)) {
    const idx = rawSig.indexOf("_");
    return {
      instance: rawSig.slice(0, idx),
      signal: rawSig.slice(idx + 1),
      ptype: "DCMI",
      category: "peripheral",
    };
  }

  return null;
}

function buildPeripheralSpecsFromMap(instSignals, ipVersions = new Map()) {
  const specs = [];
  for (const [instance, info] of instSignals.entries()) {
    const ptype = info.ptype;
    if (ptype === "DEBUG" || ptype === "RCC") continue;

    const sigNames = [...info.signals].sort();
    const caps = [];
    const signals = [];
    let requiresHse = false;
    let requiredClockMhz = null;
    let clockTolerancePct = null;

    if (ptype === "UART") {
      caps.push("uart", "async", "bidirectional", "tx_rx");
      if (sigNames.includes("RTS") && sigNames.includes("CTS")) caps.push("flow_control");
      for (const s of sigNames) {
        if (["TX", "RX", "CTS", "RTS", "CK", "DE"].includes(s)) {
          signals.push({ name: s, required: s === "TX" || s === "RX" });
        }
      }
      if (!signals.some((s) => s.name === "TX") || !signals.some((s) => s.name === "RX")) continue;
    } else if (ptype === "I2C") {
      caps.push("i2c", "master", "slave");
      for (const s of sigNames) {
        if (["SCL", "SDA", "SMBA"].includes(s)) {
          signals.push({ name: s, required: s === "SCL" || s === "SDA" });
        }
      }
      if (!signals.some((s) => s.name === "SCL") || !signals.some((s) => s.name === "SDA")) continue;
    } else if (ptype === "SPI") {
      caps.push("spi", "master", "slave");
      if (/QSPI|QUADSPI|OCTOSPI|XSPI/i.test(instance)) caps.push("qspi");
      for (const s of sigNames) {
        if (["SCK", "MISO", "MOSI", "NSS", "CLK", "BK1_NCS", "NCS", "IO0", "IO1", "IO2", "IO3"].includes(s)) {
          const req = ["SCK", "MISO", "MOSI", "CLK", "IO0", "IO1"].includes(s);
          signals.push({ name: s, required: req });
        }
      }
      if (signals.length < 2) continue;
    } else if (ptype === "USB_HS") {
      caps.push("usb_hs", "device", "host");
      const hasDmDp = sigNames.includes("DM") && sigNames.includes("DP");
      const hasUlpi = sigNames.some((s) => s.startsWith("ULPI_"));
      // On STM32, USB_OTG_HS DM/DP pins only drive an embedded FS (12Mbps) PHY unless USBPHYC IP exists!
      // Only set builtin_phy when explicitly confirmed (USBPHYC IP on STM32, or WCH USB_20H built-in HS PHY).
      if (info.builtinPhy === true) {
        caps.push("builtin_phy");
        if (hasDmDp) {
          signals.push({ name: "DM", required: true }, { name: "DP", required: true });
        } else {
          signals.push({ name: "DM", required: true }, { name: "DP", required: true });
        }
        if (sigNames.includes("ID")) signals.push({ name: "ID", required: false });
        if (sigNames.includes("VBUS")) signals.push({ name: "VBUS", required: false });
      } else if (hasUlpi) {
        caps.push("ulpi_phy");
        for (const s of sigNames) {
          if (s.startsWith("ULPI_")) {
            signals.push({ name: s, required: true });
          }
        }
      } else if (hasDmDp) {
        // Embedded FS PHY only on HS core without ULPI pins broken out
        caps.push("fs_phy_only");
        signals.push({ name: "DM", required: true }, { name: "DP", required: true });
      } else {
        continue;
      }
      requiresHse = true;
      requiredClockMhz = 48.0;
      clockTolerancePct = 0.25;
    } else if (ptype === "USB_FS") {
      caps.push("usb_fs", "device", "builtin_phy");
      if (instance.includes("OTG") || sigNames.includes("ID")) caps.push("host", "otg");
      if (sigNames.includes("DM")) signals.push({ name: "DM", required: true });
      if (sigNames.includes("DP")) signals.push({ name: "DP", required: true });
      if (sigNames.includes("ID")) signals.push({ name: "ID", required: false });
      if (sigNames.includes("VBUS")) signals.push({ name: "VBUS", required: false });
      if (signals.length < 2) continue;
      requiresHse = true;
      requiredClockMhz = 48.0;
      clockTolerancePct = 0.25;
    } else if (ptype === "ETH") {
      const rmiiCore = ["CRS_DV", "REF_CLK", "RXD0", "RXD1", "TX_EN", "TXD0", "TXD1"];
      const hasRmii =
        rmiiCore.filter((k) => sigNames.includes(k) || sigNames.includes("RMII_" + k)).length >= 5;
      const hasMii = sigNames.includes("RXD2") && sigNames.includes("TXD2");
      if (hasRmii) caps.push("rmii");
      if (hasMii) caps.push("mii");
      if (!hasRmii && !hasMii) {
        // Built-in PHY packages expose analog TX/RX pairs instead of RMII/MII.
        if (info.builtinEthPhy) {
          const ethCaps = Array.isArray(info.builtinEthCaps) && info.builtinEthCaps.length > 0
            ? info.builtinEthCaps
            : ["builtin_10m_phy"];
          caps.push(...ethCaps, "rmii");
        } else {
          continue;
        }
      }
      for (const s of sigNames) {
        const clean = s.replace(/^RMII_/, "");
        const req = rmiiCore.includes(clean) || s === "MDC" || s === "MDIO";
        if (req || s.startsWith("TX") || s.startsWith("RX")) {
          signals.push({ name: s, required: req });
        }
      }
      requiresHse = true;
    } else if (ptype === "SDIO") {
      caps.push("sdio", "1bit");
      const has4bit = sigNames.includes("D1") && sigNames.includes("D2") && sigNames.includes("D3");
      if (has4bit) caps.push("4bit");
      for (const s of ["CK", "CLK", "CMD", "D0", "D1", "D2", "D3"]) {
        if (sigNames.includes(s)) {
          const is4 = ["D1", "D2", "D3"].includes(s);
          signals.push({
            name: s,
            required: true,
            ...(is4 ? { mode_tag: "4bit" } : {}),
          });
        }
      }
      if (signals.length < 3) continue;
    } else if (ptype === "PWM") {
      const chs = sigNames
        .filter((s) => /^CH\d+$/.test(s) || /^OUT\d*$/.test(s))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (chs.length === 0) continue;
      caps.push("pwm");
      const maxCh = instance === "PWM" ? 12 : 4;
      for (const s of chs.slice(0, maxCh)) {
        signals.push({ name: s, required: true });
      }
    } else if (ptype === "CAN") {
      caps.push("can");
      if (instance.startsWith("FDCAN")) caps.push("fdcan");
      for (const s of ["RX", "TX"]) {
        if (sigNames.includes(s)) signals.push({ name: s, required: true });
      }
      if (signals.length < 2) continue;
    } else if (ptype === "ADC") {
      caps.push("adc");
      for (const s of sigNames.slice(0, 16)) {
        signals.push({ name: s, required: false });
      }
      if (signals.length === 0) continue;
    } else if (ptype === "DAC") {
      caps.push("dac");
      for (const s of sigNames.slice(0, 2)) {
        signals.push({ name: s, required: true });
      }
      if (signals.length === 0) continue;
    } else if (ptype === "I2S") {
      caps.push("i2s");
      for (const s of sigNames.slice(0, 6)) {
        signals.push({ name: s, required: ["CK", "WS", "SD", "SCK_A", "FS_A", "SD_A"].includes(s) });
      }
      if (signals.length < 2) continue;
    } else if (ptype === "DCMI") {
      caps.push("dcmi");
      for (const s of sigNames.slice(0, 12)) {
        signals.push({ name: s, required: ["PIXCLK", "HSYNC", "VSYNC"].includes(s) });
      }
      if (signals.length < 4) continue;
    } else {
      continue;
    }

    const spec = {
      instance,
      peripheral_type: ptype,
      capabilities: caps,
      signals,
      remap_groups: info.remapGroups || [],
      requires_hse: requiresHse,
      required_clock_mhz: requiredClockMhz,
      clock_tolerance_pct: clockTolerancePct,
      note: ipVersions.get(instance) ? `IP ${ipVersions.get(instance)}` : null,
    };
    specs.push(spec);
  }
  specs.sort((a, b) => a.instance.localeCompare(b.instance));
  return specs;
}

// ============================================================================
// Family-based ClockSpec mapping (STM32 & CH32)
// ============================================================================

function buildStm32ClockSpec(family, maxFreqMhz, hsePins, lsePins) {
  const f = (family || "").toUpperCase();
  const maxSys = Math.max(16, maxFreqMhz || 64);

  // Linux-class MPUs have complex multi-PLL clock trees; mark partial
  if (f.startsWith("STM32MP")) return null;

  let hsi = 16.0;
  let lsi = 32.0;
  let hseMin = 4.0;
  let hseMax = 48.0;
  let hseDef = 8.0;
  let maxApb1 = maxSys;
  let maxApb2 = maxSys;
  let vcoMin = 64.0;
  let vcoMax = 344.0;
  let pllm = [1, 16];
  let plln = [8, 256];
  let pllp = [2, 4, 6, 8];
  let pllq = [2, 4, 6, 8];

  if (f === "STM32F1") {
    hsi = 8.0;
    lsi = 40.0;
    hseMax = 16.0;
    maxApb1 = Math.min(36.0, maxSys / 2);
    maxApb2 = maxSys;
    vcoMin = 16.0;
    vcoMax = 144.0;
    pllm = [1, 2];
    plln = [2, 16];
    pllp = [1, 2];
    pllq = [1, 2, 3];
  } else if (f === "STM32F0" || f === "STM32F3") {
    hsi = 8.0;
    lsi = 40.0;
    hseMax = 32.0;
    maxApb1 = f === "STM32F3" ? Math.min(36.0, maxSys / 2) : maxSys;
    maxApb2 = maxSys;
    vcoMin = 16.0;
    vcoMax = 144.0;
    pllm = [1, 16];
    plln = [2, 16];
    pllp = [1, 2];
    pllq = [1, 2, 3];
  } else if (f === "STM32F2" || f === "STM32F4") {
    hsi = 16.0;
    lsi = 32.0;
    hseMax = 26.0;
    maxApb1 = Math.min(45.0, Math.round(maxSys / 4) || 42.0);
    maxApb2 = Math.min(90.0, Math.round(maxSys / 2) || 84.0);
    vcoMin = 100.0;
    vcoMax = 432.0;
    pllm = [2, 63];
    plln = [50, 432];
    pllp = [2, 4, 6, 8];
    pllq = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15];
  } else if (f === "STM32F7") {
    hsi = 16.0;
    hseMax = 26.0;
    maxApb1 = 54.0;
    maxApb2 = 108.0;
    vcoMin = 100.0;
    vcoMax = 432.0;
    pllm = [2, 63];
    plln = [50, 432];
    pllp = [2, 4, 6, 8];
    pllq = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15];
  } else if (f === "STM32H7" || f === "STM32N6") {
    hsi = 64.0;
    hseMax = 48.0;
    hseDef = 25.0;
    maxApb1 = Math.min(137.5, maxSys / 4);
    maxApb2 = Math.min(137.5, maxSys / 4);
    vcoMin = 192.0;
    vcoMax = 960.0;
    pllm = [1, 63];
    plln = [4, 512];
    pllp = [1, 2, 4, 6, 8];
    pllq = [2, 4, 6, 8, 10, 12, 16, 20];
  } else if (f === "STM32H5") {
    hsi = 64.0;
    hseMax = 50.0;
    hseDef = 25.0;
    maxApb1 = maxSys;
    maxApb2 = maxSys;
    vcoMin = 192.0;
    vcoMax = 836.0;
    pllm = [1, 63];
    plln = [4, 512];
    pllp = [1, 2, 4, 6, 8];
    pllq = [2, 4, 6, 8, 10, 12, 16];
  } else if (f === "STM32C0") {
    hsi = 48.0;
    lsi = 32.0;
    hseMax = 48.0;
    maxApb1 = maxSys;
    maxApb2 = maxSys;
    vcoMin = 16.0;
    vcoMax = 96.0;
    pllm = [1, 8];
    plln = [1, 16];
    pllp = [1, 2, 4];
    pllq = [1, 2];
  } else if (f === "STM32G0" || f === "STM32G4") {
    hsi = 16.0;
    hseMax = 48.0;
    maxApb1 = maxSys;
    maxApb2 = maxSys;
    vcoMin = 64.0;
    vcoMax = 344.0;
    pllm = [1, 16];
    plln = [8, 127];
    pllp = [2, 4, 6, 8];
    pllq = [2, 4, 6, 8];
  } else if (f.startsWith("STM32L") || f.startsWith("STM32U") || f.startsWith("STM32W")) {
    hsi = 16.0;
    lsi = 32.0;
    hseMax = 48.0;
    maxApb1 = maxSys;
    maxApb2 = maxSys;
    vcoMin = 64.0;
    vcoMax = Math.max(192.0, maxSys * 4);
    pllm = [1, 16];
    plln = [8, 128];
    pllp = [2, 4, 6, 8];
    pllq = [2, 4, 6, 8];
  }

  return {
    hsi_mhz: hsi,
    lsi_khz: lsi,
    hse_min_mhz: hseMin,
    hse_max_mhz: hseMax,
    hse_default_mhz: hseDef,
    hse_pins: hsePins,
    lse_pins: lsePins,
    max_sysclk_mhz: maxSys,
    max_ahb_mhz: maxSys,
    max_apb1_mhz: Math.max(16.0, maxApb1),
    max_apb2_mhz: Math.max(16.0, maxApb2),
    vco_min_mhz: vcoMin,
    vco_max_mhz: vcoMax,
    pllm_range: pllm,
    plln_range: plln,
    pllp_options: pllp,
    pllq_options: pllq,
    usb_requires_48mhz: true,
    usb_tolerance_pct: 0.25,
  };
}

// WCH CH573DS1, CH583DS1 and CH592DS1 §6.1. Only these series share
// R16_CLK_SYS_CFG, and the Fsys upper bound differs between generations.
const clockProfiles = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/clock-models/models.json"), "utf8"));
const wchBleMaxMHz = new Map(Object.values(clockProfiles)
  .filter(profile => profile.extends === "wch-ble")
  .flatMap(profile => profile.prefixes.map(prefix => [prefix, profile.nodes.HCLK.max / 1e6])));

function buildCh32ClockSpec(partNumber, maxFreqMhz, hasPins, clock) {
  const u = partNumber.toUpperCase();
  const maxSys = maxFreqMhz || 48;
  const tree = clock?.tree;

  // CH32V002..007 / CH32M006/007 / CH641 use PA1/PA2 for external crystal (PD1 is 1-wire SWIO!)
  // CH32M007 has no HSE crystal pins.
  if (/^CH32V00\d|^CH32M00[67]|^CH641/.test(u)) {
    const hsePins = !u.startsWith("CH32M007") && hasPins.has("PA1") && hasPins.has("PA2") ? ["PA1", "PA2"] : [];
    return {
      hsi_mhz: 24.0,
      lsi_khz: 128.0,
      hse_min_mhz: 4.0,
      hse_max_mhz: 25.0,
      hse_default_mhz: 24.0,
      hse_pins: hsePins,
      lse_pins: [],
      max_sysclk_mhz: maxSys,
      max_ahb_mhz: maxSys,
      max_apb1_mhz: maxSys,
      max_apb2_mhz: maxSys,
      vco_min_mhz: 24.0,
      vco_max_mhz: 96.0,
      pllm_range: [1, 2],
      plln_range: [2, 4],
      pllp_options: [1, 2],
      pllq_options: [1, 2],
      usb_requires_48mhz: false,
      usb_tolerance_pct: 1.0,
    };
  }
  // CH32X033 / X034 / X035 / CH643 run off internal 48MHz HSI (no external HSE crystal pins)
  if (/^CH32X0|^CH643/.test(u)) {
    return {
      hsi_mhz: 48.0,
      lsi_khz: 40.0,
      hse_min_mhz: 4.0,
      hse_max_mhz: 32.0,
      hse_default_mhz: 8.0,
      hse_pins: [],
      lse_pins: [],
      max_sysclk_mhz: maxSys,
      max_ahb_mhz: maxSys,
      max_apb1_mhz: maxSys,
      max_apb2_mhz: maxSys,
      vco_min_mhz: 24.0,
      vco_max_mhz: 96.0,
      pllm_range: [1, 2],
      plln_range: [1, 6],
      pllp_options: [1, 2],
      pllq_options: [1, 2],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    };
  }
  if (wchBleMaxMHz.has(u.slice(0, 5))) {
    return {
      hsi_mhz: 0, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [],
      lse_pins: hasPins.has("PA10") && hasPins.has("PA11") ? ["PA10", "PA11"] : [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys,
      max_apb1_mhz: 0, max_apb2_mhz: 0,
      vco_min_mhz: 480, vco_max_mhz: 480,
      pllm_range: [1, 1], plln_range: [15, 15],
      pllp_options: Array.from({ length: 31 }, (_, i) => i + 2),
      pllq_options: [10],
      usb_requires_48mhz: !u.startsWith("CH571K"), usb_tolerance_pct: 0.25,
    };
  }

  const lsePins = hasPins.has("PA10") && hasPins.has("PA11") ? ["PA10", "PA11"] : [];
  const pllp2to32 = Array.from({ length: 31 }, (_, i) => i + 2);
  const pllp1to32 = Array.from({ length: 32 }, (_, i) => i + 1);

  // CH572 / CH570: HSE 32MHz -> PLL x18.75 = 600MHz, Fsys 18.75..100MHz, USB = 600/25*2 = 48MHz.
  if (tree === "CH572") {
    return {
      hsi_mhz: 0, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 600, vco_max_mhz: 600,
      pllm_range: [1, 1], plln_range: [1, 1], pllp_options: pllp2to32, pllq_options: [25],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // CH584 / CH585: HSE 32MHz (or HSI 16MHz) -> PLL x39 = 624MHz, Fsys up to 78MHz, USB = 624/13.
  if (tree === "CH584") {
    return {
      hsi_mhz: 16, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: lsePins,
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 624, vco_max_mhz: 624,
      pllm_range: [1, 1], plln_range: [39, 39], pllp_options: pllp2to32, pllq_options: [13],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // CH586 / CH587: PLL x30 (480MHz) or x39 (624MHz), Fsys up to 124.8MHz, USB = 480/10 or 624/13.
  if (tree === "CH587") {
    return {
      hsi_mhz: 16, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: lsePins,
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 480, vco_max_mhz: 624,
      pllm_range: [1, 1], plln_range: [30, 39], pllp_options: pllp2to32, pllq_options: [10, 13],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // CH595 / CH596: PLL = 16MHz x 30 = 480MHz, Fsys up to 80MHz, USB = PLL/10.
  if (tree === "CH595") {
    return {
      hsi_mhz: 16, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: lsePins,
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 480, vco_max_mhz: 480,
      pllm_range: [1, 1], plln_range: [30, 30], pllp_options: pllp2to32, pllq_options: [10],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // CH577: no PLL; CK32M direct or divided down, Fsys up to 32MHz.
  if (tree === "CH577") {
    return {
      hsi_mhz: 32, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: lsePins,
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 32, vco_max_mhz: 32,
      pllm_range: [1, 1], plln_range: [1, 1], pllp_options: pllp2to32, pllq_options: [1],
      usb_requires_48mhz: false, usb_tolerance_pct: 0.25,
    };
  }
  // CH578 / CH579: CK32M -> PLL x15 = 480MHz, Fsys up to 40MHz, USB = PLL/10.
  if (tree === "CH579") {
    return {
      hsi_mhz: 32, lsi_khz: 32,
      hse_min_mhz: 32, hse_max_mhz: 32, hse_default_mhz: 32,
      hse_pins: [], lse_pins: lsePins,
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 480, vco_max_mhz: 480,
      pllm_range: [1, 1], plln_range: [15, 15], pllp_options: pllp2to32, pllq_options: [10],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // E8051 templates A..D (CH54x/CH55x)
  if (tree === "e8051-a") {
    return {
      hsi_mhz: 48, lsi_khz: 0,
      hse_min_mhz: 0, hse_max_mhz: 0, hse_default_mhz: 0,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 48, vco_max_mhz: 48,
      pllm_range: [1, 1], plln_range: [1, 1], pllp_options: [128, 16, 4, 3, 2], pllq_options: [1],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  if (tree === "e8051-b") {
    return {
      hsi_mhz: 24, lsi_khz: 0,
      hse_min_mhz: 6, hse_max_mhz: 24, hse_default_mhz: 24,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 96, vco_max_mhz: 96,
      pllm_range: [1, 1], plln_range: [4, 4], pllp_options: [512, 128, 32, 8, 6, 4, 3], pllq_options: [2],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  if (tree === "e8051-c") {
    return {
      hsi_mhz: 24, lsi_khz: 0,
      hse_min_mhz: 6, hse_max_mhz: 25, hse_default_mhz: 24,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 96, vco_max_mhz: 96,
      pllm_range: [1, 1], plln_range: [4, 4], pllp_options: [512, 128, 32, 16, 8, 6, 4], pllq_options: [2],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  if (tree === "e8051-d") {
    return {
      hsi_mhz: 12, lsi_khz: 0,
      hse_min_mhz: 4, hse_max_mhz: 20, hse_default_mhz: 12,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 24, vco_max_mhz: 350,
      pllm_range: [1, 1], plln_range: [1, 31], pllp_options: pllp1to32, pllq_options: [1, 8],
      usb_requires_48mhz: !!clock?.usb, usb_tolerance_pct: 0.25,
    };
  }
  // Mini RISC families: internal RC only, partial path.
  if (tree === "mini-6m") {
    return {
      hsi_mhz: 6, lsi_khz: 0,
      hse_min_mhz: 0, hse_max_mhz: 0, hse_default_mhz: 0,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 6, vco_max_mhz: 6,
      pllm_range: [1, 1], plln_range: [1, 1], pllp_options: [1], pllq_options: [1],
      usb_requires_48mhz: false, usb_tolerance_pct: 1.0,
    };
  }
  if (tree === "mini-12m" || tree === "mini-12m-xtal") {
    return {
      hsi_mhz: 12, lsi_khz: 0,
      hse_min_mhz: 0, hse_max_mhz: 0, hse_default_mhz: 0,
      hse_pins: [], lse_pins: [],
      max_sysclk_mhz: maxSys, max_ahb_mhz: maxSys, max_apb1_mhz: maxSys, max_apb2_mhz: maxSys,
      vco_min_mhz: 12, vco_max_mhz: 12,
      pllm_range: [1, 1], plln_range: [1, 1], pllp_options: [1], pllq_options: [1],
      usb_requires_48mhz: false, usb_tolerance_pct: 1.0,
    };
  }

  // CH56x / CH57x / CH58x / CH59x / CH645 use dedicated XI/XO crystal pins (not GPIO PD0/PD1 or PA1/PA2)
  if (/^CH5\d|^CH645/.test(u)) {
    return {
      hsi_mhz: 32.0,
      lsi_khz: 32.0,
      hse_min_mhz: 32.0,
      hse_max_mhz: 32.0,
      hse_default_mhz: 32.0,
      hse_pins: [],
      lse_pins: [],
      max_sysclk_mhz: maxSys,
      max_ahb_mhz: maxSys,
      max_apb1_mhz: maxSys,
      max_apb2_mhz: maxSys,
      vco_min_mhz: 32.0,
      vco_max_mhz: Math.max(96.0, maxSys * 2),
      pllm_range: [1, 2],
      plln_range: [1, 15],
      pllp_options: [1, 2],
      pllq_options: [1, 2],
      usb_requires_48mhz: true,
      usb_tolerance_pct: 0.25,
    };
  }
  // CH32V103 / V20x / V30x / L103 / F103 / F20x / M030 / M103 / H4 / X305 / X315
  const hsePins = hasPins.has("PD0") && hasPins.has("PD1") ? ["PD0", "PD1"] : [];
  const lsePinsOld = hasPins.has("PC14") && hasPins.has("PC15") ? ["PC14", "PC15"] : [];
  const isHigh = maxSys >= 120;
  return {
    hsi_mhz: 8.0,
    lsi_khz: 40.0,
    hse_min_mhz: 3.0,
    hse_max_mhz: 32.0,
    hse_default_mhz: 8.0,
    hse_pins: hsePins,
    lse_pins: lsePinsOld,
    max_sysclk_mhz: maxSys,
    max_ahb_mhz: maxSys,
    max_apb1_mhz: isHigh ? Math.min(72.0, maxSys / 2) : Math.min(48.0, maxSys),
    max_apb2_mhz: maxSys,
    vco_min_mhz: 32.0,
    vco_max_mhz: Math.max(144.0, maxSys * 2),
    pllm_range: [1, 2],
    plln_range: [2, 18],
    pllp_options: [1, 2],
    pllq_options: [1, 2, 3],
    usb_requires_48mhz: true,
    usb_tolerance_pct: 0.25,
  };
}

// ============================================================================
// Compact device & summary builders
// ============================================================================

function computePeriphCounts(peripherals) {
  let usb_hs = 0;
  let usb_hs_builtin_phy = false;
  let usb_fs = 0;
  let eth_rmii = 0;
  let sdio = 0;
  let uart = 0;
  let i2c = 0;
  let spi = 0;
  let pwm = 0;
  let can = 0;
  let adc = 0;
  let dac = 0;

  for (const p of peripherals) {
    switch (p.peripheral_type) {
      case "USB_HS":
        usb_hs++;
        if (p.capabilities.includes("builtin_phy")) usb_hs_builtin_phy = true;
        break;
      case "USB_FS":
        usb_fs++;
        break;
      case "ETH":
        if (p.capabilities.includes("rmii") || p.capabilities.includes("builtin_10m_phy")) {
          eth_rmii++;
        }
        break;
      case "SDIO":
        sdio++;
        break;
      case "UART":
        uart++;
        break;
      case "I2C":
        i2c++;
        break;
      case "SPI":
        spi++;
        break;
      case "PWM":
        pwm++;
        break;
      case "CAN":
        can++;
        break;
      case "ADC":
        adc++;
        break;
      case "DAC":
        dac++;
        break;
    }
  }
  return {
    usb_hs,
    usb_hs_builtin_phy,
    usb_fs,
    eth_rmii,
    sdio,
    uart,
    i2c,
    spi,
    pwm,
    can,
    adc,
    dac,
  };
}

function makeSummary(device, shardName) {
  const gpioCount = device.pins.filter(
    (p) => !p.unrouted && !p.internal_use && p.kind === "gpio"
  ).length;
  return {
    id: device.id,
    part_number: device.part_number,
    vendor: device.vendor,
    series: device.series,
    core: device.core,
    max_freq_mhz: device.max_freq_mhz,
    category: device.category,
    package_name: device.package_name,
    package_type: device.package_type,
    pin_count: device.pin_count,
    gpio_count: gpioCount,
    flash_kb: device.flash_kb,
    ram_kb: device.ram_kb,
    voltage_min: device.voltage_min,
    voltage_max: device.voltage_max,
    internal_mcu: device.internal_mcu || null,
    variants: device.variants || [],
    coverage: device.coverage,
    data_source: device.data_source,
    summary: device.summary,
    periph_counts: device._summary_periph_counts || computePeriphCounts(device.peripherals),
    shard: shardName,
  };
}

// Compact category code to shrink ~3M AlternateFunction JSON entries
const CAT_CODE = {
  peripheral: "p",
  gpio: "g",
  debug: "d",
  crystal: "c",
  power: "w",
  special: "s",
};

function compactPin(p) {
  // Compact tuple-like object with short keys; Rust CompactPin decodes into PinDefinition
  const out = {
    i: p.id,
    p: p.physical_pin,
    g: p.gpio_name,
    s: p.side[0], // l, b, r, t, u
    o: p.order,
    k: p.kind,
  };
  if (p.internal_mcu_pin) out.m = p.internal_mcu_pin;
  if (p.is_strapping) out.st = 1;
  if (p.strapping_note) out.sn = p.strapping_note;
  if (p.unrouted) out.u = 1;
  if (p.internal_use) out.iu = p.internal_use;
  if (p.input_only) out.io = 1;
  if (p.functions && p.functions.length > 0) {
    // [signal, instance, ptype, catCode, remap_group?]
    out.f = p.functions.map((f) => {
      const c = CAT_CODE[f.category] || "p";
      return f.remap_group
        ? [f.signal, f.peripheral_instance, f.peripheral_type, c, f.remap_group]
        : [f.signal, f.peripheral_instance, f.peripheral_type, c];
    });
  }
  return out;
}

function stripDefaultsForCompact(device, templateMap) {
  // Deduplicate identical (peripherals, pins) within a shard (Flash variants & boards!)
  const bodyObj = {
    peripherals: device.peripherals,
    pins: device.pins.map(compactPin),
  };
  const bodyKey = JSON.stringify(bodyObj);
  let tplId = templateMap.byKey.get(bodyKey);
  if (tplId === undefined) {
    tplId = templateMap.list.length;
    templateMap.byKey.set(bodyKey, tplId);
    templateMap.list.push(bodyObj);
  }

  return {
    id: device.id,
    part_number: device.part_number,
    vendor: device.vendor,
    series: device.series,
    core: device.core,
    max_freq_mhz: device.max_freq_mhz,
    category: device.category,
    package_name: device.package_name,
    package_type: device.package_type,
    pin_count: device.pin_count,
    flash_kb: device.flash_kb,
    ram_kb: device.ram_kb,
    voltage_min: device.voltage_min,
    voltage_max: device.voltage_max,
    ...(device.internal_mcu ? { internal_mcu: device.internal_mcu } : {}),
    ...(device.variants && device.variants.length ? { variants: device.variants } : {}),
    coverage: device.coverage,
    data_source: device.data_source,
    summary: device.summary,
    restrictions: device.restrictions || [],
    tpl_id: tplId,
    clock_spec: device.clock_spec || null,
  };
}

// ============================================================================
// 1. Parse STM32_open_pin_data MCU XMLs
// ============================================================================

function parseAllStm32Mcus() {
  const mcuDir = path.join(STM32_DIR, "mcu");
  const files = fs.readdirSync(mcuDir).filter((f) => f.endsWith(".xml")).sort();

  const devices = [];
  const byRefName = new Map();

  for (const file of files) {
    const xml = fs.readFileSync(path.join(mcuDir, file), "utf8");
    const mcuMatch = xml.match(/<Mcu\s+([^>]+)>/);
    if (!mcuMatch) continue;
    const attrs = parseAttrMap(mcuMatch[1]);

    const refName = attrs.RefName || file.replace(/\.xml$/i, "");
    const family = attrs.Family || "STM32";
    const line = attrs.Line || family;
    const pkgName = attrs.Package || "LQFP64";
    const pkgType = classifyPackageType(pkgName);

    const cores = [...xml.matchAll(/<Core>([^<]+)<\/Core>/g)].map((m) =>
      m[1].replace(/^ARM\s+/i, "Arm ").trim()
    );
    const core = cores.length > 1 ? [...new Set(cores)].join(" + ") : (cores[0] || "Arm Cortex-M");

    const freqMatch = xml.match(/<Frequency>(\d+)<\/Frequency>/);
    const maxFreq = freqMatch ? parseInt(freqMatch[1], 10) : frequencyLimit(attrs.ClockTree, family, refName) ?? 64;

    const flashes = [...xml.matchAll(/<Flash>(\d+)<\/Flash>/g)].map((m) => parseInt(m[1], 10));
    const rams = [...xml.matchAll(/<Ram>(\d+)<\/Ram>/g)].map((m) => parseInt(m[1], 10));
    const ccmMatch = xml.match(/<CCMRam>(\d+)<\/CCMRam>/);
    const ccmRam = ccmMatch ? parseInt(ccmMatch[1], 10) : 0;

    const voltMatch = xml.match(/<Voltage\s+([^/>]+)\/>/);
    let vMin = 1.8;
    let vMax = 3.6;
    if (voltMatch) {
      const va = parseAttrMap(voltMatch[1]);
      if (va.Min) vMin = parseFloat(va.Min) || 1.8;
      if (va.Max) vMax = parseFloat(va.Max) || 3.6;
    }

    // Parse IPs for notes / USB HS PHY detection
    const ipVersions = new Map();
    let hasUsbHsPhyIp = false;
    for (const m of xml.matchAll(/<IP\s+([^/>]+)\/>/g)) {
      const ia = parseAttrMap(m[1]);
      if (ia.InstanceName && ia.Version) {
        ipVersions.set(ia.InstanceName, ia.Version);
      }
      const ipNameU = (ia.Name || "").toUpperCase();
      const ipVerU = (ia.Version || "").toUpperCase();
      if (
        ipNameU.includes("USBPHYC") ||
        ipNameU.includes("USB_HS_PHY") ||
        ipVerU.includes("HSPHY") ||
        (family === "STM32U5" && ipNameU === "USB_OTG_HS" && /U5[9A]|U5F|U5G/i.test(refName)) ||
        (family === "STM32H7" && ipNameU === "USB_OTG_HS" && /H7[RS]/i.test(refName)) ||
        (family === "STM32F7" && ipNameU === "USB_OTG_HS" && /F7[23]3/i.test(refName))
      ) {
        hasUsbHsPhyIp = true;
      }
    }

    // Parse Pins
    const rawPins = [];
    const pinRe = /<Pin\s+([^>]+?)(?:\/>|>([\s\S]*?)<\/Pin>)/g;
    let pm;
    while ((pm = pinRe.exec(xml)) !== null) {
      const pa = parseAttrMap(pm[1]);
      const body = pm[2] || "";
      const signals = [];
      for (const sm of body.matchAll(/<Signal\s+([^/>]+)\/>/g)) {
        const sa = parseAttrMap(sm[1]);
        if (sa.Name) signals.push(sa.Name);
      }
      rawPins.push({
        rawName: pa.Name || "",
        position: (pa.Position || "").trim(),
        xmlType: pa.Type || "",
        signals,
      });
    }

    const totalPins = parsePinCountFromPackage(pkgName, rawPins.length);
    const instSignals = new Map();
    const hsePins = [];
    const lsePins = [];
    const usedIds = new Map();

    // Sort numeric pins ascending for clean layout
    if (pkgType !== "BGA") {
      rawPins.sort((a, b) => {
        const na = parseInt(a.position, 10);
        const nb = parseInt(b.position, 10);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return a.position.localeCompare(b.position);
      });
    }

    const pins = [];
    rawPins.forEach((rp, idx) => {
      const gpio = normalizeGpioName(rp.rawName);
      const kind = classifyPinKind(rp.xmlType, rp.rawName);

      // Unique pin id
      const baseId = kind === "gpio" ? gpio : `${gpio}_${rp.position || idx + 1}`;
      const seenCount = usedIds.get(baseId) || 0;
      usedIds.set(baseId, seenCount + 1);
      const pinId = seenCount === 0 ? baseId : `${baseId}_${rp.position || seenCount + 1}`;

      let side = "left";
      let order = idx + 1;
      if (pkgType !== "BGA") {
        const posNum = parseInt(rp.position, 10) || idx + 1;
        const so = computeQuadOrDualSideOrder(posNum, totalPins, pkgType);
        side = so.side;
        order = so.order;
      }

      const functions = [];
      const seenFuncKey = new Set();
      if (kind === "gpio") {
        functions.push({
          signal: "GPIO",
          peripheral_instance: "GPIO",
          peripheral_type: "GPIO",
          category: "gpio",
        });
      }

      let isStrapping = kind === "boot" || rp.rawName.toUpperCase().includes("BOOT");
      let strappingNote = isStrapping ? "启动模式选择脚，注意上电电平" : null;

      for (const rawSig of rp.signals) {
        if (rawSig === "RCC_OSC_IN" || rawSig === "RCC_OSC_OUT" || rawSig === "RCC_OSCX_IN" || rawSig === "RCC_OSCX_OUT") {
          if (!hsePins.includes(pinId)) hsePins.push(pinId);
        }
        if (rawSig === "RCC_OSC32_IN" || rawSig === "RCC_OSC32_OUT") {
          if (!lsePins.includes(pinId)) lsePins.push(pinId);
        }
        if (rawSig.includes("SWDIO") || rawSig.includes("SWCLK")) {
          isStrapping = true;
          strappingNote = "默认 SWD 调试接口，复用将失去在线调试能力";
        }

        const parsed = parseStm32Signal(rawSig);
        if (!parsed) continue;
        const fkey = `${parsed.instance}|${parsed.signal}`;
        if (seenFuncKey.has(fkey)) continue;
        seenFuncKey.add(fkey);

        functions.push({
          signal: parsed.signal,
          peripheral_instance: parsed.instance,
          peripheral_type: parsed.ptype,
          category: parsed.category,
        });

        if (!instSignals.has(parsed.instance)) {
          instSignals.set(parsed.instance, {
            ptype: parsed.ptype,
            signals: new Set(),
            builtinPhy: parsed.instance === "USB_OTG_HS" && hasUsbHsPhyIp,
          });
        }
        instSignals.get(parsed.instance).signals.add(parsed.signal);
      }

      pins.push({
        id: pinId,
        physical_pin: rp.position || String(idx + 1),
        gpio_name: gpio,
        side,
        order,
        kind,
        is_strapping: isStrapping,
        strapping_note: strappingNote,
        unrouted: false,
        internal_use: null,
        functions,
      });
    });

    const peripherals = buildPeripheralSpecsFromMap(instSignals, ipVersions);
    // Add DEBUG & OSC peripheral instances so requirement solver matches SWD & HSE cleanly
    const swdPin = pins.find((p) => p.functions.some((f) => f.peripheral_type === "DEBUG" && f.signal.includes("SWDIO")));
    const swclkPin = pins.find((p) => p.functions.some((f) => f.peripheral_type === "DEBUG" && f.signal.includes("SWCLK")));
    if (swdPin && swclkPin) {
      const swdioSig = swdPin.functions.find((f) => f.peripheral_type === "DEBUG" && f.signal.includes("SWDIO")).signal;
      const swclkSig = swclkPin.functions.find((f) => f.peripheral_type === "DEBUG" && f.signal.includes("SWCLK")).signal;
      peripherals.push({
        instance: "DEBUG",
        peripheral_type: "DEBUG",
        capabilities: ["swd", "debug"],
        signals: [
          { name: swdioSig, required: true },
          { name: swclkSig, required: true },
        ],
        remap_groups: [],
        requires_hse: false,
        required_clock_mhz: null,
        clock_tolerance_pct: null,
        note: "SWD 在线调试接口",
      });
    }
    if (hsePins.length >= 2) {
      const p0 = pins.find((p) => p.id === hsePins[0]);
      const p1 = pins.find((p) => p.id === hsePins[1]);
      if (p0 && p1) {
        for (const [pinObj, sigName] of [
          [p0, "OSC_IN"],
          [p1, "OSC_OUT"],
        ]) {
          if (!pinObj.functions.some((f) => f.peripheral_instance === "OSC" && f.signal === sigName)) {
            pinObj.functions.push({
              signal: sigName,
              peripheral_instance: "OSC",
              peripheral_type: "OSC",
              category: "crystal",
            });
          }
        }
        peripherals.push({
          instance: "OSC",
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
          note: "外部高速主晶振",
        });
      }
    }
    const clockSpec = buildStm32ClockSpec(family, maxFreq, hsePins.slice(0, 2), lsePins.slice(0, 2));
    const expandedNames = expandRefName(refName);

    expandedNames.forEach((partName, variantIdx) => {
      const mapped = STM32_CANONICAL_ID_MAP.get(partName);
      const canonicalId = mapped ? mapped.id : partName;
      const canonicalPart = mapped ? mapped.partNumber : partName;
      const flashKb = flashes[variantIdx] ?? flashes[0] ?? 0;
      const ramKb = (rams[variantIdx] ?? rams[0] ?? 0) + ccmRam;

      const restrictions = [];
      if (pkgType === "BGA") {
        restrictions.push(`${pkgName} 球栅阵列封装，画布按行列球位展示。`);
      }
      const usbHs = peripherals.find((p) => p.peripheral_type === "USB_HS");
      if (usbHs && !usbHs.capabilities.includes("builtin_phy")) {
        restrictions.push("USB_OTG_HS 仅提供 ULPI 接口，高速模式需外接 ULPI PHY。");
      }

      const dev = {
        id: canonicalId,
        part_number: canonicalPart,
        vendor: "STMicroelectronics",
        series: family,
        core,
        max_freq_mhz: maxFreq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType,
        pin_count: totalPins,
        flash_kb: flashKb,
        ram_kb: ramKb,
        voltage_min: vMin,
        voltage_max: vMax,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: "full",
          pins: "full",
          conflict_rules: "full",
          clock_tree: clockSpec ? "full" : "partial",
        },
        data_source: "STMicroelectronics/STM32_open_pin_data",
        summary: `${line} · ${core} ${maxFreq}MHz · ${flashKb}KB Flash / ${ramKb}KB RAM · ${pkgName}`,
        restrictions,
        peripherals,
        pins,
        clock_spec: clockSpec,
      };
      devices.push(dev);
      byRefName.set(partName.toUpperCase(), dev);
      byRefName.set(canonicalId.toUpperCase(), dev);
    });
  }

  return { devices, byRefName };
}

// ============================================================================
// 2. Parse STM32_open_pin_data official boards (*.ioc)
// ============================================================================

function parseStm32Boards(mcuByRefName) {
  const boardsDir = path.join(STM32_DIR, "boards");
  if (!fs.existsSync(boardsDir)) return [];
  const files = fs.readdirSync(boardsDir).filter((f) => f.endsWith(".ioc")).sort();

  const seenBoards = new Set();
  const boards = [];

  for (const file of files) {
    // Filename pattern examples:
    // A00_Nucleo_NUCLEO-F030R8_STM32F030R8_Board_AllConfig.ioc
    // B01_Discovery_32F429IDISCOVERY_STM32F429ZI_Board_AllConfig.ioc
    const txt = fs.readFileSync(path.join(boardsDir, file), "utf8");
    const props = {};
    for (const line of txt.split(/\r?\n/)) {
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq < 0) continue;
      props[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }

    const mcuName = props["Mcu.Name"] || props["Mcu.UserName"];
    if (!mcuName) continue;

    // Extract clean board name from filename
    let boardName = file.replace(/\.ioc$/i, "");
    boardName = boardName
      .replace(/^[A-Z]\d+_(Nucleo|Discovery|Eval|Starter|DK|MB\d+)_/i, "")
      .replace(/_Board_(AllConfig|Default|OnlyPower|.*)?$/i, "")
      .replace(/_STM32[A-Z0-9]+$/i, "");
    if (!boardName) boardName = file.replace(/\.ioc$/i, "");

    const boardId = `ST_${boardName.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    if (seenBoards.has(boardId.toUpperCase())) continue;

    // Resolve backing MCU
    let baseMcu =
      mcuByRefName.get(mcuName.toUpperCase()) ||
      mcuByRefName.get(mcuName.toUpperCase().replace(/[0-9]$/, "X")) ||
      null;
    if (!baseMcu) {
      // Prefix fallback (e.g. STM32F030R8T6 -> STM32F030R8Tx)
      const prefix = mcuName.toUpperCase().slice(0, 12);
      for (const [k, v] of mcuByRefName.entries()) {
        if (k.startsWith(prefix)) {
          baseMcu = v;
          break;
        }
      }
    }
    if (!baseMcu) continue;

    seenBoards.add(boardId.toUpperCase());

    // Extract onboard pin labels (LEDs, Buttons, ST-Link VCP, Osc, etc.)
    const boardPinLabels = new Map();
    for (const [k, v] of Object.entries(props)) {
      const m = k.match(/^(P[A-Z]\d+)(?:-[^.]*)?\.GPIO_Label$/);
      if (m && v) {
        boardPinLabels.set(m[1], v.replace(/\\:/g, ":"));
      }
    }

    const pins = baseMcu.pins.map((p) => {
      const lbl = boardPinLabels.get(p.gpio_name);
      if (!lbl) return p;
      // Only mark crystal/debug/power-critical onboard items as note, keep GPIO assignable unless crystal
      return {
        ...p,
        strapping_note: p.strapping_note
          ? `${p.strapping_note}；板载连接：${lbl}`
          : `板载外设：${lbl}`,
      };
    });

    const boardHighlights = [...boardPinLabels.entries()]
      .slice(0, 6)
      .map(([pin, lbl]) => `${pin}(${lbl})`)
      .join("、");

    const restrictions = [...baseMcu.restrictions];
    if (boardHighlights) {
      restrictions.unshift(`板载默认外设连接：${boardHighlights}${boardPinLabels.size > 6 ? ` 等 ${boardPinLabels.size} 脚` : ""}`);
    }

    boards.push({
      ...baseMcu,
      id: boardId,
      part_number: boardName,
      category: "dev_board",
      internal_mcu: baseMcu.part_number,
      data_source: "STMicroelectronics/STM32_open_pin_data (boards)",
      summary: `ST 官方开发板 (${baseMcu.part_number}, ${baseMcu.package_name}, ${baseMcu.max_freq_mhz}MHz, ${baseMcu.flash_kb}KB Flash)`,
      restrictions,
      pins,
    });
  }

  return boards;
}

// ============================================================================
// 3. WCH chip metadata
// ============================================================================

function parseSizeKb(val) {
  if (typeof val === "number") return Math.round(val / 1024);
  if (!val) return 0;
  const s = String(val).trim().toUpperCase();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(K|M)?/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  if (m[2] === "M") return Math.round(n * 1024);
  return Math.round(n);
}

function parseFreqMhz(val) {
  if (typeof val === "number") return val;
  if (!val) return 48;
  const m = String(val).match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 48;
}

function parseVoltageRange(val) {
  if (!val) return [2.5, 3.6];
  const nums = [...String(val).matchAll(/(\d+\.\d+|\d+)/g)].map((m) => parseFloat(m[1]));
  if (nums.length >= 2) return [Math.min(...nums), Math.max(...nums)];
  if (nums.length === 1) return [Math.max(1.8, nums[0] - 0.3), nums[0] + 0.3];
  return [2.5, 3.6];
}

function mapCh32PeripheralType(name, regKind) {
  const u = (name || "").toUpperCase();
  const rk = (regKind || "").toLowerCase();
  if (/^U?S?ART\d*/.test(u) || rk === "usart" || rk === "uart") return "UART";
  if (/^I2C\d*/.test(u) || rk === "i2c") return "I2C";
  if (/^SPI\d*/.test(u) || rk === "spi") return "SPI";
  if (u.includes("USBHS") || rk === "usbhs") return "USB_HS";
  if (u.includes("USB") && !u.includes("USBPD")) return "USB_FS";
  if (u.startsWith("ETH") || rk === "eth") return "ETH";
  if (u.startsWith("SDIO") || rk === "sdio") return "SDIO";
  if (/^CAN\d*/.test(u) || rk === "can") return "CAN";
  if (/^TIM\d+/.test(u) || rk === "timer") return "PWM";
  if (/^ADC\d*/.test(u) || rk === "adc") return "ADC";
  if (/^DAC\d*/.test(u) || rk === "dac") return "DAC";
  if (/^DVP/.test(u)) return "DCMI";
  return null;
}

function inferCh32Series(name) {
  const u = name.toUpperCase();
  const m = u.match(/^(CH32[A-Z]\d|CH[56]\d)/);
  if (m) return `${m[1]}xx`;
  return "CH32";
}

// ============================================================================
// 3b. Official openwch/schpcb_lib KiCad Symbol Library Parser (CHXXX.kicad_sym)
// ============================================================================

function loadWchKicadSymbols() {
  const symPath = path.join(SCHPCB_DIR, "KICAD", "CHXXX.kicad_sym");
  const syms = new Map();
  if (!fs.existsSync(symPath)) return syms;

  const content = fs.readFileSync(symPath, "utf8");
  const re = /\n\t\(symbol\s+"([^"]+)"/g;
  const matches = [];
  let m;
  while ((m = re.exec(content)) !== null) {
    matches.push({ name: m[1], start: m.index });
  }
  for (let i = 0; i < matches.length; i++) {
    const { name, start } = matches[i];
    const end = i + 1 < matches.length ? matches[i + 1].start : content.length;
    const block = content.slice(start, end);
    const pins = [];
    const pinRe = /\(pin\s+(\w+)\s+\w+[\s\S]*?\(name\s+"([^"]*)"[\s\S]*?\(number\s+"([^"]*)"/g;
    let pm;
    while ((pm = pinRe.exec(block)) !== null) {
      pins.push({ elec: pm[1], name: pm[2].trim(), number: pm[3].trim() });
    }
    if (pins.length > 0) {
      syms.set(name.toUpperCase(), { origName: name, pins });
    }
  }
  return syms;
}

function findWchKicadSymbol(syms, partNumber, pkgPinCount) {
  const u = partNumber.toUpperCase();
  const tryDirect = (key) => {
    const s = syms.get(key);
    return s ? { ...s, isAlias: false } : null;
  };

  let hit =
    tryDirect(u) ||
    tryDirect(u.replace(/[0-9]$/, "")) ||
    tryDirect(u.replace(/[0-9]$/, "").replace(/^(CH32[A-Z]\d{3}[A-Z])[0-9A-Z]([A-Z])$/, "$1X$2")) ||
    tryDirect(u.replace(/^(CH32[A-Z]\d{3}[A-Z][0-9A-Z]).*$/, "$1")) ||
    tryDirect(u.replace(/^(CH32[A-Z]\d{3}[A-Z]).*$/, "$1"));

  if (hit) return hit;

  // Pin-for-pin compatible official WCH sibling package symbols
  const aliases = {
    CH571D: "CH591D",
    CH573X: "CH592X",
    CH581F: "CH582F",
    CH564D: "CH564C",
    CH32V203K6T6: "CH32V203K8T",
    CH32X034F8P6: "CH32X033F8P6",
    CH32X034F8U6: "CH32X035F8U6",
    CH32L103F7P6: "CH32L103F8P6",
    CH32M007K8U7: "CH32V007K8U",
    CH548G: "CH549G",
    CH586X: "CH586W",
  };
  const aliasKey = aliases[u];
  if (aliasKey && syms.has(aliasKey)) {
    const s = syms.get(aliasKey);
    const perimeterCnt = s.pins.filter((p) => p.number !== "0" && p.number.toUpperCase() !== "EP").length;
    if (perimeterCnt <= pkgPinCount + 2) {
      return { ...s, isAlias: true, aliasOf: aliasKey };
    }
  }
  return null;
}

function classifyWchKicadPin(rawName) {
  // KiCad names can nest alternates such as HO1(PA3/T1C1); flatten both
  // separators so the GPIO token is still discovered.
  const tokens = rawName
    .replace(/[()]/g, "/")
    .replace(/,/g, "/")
    .split("/")
    .map((t) => t.trim())
    .filter(Boolean);

  // Extract GPIO token (PA0..PG24, E8051 P0.0..P7.7, or CH641 PB3H/PB4H)
  let gpioTok = null;
  for (const t of tokens) {
    if (/^P(?:[A-G]\d{1,2}|\d\.\d)$/.test(t)) {
      gpioTok = t;
      break;
    }
    const hv = t.match(/^(P[A-G]\d{1,2})H$/);
    if (hv) {
      gpioTok = hv[1];
      break;
    }
  }
  if (gpioTok) {
    return {
      kind: "gpio",
      gpioName: gpioTok,
      otherTokens: tokens.filter((t) => t !== gpioTok && t !== `${gpioTok}H`),
    };
  }

  const primary = (tokens[0] || rawName).toUpperCase();
  if (/^(GND|VSS|VSSA)/.test(primary)) {
    return { kind: "ground", gpioName: primary, otherTokens: [] };
  }
  if (/^(VDD|VIO|VDDA|VBAT|VDCID|VDCIA|VSW|VINTA|V12|V33|V5|VIN5|VHV|VREF\+|AVDD|DVDD|VSDIO|VCC|VPP|PVDD|V3)/.test(primary)) {
    return { kind: "power", gpioName: primary, otherTokens: [] };
  }
  if (/^(NRST|RST#?|RESET)$/.test(primary)) {
    return { kind: "reset", gpioName: primary, otherTokens: [] };
  }
  if (/^BOOT\d?$/.test(primary)) {
    return { kind: "boot", gpioName: primary, otherTokens: [] };
  }
  if (/^(XI|XO|X32MI|X32MO|X32KI|X32KO|OSC_IN|OSC_OUT|OSCI|OSCO)$/.test(primary)) {
    return { kind: "clock", gpioName: primary, otherTokens: [] };
  }
  return { kind: "special", gpioName: primary.replace(/\.$/, ""), otherTokens: tokens.slice(1) };
}

function parseWchKicadAltToken(rawTok, partUpper) {
  const tok = rawTok.trim().toUpperCase();
  if (!tok) return null;

  // CH571 does not have PWM4/5/7/9 channels (when reusing CH591D QFN20 layout)
  if (partUpper.startsWith("CH571") && /^PWM[4579]/.test(tok)) {
    return null;
  }

  const parseRemapSuffix = (hasUnder, numStr) => {
    if (!hasUnder) return "RM_0";
    if (numStr) return `RM_${numStr}`;
    return "RM_1";
  };

  // UART: TXD/RXD and TX/RX with optional instance and optional remap suffix (_ / __ / _2 / _3).
  // A bare TXD/TX/RXD/RX maps to UART0 (E8051 and CH32M007).
  let m = tok.match(/^(TXD|RXD)(\d)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `UART${m[2] || "0"}`,
      signal: m[1] === "TXD" ? "TX" : "RX",
      ptype: "UART",
      category: "peripheral",
      remapCode: parseRemapSuffix(Boolean(m[3]), m[4]),
    };
  }
  m = tok.match(/^(TX|RX)(\d)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `UART${m[2] || "0"}`,
      signal: m[1],
      ptype: "UART",
      category: "peripheral",
      remapCode: parseRemapSuffix(Boolean(m[3]), m[4]),
    };
  }
  // CH572/CH570 abbreviate UART remap groups as T/T1..T7 and R/R1..R7.
  if (/^CH57[02]/.test(partUpper)) {
    m = tok.match(/^([TR])([1-7])?$/);
    if (m) {
      return {
        instance: "UART0",
        signal: m[1] === "T" ? "TX" : "RX",
        ptype: "UART",
        category: "peripheral",
        remapCode: `RM_${m[2] || "0"}`,
      };
    }
  }
  m = tok.match(/^(CTS|RTS)(\d)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `UART${m[2] || "0"}`,
      signal: m[1],
      ptype: "UART",
      category: "peripheral",
      remapCode: null,
    };
  }

  // SPI: SCK/SCK0/1/2, MOSI/1/2, MISO/1/2, SCS/NSS (+ _ / _2 / __)
  m = tok.match(/^(SCK|MOSI|MISO|SCS|NSS)(\d)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `SPI${m[2] || "0"}`,
      signal: m[1] === "SCS" || m[1] === "NSS" ? "NSS" : m[1],
      ptype: "SPI",
      category: "peripheral",
      remapCode: parseRemapSuffix(Boolean(m[3]), m[4]),
    };
  }

  // QSPI (CH586/CH587): dedicated quad-SPI controller; QSCSX/QSIOX* are ignored.
  if (tok === "QSCK") {
    return { instance: "QSPI", signal: "SCK", ptype: "SPI", category: "peripheral", remapCode: null };
  }
  if (tok === "QSCS") {
    return { instance: "QSPI", signal: "NSS", ptype: "SPI", category: "peripheral", remapCode: null };
  }
  m = tok.match(/^QSIO([0-3])$/);
  if (m) {
    return { instance: "QSPI", signal: `IO${m[1]}`, ptype: "SPI", category: "peripheral", remapCode: null };
  }

  // I2C on CH572/CH570: one controller; SCL/SDA = RM_0, SCL1..3/SDA1..3 = RM_1..3.
  if (/^CH57[02]/.test(partUpper)) {
    m = tok.match(/^(SCL|SDA)([1-3])?$/);
    if (m) {
      return {
        instance: "I2C0",
        signal: m[1],
        ptype: "I2C",
        category: "peripheral",
        remapCode: `RM_${m[2] || "0"}`,
      };
    }
  }

  // I2C on E8051 (CH54x/CH55x): one controller; SCL0..3/SDA0..3 = RM_0..3,
  // MSCL/MSDA = RM_4, bare SCL/SDA = RM_0, SCL_/SDA_ = RM_1.
  if (/^CH5[45]\d/.test(partUpper)) {
    if (tok === "MSCL") return { instance: "I2C0", signal: "SCL", ptype: "I2C", category: "peripheral", remapCode: "RM_4" };
    if (tok === "MSDA") return { instance: "I2C0", signal: "SDA", ptype: "I2C", category: "peripheral", remapCode: "RM_4" };
    m = tok.match(/^(SCL|SDA)([0-3])?(_+(\d)?)?$/);
    if (m) {
      const remap = m[2] !== undefined ? `RM_${m[2]}` : m[3] ? "RM_1" : "RM_0";
      return {
        instance: "I2C0",
        signal: m[1],
        ptype: "I2C",
        category: "peripheral",
        remapCode: remap,
      };
    }
  }

  // Remaining families: SCL/SDA (+ optional instance + _ / _2 / _3)
  m = tok.match(/^(SCL|SDA)(\d)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `I2C${m[2] || "0"}`,
      signal: m[1],
      ptype: "I2C",
      category: "peripheral",
      remapCode: parseRemapSuffix(Boolean(m[3]), m[4]),
    };
  }

  // USB FS / USB2 FS / USB HS.
  // Mini 6 MHz family pins with UD+/UD- (CH521..CH527) are Type-C PD only, not a USB data controller.
  if (/^CH52[1257]/.test(partUpper) && (tok === "UD+" || tok === "UD-" || tok === "UDP" || tok === "UDM")) {
    return null;
  }
  if (tok === "UD+" || tok === "UDP" || tok === "DP") {
    return { instance: "USBFS", signal: "DP", ptype: "USB_FS", category: "peripheral", remapCode: null };
  }
  if (tok === "UD-" || tok === "UDM" || tok === "DM") {
    return { instance: "USBFS", signal: "DM", ptype: "USB_FS", category: "peripheral", remapCode: null };
  }
  if (tok === "U2D+") {
    if (/^CH58[57]/.test(partUpper)) {
      return { instance: "USBHS", signal: "DP", ptype: "USB_HS", category: "peripheral", remapCode: null };
    }
    return { instance: "USBFS2", signal: "DP", ptype: "USB_FS", category: "peripheral", remapCode: null };
  }
  if (tok === "U2D-") {
    if (/^CH58[57]/.test(partUpper)) {
      return { instance: "USBHS", signal: "DM", ptype: "USB_HS", category: "peripheral", remapCode: null };
    }
    return { instance: "USBFS2", signal: "DM", ptype: "USB_FS", category: "peripheral", remapCode: null };
  }
  if (tok === "USB2DP") {
    return { instance: "USBHS", signal: "DP", ptype: "USB_HS", category: "peripheral", remapCode: null };
  }
  if (tok === "USB2DM") {
    return { instance: "USBHS", signal: "DM", ptype: "USB_HS", category: "peripheral", remapCode: null };
  }

  // Ethernet (CH565 / CH569 RMII/MII, CH578 / CH579 10M PHY)
  const ethMap = {
    ETXD0: "TXD0", ETXD1: "TXD1", ETXD2: "TXD2", ETXD3: "TXD3",
    ETXEN: "TX_EN", ETXC: "TX_CLK", ETCKI: "REF_CLK",
    ERXD0: "RXD0", ERXD1: "RXD1", ERXD2: "RXD2", ERXD3: "RXD3",
    ERXDV: "CRS_DV", ERXC: "RX_CLK", EMDIO: "MDIO", EMDCK: "MDC",
    "ER+": "RXP", "ER-": "RXN", "ET+": "TXP", "ET-": "TXN",
  };
  if (ethMap[tok]) {
    return { instance: "ETH", signal: ethMap[tok], ptype: "ETH", category: "peripheral", remapCode: null };
  }

  // SDIO / eMMC (CH565 / CH569 / CH645)
  m = tok.match(/^(?:MD|SD)([0-7])$/);
  if (m) {
    return { instance: "SDIO", signal: `D${m[1]}`, ptype: "SDIO", category: "peripheral", remapCode: null };
  }
  if (tok === "MCMD" || tok === "SDCMD") {
    return { instance: "SDIO", signal: "CMD", ptype: "SDIO", category: "peripheral", remapCode: null };
  }
  if (tok === "MSDCK" || tok === "SDCK") {
    return { instance: "SDIO", signal: "CLK", ptype: "SDIO", category: "peripheral", remapCode: null };
  }

  // DVP / Camera (CH565)
  m = tok.match(/^DD(\d{1,2})$/);
  if (m) {
    return { instance: "DVP", signal: `D${m[1]}`, ptype: "DCMI", category: "peripheral", remapCode: null };
  }
  if (tok === "DPCLK" || tok === "DHSYN" || tok === "DVSYN") {
    const dvpSig = tok === "DPCLK" ? "PIXCLK" : tok === "DHSYN" ? "HSYNC" : "VSYNC";
    return { instance: "DVP", signal: dvpSig, ptype: "DCMI", category: "peripheral", remapCode: null };
  }

  // PWM & Timers (CH57x/CH58x/CH59x/CH56x + E8051): bare PWM = CH0, bare TMR is ignored.
  m = tok.match(/^PWM(\d+)?(_+(\d)?)?$/);
  if (m) {
    return {
      instance: "PWM",
      signal: `CH${m[1] || "0"}`,
      ptype: "PWM",
      category: "peripheral",
      remapCode: null,
    };
  }
  m = tok.match(/^TMR(\d+)(_+(\d)?)?$/);
  if (m) {
    return {
      instance: `TMR${m[1]}`,
      signal: "CH1",
      ptype: "PWM",
      category: "peripheral",
      remapCode: null,
    };
  }
  // Advanced timer outputs: T1C2 / T1C2N -> TMR1 channel 2 capability.
  m = tok.match(/^T(\d+)C(\d+)N?$/);
  if (m) {
    return {
      instance: `TMR${m[1]}`,
      signal: `CH${m[2]}`,
      ptype: "PWM",
      category: "peripheral",
      remapCode: null,
    };
  }

  // ADC channels
  m = tok.match(/^(?:AIN|ADC)(\d+)$/);
  if (m) {
    return { instance: "ADC1", signal: `IN${m[1]}`, ptype: "ADC", category: "peripheral", remapCode: null };
  }
  // CH57x/58x/59x, CH32M006/007, CH32X0xx and CH32V00x name ADC inputs A0..An.
  // (A+/A-/AO op-amp pins and E8051 address bus lines stay unclassified.)
  if (/^CH5[789]/.test(partUpper) || /^CH564/.test(partUpper) || /^CH32M00[67]/.test(partUpper) || /^CH32X0/.test(partUpper) || /^CH32V00/.test(partUpper)) {
    m = tok.match(/^A(\d{1,2})$/);
    if (m) {
      return { instance: "ADC1", signal: `IN${m[1]}`, ptype: "ADC", category: "peripheral", remapCode: null };
    }
  }

  // Debug pins
  if (tok === "TIO" || tok === "DIO" || tok === "SWDIO" || tok === "SWD") {
    return { instance: "DEBUG", signal: "SWDIO", ptype: "DEBUG", category: "debug", remapCode: null };
  }
  if (tok === "TCK" || tok === "DCK" || tok === "SWCLK" || tok === "SWC" || tok === "SWCK") {
    return { instance: "DEBUG", signal: "SWCLK", ptype: "DEBUG", category: "debug", remapCode: null };
  }
  if (tok === "SWIO") {
    return { instance: "DEBUG", signal: "SWIO", ptype: "DEBUG", category: "debug", remapCode: null };
  }

  // Crystal pins multiplexed onto GPIOs
  if (tok === "X32KI" || tok === "OSC32IN") {
    return { instance: "OSC_LSE", signal: "OSC32_IN", ptype: "OSC", category: "crystal", remapCode: null };
  }
  if (tok === "X32KO" || tok === "OSC32OUT") {
    return { instance: "OSC_LSE", signal: "OSC32_OUT", ptype: "OSC", category: "crystal", remapCode: null };
  }
  if (tok === "XI" || tok === "OSC_IN" || tok === "OSCI") {
    return { instance: "OSC_HSE", signal: "OSC_IN", ptype: "OSC", category: "crystal", remapCode: null };
  }
  if (tok === "XO" || tok === "OSC_OUT" || tok === "OSCO") {
    return { instance: "OSC_HSE", signal: "OSC_OUT", ptype: "OSC", category: "crystal", remapCode: null };
  }

  return null;
}

function parseAllCh32Chips() {
  const chipsDir = path.join(CH32_DIR, "data", "chips");
  if (!fs.existsSync(chipsDir)) return [];
  const kicadSyms = loadWchKicadSymbols();
  console.log(`[build]   Loaded ${kicadSyms.size} WCH KiCad symbols from openwch/schpcb_lib`);

  const yamlCache = new Map();
  function loadYaml(absPath) {
    if (yamlCache.has(absPath)) return yamlCache.get(absPath);
    if (!fs.existsSync(absPath)) return null;
    const parsed = parseSimpleYaml(fs.readFileSync(absPath, "utf8"));
    yamlCache.set(absPath, parsed);
    return parsed;
  }

  const yamlFiles = fs
    .readdirSync(chipsDir)
    .filter((f) => f.endsWith(".yaml") && !f.startsWith("_"))
    .sort();

  const entries = [];
  const yamlByFile = new Map();
  for (const file of yamlFiles) {
    const absPath = path.join(chipsDir, file);
    const chip = loadYaml(absPath);
    if (!chip || !chip.name) continue;
    yamlByFile.set(file, chip);
    entries.push({ chip, absPath });
  }
  for (const v of WCH_EXTRA_VARIANTS) {
    const baseFile = path.basename(v.base);
    const baseAbs = path.join(chipsDir, baseFile);
    const base = yamlByFile.get(baseFile) || loadYaml(baseAbs);
    if (!base) throw new Error(`WCH extra variant ${v.part}: missing base ${v.base}`);
    const chip = JSON.parse(JSON.stringify(base));
    chip.name = v.part;
    chip.packages = [{ name: v.part, package: v.package }];
    chip._raw = { ...(base._raw || {}), ...(v.raw || {}), "Part NO.": v.part, Package: v.package };
    if (v.keywords) chip.keywords = [...v.keywords];
    const core0 = Array.isArray(chip.cores) ? chip.cores[0] : null;
    if (core0) {
      if (Array.isArray(core0.include_peripherals) && Array.isArray(v.omitPeripherals)) {
        core0.include_peripherals = core0.include_peripherals.filter((rel) =>
          !v.omitPeripherals.some((o) => path.basename(rel) === path.basename(o) || rel === o));
      }
      if (Array.isArray(v.addPeripherals)) {
        core0.include_peripherals = Array.isArray(core0.include_peripherals) ? core0.include_peripherals : [];
        for (const p of v.addPeripherals) {
          const rel = p.includes("/") ? p : `../peripherals/${p}`;
          const full = path.resolve(path.dirname(baseAbs), rel);
          if (!fs.existsSync(full)) throw new Error(`WCH extra variant ${v.part}: missing peripheral ${p}`);
          if (!core0.include_peripherals.includes(rel)) core0.include_peripherals.push(rel);
        }
      }
    }
    chip._extra = { kind: "variant", restrictions: Array.isArray(v.restrictions) ? [...v.restrictions] : [] };
    entries.push({ chip, absPath: baseAbs });
  }
  for (const s of WCH_EXTRA_SERIES) {
    entries.push({ chip: JSON.parse(JSON.stringify(s)), absPath: path.join(chipsDir, `${s.name}.yaml`) });
  }

  const devices = [];

  for (const { chip, absPath } of entries) {
    const raw = chip._raw || {};
    const maxFreq = chip._extra
      ? parseFreqMhz(raw.Freq)
      : (wchBleMaxMHz.get(chip.name) ?? frequencyLimit(null, chip.name.slice(0,8)) ??
        parseFreqMhz(raw.Freq || (chip.product_type && chip.product_type.match(/(\d+)M/)?.[1]) || 48));
    let flashKb = parseSizeKb(raw.Flash);
    let ramKb = parseSizeKb(raw.SRAM);

    if (!flashKb && chip.memory_sizes) {
      flashKb = parseSizeKb(chip.memory_sizes.USR_1 || chip.memory_sizes.FLASH || chip.memory_sizes.Flash);
    }
    if (!ramKb && chip.memory_sizes) {
      ramKb = parseSizeKb(chip.memory_sizes.RAM || chip.memory_sizes.SRAM);
    }
    if (!flashKb && chip.memory && Array.isArray(chip.memory)) {
      for (const m of chip.memory) {
        if (m && m.kind === "flash" && typeof m.size === "number") flashKb += Math.round(m.size / 1024);
        if (m && m.kind === "ram" && typeof m.size === "number") ramKb += Math.round(m.size / 1024);
      }
    }
    if (!flashKb && chip.memory_ram_code_config?.total_flash) {
      flashKb = parseSizeKb(chip.memory_ram_code_config.total_flash);
    }

    const [vMin, vMax] = parseVoltageRange(raw.VDD);
    const coreObj = Array.isArray(chip.cores) && chip.cores[0] ? chip.cores[0] : {};
    const coreNameRaw = coreObj.name || raw.Core || "qingke-rv32";
    const coreLower = coreNameRaw.toLowerCase();
    const coreLabel = /cortex-m0|^cm0/.test(coreLower)
      ? "Arm Cortex-M0"
      : /cortex-m3|^cm3?$/.test(coreLower)
        ? "Arm Cortex-M3"
        : /e8051|8051/.test(coreLower)
          ? "1T 8051 (E8051)"
          : /risc8|mini-risc/.test(coreLower)
            ? "8-bit RISC"
            : `QingKe RISC-V (${coreNameRaw})`;

    // Collect peripherals from chip + include_peripherals
    const rawPeripherals = [];
    if (Array.isArray(coreObj.peripherals)) {
      rawPeripherals.push(...coreObj.peripherals);
    }
    if (Array.isArray(coreObj.include_peripherals)) {
      for (const rel of coreObj.include_peripherals) {
        const incPath = path.resolve(path.dirname(absPath), rel);
        const incData = loadYaml(incPath);
        if (Array.isArray(incData)) {
          rawPeripherals.push(...incData);
        }
      }
    }

    const isCh564Family = /^CH564/.test(String(chip.name || "").toUpperCase());
    const usb20hStr = String(raw.USB_20H || "");
    const hasBuiltinUsbHsPhy =
      isCh564Family ||
      usb20hStr.includes("内置PHY") ||
      usb20hStr.toUpperCase().includes("H/D") ||
      (chip.keywords || []).includes("USBHS");
    const ethRawStr = String(raw.Ethernet || (isCh564Family ? "100M" : ""));
    const builtinEthCaps = [
      ...(ethRawStr.includes("10M") ? ["builtin_10m_phy"] : []),
      ...(ethRawStr.includes("100M") ? ["builtin_100m_phy"] : []),
    ];
    const hasBuiltinEthPhy = builtinEthCaps.length > 0;

    // Aggregate pin -> functions and instance -> remap groups
    const pinFuncMap = new Map(); // gpio -> AlternateFunction[]
    const instSignals = new Map();

    for (const per of rawPeripherals) {
      if (!per || !per.name) continue;
      const ptype = mapCh32PeripheralType(per.name, per.registers?.kind);
      if (!ptype) continue;

      const pinEntries = Array.isArray(per.pins) ? per.pins : [];
      if (!instSignals.has(per.name)) {
        instSignals.set(per.name, {
          ptype,
          signals: new Set(),
          builtinPhy: ptype === "USB_HS" && hasBuiltinUsbHsPhy,
          builtinEthPhy: ptype === "ETH" && hasBuiltinEthPhy,
          builtinEthCaps: ptype === "ETH" ? builtinEthCaps : [],
          remapByCode: new Map(), // remap_id -> { sig: pin }
        });
      }
      const entry = instSignals.get(per.name);

      for (const pe of pinEntries) {
        if (!pe || !pe.pin || !pe.signal) continue;
        const pinName = String(pe.pin).toUpperCase();
        const sigName = String(pe.signal).toUpperCase();
        if (ptype === "PWM" && !/^CH\d+N?$/.test(sigName)) continue;

        entry.signals.add(sigName);
        // Only record remap group when YAML uses explicit remap (not per-pin af)
        const hasRemap = pe.remap !== undefined && pe.remap !== null;
        const remapCode = hasRemap ? `RM_${pe.remap}` : null;
        if (remapCode) {
          if (!entry.remapByCode.has(remapCode)) entry.remapByCode.set(remapCode, {});
          entry.remapByCode.get(remapCode)[sigName] = pinName;
        }

        if (!pinFuncMap.has(pinName)) pinFuncMap.set(pinName, []);
        const flist = pinFuncMap.get(pinName);
        const dup = flist.some(
          (f) => f.peripheral_instance === per.name && f.signal === sigName && f._remapCode === remapCode
        );
        if (!dup) {
          flist.push({
            signal: sigName,
            peripheral_instance: per.name,
            peripheral_type: ptype,
            category: "peripheral",
            remap_group: null,
            _remapCode: remapCode,
          });
        }
      }
    }

    let basePeripherals = buildPeripheralSpecsFromMap(instSignals);

    // Finalize remap_groups using ONLY required signals so UART remap moves TX/RX without stealing CK/CTS/RTS,
    // and ensure pin.functions[].remap_group uses the EXACT same group_id (`${instName}_${rid}`)!
    const validRemapGroupIds = new Set();
    for (const spec of basePeripherals) {
      const entry = instSignals.get(spec.instance);
      if (!entry || entry.remapByCode.size <= 1) continue;
      const reqSigNames = new Set(spec.signals.filter((s) => s.required).map((s) => s.name));
      const groups = [];
      for (const [rid, pinsObj] of entry.remapByCode.entries()) {
        const filteredPins = {};
        for (const [sigName, pid] of Object.entries(pinsObj)) {
          if (reqSigNames.size === 0 || reqSigNames.has(sigName)) {
            filteredPins[sigName] = pid;
          }
        }
        if (Object.keys(filteredPins).length > 0) {
          const gid = `${spec.instance}_${rid}`;
          groups.push({
            group_id: gid,
            label: `${spec.instance} 重映射 ${rid}`,
            pins: filteredPins,
          });
          validRemapGroupIds.add(gid);
        }
      }
      if (groups.length > 1) {
        spec.remap_groups = groups;
      } else {
        for (const g of groups) validRemapGroupIds.delete(g.group_id);
      }
    }

    // Assign canonical group_id to pin functions (or null if single-group / per-pin AF)
    for (const flist of pinFuncMap.values()) {
      for (const f of flist) {
        if (f._remapCode) {
          const gid = `${f.peripheral_instance}_${f._remapCode}`;
          f.remap_group = validRemapGroupIds.has(gid) ? gid : null;
        }
        delete f._remapCode;
      }
    }

    const hasDetailedPins = pinFuncMap.size > 0;
    const rawStubPeripherals = !hasDetailedPins ? synthesizeCh32PeripheralsFromRaw(raw) : null;

    // Packages list (some chips like CH582 define multiple packages)
    const packages =
      Array.isArray(chip.packages) && chip.packages.length > 0
        ? chip.packages
        : [{ name: chip.name, package: String(raw.Package || "QFN48").split("/")[0] }];

    const rawGpioNum = parseInt(raw.GPIO || raw["I/O"], 10) || 0;

    for (const pkgObj of packages) {
      const partName = (pkgObj && pkgObj.name) || chip.name;
      const uPart = partName.toUpperCase();
      if (HAND_CURATED_SKIP_CH32.has(uPart)) continue;

      const pkgName = (pkgObj && pkgObj.package) || String(raw.Package || "LQFP48").split("/")[0];
      const pkgType = classifyPackageType(pkgName);
      let pinCount = parsePinCountFromPackage(pkgName, Math.max(pinFuncMap.size + 4, 20));

      const kicadSym = findWchKicadSymbol(kicadSyms, partName, pinCount);
      const pins = [];
      let gpioSet = new Set();
      let pkgBasePeripherals = basePeripherals;
      let hasEffectivePins = hasDetailedPins;
      const discoveredDebugPins = [];
      let discoveredHseIn = null;
      let discoveredHseOut = null;
      let discoveredLseIn = null;
      let discoveredLseOut = null;

      if (kicadSym) {
        // Use official openwch/schpcb_lib physical pinout (real 1..N pin numbers, power, RF, crystal & GPIOs!)
        const rawSymPins = kicadSym.pins.filter(
          (p) => p.number !== "0" && p.number.toUpperCase() !== "EP"
        );
        const perimeterPins = rawSymPins.length >= 6 ? rawSymPins : kicadSym.pins;
        perimeterPins.sort((a, b) => {
          const na = parseInt(a.number, 10);
          const nb = parseInt(b.number, 10);
          if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
          return a.number.localeCompare(b.number);
        });
        if (!kicadSym.isAlias && perimeterPins.length > pinCount) {
          pinCount = perimeterPins.length;
        }

        // If ch32-data lacked pin-AF tables (e.g. CH57x/CH58x/CH59x/CH56x/CH645/CH32X315),
        // extract exact alternate functions directly from official WCH KiCad pin labels!
        const kicadPinFuncs = new Map();
        const kicadInstSignals = new Map();
        const usedIds = new Map();

        const classifiedPins = perimeterPins.map((sp, idx) => {
          const cls = classifyWchKicadPin(sp.name);
          const baseId = cls.kind === "gpio" ? cls.gpioName : `${cls.gpioName}_${sp.number || idx + 1}`;
          const seenCnt = usedIds.get(baseId) || 0;
          usedIds.set(baseId, seenCnt + 1);
          const pinId = seenCnt === 0 ? baseId : `${baseId}_${sp.number || seenCnt + 1}`;
          if (cls.kind === "gpio") gpioSet.add(pinId);
          return { sp, idx, cls, pinId };
        });

        const recordKicadAlt = (item, parsed) => {
          if (!parsed || hasDetailedPins) return;
          if (!kicadInstSignals.has(parsed.instance)) {
            kicadInstSignals.set(parsed.instance, {
              ptype: parsed.ptype,
              signals: new Set(),
              builtinPhy: parsed.ptype === "USB_HS" && hasBuiltinUsbHsPhy,
              builtinEthPhy: parsed.ptype === "ETH" && hasBuiltinEthPhy,
              builtinEthCaps: parsed.ptype === "ETH" ? builtinEthCaps : [],
              remapByCode: new Map(),
            });
          }
          const entry = kicadInstSignals.get(parsed.instance);
          entry.signals.add(parsed.signal);
          if (parsed.remapCode) {
            if (!entry.remapByCode.has(parsed.remapCode)) entry.remapByCode.set(parsed.remapCode, {});
            entry.remapByCode.get(parsed.remapCode)[parsed.signal] = item.pinId;
          }
          if (!kicadPinFuncs.has(item.pinId)) kicadPinFuncs.set(item.pinId, []);
          const flist = kicadPinFuncs.get(item.pinId);
          const dup = flist.some(
            (f) =>
              f.peripheral_instance === parsed.instance &&
              f.signal === parsed.signal &&
              f._remapCode === parsed.remapCode
          );
          if (!dup) {
            flist.push({
              signal: parsed.signal,
              peripheral_instance: parsed.instance,
              peripheral_type: parsed.ptype,
              category: parsed.category,
              remap_group: null,
              _remapCode: parsed.remapCode,
            });
          }
        };

        // Parse KiCad alternate tokens (for chips without ch32-data pin maps, plus debug/clock detection).
        // Special pins only contribute timer channels: CH32M006 exposes TMR1 outputs solely as
        // SW1(T1C3)/SW2(T1C2) without a GPIO token, while other non-GPIO labels stay out of this pass.
        for (const item of classifiedPins) {
          const isGpioPin = item.cls.kind === "gpio";
          if (!isGpioPin && item.cls.kind !== "special") continue;
          for (const rawTok of item.cls.otherTokens) {
            if (!isGpioPin && !/^T\d+C\d+N?$/i.test(rawTok.trim())) continue;
            const parsed = parseWchKicadAltToken(rawTok, uPart);
            if (!parsed) continue;

            if (parsed.ptype === "DEBUG") {
              if (!discoveredDebugPins.some((d) => d.pin === item.pinId && d.signal === parsed.signal)) {
                discoveredDebugPins.push({ pin: item.pinId, signal: parsed.signal });
              }
              continue;
            }
            if (parsed.instance === "OSC_HSE") {
              if (parsed.signal === "OSC_IN") discoveredHseIn = item.pinId;
              else if (parsed.signal === "OSC_OUT") discoveredHseOut = item.pinId;
              continue;
            }
            if (parsed.instance === "OSC_LSE") {
              if (parsed.signal === "OSC32_IN") discoveredLseIn = item.pinId;
              else if (parsed.signal === "OSC32_OUT") discoveredLseOut = item.pinId;
              continue;
            }

            recordKicadAlt(item, parsed);
          }
        }

        // Dedicated (non-GPIO) USB/Ethernet pins on CH564 and CH531 packages.
        if (!hasDetailedPins) {
          const miniPdOnly = /^CH52[1257]/.test(uPart);
          const ethPinMap = { RXP: "RXP", RXN: "RXN", TXP: "TXP", TXN: "TXN" };
          for (const item of classifiedPins) {
            if (item.cls.kind !== "special") continue;
            const tok = item.cls.gpioName.toUpperCase();
            let parsed = null;
            if (hasBuiltinUsbHsPhy && (tok === "UDM" || tok === "USB2DM")) {
              parsed = { instance: "USBHS", signal: "DM", ptype: "USB_HS", category: "peripheral", remapCode: null };
            } else if (hasBuiltinUsbHsPhy && (tok === "UDP" || tok === "USB2DP")) {
              parsed = { instance: "USBHS", signal: "DP", ptype: "USB_HS", category: "peripheral", remapCode: null };
            } else if (!miniPdOnly && (tok === "UDM" || tok === "UD-")) {
              parsed = { instance: "USBFS", signal: "DM", ptype: "USB_FS", category: "peripheral", remapCode: null };
            } else if (!miniPdOnly && (tok === "UDP" || tok === "UD+")) {
              parsed = { instance: "USBFS", signal: "DP", ptype: "USB_FS", category: "peripheral", remapCode: null };
            } else if (hasBuiltinEthPhy && ethPinMap[tok]) {
              parsed = { instance: "ETH", signal: ethPinMap[tok], ptype: "ETH", category: "peripheral", remapCode: null };
            }
            recordKicadAlt(item, parsed);
          }
        }

        if (!hasDetailedPins && kicadInstSignals.size > 0) {
          const built = buildPeripheralSpecsFromMap(kicadInstSignals);
          const localValidRemaps = new Set();
          for (const spec of built) {
            const entry = kicadInstSignals.get(spec.instance);
            if (!entry || entry.remapByCode.size <= 1) continue;
            const reqSigNames = new Set(spec.signals.filter((s) => s.required).map((s) => s.name));
            const groups = [];
            for (const [rid, pinsObj] of entry.remapByCode.entries()) {
              const filteredPins = {};
              for (const [sigName, pid] of Object.entries(pinsObj)) {
                if (reqSigNames.size === 0 || reqSigNames.has(sigName)) {
                  filteredPins[sigName] = pid;
                }
              }
              if (Object.keys(filteredPins).length > 0 && (reqSigNames.size === 0 || [...reqSigNames].every((rs) => filteredPins[rs]))) {
                const gid = `${spec.instance}_${rid}`;
                groups.push({
                  group_id: gid,
                  label: `${spec.instance} 重映射 ${rid}`,
                  pins: filteredPins,
                });
                localValidRemaps.add(gid);
              }
            }
            if (groups.length > 1) {
              spec.remap_groups = groups;
            } else {
              for (const g of groups) localValidRemaps.delete(g.group_id);
            }
          }
          for (const flist of kicadPinFuncs.values()) {
            for (const f of flist) {
              if (f._remapCode) {
                const gid = `${f.peripheral_instance}_${f._remapCode}`;
                f.remap_group = localValidRemaps.has(gid) ? gid : null;
              }
              delete f._remapCode;
            }
          }
          pkgBasePeripherals = built;
          hasEffectivePins = built.length > 0;
        }

        const debugPinSet = new Set(discoveredDebugPins.map((d) => d.pin));
        for (const item of classifiedPins) {
          const posNum = parseInt(item.sp.number, 10) || item.idx + 1;
          const { side, order } =
            pkgType === "BGA"
              ? { side: "left", order: posNum }
              : computeQuadOrDualSideOrder(posNum, classifiedPins.length, pkgType);

          const funcs = [];
          if (item.cls.kind === "gpio") {
            funcs.push({
              signal: "GPIO",
              peripheral_instance: "GPIO",
              peripheral_type: "GPIO",
              category: "gpio",
            });
          }
          if (item.cls.kind === "gpio" || !hasDetailedPins) {
            const srcFuncs = hasDetailedPins
              ? pinFuncMap.get(item.cls.gpioName) || []
              : kicadPinFuncs.get(item.pinId) || [];
            for (const f of srcFuncs) {
              funcs.push({ ...f });
            }
          }

          const isBootPin =
            item.cls.kind === "boot" ||
            item.cls.otherTokens.some((t) => /^BOOT\d?$/i.test(t));
          const isDbgPin = debugPinSet.has(item.pinId);
          pins.push({
            id: item.pinId,
            physical_pin: item.sp.number || String(posNum),
            gpio_name: item.cls.gpioName,
            side,
            order,
            kind: item.cls.kind,
            is_strapping: isDbgPin || isBootPin,
            strapping_note: isDbgPin
              ? "SWD/SDI 调试接口，复用时注意保留烧录通道"
              : isBootPin
                ? "启动模式选择脚，注意上电电平"
                : null,
            unrouted: false,
            internal_use: null,
            functions: funcs,
          });
        }
      } else {
        // Fallback when no KiCad symbol exists in openwch/schpcb_lib (very few packages)
        const hardMaxGpio = Math.max(4, pinCount - 2);
        let pkgTypicalGpio = hardMaxGpio;
        if (pinCount <= 8) pkgTypicalGpio = 6;
        else if (pinCount <= 10) pkgTypicalGpio = 8;
        else if (pinCount <= 12) pkgTypicalGpio = 10;
        else if (pinCount <= 16) pkgTypicalGpio = 14;
        else if (pinCount <= 20) pkgTypicalGpio = 18;
        else if (pinCount <= 24) pkgTypicalGpio = 21;
        else if (pinCount <= 28) pkgTypicalGpio = 24;
        else if (pinCount <= 32) pkgTypicalGpio = 28;
        else if (pinCount <= 40) pkgTypicalGpio = 34;
        else if (pinCount <= 48) pkgTypicalGpio = 40;
        else if (pinCount <= 64) pkgTypicalGpio = 52;
        else if (pinCount <= 68) pkgTypicalGpio = 56;
        else if (pinCount <= 88) pkgTypicalGpio = 74;

        const maxAllowedGpio =
          packages.length === 1 && rawGpioNum > 0
            ? Math.min(rawGpioNum, hardMaxGpio)
            : rawGpioNum > 0
              ? Math.min(rawGpioNum, pkgTypicalGpio, hardMaxGpio)
              : Math.min(pkgTypicalGpio, hardMaxGpio);

        let gpioNames = [...pinFuncMap.keys()].sort((a, b) => {
          const ma = a.match(/^P([A-Z])(\d+)$/) || a.match(/^P(\d)\.(\d)$/);
          const mb = b.match(/^P([A-Z])(\d+)$/) || b.match(/^P(\d)\.(\d)$/);
          if (ma && mb) {
            if (ma[1] !== mb[1]) return ma[1].localeCompare(mb[1]);
            return parseInt(ma[2], 10) - parseInt(mb[2], 10);
          }
          return a.localeCompare(b);
        });

        if (gpioNames.length > maxAllowedGpio) {
          const priorityScore = (g) => {
            const m = g.match(/^P([A-Z])(\d+)$/) || g.match(/^P(\d)\.(\d)$/);
            const portRank = m ? (m[1] >= "A" && m[1] <= "Z" ? m[1].charCodeAt(0) - 65 : parseInt(m[1], 10)) : 10;
            const num = m ? parseInt(m[2], 10) : 99;
            const fnCount = (pinFuncMap.get(g) || []).length;
            return 100 + portRank * 30 + num - Math.min(fnCount, 12);
          };
          const keepSet = new Set(
            [...gpioNames].sort((a, b) => priorityScore(a) - priorityScore(b)).slice(0, maxAllowedGpio)
          );
          gpioNames = gpioNames.filter((g) => keepSet.has(g));
        }

        if (gpioNames.length === 0) {
          const targetGpio = Math.min(maxAllowedGpio, 48);
          for (let i = 0; i < targetGpio; i++) {
            const port = String.fromCharCode(65 + Math.floor(i / 16));
            gpioNames.push(`P${port}${i % 16}`);
          }
        }

        gpioSet = new Set(gpioNames);
        const layoutEntries = [
          { name: "VDD", kind: "power" },
          { name: "VSS", kind: "ground" },
          ...gpioNames.map((g) => ({ name: g, kind: "gpio" })),
        ];

        layoutEntries.forEach((le, idx) => {
          const posNum = idx + 1;
          const { side, order } =
            pkgType === "BGA"
              ? { side: "left", order: posNum }
              : computeQuadOrDualSideOrder(posNum, layoutEntries.length, pkgType);

          const funcs = [];
          if (le.kind === "gpio") {
            funcs.push({
              signal: "GPIO",
              peripheral_instance: "GPIO",
              peripheral_type: "GPIO",
              category: "gpio",
            });
            for (const f of pinFuncMap.get(le.name) || []) {
              funcs.push({ ...f });
            }
          }

          pins.push({
            id: le.name,
            physical_pin: pkgType === "BGA" ? `A${posNum}` : `~${posNum}`,
            gpio_name: le.name,
            side,
            order,
            kind: le.kind,
            is_strapping: false,
            strapping_note: null,
            unrouted: false,
            internal_use: null,
            functions: funcs,
          });
        });
      }

      // Fill family-default debug pins if KiCad labels didn't explicitly name SWDIO/SWCLK/SWIO
      const isV00xFamily = /^CH32V00\d|^CH32M007|^CH641/.test(uPart);
      const isX0Family = /^CH32X0|^CH643/.test(uPart);
      const isCh5Family = /^CH5\d|^CH645/.test(uPart);

      const debugPins = [...discoveredDebugPins];
      if (debugPins.length === 0 && hasEffectivePins) {
        if (isV00xFamily) {
          if (gpioSet.has("PD1")) debugPins.push({ pin: "PD1", signal: "SWIO" });
        } else if (isX0Family) {
          if (gpioSet.has("PC18") && gpioSet.has("PC19")) {
            debugPins.push({ pin: "PC18", signal: "SWDIO" }, { pin: "PC19", signal: "SWCLK" });
          }
        } else if (!isCh5Family) {
          if (gpioSet.has("PA13") && gpioSet.has("PA14")) {
            debugPins.push({ pin: "PA13", signal: "SWDIO" }, { pin: "PA14", signal: "SWCLK" });
          }
        }
      }
      for (const dp of debugPins) {
        const pObj = pins.find((p) => p.id === dp.pin);
        if (pObj) {
          pObj.is_strapping = true;
          pObj.strapping_note = "SWD/SDI 调试接口，复用时注意保留烧录通道";
        }
      }

      const clockSpec = buildCh32ClockSpec(partName, maxFreq, gpioSet, chip.clock);
      if (clockSpec) {
        if (discoveredHseIn && discoveredHseOut) {
          clockSpec.hse_pins = [discoveredHseIn, discoveredHseOut];
        }
        if (discoveredLseIn && discoveredLseOut) {
          clockSpec.lse_pins = [discoveredLseIn, discoveredLseOut];
        }
      }

      let devPeripherals = [];

      if (hasEffectivePins) {
        // Filter peripherals & remap groups against actual pins present on this package (ZERO orphans!)
        const availableSigsByInst = new Map();
        for (const p of pins) {
          for (const f of p.functions) {
            if (f.peripheral_instance === "GPIO") continue;
            if (!availableSigsByInst.has(f.peripheral_instance)) {
              availableSigsByInst.set(f.peripheral_instance, new Set());
            }
            availableSigsByInst.get(f.peripheral_instance).add(f.signal);
          }
        }

        const keptInstances = new Set();
        const keptRemapIds = new Set();

        for (const baseSpec of pkgBasePeripherals) {
          const availSigs = availableSigsByInst.get(baseSpec.instance);
          if (!availSigs || availSigs.size === 0) continue;

          const keptSignals = baseSpec.signals.filter((s) => availSigs.has(s.name));
          if (keptSignals.length === 0) continue;

          const reqSignals = baseSpec.signals.filter((s) => s.required);
          const allReqPresent =
            baseSpec.peripheral_type === "PWM" || baseSpec.peripheral_type === "ADC"
              ? keptSignals.length >= 1
              : reqSignals.every((rs) => availSigs.has(rs.name));
          if (!allReqPresent) continue;

          const validGroups = (baseSpec.remap_groups || []).filter((g) =>
            Object.values(g.pins).every((pid) => gpioSet.has(pid))
          );
          const finalGroups = validGroups.length > 1 ? validGroups : [];
          for (const g of finalGroups) keptRemapIds.add(g.group_id);

          keptInstances.add(baseSpec.instance);
          devPeripherals.push({
            ...baseSpec,
            signals: keptSignals,
            remap_groups: finalGroups,
          });
        }

        // Clean pin functions so no pin references a dropped peripheral or invalid remap_group
        for (const p of pins) {
          p.functions = p.functions
            .filter((f) => f.peripheral_instance === "GPIO" || keptInstances.has(f.peripheral_instance))
            .map((f) => ({
              ...f,
              remap_group: f.remap_group && keptRemapIds.has(f.remap_group) ? f.remap_group : null,
            }));
          const seenPinFn = new Set();
          p.functions = p.functions.filter((f) => {
            const k = `${f.peripheral_instance}|${f.signal}|${f.remap_group || ""}`;
            if (seenPinFn.has(k)) return false;
            seenPinFn.add(k);
            return true;
          });
        }
      }

      // Add family-accurate DEBUG & OSC instances when present on GPIOs
      if (debugPins.length > 0) {
        const addedDbgSigs = [];
        for (const dp of debugPins) {
          const pObj = pins.find((p) => p.id === dp.pin);
          if (pObj && !pObj.functions.some((f) => f.peripheral_instance === "DEBUG" && f.signal === dp.signal)) {
            pObj.functions.push({
              signal: dp.signal,
              peripheral_instance: "DEBUG",
              peripheral_type: "DEBUG",
              category: "debug",
            });
            addedDbgSigs.push(dp.signal);
          }
        }
        if (addedDbgSigs.length > 0) {
          devPeripherals.push({
            instance: "DEBUG",
            peripheral_type: "DEBUG",
            capabilities: ["swd", "debug"],
            signals: [...new Set(addedDbgSigs)].map((s) => ({ name: s, required: true })),
            remap_groups: [],
            requires_hse: false,
            required_clock_mhz: null,
            clock_tolerance_pct: null,
            note: addedDbgSigs.length === 1 ? "单线 SDI 调试接口" : "两线 SWD/SDI 调试接口",
          });
        }
      }
      if (hasEffectivePins && clockSpec && clockSpec.hse_pins.length >= 2) {
        const hp0 = pins.find((p) => p.id === clockSpec.hse_pins[0]);
        const hp1 = pins.find((p) => p.id === clockSpec.hse_pins[1]);
        if (hp0 && hp1 && hp0.kind === "gpio" && hp1.kind === "gpio") {
          hp0.functions.push({ signal: "OSC_IN", peripheral_instance: "OSC", peripheral_type: "OSC", category: "crystal" });
          hp1.functions.push({ signal: "OSC_OUT", peripheral_instance: "OSC", peripheral_type: "OSC", category: "crystal" });
          devPeripherals.push({
            instance: "OSC",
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
            note: "外部高速主晶振",
          });
        }
      }
      if (hasEffectivePins && clockSpec && clockSpec.lse_pins.length >= 2) {
        const lp0 = pins.find((p) => p.id === clockSpec.lse_pins[0]);
        const lp1 = pins.find((p) => p.id === clockSpec.lse_pins[1]);
        if (lp0 && lp1 && lp0.kind === "gpio" && lp1.kind === "gpio") {
          lp0.functions.push({ signal: "OSC32_IN", peripheral_instance: "OSC_LSE", peripheral_type: "OSC", category: "crystal" });
          lp1.functions.push({ signal: "OSC32_OUT", peripheral_instance: "OSC_LSE", peripheral_type: "OSC", category: "crystal" });
          devPeripherals.push({
            instance: "OSC_LSE",
            peripheral_type: "OSC",
            capabilities: ["lse", "crystal"],
            signals: [
              { name: "OSC32_IN", required: true },
              { name: "OSC32_OUT", required: true },
            ],
            remap_groups: [],
            requires_hse: false,
            required_clock_mhz: null,
            clock_tolerance_pct: null,
            note: "外部 32.768 kHz 低速晶振",
          });
        }
      }

      const restrictions = [];
      if (kicadSym) {
        const hasEpad = kicadSym.pins.some((p) => p.number === "0" || p.number.toUpperCase() === "EP");
        if (hasEpad) {
          restrictions.push("封装底部带有裸露散热焊盘（EPAD / Pin 0），PCB 设计时必须可靠接地（GND）。");
        }
        if (kicadSym.isAlias) {
          restrictions.push(`封装物理引脚映射复用同系列官方符号 ${kicadSym.aliasOf}，绘制原理图前请复核数据手册引脚定义表。`);
        }
      } else if (hasEffectivePins) {
        restrictions.push(
          "引脚物理脚号为按端口推导布局（画布以 ~N 标注，绘制原理图前请核对数据手册封装图）。"
        );
      } else {
        restrictions.push(
          "上游尚未收录该封装的外设引脚复用映射表，当前仅提供器件选型规格与通用 GPIO 占位。"
        );
      }

      if (chip._extra && Array.isArray(chip._extra.restrictions)) {
        for (const r of chip._extra.restrictions) {
          if (r && !restrictions.includes(r)) restrictions.push(r);
        }
      }

      devices.push({
        id: partName,
        part_number: partName,
        vendor: "WCH (沁恒)",
        series: inferCh32Series(partName),
        core: coreLabel,
        max_freq_mhz: maxFreq,
        category: "mcu_soc",
        package_name: pkgName,
        package_type: pkgType === "BGA" ? "QFN" : pkgType,
        pin_count: pinCount,
        flash_kb: flashKb,
        ram_kb: ramKb,
        voltage_min: vMin,
        voltage_max: vMax,
        internal_mcu: null,
        variants: [],
        coverage: {
          package: chip._extra
            ? (kicadSym ? "full" : hasEffectivePins ? "partial" : "missing")
            : (kicadSym ? "full" : hasEffectivePins ? "partial" : "missing"),
          pins: chip._extra
            ? (kicadSym ? "full" : hasEffectivePins ? "partial" : "missing")
            : (hasEffectivePins ? "full" : "missing"),
          conflict_rules: chip._extra
            ? (kicadSym ? "full" : hasEffectivePins ? "partial" : "missing")
            : (hasEffectivePins ? "full" : "missing"),
          clock_tree: chip.clock?.tree?.startsWith("mini-")
            ? "partial"
            : hasEffectivePins ? "full" : "partial",
        },
        data_source: chip._extra
          ? (kicadSym || hasEffectivePins
              ? "official WCH selection table + datasheet + openwch/schpcb_lib"
              : "official WCH selection table + datasheet")
          : (kicadSym ? "ch32-rs/ch32-data + openwch/schpcb_lib" : "ch32-rs/ch32-data"),
        summary: `${chip.subfamily || chip.family || "WCH RISC-V MCU"} · ${maxFreq}MHz · ${flashKb}KB Flash / ${ramKb}KB RAM · ${pkgName}`,
        restrictions,
        peripherals: devPeripherals,
        pins,
        clock_spec: clockSpec,
        _summary_periph_counts: !hasEffectivePins && rawStubPeripherals ? computePeriphCounts(rawStubPeripherals) : null,
      });
    }
  }

  return devices;
}

function synthesizeCh32PeripheralsFromRaw(raw) {
  const specs = [];
  const addStub = (prefix, count, ptype, caps, sigs) => {
    for (let i = 1; i <= count; i++) {
      specs.push({
        instance: `${prefix}${count > 1 ? i : ""}`,
        peripheral_type: ptype,
        capabilities: caps,
        signals: sigs.map((s) => ({ name: s, required: true })),
        remap_groups: [],
        requires_hse: ptype.startsWith("USB"),
        required_clock_mhz: ptype.startsWith("USB") ? 48.0 : null,
        clock_tolerance_pct: ptype.startsWith("USB") ? 0.25 : null,
        note: "来自 ch32-data 规格表",
      });
    }
  };

  if (raw["UART/SPI/IIC"]) {
    const [u, s, i] = String(raw["UART/SPI/IIC"]).split("/").map((x) => parseInt(x, 10) || 0);
    addStub("UART", u, "UART", ["uart", "async"], ["TX", "RX"]);
    addStub("SPI", s, "SPI", ["spi", "master"], ["SCK", "MISO", "MOSI"]);
    addStub("I2C", i, "I2C", ["i2c", "master"], ["SCL", "SDA"]);
  } else {
    addStub("USART", parseInt(raw.UART, 10) || 0, "UART", ["uart", "async"], ["TX", "RX"]);
    addStub("SPI", parseInt(String(raw.SPI || "").split("/")[0], 10) || 0, "SPI", ["spi", "master"], ["SCK", "MISO", "MOSI"]);
    addStub("I2C", parseInt(raw.IIC, 10) || 0, "I2C", ["i2c", "master"], ["SCL", "SDA"]);
  }
  const usbStr = String(raw.USB || raw.USB_20 || "");
  if (usbStr && usbStr !== "-") {
    addStub("USBFS", 1, "USB_FS", ["usb_fs", "device"], ["DM", "DP"]);
  }
  const usbHsStr = String(raw.USB_20H || "");
  if (usbHsStr && usbHsStr !== "-") {
    addStub("USBHS", 1, "USB_HS", ["usb_hs", "builtin_phy", "device", "host"], ["DM", "DP"]);
  }
  if (parseInt(raw.PWM, 10) > 0) {
    addStub("PWM", 1, "PWM", ["pwm"], ["CH1", "CH2", "CH3", "CH4"]);
  }
  return specs;
}

// ============================================================================
// 4. Pack index + sharded binary archive
// ============================================================================

function computeShardName(dev) {
  if (dev.vendor === "Espressif") {
    return dev.category === "dev_board" ? "ESP32_BOARDS" : dev.series;
  }
  if (dev.vendor === "TI") {
    return (dev.series || "").startsWith("MSP430") || dev.series === "CC430" ? "TI_MSP430" : "TI_MSPM0";
  }
  if (dev.vendor.startsWith("Nuvoton")) {
    const s = (dev.series || "").toUpperCase();
    if (s.startsWith("M0")) return "NUV_M0";
    if (s.startsWith("M2")) return "NUV_M23";
    if (s.startsWith("M3") || s.startsWith("M4") || s.startsWith("M5")) return "NUV_M4_M55";
    if (s.startsWith("NUC") || s.startsWith("NANO") || s.startsWith("MINI")) return "NUV_NUC";
    return "NUV_OTHER";
  }
  if (dev.vendor.startsWith("GigaDevice")) return "GD32_ALL";
  if (dev.vendor.startsWith("Bouffalo")) return "BOUFFALO_BL";
  if (dev.vendor === "NXP") {
    const s = (dev.series || "").toUpperCase();
    if (s.startsWith("MCX")) return "NXP_MCX";
    if (s.startsWith("I.MX")) return "NXP_IMXRT";
    if (s.startsWith("LPC")) return "NXP_LPC";
    if (s.startsWith("KINETIS")) return "NXP_KINETIS";
    return "NXP_OTHER";
  }
  if (dev.vendor === "Raspberry Pi") return "RP_SERIES";
  if (dev.vendor === "Nordic") return "NORDIC_NRF";
  if (dev.vendor === "Microchip") {
    if (dev.series === "ATmega" || dev.series === "ATtiny") return `MCHP_${dev.series.toUpperCase()}`;
    return "MCHP_SAM";
  }
  if (dev.vendor.startsWith("SiFli")) return "SIFLI_SF32";
  if (dev.vendor.startsWith("HPMicro")) return "HPM_RISCV";
  if (dev.vendor.startsWith("Puya")) return "PUYA_PY32";
  if (dev.vendor.startsWith("Renesas")) return `RENESAS_${dev.series}`;
  if (dev.vendor.startsWith("Infineon")) {
    const s = (dev.series || "").toUpperCase();
    if (s.startsWith("PSOC4")) return "IFX_PSOC4";
    if (s.startsWith("PSOC6")) return "IFX_PSOC6";
    if (s.startsWith("PSE8") || s.startsWith("PSC")) return "IFX_PSOC_NEXT";
    if (s.startsWith("XMC")) return "IFX_XMC";
    if (s.startsWith("CYT")) return "IFX_TRAVEO";
    return "IFX_OTHER";
  }
  if (dev.category === "dev_board") return "ST_BOARDS";
  if (dev.vendor.startsWith("WCH")) return "WCH_CH32";
  return dev.series;
}

function writeOutputs(allDevices, meta) {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Deduplicate by id (first wins)
  const uniqueMap = new Map();
  for (const d of allDevices) {
    if (!uniqueMap.has(d.id)) {
      uniqueMap.set(d.id, d);
    }
  }
  const uniqueDevices = [...uniqueMap.values()];

  // Group into shards by vendor/series for fast lazy loading
  const shardGroups = new Map(); // shardName -> { devices: [], tplMap: { byKey: Map, list: [] } }
  const summaries = [];

  for (const dev of uniqueDevices) {
    const shardName = computeShardName(dev);
    if (!shardGroups.has(shardName)) {
      shardGroups.set(shardName, {
        devices: [],
        tplMap: { byKey: new Map(), list: [] },
      });
    }
    const group = shardGroups.get(shardName);
    group.devices.push(stripDefaultsForCompact(dev, group.tplMap));
    summaries.push(makeSummary(dev, shardName));
  }

  // Sort summaries nicely
  summaries.sort((a, b) => a.part_number.localeCompare(b.part_number));

  // Compress each shard
  const shardBuffers = [];
  const shardTable = {};
  let offset = 0;

  for (const [shardName, group] of [...shardGroups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const payload = {
      templates: group.tplMap.list,
      devices: group.devices,
    };
    const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
    const gzBytes = zlib.gzipSync(jsonBytes, { level: 9 });
    shardTable[shardName] = [offset, gzBytes.length];
    shardBuffers.push(gzBytes);
    offset += gzBytes.length;
  }

  const headerObj = {
    meta,
    shards: shardTable,
  };
  const headerBuf = Buffer.from(JSON.stringify(headerObj), "utf8");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(headerBuf.length, 0);

  const archiveBuf = Buffer.concat([lenBuf, headerBuf, ...shardBuffers]);
  const archivePath = path.join(OUT_DIR, "catalog_shards.bin");
  fs.writeFileSync(archivePath, archiveBuf);

  const indexPayload = {
    meta,
    devices: summaries,
  };
  const indexGz = zlib.gzipSync(Buffer.from(JSON.stringify(indexPayload), "utf8"), { level: 9 });
  const indexPath = path.join(OUT_DIR, "catalog_index.json.gz");
  fs.writeFileSync(indexPath, indexGz);

  return {
    total: uniqueDevices.length,
    shardCount: shardGroups.size,
    indexKb: (indexGz.length / 1024).toFixed(1),
    archiveKb: (archiveBuf.length / 1024).toFixed(1),
    archiveMb: (archiveBuf.length / (1024 * 1024)).toFixed(2),
  };
}

function main() {
  const t0 = Date.now();
  ensureUpstreamRepos();

  console.log("[build] Parsing STM32_open_pin_data MCUs...");
  const { devices: stm32Mcus, byRefName } = parseAllStm32Mcus();
  console.log(`[build]   -> ${stm32Mcus.length} STM32 MCU variants parsed`);

  console.log("[build] Parsing STM32_open_pin_data official boards...");
  const stm32Boards = parseStm32Boards(byRefName);
  console.log(`[build]   -> ${stm32Boards.length} ST official dev boards parsed`);

  console.log("[build] Parsing ch32-data WCH chips...");
  const ch32Devices = parseAllCh32Chips();
  console.log(`[build]   -> ${ch32Devices.length} WCH CH32/CH5xx/CH6xx chips parsed`);

  console.log("[build] Parsing Espressif ESP32 full series (SoCs + official modules + DevKits)...");
  const espDevices = parseAllEspressifDevices(ESP_KICAD_DIR, ESP_HAL_DIR);
  const espSocs = espDevices.filter((d) => d.category === "mcu_soc").length;
  const espMods = espDevices.filter((d) => d.category === "module_core").length;
  const espBoards = espDevices.filter((d) => d.category === "dev_board").length;
  console.log(`[build]   -> ${espDevices.length} Espressif devices parsed (${espSocs} SoCs, ${espMods} modules, ${espBoards} DevKits)`);

  console.log("[build] Parsing TI MSPM0 full series (mspm0-data-generated)...");
  const mspm0Devices = parseAllMspm0Devices(MSPM0_DIR);
  console.log(`[build]   -> ${mspm0Devices.length} TI MSPM0 devices parsed`);

  console.log("[build] Parsing Raspberry Pi RP2040/RP2350/RP2354 + Pico/Pico 2...");
  const rpDevices = parseAllRaspberryPiDevices(MODM_DIR, KICAD_SYMS_DIR);
  console.log(`[build]   -> ${rpDevices.length} Raspberry Pi devices parsed`);

  console.log("[build] Parsing Nordic nRF51/nRF52/nRF53/nRF91 series...");
  const nordicDevices = parseAllNordicDevices(MODM_DIR, KICAD_SYMS_DIR);
  console.log(`[build]   -> ${nordicDevices.length} Nordic devices parsed`);

  console.log("[build] Parsing Microchip AVR + SAM series (modm-devices + KiCad)...");
  const microchipDevices = parseAllMicrochipDevices(MODM_DIR, KICAD_SYMS_DIR);
  console.log(`[build]   -> ${microchipDevices.length} Microchip devices parsed`);

  console.log("[build] Parsing SiFli SF32LB series (OpenSiFli/SiliconSchema)...");
  const sifliDevices = parseAllSifliDevices(SIFLI_DIR);
  console.log(`[build]   -> ${sifliDevices.length} SiFli devices parsed`);

  console.log("[build] Parsing HPMicro RISC-V series (hpmicro/hpm-data)...");
  const hpmDevices = parseAllHpmDevices(HPM_DIR);
  console.log(`[build]   -> ${hpmDevices.length} HPMicro devices parsed`);

  console.log("[build] Parsing Puya PY32/MS32 series (py32-rs/py32-data)...");
  const puyaDevices = parseAllPuyaDevices(PY32_DIR, KICAD_SYMS_DIR);
  console.log(`[build]   -> ${puyaDevices.length} Puya devices parsed`);

  console.log("[build] Parsing Renesas RA0/RA2/RA4/RA6/RA8 series (FSP pinmapping)...");
  const renesasDevices = parseAllRenesasRaDevices(RENESAS_EXTRACT_DIR);
  console.log(`[build]   -> ${renesasDevices.length} Renesas RA devices parsed`);

  console.log("[build] Parsing Infineon PSoC/XMC/TRAVEO + wireless modules (Infineon/device-db)...");
  const infineonDevices = parseAllInfineonDevices(INFINEON_DIR);
  console.log(`[build]   -> ${infineonDevices.length} Infineon devices parsed`);

  console.log("[build] Parsing Nuvoton NuMicro full series (OpenNuvoton/NuTool-PinConfigure)...");
  const nuvotonDevices = parseAllNuvotonDevices(NUVOTON_DIR);
  console.log(`[build]   -> ${nuvotonDevices.length} Nuvoton devices parsed`);

  console.log("[build] Parsing GigaDevice GD32 series (zephyrproject-rtos/hal_gigadevice)...");
  const gd32Devices = parseAllGigaDeviceDevices(GD32_DIR);
  console.log(`[build]   -> ${gd32Devices.length} GigaDevice GD32 devices parsed`);

  console.log("[build] Parsing Bouffalo Lab BL6xx/BL7xx/BL808 series (zephyrproject-rtos/hal_bouffalolab)...");
  const bouffaloDevices = parseAllBouffaloDevices(BOUFFALO_DIR);
  console.log(`[build]   -> ${bouffaloDevices.length} Bouffalo Lab devices parsed`);

  console.log("[build] Parsing NXP MCX/i.MX RT/LPC/Kinetis/RW/S32K (zephyrproject-rtos/hal_nxp)...");
  const nxpDevices = parseAllNxpDevices(NXP_DIR);
  console.log(`[build]   -> ${nxpDevices.length} NXP devices parsed`);

  console.log("[build] Parsing TI MSP430 series (KiCad MCU_Texas_MSP430)...");
  const msp430Devices = parseAllMsp430Devices(KICAD_SYMS_DIR);
  console.log(`[build]   -> ${msp430Devices.length} TI MSP430 devices parsed`);

  const renesasIndexJson = fs.existsSync(path.join(RENESAS_REPO_DIR, "index", "ra.json"))
    ? JSON.parse(fs.readFileSync(path.join(RENESAS_REPO_DIR, "index", "ra.json"), "utf8"))
    : null;
  const renesasVer = renesasIndexJson?.version ? `FSP v${renesasIndexJson.version}` : getGitRev(RENESAS_REPO_DIR);
  const cmsisPacks = collectCmsisRadarSnapshot();

  const sources = [
    { name: "STM32_open_pin_data", vendor: "ST", rev: getGitRev(STM32_DIR), count: stm32Mcus.length + stm32Boards.length, url: "https://github.com/STMicroelectronics/STM32_open_pin_data" },
    { name: "OpenNuvoton/NuTool-PinConfigure", vendor: "Nuvoton (新唐)", rev: getGitRev(NUVOTON_DIR), count: nuvotonDevices.length, url: "https://github.com/OpenNuvoton/NuTool-PinConfigure" },
    { name: "Infineon/device-db", vendor: "Infineon (英飞凌)", rev: getGitRev(INFINEON_DIR), count: infineonDevices.length, url: "https://github.com/Infineon/device-db" },
    { name: "TI (mspm0-data + MSP430)", vendor: "TI", rev: getGitRev(MSPM0_DIR), count: mspm0Devices.length + msp430Devices.length, url: "https://github.com/mspm0-rs/mspm0-data-generated" },
    { name: "zephyrproject-rtos/hal_nxp", vendor: "NXP", rev: getGitRev(NXP_DIR), count: nxpDevices.length, url: "https://github.com/zephyrproject-rtos/hal_nxp" },
    { name: "Microchip (modm + KiCad)", vendor: "Microchip", rev: getGitRev(MODM_DIR), count: microchipDevices.length, url: "https://packs.download.microchip.com/Microchip.pidx" },
    { name: "Renesas FSP Pinmapping", vendor: "Renesas (瑞萨)", rev: renesasVer, count: renesasDevices.length, url: "https://github.com/renesas/fsp" },
    { name: "zephyrproject-rtos/hal_gigadevice", vendor: "GigaDevice (兆易创新)", rev: getGitRev(GD32_DIR), count: gd32Devices.length, url: "https://github.com/zephyrproject-rtos/hal_gigadevice" },
    { name: "ch32-data + schpcb_lib", vendor: "WCH (沁恒)", rev: getGitRev(CH32_DIR), count: ch32Devices.length, url: "https://github.com/ch32-rs/ch32-data" },
    { name: "py32-rs/py32-data", vendor: "Puya (普冉)", rev: getGitRev(PY32_DIR), count: puyaDevices.length, url: "https://github.com/py32-rs/py32-data" },
    { name: "Espressif KiCad + esp-hal", vendor: "Espressif", rev: getGitRev(ESP_KICAD_DIR), count: espDevices.length, url: "https://github.com/espressif/kicad-libraries" },
    { name: "hpmicro/hpm-data", vendor: "HPMicro (先楫)", rev: getGitRev(HPM_DIR), count: hpmDevices.length, url: "https://github.com/hpmicro/hpm-data" },
    { name: "OpenSiFli/SiliconSchema", vendor: "SiFli (思澈)", rev: getGitRev(SIFLI_DIR), count: sifliDevices.length, url: "https://github.com/OpenSiFli/SiliconSchema" },
    { name: "zephyrproject-rtos/hal_bouffalolab", vendor: "Bouffalo Lab (博流)", rev: getGitRev(BOUFFALO_DIR), count: bouffaloDevices.length, url: "https://github.com/zephyrproject-rtos/hal_bouffalolab" },
    { name: "Nordic (modm + KiCad)", vendor: "Nordic", rev: getGitRev(KICAD_SYMS_DIR), count: nordicDevices.length, url: "https://github.com/NordicSemiconductor/nrfx" },
    { name: "Raspberry Pi (modm + KiCad)", vendor: "Raspberry Pi", rev: getGitRev(KICAD_SYMS_DIR), count: rpDevices.length, url: "https://www.raspberrypi.com/documentation/microcontrollers/" },
  ];

  const meta = {
    catalog_version: "2026.12.5",
    generated_at: new Date().toISOString(),
    stm32_open_pin_data_rev: getGitRev(STM32_DIR),
    ch32_data_rev: getGitRev(CH32_DIR),
    espressif_kicad_rev: getGitRev(ESP_KICAD_DIR),
    esp_hal_rev: getGitRev(ESP_HAL_DIR),
    stm32_mcu_count: stm32Mcus.length,
    stm32_board_count: stm32Boards.length,
    ch32_mcu_count: ch32Devices.length,
    espressif_soc_count: espSocs,
    espressif_module_count: espMods,
    espressif_board_count: espBoards,
    cmsis_radar_packs: Object.keys(cmsisPacks).length,
    sources,
  };

  const allBuilt = [
    ...stm32Mcus,
    ...stm32Boards,
    ...ch32Devices,
    ...espDevices,
    ...mspm0Devices,
    ...msp430Devices,
    ...rpDevices,
    ...nordicDevices,
    ...microchipDevices,
    ...sifliDevices,
    ...hpmDevices,
    ...puyaDevices,
    ...renesasDevices,
    ...infineonDevices,
    ...nuvotonDevices,
    ...gd32Devices,
    ...bouffaloDevices,
    ...nxpDevices,
  ];
  const stats = writeOutputs(allBuilt, meta);
  buildClocks();

  // Save/update upstream radar snapshot baseline
  const radarSnap = buildRadarSnapshot();
  fs.writeFileSync(path.join(OUT_DIR, "upstream_radar.json"), JSON.stringify(radarSnap, null, 2) + "\n", "utf8");

  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`[done] Built ${stats.total} devices across ${stats.shardCount} shards in ${elapsed}s`);
  console.log(`[done]   catalog_index.json.gz : ${stats.indexKb} KB`);
  console.log(`[done]   catalog_shards.bin    : ${stats.archiveKb} KB (${stats.archiveMb} MB)`);
  console.log(`[done]   upstream_radar.json   : ${radarSnap.cmsis_dfp_count} official CMSIS DFPs tracked`);
}

main();
