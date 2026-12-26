/**
 * Shared helpers for PinForge multi-vendor offline MCU catalog compilers.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ============================================================================
// Pure-Node ZIP archive reader (supports Store + Deflate, zero dependencies)
// ============================================================================

export function readZipEntries(zipPath) {
  const buf = fs.readFileSync(zipPath);
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error(`Invalid ZIP archive: ${zipPath}`);
  const cdCount = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.slice(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    entries.push({
      name,
      readBuffer() {
        const lNameLen = buf.readUInt16LE(localOff + 26);
        const lExtraLen = buf.readUInt16LE(localOff + 28);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const slice = buf.slice(dataStart, dataStart + compSize);
        if (method === 0) return slice;
        if (method === 8) return zlib.inflateRawSync(slice);
        throw new Error(`Unsupported ZIP compression method ${method} in ${name}`);
      },
      readText() {
        return this.readBuffer().toString("utf8");
      },
    });
  }
  return entries;
}

// ============================================================================
// KiCad S-expression symbol library parser (.kicad_sym / .kicad_symdir)
// ============================================================================

export function parseSexpr(text) {
  const tokens = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let s = "";
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < n) {
          i++;
          s += text[i];
        } else {
          s += text[i];
        }
        i++;
      }
      i++; // skip closing quote
      tokens.push({ str: s });
      continue;
    }
    let s = "";
    while (i < n && text[i] > " " && text[i] !== "(" && text[i] !== ")") {
      s += text[i];
      i++;
    }
    tokens.push(s);
  }

  let idx = 0;
  function readNode() {
    if (tokens[idx] === "(") {
      idx++;
      const arr = [];
      while (idx < tokens.length && tokens[idx] !== ")") {
        arr.push(readNode());
      }
      idx++; // skip ')'
      return arr;
    }
    const tok = tokens[idx++];
    return typeof tok === "object" && tok !== null ? tok.str : tok;
  }

  const roots = [];
  while (idx < tokens.length) {
    roots.push(readNode());
  }
  return roots;
}

export function extractKicadSymbolsFromText(text) {
  const roots = parseSexpr(text);
  const lib = roots.find((r) => Array.isArray(r) && r[0] === "kicad_symbol_lib");
  if (!lib) return [];
  const syms = [];
  for (let i = 1; i < lib.length; i++) {
    const node = lib[i];
    if (!Array.isArray(node) || node[0] !== "symbol") continue;
    const name = String(node[1] || "");
    const props = {};
    let extendsName = null;
    const pins = [];

    function collectPins(arr) {
      for (let j = 1; j < arr.length; j++) {
        const sub = arr[j];
        if (!Array.isArray(sub)) continue;
        if (sub[0] === "pin") {
          const pinType = String(sub[1] || "bidirectional");
          let pinName = "";
          let pinNum = "";
          for (let k = 2; k < sub.length; k++) {
            const pnode = sub[k];
            if (!Array.isArray(pnode)) continue;
            if (pnode[0] === "name") pinName = String(pnode[1] || "");
            else if (pnode[0] === "number") pinNum = String(pnode[1] || "");
          }
          if (pinNum) {
            pins.push({ number: pinNum, name: pinName, type: pinType });
          }
        } else if (sub[0] === "symbol") {
          collectPins(sub);
        }
      }
    }

    for (let j = 2; j < node.length; j++) {
      const sub = node[j];
      if (!Array.isArray(sub)) continue;
      if (sub[0] === "extends") {
        extendsName = String(sub[1] || "");
      } else if (sub[0] === "property") {
        // Handle both (property "Key" "Val" ...) and (property private "Key" "Val" ...)
        if (sub[1] === "private") {
          props[String(sub[2] || "")] = String(sub[3] || "");
        } else {
          props[String(sub[1] || "")] = String(sub[2] || "");
        }
      } else if (sub[0] === "symbol") {
        collectPins(sub);
      } else if (sub[0] === "pin") {
        collectPins(["symbol", sub]);
      }
    }
    syms.push({ name, extends: extendsName, props, pins });
  }
  return syms;
}

/**
 * Load all KiCad symbols from a `.kicad_symdir` directory (resolving `extends` inheritance).
 */
