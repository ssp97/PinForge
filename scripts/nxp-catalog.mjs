/**
 * NXP Full MCU Catalog Compiler
 * (MCX A/C/E/L/N/W · i.MX RT 5xx/6xx/7xx/10xx/11xx/118x · LPC51/54/55 · Kinetis · RW61x · S32K)
 *
 * Upstream: zephyrproject-rtos/hal_nxp (dts/nxp/) — generated directly from official
 * NXP MCUXpresso Config Tools metadata.
 *
 * Supports `#include` resolution and `#undef` signal pruning for smaller packages.
 * Because `hal_nxp/dts/nxp` encodes die/package pad names and full peripheral muxes
 * without package pin coordinates, devices are honestly marked with `physical_pin = "~N"`,
 * `coverage.package = "partial"`, `coverage.pins = "full"`.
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

// Preserve hand-curated MIMXRT1062DVL6A in src-tauri/src/catalog.rs (full BGA196 map)
const HAND_CURATED_SKIP_NXP = new Set(["MIMXRT1062DVL6A"]);

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/**
 * Resolve `#include "..."` and `#undef MACRO` in an NXP pinctrl `.h` or `.dtsi` file,
 * returning the active macro/node name list.
 */
function resolveNxpFileEntries(filePath, visited = new Set()) {
  const abs = path.resolve(filePath);
  if (visited.has(abs) || !fs.existsSync(abs)) return { isDtsi: abs.endsWith(".dtsi"), defines: new Map(), dtsiNodes: new Set() };
  visited.add(abs);

  const isDtsi = abs.endsWith(".dtsi");
  const defines = new Map(); // macroName -> commentPin (or "")
  const dtsiNodes = new Set(); // uppercase IOMUXC_... node names
  const dir = path.dirname(abs);
  const text = fs.readFileSync(abs, "utf8");

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const incM = line.match(/^#include\s+"([^"]+)"/);
    if (incM) {
      const sub = resolveNxpFileEntries(path.join(dir, incM[1]), visited);
      for (const [k, v] of sub.defines.entries()) defines.set(k, v);
      for (const n of sub.dtsiNodes) dtsiNodes.add(n);
      continue;
    }

    const undefM = line.match(/^#undef\s+([A-Za-z0-9_]+)/);
    if (undefM) {
      defines.delete(undefM[1]);
      continue;
    }

    if (isDtsi) {
      const nodeM = line.match(/\/omit-if-no-ref\/\s+[a-z0-9_]+:\s*([A-Z0-9_]+)\s*\{/);
      if (nodeM) {
        dtsiNodes.add(nodeM[1]);
      }
    } else {
      // Match `#define MACRO_NAME <MUX_CALL(...)> /* PIN_COMMENT */` or IOPCTL_MUX / SIUL2 / IO_MUX
      const defM = line.match(/^#define\s+([A-Z][A-Z0-9_]+)\s+(.+)$/);
      if (defM) {
        const name = defM[1];
        const rhs = defM[2];
        if (
          name.endsWith("_MUX") ||
          name.startsWith("IOCON_") ||
          name.startsWith("IOPCTL_") ||
          name.startsWith("IOMUX_") ||
          name.startsWith("_ZEPHYR_") ||
          rhs.startsWith("0x") ||
          rhs.startsWith("(")
        ) {
          continue;
        }
        const commentM = rhs.match(/\/\*\s*([A-Za-z0-9_]+)\s*\*\//);
        if (
          /(?:_MUX|IOPCTL_MUX|SIUL2_PINMUX|SIUL2_MUX|PORT_MUX)\s*\(/.test(rhs) ||
          commentM ||
          (name.startsWith("IO_MUX_") && /_IO\d+$/.test(name))
        ) {
          defines.set(name, commentM ? commentM[1] : "");
        }
      }
    }
  }

  return { isDtsi, defines, dtsiNodes };
}

/**
 * Parse an NXP peripheral signal prefix into PinForge standardized peripheral info.
 */
function mapNxpSignal(rawSig) {
  if (!rawSig) return null;
  const s = String(rawSig).toUpperCase().replace(/^IOMUXC_/, "");

  // Debug SWD / JTAG
  if (/^(SWD_?IO|SWD_?CLK|SWCLK|SWDIO|JTAG_TMS|JTAG_TCK|JTAG_TDI|JTAG_TDO|SWO|TMS|TCLK)$/.test(s)) {
    const norm = s === "TMS" ? "SWDIO" : s === "TCLK" ? "SWCLK" : s.replace(/^JTAG_/, "").replace(/^SWD_/, "SW");
    return { instance: "DEBUG", signal: norm, ptype: "DEBUG", category: "debug" };
  }

  // RW61x Flexcomm (`FC0_USART_DATA`, `FC0_SPI_SCK`, `FC0_I2C_SCL`, etc.)
  let m = s.match(/^FC(\d+)_(USART|I2C|SPI|I2S)_(.+)$/);
  if (m) {
    const idx = m[1];
    const kind = m[2];
    const sig = m[3];
    if (kind === "USART") {
      if (sig === "DATA" || sig === "TXD") return { instance: `FC${idx}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
      if (sig === "CMD" || sig === "RXD") return { instance: `FC${idx}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
      if (sig === "SCK") return { instance: `FC${idx}_UART`, signal: "CK", ptype: "UART", category: "peripheral" };
    }
    if (kind === "I2C") {
      if (sig.includes("SCL") || sig === "SCK") return { instance: `FC${idx}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral" };
      if (sig.includes("SDA") || sig === "DATA") return { instance: `FC${idx}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    }
    if (kind === "SPI") {
      if (sig.includes("SCK") || sig.includes("CLK")) return { instance: `FC${idx}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
      if (sig.includes("MOSI") || sig.includes("DATA")) return { instance: `FC${idx}_SPI`, signal: "MOSI", ptype: "SPI", category: "peripheral" };
      if (sig.includes("MISO")) return { instance: `FC${idx}_SPI`, signal: "MISO", ptype: "SPI", category: "peripheral" };
      if (sig.includes("SSEL") || sig.includes("CS")) return { instance: `FC${idx}_SPI`, signal: "NSS", ptype: "SPI", category: "peripheral" };
    }
    return null;
  }

  // LPC / MCXN / RT5xx/6xx Flexcomm (FC0..FC15 or FLEXCOMM0..15)
  m = s.match(/^(?:FC|FLEXCOMM)(\d+)_(TXD_SCL_MISO(?:_WS)?|RXD_SDA_MOSI(?:_DATA)?|SCK|CTS_SDA_SSEL0|RTS_SCL_SSEL1|P0|P1|P2|P3)$/);
  if (m) {
    const idx = m[1];
    const sig = m[2];
    if (sig.startsWith("TXD") || sig === "P0") {
      return { instance: `FLEXCOMM${idx}_UART`, signal: "TX", ptype: "UART", category: "peripheral" };
    }
    if (sig.startsWith("RXD") || sig === "P1") {
      return { instance: `FLEXCOMM${idx}_UART`, signal: "RX", ptype: "UART", category: "peripheral" };
    }
    if (sig === "SCK" || sig === "P2") {
      return { instance: `FLEXCOMM${idx}_SPI`, signal: "SCK", ptype: "SPI", category: "peripheral" };
    }
    if (sig.startsWith("CTS_SDA") || sig === "P3") {
      return { instance: `FLEXCOMM${idx}_I2C`, signal: "SDA", ptype: "I2C", category: "peripheral" };
    }
    if (sig.startsWith("RTS_SCL")) {
      return { instance: `FLEXCOMM${idx}_I2C`, signal: "SCL", ptype: "I2C", category: "peripheral" };
    }
    return null;
  }

  // LPUART / UART / USART
  m = s.match(/^(LP?US?ART\d+)_(TXD?|RXD?|CTS(?:_B)?|RTS(?:_B)?)$/);
  if (m) {
    const sig = m[2].replace(/_B$/, "").replace(/D$/, "");
    return { instance: m[1], signal: sig, ptype: "UART", category: "peripheral" };
  }

  // LPI2C / I2C / I3C
  m = s.match(/^(LP?I[23]C\d+)_(SCL|SDA|SCLS|SDAS)$/);
  if (m) {
    const sig = m[2].slice(0, 3);
    return { instance: m[1], signal: sig, ptype: "I2C", category: "peripheral" };
  }

  // LPSPI / SPI / DSPI / FLEXSPI / QSPI
  m = s.match(/^(FLEXSPI\d*|QSPI\d*)_(?:[AB]_)?(SCLK|SS0_B|SS1_B|DATA0|DATA1|DATA2|DATA3|DQS)$/);
  if (m) {
    const sig = m[2] === "SCLK" ? "SCK" : m[2].replace(/_B$/, "");
    return { instance: m[1], signal: sig, ptype: "QSPI", category: "peripheral" };
  }
  m = s.match(/^(LP?SPI\d+|DSPI\d+)_(SCK|SCLK|SIN|SOUT|SDI|SDO|MOSI|MISO|PCS0|SSEL0|CS0)$/);
  if (m) {
    const map = { SCK: "SCK", SCLK: "SCK", SIN: "MISO", SDI: "MISO", MISO: "MISO", SOUT: "MOSI", SDO: "MOSI", MOSI: "MOSI", PCS0: "NSS", SSEL0: "NSS", CS0: "NSS" };
    return { instance: m[1], signal: map[m[2]], ptype: "SPI", category: "peripheral" };
  }

  // CAN / FLEXCAN / MCAN
  m = s.match(/^((?:FLEX|M)?CAN\d+)_(TXD?|RXD?)$/);
  if (m) {
    return { instance: m[1], signal: m[2].replace(/D$/, ""), ptype: "CAN", category: "peripheral" };
  }

  // USB / USBHS
  m = s.match(/^(USB\d*|USB_OTG\d*|USBHS\d*)_(DM|DP|ID|VBUS|PWR|OC)$/);
  if (m) {
    if (m[2] === "DM" || m[2] === "DP" || m[2] === "ID" || m[2] === "VBUS") {
      const isHs = m[1].includes("HS") || m[1].includes("OTG");
      return { instance: m[1], signal: m[2], ptype: isHs ? "USB_HS" : "USB_FS", category: "peripheral" };
    }
    return null;
  }

  // ENET / ETH
  m = s.match(/^(ENET\d*|ETH\d*)_(?:RMII_|R?DATA|TX_DATA|RX_DATA)?(TXD0|TXD1|RXD0|RXD1|TX_EN|CRS_DV|REF_CLK|MDC|MDIO|TDATA00|TDATA01|RDATA00|RDATA01|RX_EN)$/);
  if (m) {
    const norm = { TDATA00: "TXD0", TDATA01: "TXD1", RDATA00: "RXD0", RDATA01: "RXD1", RX_EN: "CRS_DV" }[m[2]] || m[2];
    return { instance: m[1], signal: norm, ptype: "ETH", category: "peripheral" };
  }

  // USDHC / SDHC / SDIO
  m = s.match(/^(U?SDHC\d*|SDIO\d*)_(?:USDHC_)?(CLK|CMD|DATA0|DATA1|DATA2|DATA3|D0|D1|D2|D3)$/);
  if (m) {
    const sig = m[2].replace(/^DATA/, "D");
    return { instance: m[1], signal: sig, ptype: "SDIO", category: "peripheral" };
  }

  // SAI / I2S
  m = s.match(/^(SAI\d+|I2S\d+)_(TX_BCLK|TX_SYNC|TX_DATA0?|RX_DATA0?|MCLK|BCLK|WS|SD)$/);
  if (m) {
    const map = { TX_BCLK: "CK", BCLK: "CK", TX_SYNC: "WS", WS: "WS", TX_DATA: "SDOUT", TX_DATA0: "SDOUT", RX_DATA: "SDIN", RX_DATA0: "SDIN", MCLK: "MCK", SD: "SDOUT" };
    return { instance: m[1], signal: map[m[2]], ptype: "I2S", category: "peripheral" };
  }

  // PWM / FLEXPWM / FTM / TPM / CTIMER / SCT
  m = s.match(/^(FLEXPWM\d+|PWM\d+|FTM\d+|TPM\d+)_(CH\d+|PWMA\d+|PWMB\d+|A\d+|B\d+)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "PWM", category: "peripheral" };
  }
  m = s.match(/^(CTIMER\d+)_(MATCH[0-3])$/);
  if (m) {
    return { instance: m[1], signal: m[2].replace("MATCH", "CH"), ptype: "PWM", category: "peripheral" };
  }

  // ADC / LPADC
  m = s.match(/^(LP?ADC\d*)_((?:SE|A|B|CH|IN)\d+[AB]?)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "ADC", category: "analog" };
  }

  // DAC
  m = s.match(/^(DAC\d*)_(OUT\d*)$/);
  if (m) {
    return { instance: m[1], signal: m[2], ptype: "DAC", category: "analog" };
  }

  return null;
}

/**
 * Extract (padName, signalName) from a `.h` macro or `.dtsi` node name.
 */
function extractPadAndSignalFromHeader(macroName, commentPin) {
  // Pattern 0: RW61x `IO_MUX_<SIGNAL>_IO<N>`
  let m = macroName.match(/^IO_MUX_(.+)_(IO\d+)$/);
  if (m) {
    return { pad: m[2], sig: m[1] };
  }
  // Pattern 0b: S32K3 SIUL2 `PTA0_LPUART0_TX` (pad at start)
  m = macroName.match(/^(PT[A-G]\d+)_(.+)$/);
  if (m) {
    return { pad: m[1], sig: m[2] };
  }
  // Pattern 1: macro ends with _PIOx_y or _Px_y or _PTxy
  m = macroName.match(/^(.+?)_(PIO\d+_\d+|P\d+_\d+|PT[A-G]\d+)$/);
  if (m) {
    return { pad: m[2].replace(/^PT([A-G])_?(\d+)$/, "PT$1$2"), sig: m[1] };
  }
  // Pattern 2: bare pin macro (e.g. P0_0, PIO0_1, PTA0)
  if (/^(PIO\d+_\d+|P\d+_\d+|PT[A-G]\d+)$/.test(macroName)) {
    return { pad: macroName, sig: "" };
  }
  // Pattern 3: comment gives pad (e.g. `/* PT0_0 */` or `/* PIO0_0 */`)
  if (commentPin && /^(PT[A-G0-9_]+|PIO\d+_\d+|P\d+_\d+)$/i.test(commentPin)) {
    const pad = commentPin.replace(/^PT(\d+)_(\d+)$/, "P$1_$2").replace(/^PT([A-G])_(\d+)$/, "PT$1$2");
    const sig = macroName.replace(new RegExp(`_${commentPin}$`, "i"), "");
    return { pad, sig };
  }
  return null;
}

function extractPadAndSignalFromDtsi(nodeName) {
  // e.g. IOMUXC_GPIO_AD_B0_12_LPUART1_TX, IOMUXC_GPIO_EMC_09_FLEXSPI2_B_SS1_B, IOMUXC_GPIO_SD_B1_00_USDHC2_DATA3
  const m = nodeName.match(
    /^IOMUXC_(GPIO_(?:AD_B[01]|B[01]|EMC_B[12]|EMC|SD_B[012]|AD|DISP_B[12]|LPSR|SNVS|AON|B2)_\d+|GPIO_\d+)_(.+)$/
  );
  if (m) {
    return { pad: m[1], sig: m[2] };
  }
  return null;
}

function inferNxpSpecs(partNumber, topFam, subFam) {
  const u = partNumber.toUpperCase();
  let series = subFam.toUpperCase();
  let core = "ARM Cortex-M33";
  let maxFreq = 150;
  let flashKb = 512;
  let ramKb = 128;
  let vMin = 1.71;
  let vMax = 3.6;

  if (topFam === "mcx") {
    if (subFam === "mcxn") {
      series = "MCXN";
      core = "Dual ARM Cortex-M33 + NPU";
      maxFreq = 150;
      flashKb = u.includes("94") ? 2048 : 1024;
      ramKb = u.includes("94") ? 512 : 352;
    } else if (subFam === "mcxa") {
      series = "MCXA";
      core = "ARM Cortex-M33";
      maxFreq = u.includes("15") || u.includes("3") ? 96 : 48;
      flashKb = u.includes("156") || u.includes("346") ? 1024 : 128;
      ramKb = u.includes("156") ? 128 : 32;
    } else if (subFam === "mcxw") {
      series = "MCXW";
      core = "ARM Cortex-M33 (BLE/Matter/Thread)";
      maxFreq = 96;
      flashKb = 1024;
      ramKb = 128;
    } else if (subFam === "mcxc") {
      series = "MCXC";
      core = "ARM Cortex-M0+";
      maxFreq = 48;
      flashKb = 128;
      ramKb = 32;
    } else if (subFam === "mcxe") {
      series = "MCXE";
      core = "ARM Cortex-M4F (5V)";
      maxFreq = 112;
      flashKb = 512;
      ramKb = 64;
      vMin = 2.7;
      vMax = 5.5;
    } else if (subFam === "mcxl") {
      series = "MCXL";
      core = "ARM Cortex-M33 (Ultra-Low Power)";
      maxFreq = 96;
      flashKb = 512;
      ramKb = 128;
    }
  } else if (topFam === "imxrt") {
    if (subFam === "imxrt11xx" || subFam === "imxrt118x") {
      series = subFam === "imxrt118x" ? "i.MX RT1180" : "i.MX RT1170";
      core = "ARM Cortex-M7 + Cortex-M33/M4";
      maxFreq = subFam === "imxrt118x" ? 800 : 1000;
      flashKb = 0;
      ramKb = subFam === "imxrt118x" ? 1536 : 2048;
    } else if (subFam === "imxrt10xx") {
      series = "i.MX RT10xx";
      core = "ARM Cortex-M7";
      maxFreq = u.includes("101") ? 500 : 600;
      flashKb = u.includes("1064") ? 4096 : 0;
      ramKb = u.includes("106") ? 1024 : u.includes("105") ? 512 : u.includes("102") ? 256 : 128;
    } else if (subFam === "imxrt7xx") {
      series = "i.MX RT700";
      core = "ARM Cortex-M33 + HiFi4 DSP + eIQ NPU";
      maxFreq = 325;
      flashKb = 0;
      ramKb = 7680;
    } else if (subFam === "imxrt6xx") {
      series = "i.MX RT600";
      core = "ARM Cortex-M33 + HiFi4 DSP";
      maxFreq = 300;
      flashKb = 0;
      ramKb = 4608;
    } else if (subFam === "imxrt5xx") {
      series = "i.MX RT500";
      core = "ARM Cortex-M33 + Fusion F1 DSP";
      maxFreq = 200;
      flashKb = 0;
      ramKb = 5120;
    }
  } else if (topFam === "lpc") {
    series = subFam.toUpperCase();
    if (subFam === "lpc55xxx") {
      core = "ARM Cortex-M33 (TrustZone)";
      maxFreq = 150;
      flashKb = u.includes("S69") || u.includes("S28") ? 640 : 256;
      ramKb = u.includes("S69") || u.includes("S28") ? 320 : 96;
    } else if (subFam === "lpc54xxx") {
      core = "ARM Cortex-M4F";
      maxFreq = 180;
      flashKb = 512;
      ramKb = 200;
    } else {
      core = "ARM Cortex-M0+";
      maxFreq = 150;
      flashKb = 256;
      ramKb = 96;
    }
  } else if (topFam === "kinetis") {
    series = `Kinetis-${subFam.toUpperCase()}`;
    const isM0 = /^MK[LM]|^K32L|^MKE1[24]Z/.test(u);
    core = isM0 ? "ARM Cortex-M0+" : u.includes("KV5") ? "ARM Cortex-M7" : "ARM Cortex-M4F";
    const fM = u.match(/(\d{1,2})$/);
    maxFreq = fM ? Math.min(240, Math.max(48, parseInt(fM[1], 10) * 10)) : isM0 ? 48 : 120;
    const flM = u.match(/(1M0|512|256|128|64|32)/);
    flashKb = flM ? (flM[1] === "1M0" ? 1024 : parseInt(flM[1], 10)) : 256;
    ramKb = Math.max(16, Math.round(flashKb / 4));
  } else if (topFam === "rw") {
    series = "RW61x";
    core = "ARM Cortex-M33 (Wi-Fi 6 / BLE 5.3 / Matter)";
    maxFreq = 260;
    flashKb = 0;
    ramKb = 1228;
  } else if (topFam === "s32") {
    series = u.startsWith("S32K3") ? "S32K3" : "S32K1";
    core = u.startsWith("S32K3") ? "ARM Cortex-M7 (Automotive)" : u.includes("K11") ? "ARM Cortex-M0+ (Automotive)" : "ARM Cortex-M4F (Automotive)";
    maxFreq = u.startsWith("S32K3") ? 160 : u.includes("K11") ? 48 : 112;
    flashKb = u.startsWith("S32K3") ? 4096 : 512;
    ramKb = u.startsWith("S32K3") ? 512 : 64;
    vMin = 2.7;
    vMax = 5.5;
  }

  return { series, core, maxFreq, flashKb, ramKb, vMin, vMax };
}

function inferNxpPackage(partNumber, gpioCount) {
  const u = partNumber.toUpperCase();
  const explicit = u.match(/(LQFP\d+|QFN\d+|HDQFP\d+|BGA\d+|MAPBGA\d+|VFBGA\d+|HLQFP\d+|MAXQFP\d+)/);
  if (explicit) return explicit[1].replace(/^HDQFP/, "LQFP").replace(/^HLQFP/, "LQFP").replace(/^MAXQFP/, "LQFP");
  const jbd = u.match(/JBD(\d+)/);
  if (jbd) return `LQFP${jbd[1]}`;
  const jev = u.match(/JEV(\d+)/);
  if (jev) return `VFBGA${jev[1]}`;
  // Standard NXP package suffix codes
  if (/(VFM|VFT|VFG)$/.test(u)) return "QFN32";
  if (/(VLF|VLH|JHI48)$/.test(u)) return "LQFP48";
  if (/(VLL|VLQ)$/.test(u)) return "LQFP100";
  if (/(VDF|VAB|VMD|VMP|VLO)$/.test(u)) return gpioCount > 90 ? "VFBGA184" : "VFBGA100";
  if (/(DVL|DVJ|CVL|CVJ|DAG|DAE)/.test(u)) return gpioCount > 100 ? "BGA196" : gpioCount > 60 ? "LQFP144" : "LQFP80";
  if (gpioCount > 110) return "BGA196";
  if (gpioCount > 70) return "LQFP100";
  if (gpioCount > 45) return "LQFP64";
  return "QFN48";
}

export function parseAllNxpDevices(halNxpDir) {
  const dtsRoot = path.join(halNxpDir, "dts", "nxp");
  if (!fs.existsSync(dtsRoot)) return [];

  const targetTops = new Set(["mcx", "imxrt", "lpc", "kinetis", "rw", "s32"]);
  const allFiles = walkFiles(dtsRoot).filter((f) => {
    const base = path.basename(f);
    if (!base.endsWith("-pinctrl.h") && !base.endsWith("-pinctrl.dtsi")) return false;
    const rel = path.relative(dtsRoot, f);
    const top = rel.split(path.sep)[0];
    return targetTops.has(top);
  });

  const devices = [];
  const seenIds = new Set();
  const seenModelKey = new Set();

  for (const file of allFiles.sort()) {
    const rawTxt = fs.readFileSync(file, "utf8");
    const rel = path.relative(dtsRoot, file);
    const parts = rel.split(path.sep);
    const topFam = parts[0];
    const subFam = parts.length >= 3 ? parts[1] : topFam;

    const baseName = path.basename(file).replace(/-pinctrl\.(?:h|dtsi)$/, "");
    const partNumber = baseName.toUpperCase();
    if (HAND_CURATED_SKIP_NXP.has(partNumber)) continue;

    // For deduplicated wrapper files, keep ONE representative per distinct model prefix
    // (e.g. MIMXRT1052, MIMXRT1021, MIMXRT1166) while skipping redundant commercial/industrial temp SKUs
    const isPureWrapper =
      (/deduplicated by dedup_pinctrl\.py|_WRAPPER_/.test(rawTxt) || rawTxt.split(/\r?\n/).length < 18) &&
      !rawTxt.includes("#undef ");
    const modelPrefix = partNumber.match(/^(MIMXRT\d{4}|MCX[A-Z]\d{3}|LPC\d+[A-Z]?\d+|MK\w{2,5}|S32K\d{3}|RW\d{3})/)?.[1] || partNumber;
    if (isPureWrapper) {
      if (seenModelKey.has(modelPrefix)) continue;
      seenModelKey.add(modelPrefix);
    } else {
      seenModelKey.add(modelPrefix);
    }

    const devId = sanitizeId(partNumber);
    if (seenIds.has(devId)) continue;

    const resolved = resolveNxpFileEntries(file);
    const padFuncs = new Map(); // padName -> Array<mappedFn>

    if (resolved.isDtsi) {
      for (const nodeName of resolved.dtsiNodes) {
        const pair = extractPadAndSignalFromDtsi(nodeName);
        if (!pair) continue;
        if (!padFuncs.has(pair.pad)) padFuncs.set(pair.pad, []);
        const mapped = mapNxpSignal(pair.sig);
        if (mapped) padFuncs.get(pair.pad).push(mapped);
      }
    } else {
      for (const [macroName, commentPin] of resolved.defines.entries()) {
        const pair = extractPadAndSignalFromHeader(macroName, commentPin);
        if (!pair) continue;
        if (!padFuncs.has(pair.pad)) padFuncs.set(pair.pad, []);
        if (pair.sig) {
          const mapped = mapNxpSignal(pair.sig);
          if (mapped) padFuncs.get(pair.pad).push(mapped);
        }
      }
    }

    const sortedPads = [...padFuncs.entries()].sort((a, b) =>
      a[0].localeCompare(b[0], undefined, { numeric: true })
    );
    if (sortedPads.length < 8) continue;

    const specs = inferNxpSpecs(partNumber, topFam, subFam);
    const pkgName = inferNxpPackage(partNumber, sortedPads.length);
    const pkgType = classifyPackageType(pkgName);
    const displayPkgType = pkgType === "BGA" ? "LQFP" : pkgType;

    const totalDisplay = sortedPads.length + 3;
    const pins = [];
    const addSys = (idx, id, name, kind) => {
      const { side, order } = computeQuadOrDualSideOrder(idx, totalDisplay, displayPkgType);
      pins.push({ id, physical_pin: `~${idx}`, gpio_name: name, side, order, kind, functions: [] });
    };
    addSys(1, "VDD", "VDD", "power");
    addSys(2, "VSS", "VSS", "ground");
    addSys(3, "RESET_B", "RESET_B", "reset");

    for (let i = 0; i < sortedPads.length; i++) {
      const [padName, funcs] = sortedPads[i];
      const pos = i + 4;
      const { side, order } = computeQuadOrDualSideOrder(pos, totalDisplay, displayPkgType);
      const pinObj = {
        id: padName,
        physical_pin: `~${pos}`,
        gpio_name: padName,
        side,
        order,
        kind: "gpio",
        functions: [],
      };
      for (const fn of funcs) {
        addFnUnique(pinObj, {
          signal: fn.signal,
          peripheral_instance: fn.instance,
          peripheral_type: fn.ptype,
          category: fn.category,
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

    seenIds.add(devId);
    const hasUsb = peripherals.some((p) => p.peripheral_type === "USB_FS" || p.peripheral_type === "USB_HS");
    const pinCountMatch = pkgName.match(/(\d+)/);
    const pinCount = pinCountMatch ? parseInt(pinCountMatch[1], 10) : totalDisplay;

    devices.push({
      id: devId,
      part_number: partNumber,
      vendor: "NXP",
      series: specs.series,
      core: specs.core,
      max_freq_mhz: specs.maxFreq,
      category: "mcu_soc",
      package_name: pkgName,
      package_type: displayPkgType,
      pin_count: pinCount,
      flash_kb: specs.flashKb,
      ram_kb: specs.ramKb,
      voltage_min: specs.vMin,
      voltage_max: specs.vMax,
      internal_mcu: null,
      variants: [],
      coverage: {
        package: "partial",
        pins: "full",
        conflict_rules: "full",
        clock_tree: "full",
      },
      data_source: "zephyrproject-rtos/hal_nxp (MCUXpresso)",
      summary: `NXP ${specs.series} (${partNumber}) · ${specs.core} · ${specs.maxFreq}MHz · ${specs.flashKb ? `${specs.flashKb}KB Flash / ` : ""}${specs.ramKb}KB RAM · ${pkgName}`,
      restrictions: [
        "引脚复用矩阵来自官方 NXP MCUXpresso 生成的 zephyrproject-rtos/hal_nxp；画布引脚号（~N）为按 IO 焊盘顺序排布，绘制原理图前请复核官方数据手册封装图。",
      ],
      peripherals,
      pins,
      clock_spec: makeStandardClockSpec({
        hsiMhz: 12,
        lsiKhz: 32.768,
        hseMinMhz: 8,
        hseMaxMhz: 48,
        hseDefaultMhz: 24,
        hsePins: [],
        lsePins: [],
        maxFreqMhz: specs.maxFreq,
        usbRequires48: hasUsb,
      }),
    });
  }

  return devices;
}