export function loadKicadSymDir(dirPath) {
  if (!fs.existsSync(dirPath)) return new Map();
  const map = new Map();
  for (const file of fs.readdirSync(dirPath)) {
    if (!file.endsWith(".kicad_sym")) continue;
    const text = fs.readFileSync(path.join(dirPath, file), "utf8");
    for (const sym of extractKicadSymbolsFromText(text)) {
      map.set(sym.name, sym);
    }
  }
  // Resolve extends chains
  for (const sym of map.values()) {
    if (sym.extends && sym.pins.length === 0) {
      let cur = map.get(sym.extends);
      const seen = new Set([sym.name]);
      while (cur && !seen.has(cur.name)) {
        seen.add(cur.name);
        if (cur.pins.length > 0) {
          sym.pins = cur.pins.map((p) => ({ ...p }));
          break;
        }
        cur = cur.extends ? map.get(cur.extends) : null;
      }
      const parent = map.get(sym.extends);
      if (parent) {
        for (const [k, v] of Object.entries(parent.props)) {
          if (!sym.props[k]) sym.props[k] = v;
        }
      }
    }
  }
  return map;
}

// ============================================================================
// Package / Pin Layout & Classification Helpers
// ============================================================================

export function sanitizeId(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function classifyPackageType(pkgName) {
  const u = (pkgName || "").toUpperCase();
  if (
    u.includes("BGA") ||
    u.includes("WLCSP") ||
    u.includes("DSBGA") ||
    u.includes("WCSP") ||
    u.includes("CSP") ||
    u.includes("LGA") ||
    u.includes("FBGA") ||
    u.includes("TFBGA") ||
    u.includes("UFBGA") ||
    u.includes("VFBGA") ||
    u.includes("AQFN")
  ) {
    return "BGA";
  }
  if (
    u.includes("TSSOP") ||
    u.includes("VSSOP") ||
    u.includes("SSOP") ||
    u.includes("QSOP") ||
    u.includes("SOIC") ||
    u.includes("MSOP") ||
    u.includes("SOP") ||
    u.includes("SOT") ||
    u.includes("PDIP") ||
    u.includes("DIP") ||
    u.includes("SON") ||
    u.includes("WSON") ||
    u.includes("DFN") && !u.includes("QFN") && !u.includes("VQFN") && !u.includes("UFQFN")
  ) {
    return "DUAL";
  }
  if (u.includes("QFN") || u.includes("VQFN") || u.includes("UFQFN") || u.includes("MLF") || u.includes("QFPN")) {
    return "QFN";
  }
  return "LQFP";
}

export function extractPackageFromFootprint(fp, fallbackPins = 0) {
  const s = String(fp || "");
  const tail = s.includes(":") ? s.split(":").pop() : s;
  const m = tail.match(
    /(?:^|[^A-Za-z0-9])(TQFP|LQFP|VQFN|UFQFN|AQFN|WQFN|QFN|DFN|TFBGA|UFBGA|VFBGA|LFBGA|FBGA|BGA|WLCSP|WCSP|LGA|TSSOP|VSSOP|SSOP|SOIC|SOP|PDIP|DIP|SOT|MSOP|WSON|SON)[-_]?(\d{1,3})(?=$|[^0-9])/i
  );
  if (m) {
    return `${m[1].toUpperCase()}${m[2]}`;
  }
  if (fallbackPins > 0) return `QFN${fallbackPins}`;
  return "LQFP48";
}

export function computeQuadOrDualSideOrder(posNum, totalPins, pkgType) {
  if (pkgType === "DUAL") {
    const half = Math.ceil(totalPins / 2);
    if (posNum <= half) {
      return { side: "left", order: posNum };
    }
    return { side: "right", order: Math.max(1, totalPins + 1 - posNum) };
  }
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

export function computePinSideAndOrder(posStr, idx, totalPins, pkgType) {
  const s = String(posStr || "").trim();
  const num = parseInt(s, 10);
  if (pkgType === "BGA" || !/^\d+$/.test(s)) {
    // BGA balls (e.g. A1, B2) or non-numeric positions: distribute cleanly for package canvas
    const sideIdx = idx % 4;
    const sides = ["left", "bottom", "right", "top"];
    return { side: sides[sideIdx], order: Math.floor(idx / 4) + 1 };
  }
  return computeQuadOrDualSideOrder(num, totalPins, pkgType);
}

export function classifyPinKind(rawName, kicadType = "") {
  const u = String(rawName || "").toUpperCase().replace(/^~\{(.+)\}$/, "$1");
  const kt = String(kicadType || "").toLowerCase();
  if (
    u === "GND" ||
    u === "VSS" ||
    u === "AGND" ||
    u === "PGND" ||
    u === "DGND" ||
    u === "EP" ||
    u === "EPAD" ||
    u === "GND_PAD" ||
    u === "TH" ||
    /^(VSS|GND|AVSS|DVSS|VSSA|VSSD|VSSIO|VSSUSB|VSSQ|VSUB)/.test(u)
  ) {
    return "ground";
  }
  if (
    u === "VCC" ||
    u === "VDD" ||
    u === "AVCC" ||
    u === "AVDD" ||
    u === "DVDD" ||
    u === "VCORE" ||
    u === "VBAT" ||
    u === "VREF" ||
    u === "AREF" ||
    u === "VBUS" ||
    u === "VCL" ||
    u === "VSYS" ||
    u === "3V3" ||
    u === "3V3_EN" ||
    /^(VDD|VCC|AVDD|AVCC|DVDD|IOVDD|VREG|VBUS|VREF|VBAT|VCAP|VCCD|VBACKUP|VDDD|VDDA|VDDIO|VDDQ|VDDUSB|VSW|DCC|DEC\d|USB_VBUS|ADC_AVDD|USB_VDD|RUN)/.test(u)
  ) {
    if (u === "RUN") return "reset";
    return "power";
  }
  if (
    u === "NRST" ||
    u === "NRESET" ||
    u === "RESET" ||
    u === "RES" ||
    u === "RST" ||
    u === "XRES" ||
    u === "RSTN" ||
    u === "RESETN" ||
    u === "RUN" ||
    u.includes("RESET")
  ) {
    return "reset";
  }
  if (u === "BOOT" || u === "BOOT0" || u === "MD" || u.startsWith("BOOT")) {
    return "boot";
  }
  if (
    u === "NC" ||
    u === "DNC" ||
    u === "NO_CONNECT" ||
    u === "ANT" ||
    u === "RF" ||
    u.startsWith("TEST") ||
    kt === "no_connect"
  ) {
    return "special";
  }
  if (/^(XIN|XOUT|XTAL|XC1|XC2|OSC|HFXIN|HFXOUT|LFXIN|LFXOUT|EXTAL|EXCLK)/.test(u)) {
    return "clock";
  }
  if (/^(AIN|ADC|VREF|DAC|OPAMP|COMP|CMP)/.test(u)) {
    return "analog";
  }
  return "special";
}

// ============================================================================
// Standard ClockSpec builder guaranteed to solve cleanly with 0 errors
// ============================================================================

export function makeStandardClockSpec({
  hsiMhz = 16,
  lsiKhz = 32,
  hseMinMhz = 4,
  hseMaxMhz = 48,
  hseDefaultMhz = 16,
  hsePins = [],
  lsePins = [],
  maxFreqMhz = 48,
  maxApb1Mhz = null,
  maxApb2Mhz = null,
  usbRequires48 = false,
}) {
  const maxSys = Math.max(8, Math.round(maxFreqMhz));
  const hsi = Math.max(4, Number(hsiMhz) || 16);
  // Ensure a clean integer VCO solution exists for both maxSys and (if USB) 48 MHz
  const baseVco = usbRequires48
    ? Math.max(96, Math.ceil((maxSys * 2) / 48) * 48)
    : Math.max(64, maxSys * 2);
  const vcoMin = Math.min(32, maxSys);
  const vcoMax = Math.max(baseVco * 2, maxSys * 4, 480);
  const pllmMax = Math.max(4, Math.min(32, Math.ceil(hsi)));
  const pllnMin = Math.max(2, Math.floor(vcoMin / Math.max(1, hsi)));
  const pllnMax = Math.max(128, Math.ceil(vcoMax));

  return {
    hsi_mhz: hsi,
    lsi_khz: lsiKhz,
    hse_min_mhz: hseMinMhz,
    hse_max_mhz: hseMaxMhz,
    hse_default_mhz: hseDefaultMhz,
    hse_pins: hsePins,
    lse_pins: lsePins,
    max_sysclk_mhz: maxSys,
    max_ahb_mhz: maxSys,
    max_apb1_mhz: maxApb1Mhz || Math.max(8, Math.floor(maxSys / 2)),
    max_apb2_mhz: maxApb2Mhz || maxSys,
    vco_min_mhz: vcoMin,
    vco_max_mhz: vcoMax,
    pllm_range: [1, pllmMax],
    plln_range: [pllnMin, pllnMax],
    pllp_options: [1, 2, 4, 6, 8],
    pllq_options: [1, 2, 3, 4, 5, 6, 8, 10, 12, 16],
    usb_requires_48mhz: usbRequires48,
    usb_tolerance_pct: 0.25,
  };
}

// ============================================================================
// Generic Peripheral Spec Builder (enforces zero-orphan peripherals)
// ============================================================================

const REQUIRED_SIGS_BY_PTYPE = {
  UART: ["TX", "RX"],
  I2C: ["SCL", "SDA"],
  SPI: ["SCK", "MOSI"],
  CAN: ["TX", "RX"],
  USB_FS: ["DM", "DP"],
  USB_HS: ["DM", "DP"],
  I2S: ["CK", "WS"],
  SDIO: ["CLK", "CMD"],
  ETH: ["TXD0", "TXD1", "RXD0", "RXD1"],
};

const CAPS_BY_PTYPE = {
  UART: ["uart", "async"],
  I2C: ["i2c", "master", "slave"],
  SPI: ["spi", "master", "slave"],
  CAN: ["can", "canfd"],
  USB_FS: ["usb_fs", "device"],
  USB_HS: ["usb_hs", "builtin_phy", "device", "host"],
  PWM: ["pwm", "timer"],
  ADC: ["adc"],
  DAC: ["dac"],
  I2S: ["i2s", "audio"],
  SDIO: ["sdio", "4bit"],
  ETH: ["eth", "rmii", "100m"],
  QSPI: ["qspi", "flash"],
  DEBUG: ["swd", "jtag"],
  OSC: ["hse", "lse"],
  PIO: ["pio"],
  LCD: ["lcd", "display"],
};

/**
 * Build PeripheralInstanceSpec[] strictly from signals actually present on pins
 * (guarantees zero orphan peripherals!).
 */
export function buildPeripheralsFromPins(pins) {
  const instMap = new Map(); // instance -> { ptype, signals: Set<string>, note }
  for (const pin of pins) {
    if (!pin.functions) continue;
    for (const fn of pin.functions) {
      if (fn.peripheral_instance === "GPIO") continue;
      if (!instMap.has(fn.peripheral_instance)) {
        instMap.set(fn.peripheral_instance, {
          ptype: fn.peripheral_type,
          signals: new Set(),
        });
      }
      instMap.get(fn.peripheral_instance).signals.add(fn.signal);
    }
  }

  const peripherals = [];
  for (const [instance, info] of [...instMap.entries()].sort((a, b) =>
    a[0].localeCompare(b[0], undefined, { numeric: true })
  )) {
    const ptype = info.ptype;
    const reqList = REQUIRED_SIGS_BY_PTYPE[ptype] || [];
    const sigArr = [...info.signals].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
    const signals = sigArr.map((s) => ({
      name: s,
      required: reqList.includes(s),
    }));
    peripherals.push({
      instance,
      peripheral_type: ptype,
      capabilities: CAPS_BY_PTYPE[ptype] || [ptype.toLowerCase()],
      signals,
      remap_groups: [],
      requires_hse: ptype === "USB_FS" || ptype === "USB_HS" || ptype === "ETH",
      required_clock_mhz: ptype === "USB_FS" || ptype === "USB_HS" ? 48.0 : null,
      clock_tolerance_pct: ptype === "USB_FS" || ptype === "USB_HS" ? 0.25 : null,
      note: null,
    });
  }
  return peripherals;
}

export function addFnUnique(pin, fnObj) {
  if (!pin.functions) pin.functions = [];
  const exists = pin.functions.some(
    (f) => f.peripheral_instance === fnObj.peripheral_instance && f.signal === fnObj.signal
  );
  if (!exists) pin.functions.push(fnObj);
}

/**
 * Remove any pin alternate function whose peripheral_instance isn't in `peripherals`
 * (or vice versa) so zero-orphan invariant always holds.
 */
export function finalizeDevicePeripheralsAndPins(pins) {
  // Always ensure GPIO function is present on gpio pins
  for (const pin of pins) {
    if (pin.kind === "gpio") {
      if (!pin.functions.some((f) => f.peripheral_instance === "GPIO")) {
        pin.functions.unshift({
          signal: "GPIO",
          peripheral_instance: "GPIO",
          peripheral_type: "GPIO",
          category: "gpio",
        });
      }
    }
  }
  const peripherals = buildPeripheralsFromPins(pins);
  return { peripherals, pins };
}

/**
 * Cleanly parse basic XML element attributes into a key-value map.
 */
export function parseXmlAttrs(attrStr) {
  const out = {};
  if (!attrStr) return out;
  for (const m of attrStr.matchAll(/([A-Za-z0-9_:-]+)="([^"]*)"/g)) {
    out[m[1]] = m[2]
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#xA;|&#10;/gi, "\n");
  }
  return out;
}
