import fs from "node:fs";
import path from "node:path";
import { MHz, range, osc, out, mux, div, mul, numDiv, numMul, add, base } from "../clock-profiles.mjs";

export const vendor = "TI";

const solved = node => ({ ...node, solve: true });

function graphFor(reference, target) {
  const g = base(reference, target, "auto", "main");
  g.layout = "auto";
  g.scope = "main";
  g.defaults.target_sysclk_mhz = target;
  return g;
}

function frequency(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const MSP430_DIVIDERS = [1, 2, 4, 8];
const MSP430_UCS_DIVIDERS = [1, 2, 4, 8, 16, 32];

const MSP430 = {
  MSP430G2: {
    reference: "TI MSP430F2xx/MSP430G2xx Family User's Guide (SLAU144K) · Basic Clock Module+ (no FLL)",
    defaultFreq: 16,
  },
  MSP430F2: {
    reference: "TI MSP430F2xx/MSP430G2xx Family User's Guide (SLAU144K) · Basic Clock Module+ (no FLL)",
    defaultFreq: 16,
  },
  MSP430AFE2: {
    reference: "TI MSP430F2xx/MSP430G2xx Family User's Guide (SLAU144K) · Basic Clock Module+ (MSP430AFE2xx variation, no FLL)",
    defaultFreq: 16,
  },
  MSP430F1: {
    reference: "TI MSP430x1xx Family User's Guide (SLAU049F) · Basic Clock Module (no FLL; XT2 absent on F11xx/F12xx)",
    defaultFreq: 8,
  },
  MSP430F5: {
    reference: "TI MSP430x5xx and MSP430x6xx Family User's Guide (SLAU208Q) · Unified Clock System (UCS) / FLL",
    defaultFreq: 25,
  },
  MSP430FR5: {
    reference: "TI MSP430FR57xx Family User's Guide (SLAU272D) · Clock System (CS) / DCOFSEL (no FLL)",
    defaultFreq: 16,
  },
  CC430: {
    reference: "TI CC430 Family User's Guide (SLAU259E) · Unified Clock System (UCS) / RF XT2 / FLL",
    defaultFreq: 25,
  },
};

function addLfxt1(g, { id = "LFXT1", label, ranges, pins = "OSC_LSE" }) {
  g.defaults.lfxt1_enabled = false;
  g.defaults.lfxt1_khz = 32.768;
  g.nodes[id] = {
    ...osc(0.032768, label),
    field: "lfxt1_enabled", tune: "lfxt1_khz", unit: 1000, pins, solve: true,
    ranges, max: Math.max(...ranges.map(r => r[1])),
  };
}

function addXt2(g, { minMHz, maxMHz, defaultMHz, label = "XT2 · high-frequency crystal" }) {
  g.defaults.xt2_enabled = false;
  g.defaults.xt2_mhz = defaultMHz;
  g.nodes.XT2 = {
    ...osc(defaultMHz, label),
    field: "xt2_enabled", tune: "xt2_mhz", unit: MHz, pins: "OSC_HSE", solve: true,
    ranges: [[minMHz * MHz, maxMHz * MHz]], max: maxMHz * MHz,
  };
}

function addMsp430Dco(g, maxFreq, maxDcoMHz, label) {
  const n = g.nodes;
  const d = g.defaults;
  n.DCO_BASE = solved(osc(1, "DCO · 1 MHz base"));
  d.dco_khz = Math.round(maxFreq * 1000);
  n.DCO = numMul("DCO_BASE", "dco_khz", label, 100, maxDcoMHz * 1000, {
    scale: 1 / 1000, fit: true, step: 1, max: maxDcoMHz,
  });
  n.DCO.ranges = [[100 * 1000, maxDcoMHz * MHz]];
}

function addMsp430Usb(g) {
  g.nodes.USB_PLL = solved(osc(48, "USB PLL · 48 MHz"));
  g.nodes.PERIPH_USB = solved(out("USB_PLL", "USB FS", 48));
  g.usb = "PERIPH_USB";
}

function msp430F1Graph(maxFreq, reference) {
  const g = graphFor(reference, maxFreq);
  const n = g.nodes;
  const d = g.defaults;
  addLfxt1(g, {
    label: "LFXT1 · 32.768 kHz / 450 kHz–8 MHz",
    ranges: [[32768, 32768], [450 * 1000, 8 * MHz]],
  });
  addMsp430Dco(g, maxFreq, 10,
    "DCO · 8 RSEL ranges × 8 DCOx taps (≈10%/tap) · MODx 0–31/32 · 0.1–10 MHz (MCLK ≤8 MHz)");

  d.aclk_div = 1;
  n.ACLK_DIV = div("LFXT1", MSP430_DIVIDERS, "aclk_div", "ACLK divider · /1–/8", maxFreq);
  n.ACLK = solved(out("ACLK_DIV", "ACLK", maxFreq));

  d.smclk_source = "DCO";
  n.SMCLK_MUX = mux(["DCO", "LFXT1"], "smclk_source", "SMCLK source", "DCO");
  d.smclk_div = 1;
  n.SMCLK_DIV = div("SMCLK_MUX", MSP430_DIVIDERS, "smclk_div", "SMCLK divider · /1–/8", maxFreq);
  n.SMCLK = solved(out("SMCLK_DIV", "SMCLK", maxFreq));

  d.mclk_source = "DCO";
  n.MCLK_MUX = mux(["DCO", "LFXT1"], "mclk_source", "MCLK source", "DCO");
  d.mclk_div = 1;
  n.MCLK_DIV = div("MCLK_MUX", MSP430_DIVIDERS, "mclk_div", "MCLK divider · /1–/8", maxFreq);
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));

  g.system = "MCLK";
  return g;
}

function msp430BcmPlusGraph(part, maxFreq, reference, series) {
  const g = graphFor(reference, maxFreq);
  const n = g.nodes;
  const d = g.defaults;
  const isAfe = series === "MSP430AFE2";
  const isG22x0 = /^MSP430G22(?:10|30)/i.test(part);
  const isF21x1 = /^MSP430F21\d1/i.test(part);
  const lowFreqOnly = /^MSP430F20/i.test(part) || /^MSP430G2\d{2}[123]/i.test(part) || isG22x0;
  const hasLfxt1 = !isAfe && !isG22x0;
  const hasVlo = !isF21x1;
  const hasXt2 = isAfe || (series === "MSP430F2" && /^MSP430F2618(?:-|$)/i.test(part));

  if (hasVlo) n.VLO = solved(osc(0.012, "VLO · 12 kHz typical"));
  if (hasLfxt1) {
    addLfxt1(g, {
      label: lowFreqOnly ? "LFXT1 · 32.768 kHz (LF-only)" : "LFXT1 · 32.768 kHz / 400 kHz–16 MHz",
      ranges: lowFreqOnly
        ? [[32768, 32768]]
        : [[32768, 32768], [400 * 1000, maxFreq * MHz]],
    });
  }
  if (hasXt2) {
    addXt2(g, { minMHz: 0.4, maxMHz: 16, defaultMHz: Math.min(8, maxFreq), label: "XT2 · 0.4–16 MHz crystal" });
  }
  addMsp430Dco(g, maxFreq, 20,
    "DCO · 16 RSEL ranges × 8 DCOx taps (≈10%/tap) · MODx 0–31/32 · 0.1–20 MHz (MCLK ≤16 MHz)");

  const aclkInputs = [...(hasLfxt1 ? ["LFXT1"] : []), ...(hasVlo ? ["VLO"] : [])];
  const aclkDefault = hasVlo ? "VLO" : "LFXT1";
  d.aclk_div = 1;
  if (aclkInputs.length > 1) {
    d.aclk_source = aclkDefault;
    n.ACLK_MUX = mux(aclkInputs, "aclk_source", "ACLK source", aclkDefault);
    n.ACLK_DIV = div("ACLK_MUX", MSP430_DIVIDERS, "aclk_div", "ACLK divider · /1–/8", maxFreq);
  } else {
    n.ACLK_DIV = div(aclkInputs[0], MSP430_DIVIDERS, "aclk_div", "ACLK divider · /1–/8", maxFreq);
  }
  n.ACLK = solved(out("ACLK_DIV", "ACLK", maxFreq));

  const coreInputs = ["DCO", ...(hasXt2 ? ["XT2"] : []), ...(hasLfxt1 ? ["LFXT1"] : []), ...(hasVlo ? ["VLO"] : [])];
  d.smclk_source = "DCO";
  n.SMCLK_MUX = mux(coreInputs, "smclk_source", "SMCLK source", "DCO");
  d.smclk_div = 1;
  n.SMCLK_DIV = div("SMCLK_MUX", MSP430_DIVIDERS, "smclk_div", "SMCLK divider · /1–/8", maxFreq);
  n.SMCLK = solved(out("SMCLK_DIV", "SMCLK", maxFreq));

  d.mclk_source = "DCO";
  n.MCLK_MUX = mux(coreInputs, "mclk_source", "MCLK source", "DCO");
  d.mclk_div = 1;
  n.MCLK_DIV = div("MCLK_MUX", MSP430_DIVIDERS, "mclk_div", "MCLK divider · /1–/8", maxFreq);
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));

  g.system = "MCLK";
  return g;
}

function msp430Fr5Graph(maxFreq, reference) {
  const g = graphFor(reference, maxFreq);
  const n = g.nodes;
  const d = g.defaults;
  n.VLO = solved(osc(0.01, "VLO · 10 kHz typical"));
  addLfxt1(g, {
    id: "XT1",
    label: "XT1 · 32.768 kHz (LF mode; HF mode is device-specific)",
    ranges: [[32768, 32768]],
  });

  const options = [
    { key: "5.33", mhz: 5.33, id: "DCO_5P33" },
    { key: "6.67", mhz: 6.67, id: "DCO_6P67" },
    { key: "8", mhz: 8, id: "DCO_8" },
    { key: "16", mhz: 16, id: "DCO_16" },
  ].filter(option => option.mhz <= maxFreq + 0.01);
  for (const option of options) {
    n[option.id] = solved(osc(option.mhz, `DCOFSEL · ${option.key} MHz`));
  }
  const defaultOption = options.find(option => Math.abs(option.mhz - maxFreq) < 0.01) || options[options.length - 1];
  d.dco_freq = defaultOption.key;
  n.DCO_MUX = {
    ...mux(options.map(option => option.id), "dco_freq", "DCOFSEL · 5.33 / 6.67 / 8 / 16 MHz (DCORSEL 0/1)", defaultOption.key),
    keys: options.map(option => option.key), fallback: defaultOption.key,
  };
  n.DCO = solved(out("DCO_MUX", "DCOCLK", maxFreq));

  const inputs = ["XT1", "VLO", "DCO"];
  d.aclk_source = "VLO";
  n.ACLK_MUX = mux(inputs, "aclk_source", "ACLK source", "VLO");
  d.aclk_div = 1;
  n.ACLK_DIV = div("ACLK_MUX", MSP430_UCS_DIVIDERS, "aclk_div", "ACLK divider · /1–/32", maxFreq);
  n.ACLK = solved(out("ACLK_DIV", "ACLK", maxFreq));

  d.smclk_source = "DCO";
  n.SMCLK_MUX = mux(inputs, "smclk_source", "SMCLK source", "DCO");
  d.smclk_div = 1;
  n.SMCLK_DIV = div("SMCLK_MUX", MSP430_UCS_DIVIDERS, "smclk_div", "SMCLK divider · /1–/32", maxFreq);
  n.SMCLK = solved(out("SMCLK_DIV", "SMCLK", maxFreq));

  d.mclk_source = "DCO";
  n.MCLK_MUX = mux(inputs, "mclk_source", "MCLK source", "DCO");
  d.mclk_div = 1;
  n.MCLK_DIV = div("MCLK_MUX", MSP430_UCS_DIVIDERS, "mclk_div", "MCLK divider · /1–/32", maxFreq);
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));

  g.system = "MCLK";
  return g;
}

function msp430UcsGraph(series, maxFreq, reference) {
  const isCc430 = series === "CC430";
  const refoHz = 32768;
  const multiplier = Math.max(2, Math.min(1024, Math.floor((maxFreq * MHz) / refoHz)));
  const defaultTarget = (multiplier * refoHz) / MHz;
  const g = graphFor(reference, defaultTarget);
  const n = g.nodes;
  const d = g.defaults;

  n.VLO = solved(osc(0.01, "VLO · 10 kHz typical"));
  n.REFO = solved(osc(0.032768, "REFO · 32.768 kHz"));
  addLfxt1(g, {
    id: "XT1",
    label: "XT1 · 32.768 kHz (LF mode; HF availability is device-specific)",
    ranges: [[32768, 32768]],
  });

  let xt2Id = "XT2";
  if (isCc430) {
    xt2Id = "RF_XT2";
    d.xt2_enabled = false;
    n.RF_XT2 = {
      ...osc(26, "RF XT2 · 26 MHz (RF_XIN/RF_XOUT)"),
      field: "xt2_enabled", solve: true, ranges: [[26 * MHz, 26 * MHz]], max: 26 * MHz,
    };
  } else {
    addXt2(g, { minMHz: 4, maxMHz: 32, defaultMHz: Math.min(8, maxFreq), label: "XT2 · 4–32 MHz crystal" });
  }

  d.fll_ref_source = "REFO";
  n.FLL_REF_MUX = mux(["XT1", "REFO", xt2Id], "fll_ref_source", "FLLREFCLK source · XT1 / REFO / XT2", "REFO");
  d.fll_ref_div = 1;
  n.FLL_REF_DIV = div("FLL_REF_MUX", [1, 2, 4, 8, 12, 16], "fll_ref_div", "FLLREFDIV · /1, /2, /4, /8, /12, /16", 32);
  d.fll_multiplier = multiplier;
  n.FLL_MUL = numMul("FLL_REF_DIV", "fll_multiplier", "FLL ×(N+1) · FLLN 0→1, step 1 (2–1024)", 2, 1024, {
    fit: true, step: 1, max: maxFreq,
  });
  n.DCOCLKDIV = solved(out("FLL_MUL", "DCOCLKDIV", maxFreq));
  d.fll_d = 1;
  n.DCOCLK = mul("FLL_MUL", [1, 2, 4, 8, 16, 32], "fll_d",
    "FLLD · DCOCLK = D × DCOCLKDIV · DCO 32 taps ≈8%/tap", maxFreq);

  const inputs = ["XT1", "VLO", "REFO", "DCOCLK", "DCOCLKDIV", xt2Id];
  d.aclk_source = "VLO";
  n.ACLK_MUX = mux(inputs, "aclk_source", "ACLK source", "VLO");
  d.aclk_div = 1;
  n.ACLK_DIV = div("ACLK_MUX", MSP430_UCS_DIVIDERS, "aclk_div", "ACLK divider · /1–/32", maxFreq);
  n.ACLK = solved(out("ACLK_DIV", "ACLK", maxFreq));

  d.smclk_source = "DCOCLKDIV";
  n.SMCLK_MUX = mux(inputs, "smclk_source", "SMCLK source", "DCOCLKDIV");
  d.smclk_div = 1;
  n.SMCLK_DIV = div("SMCLK_MUX", MSP430_UCS_DIVIDERS, "smclk_div", "SMCLK divider · /1–/32", maxFreq);
  n.SMCLK = solved(out("SMCLK_DIV", "SMCLK", maxFreq));

  d.mclk_source = "DCOCLKDIV";
  n.MCLK_MUX = mux(inputs, "mclk_source", "MCLK source", "DCOCLKDIV");
  d.mclk_div = 1;
  n.MCLK_DIV = div("MCLK_MUX", MSP430_UCS_DIVIDERS, "mclk_div", "MCLK divider · /1–/32", maxFreq);
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));

  g.system = "MCLK";
  return g;
}

function msp430Graph(row, ctx, alternateSeries) {
  const part = String(ctx.part || row.part_number || row.internal_mcu || "").toUpperCase();
  const rawSeries = String(alternateSeries || ctx.series || row.series || "").toUpperCase();
  const series = MSP430[rawSeries] ? rawSeries : "MSP430F2";
  const cfg = MSP430[series];
  const maxFreq = frequency(ctx.maxFreq ?? row.max_freq_mhz, cfg.defaultFreq);
  let g;
  if (series === "MSP430F1") g = msp430F1Graph(maxFreq, cfg.reference);
  else if (series === "MSP430FR5") g = msp430Fr5Graph(maxFreq, cfg.reference);
  else if (series === "MSP430F5" || series === "CC430") g = msp430UcsGraph(series, maxFreq, cfg.reference);
  else g = msp430BcmPlusGraph(part, maxFreq, cfg.reference, series);
  if (ctx.usb || ctx.usbHs) addMsp430Usb(g);
  return g;
}

const MSPM0_SERIES = {
  MSPM0C: { version: "c110x", manual: "https://www.ti.com/lit/pdf/slau893", defaultFreq: 24 },
  MSPS003: { version: "c110x", manual: "https://www.ti.com/lit/pdf/slau893", defaultFreq: 24 },
  MSPM0H: { version: "h321x", manual: "https://www.ti.com/lit/pdf/slau923", defaultFreq: 32 },
  MSPM0L: { version: "l122x_l222x", manual: "https://www.ti.com/lit/pdf/slau847", defaultFreq: 32 },
  MSPM0G: { version: "g350x_g310x_g150x_g110x", manual: "https://www.ti.com/lit/pdf/slau846", defaultFreq: 80 },
};

function mspm0DefaultVersion(part, series) {
  const p = String(part || "").toUpperCase();
  if (series === "MSPM0C" || series === "MSPS003") return /^MSPM0C110[56]/.test(p) ? "c1105_c1106" : "c110x";
  if (series === "MSPM0H") return "h321x";
  if (series === "MSPM0L") return /^MSPM0L(?:110|130|134)/.test(p) ? "l110x_l130x_l134x" : "l122x_l222x";
  if (series === "MSPM0G") {
    if (/^MSPM0G5187/.test(p)) return "g518x";
    return /^MSPM0G(?:151|351)/.test(p) ? "g351x_g151x" : "g350x_g310x_g150x_g110x";
  }
  return MSPM0_SERIES[series]?.version || "g350x_g310x_g150x_g110x";
}

function mspm0FallbackSignals(version) {
  const v = String(version || "").toLowerCase();
  if (v.includes("l110") || v.includes("l130") || v.includes("l134")) return new Set();
  if (v.includes("c1105") || v.includes("c1106")) {
    return new Set(["CLK_OUT", "HFCLKIN", "HFXIN", "HFXOUT", "LFCLKIN", "LFXIN", "LFXOUT", "ROSC"]);
  }
  if (v.includes("c110")) return new Set(["CLK_OUT", "HFCLKIN", "LFCLKIN", "ROSC"]);
  return new Set(["CLK_OUT", "HFCLKIN", "HFXIN", "LFCLKIN", "LFXIN", "ROSC"]);
}

const mspm0Dirs = new Map();
const mspm0Json = new Map();

function mspm0Meta(ctx, part, series) {
  const fallbackVersion = mspm0DefaultVersion(part, series);
  const fallbackManual = MSPM0_SERIES[series]?.manual || "https://www.ti.com/lit/pdf/slau846";
  const cache = ctx.cache || (ctx.root ? path.join(ctx.root, ".cache", "upstream") : "");
  let json = null, base = null;

  if (cache) {
    const dir = path.join(cache, "mspm0-data-generated", "data");
    let bases = mspm0Dirs.get(dir);
    if (!bases) {
      try {
        bases = fs.readdirSync(dir)
          .filter(name => name.endsWith(".json"))
          .map(name => name.slice(0, -5))
          .sort((a, b) => b.length - a.length);
      } catch {
        bases = [];
      }
      mspm0Dirs.set(dir, bases);
    }
    const lower = String(part || "").toLowerCase();
    base = bases.find(name => lower.startsWith(name)) || null;
    if (base) {
      const file = path.join(dir, `${base}.json`);
      if (!mspm0Json.has(file)) {
        try {
          mspm0Json.set(file, JSON.parse(fs.readFileSync(file, "utf8")));
        } catch {
          mspm0Json.set(file, null);
        }
      }
      json = mspm0Json.get(file);
    }
  }

  const sysctl = json?.peripherals?.SYSCTL;
  let version = String(sysctl?.version || fallbackVersion);
  // The local mspm0-data snapshot still labels C1105/C1106 and G5187 with
  // neighboring SYSCTL variants; the official TI SDK headers have dedicated
  // register sets for these parts.
  if (/^MSPM0C110[56]/.test(part)) version = "c1105_c1106";
  if (/^MSPM0G5187/.test(part)) version = "g518x";
  const manual = json?.reference_manual_url || fallbackManual;
  let signals = new Set();
  if (Array.isArray(sysctl?.pins)) {
    for (const pin of sysctl.pins) {
      if (pin?.signal) signals.add(String(pin.signal).toUpperCase());
    }
  }
  if (!signals.size) signals = mspm0FallbackSignals(version);
  return { version, manual, signals, base };
}

function mspm0Capabilities(version, series, maxFreq, signals) {
  const v = String(version || "").toLowerCase();
  const has = signal => signals.has(signal);
  const isC1105 = v.includes("c1105") || v.includes("c1106");
  const isC = v.includes("c110") && !isC1105;
  const isL110 = v.includes("l110") || v.includes("l130") || v.includes("l134");
  const isLP = v.includes("l122") || v.includes("l222") || v.includes("h321");
  const isG = v.includes("g350") || v.includes("g310") || v.includes("g150") || v.includes("g110") ||
    v.includes("g351") || v.includes("g151") || v.includes("g518");
  const is5187 = v.includes("g518");

  if (isC1105) {
    const hasHfxt = has("HFXIN");
    const hasHfclkIn = has("HFCLKIN");
    const hasHfclk = hasHfxt || hasHfclkIn;
    return {
      hasHfxt, hasLfxt: has("LFXIN"), hasLfclkIn: has("LFCLKIN"),
      hasHfclkIn, hasHfclk, hasHsclk: hasHfclk,
      hasPll: false, hasUsbFll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, mfpclkFromHfclk: true, hasMfclk: true,
      hfxtMax: 48, hfclkMax: 48,
    };
  }

  if (isC || series === "MSPM0C" || series === "MSPS003") {
    const hasHfclkIn = has("HFCLKIN");
    return {
      hasHfxt: false, hasLfxt: false, hasLfclkIn: has("LFCLKIN"),
      hasHfclkIn, hasHfclk: hasHfclkIn, hasHsclk: hasHfclkIn,
      hasPll: false, hasUsbFll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, mfpclkFromHfclk: false, hasMfclk: true,
      hfxtMax: 0, hfclkMax: maxFreq,
    };
  }

  if (isL110) {
    return {
      hasHfxt: false, hasLfxt: false, hasLfclkIn: false,
      hasHfclkIn: false, hasHfclk: false, hasHsclk: false,
      hasPll: false, hasUsbFll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, mfpclkFromHfclk: false, hasMfclk: true,
      hfxtMax: 0, hfclkMax: maxFreq,
    };
  }

  if (isLP || series === "MSPM0H" || series === "MSPM0L") {
    const hasHfxt = has("HFXIN");
    const hasHfclkIn = has("HFCLKIN");
    const hasHfclk = hasHfxt || hasHfclkIn;
    return {
      hasHfxt, hasLfxt: has("LFXIN"), hasLfclkIn: has("LFCLKIN"),
      hasHfclkIn, hasHfclk, hasHsclk: hasHfclk,
      hasPll: false, hasUsbFll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, mfpclkFromHfclk: true, hasMfclk: true,
      hfxtMax: Math.min(maxFreq, 32), hfclkMax: maxFreq,
    };
  }

  const hasHfxt = has("HFXIN");
  const hasHfclkIn = has("HFCLKIN");
  const hasHfclk = hasHfxt || hasHfclkIn;
  const is351 = v.includes("g351") || v.includes("g151") || is5187;
  return {
    hasHfxt, hasLfxt: has("LFXIN"), hasLfclkIn: has("LFCLKIN"),
    hasHfclkIn, hasHfclk, hasHsclk: hasHfclk,
    hasPll: true, hasUsbFll: is5187, hasUdiv: true, udivValues: is351 ? [1, 2] : [1, 2, 3],
    hasMfpclk: true, mfpclkFromHfclk: true, hasMfclk: true,
    hfxtMax: Math.min(maxFreq, 48), hfclkMax: Math.min(maxFreq, 48),
  };
}

function mspm0Graph(row, ctx, alternateSeries) {
  const part = String(ctx.part || row.part_number || row.internal_mcu || "").toUpperCase();
  const rawSeries = String(alternateSeries || ctx.series || row.series || "").toUpperCase();
  const series = MSPM0_SERIES[rawSeries] ? rawSeries : "MSPM0G";
  const fallbackFreq = MSPM0_SERIES[series]?.defaultFreq || 32;
  const maxFreq = frequency(ctx.maxFreq ?? row.max_freq_mhz, fallbackFreq);
  const meta = mspm0Meta(ctx, part, series);
  const caps = mspm0Capabilities(meta.version, series, maxFreq, meta.signals);
  const reference = `${meta.manual} · SYSCTL ${meta.version} · Clock module (CKM) / SYSPLL`;
  const g = graphFor(reference, maxFreq);
  const n = g.nodes, d = g.defaults;

  d.sysosc_freq = maxFreq >= 32 ? "SYSOSC" : maxFreq >= 24 ? "SYSOSC_24M" : maxFreq >= 16 ? "SYSOSC_16M" : "SYSOSC_4M";
  n.SYSOSC = solved(osc(32, "SYSOSC · 32 MHz"));
  n.SYSOSC_4M = solved(osc(4, "SYSOSC · 4 MHz"));
  n.SYSOSC_16M = solved(osc(16, "SYSOSC user · 16 MHz"));
  n.SYSOSC_24M = solved(osc(24, "SYSOSC user · 24 MHz"));
  n.SYSOSC_SEL = mux(["SYSOSC", "SYSOSC_4M", "SYSOSC_16M", "SYSOSC_24M"], "sysosc_freq", "SYSOSC frequency", "SYSOSC");

  n.LFOSC = solved(osc(0.032, "LFOSC · 32 kHz"));
  if (caps.hasLfclkIn) {
    d.lfclk_in_enabled = false;
    d.lfclk_in_khz = 32.768;
    n.LFCLK_IN = {
      ...osc(0.032768, "LFCLK_IN · external low-frequency input"),
      field: "lfclk_in_enabled", tune: "lfclk_in_khz", unit: 1000, solve: true,
      max: 0.05 * MHz, ranges: [[1000, 50000]],
    };
  }
  if (caps.hasLfxt) {
    d.lfxt_enabled = false;
    d.lfxt_khz = 32.768;
    n.LFXT = {
      ...osc(0.032768, "LFXT · 32.768 kHz"),
      field: "lfxt_enabled", tune: "lfxt_khz", unit: 1000, pins: "OSC_LSE", solve: true,
      max: 0.05 * MHz, ranges: [[1000, 50000]],
    };
  }
  const lfInputs = ["LFOSC", ...(caps.hasLfxt ? ["LFXT"] : []), ...(caps.hasLfclkIn ? ["LFCLK_IN"] : [])];
  if (lfInputs.length === 1) {
    n.LFCLK = solved(out("LFOSC", "LFCLK", 0.05));
  } else {
    d.lfclk_source = "LFOSC";
    n.LFCLK_MUX = mux(lfInputs, "lfclk_source", "LFCLK source", "LFOSC");
    n.LFCLK = solved(out("LFCLK_MUX", "LFCLK", 0.05));
  }

  if (caps.hasHfclk) {
    if (caps.hasHfxt) {
      d.hfxt_enabled = false;
      d.hfxt_mhz = 8;
      n.HFXT = {
        ...osc(8, "HFXT · high-frequency crystal"),
        field: "hfxt_enabled", tune: "hfxt_mhz", unit: MHz, pins: "OSC_HSE", solve: true,
        max: caps.hfxtMax * MHz, ranges: [[4 * MHz, caps.hfxtMax * MHz]],
      };
    }
    if (caps.hasHfclkIn) {
      d.hfclk_in_enabled = false;
      d.hfclk_in_mhz = 8;
      n.HFCLK_IN = {
        ...osc(8, "HFCLK_IN · external high-frequency input"),
        field: "hfclk_in_enabled", tune: "hfclk_in_mhz", unit: MHz, solve: true,
        max: caps.hfclkMax * MHz, ranges: [[1 * MHz, caps.hfclkMax * MHz]],
      };
    }
    const hfInputs = [...(caps.hasHfxt ? ["HFXT"] : []), ...(caps.hasHfclkIn ? ["HFCLK_IN"] : [])];
    if (hfInputs.length === 1) {
      n.HFCLK = solved(out(hfInputs[0], "HFCLK", caps.hfclkMax));
    } else {
      d.hfclk_source = hfInputs[0];
      n.HFCLK_MUX = mux(hfInputs, "hfclk_source", "HFCLK source", hfInputs[0]);
      n.HFCLK = solved(out("HFCLK_MUX", "HFCLK", caps.hfclkMax));
    }
  }

  if (caps.hasPll) {
    d.syspll_ref_source = "SYSOSC";
    n.SYSPLL_REF_MUX = {
      ...mux(["SYSOSC_SEL", "HFCLK"], "syspll_ref_source", "SYSPLL reference", "SYSOSC"),
      keys: ["SYSOSC", "HFCLK"], fallback: "SYSOSC",
    };
    d.syspll_pdiv = 2;
    n.SYSPLL_PDIV = div("SYSPLL_REF_MUX", [1, 2, 4, 8], "syspll_pdiv", "SYSPLL P divider", 48);
    d.syspll_qdiv = 9;
    n.SYSPLL_VCO = {
      ...numMul("SYSPLL_PDIV", "syspll_qdiv", "SYSPLL VCO ×Q", 1, 126, {
        scale: 1, offset: 1, fit: true, step: 1, max: 160,
      }),
      ranges: [[80 * MHz, 160 * MHz]],
    };
    d.syspll_rdiv0 = 0;
    n.SYSPLL_CLK0_DIV = numDiv("SYSPLL_VCO", "syspll_rdiv0", "SYSPLL CLK0 ÷R", 0, 15, {
      scale: 2, offset: 2, fit: true, step: 1, max: maxFreq,
    });
    n.SYSPLL_CLK0 = solved(out("SYSPLL_CLK0_DIV", "SYSPLLCLK0", maxFreq));
    d.syspll_rdiv1 = 0;
    n.SYSPLL_CLK1_DIV = numDiv("SYSPLL_VCO", "syspll_rdiv1", "SYSPLL CLK1 ÷R", 0, 15, {
      scale: 2, offset: 2, fit: true, step: 1, max: maxFreq,
    });
    n.SYSPLL_CLK1 = solved(out("SYSPLL_CLK1_DIV", "SYSPLLCLK1", maxFreq));
    n.SYSPLL_VCO2X = solved(add(["SYSPLL_VCO", "SYSPLL_VCO"], "SYSPLL 2×VCO"));
    d.syspll_rdiv2x = 3;
    n.SYSPLL_CLK2X_DIV = numDiv("SYSPLL_VCO2X", "syspll_rdiv2x", "SYSPLL CLK2X ÷R", 0, 15, {
      scale: 1, offset: 1, fit: true, step: 1, max: maxFreq,
    });
    n.SYSPLL_CLK2X = solved(out("SYSPLL_CLK2X_DIV", "SYSPLLCLK2X", maxFreq));
    d.syspll_mclk2xvco = "SYSPLLCLK0";
    n.SYSPLL_OUT_MUX = {
      ...mux(["SYSPLL_CLK0", "SYSPLL_CLK2X"], "syspll_mclk2xvco", "SYSPLL output", "SYSPLLCLK0"),
      keys: ["SYSPLLCLK0", "SYSPLLCLK2X"], fallback: "SYSPLLCLK0",
    };
    n.SYSPLL = solved(out("SYSPLL_OUT_MUX", "SYSPLL", maxFreq));
  }

  if (caps.hasUsbFll) {
    n.USBFLL = solved(osc(48, "USBFLL · 48 MHz USB clock (SOF/LFXT reference)"));
  }

  if (caps.hasPll) {
    const hsInputs = ["SYSPLL", ...(caps.hasHfclk ? ["HFCLK"] : []), ...(caps.hasUsbFll ? ["USBFLL"] : [])];
    if (hsInputs.length === 1) {
      n.HSCLK = solved(out("SYSPLL", "HSCLK", maxFreq));
    } else {
      d.hsclk_source = "SYSPLL";
      n.HSCLK_MUX = {
        ...mux(hsInputs, "hsclk_source", "HSCLK source", "SYSPLL"),
        keys: hsInputs, fallback: "SYSPLL",
      };
      n.HSCLK = solved(out("HSCLK_MUX", "HSCLK", maxFreq));
    }
  } else if (caps.hasHsclk && caps.hasHfclk) {
    n.HSCLK = solved(out("HFCLK", "HSCLK", maxFreq));
  }

  if (caps.hasMfclk) {
    d.mfclk_enabled = true;
    n.MFCLK_4M = solved(osc(4, "MFCLK · 4 MHz from SYSOSC"));
    n.MFCLK = {
      kind: "gate", inputs: ["MFCLK_4M"], field: "mfclk_enabled",
      label: "MFCLK · 4 MHz (MDIV=/1; non-SYSOSC MCLK >=32 MHz)", max: 4 * MHz, solve: true,
    };
  }

  if (caps.hasMfpclk) {
    if (caps.mfpclkFromHfclk && caps.hasHfclk) {
      const mfpMax = caps.hfclkMax;
      n.MFPCLK_SYSOSC = solved(osc(4, "MFPCLK · 4 MHz from SYSOSC"));
      d.hfclk4mfpclk_div = 1;
      n.HFCLK_TO_MFPCLK = div("HFCLK", range(1, 16), "hfclk4mfpclk_div", "HFCLK → MFPCLK ÷1–/16", mfpMax);
      d.mfpclk_source = "SYSOSC";
      n.MFPCLK_MUX = {
        ...mux(["MFPCLK_SYSOSC", "HFCLK_TO_MFPCLK"], "mfpclk_source", "MFPCLK source", "SYSOSC"),
        keys: ["SYSOSC", "HFCLK"], fallback: "SYSOSC",
      };
      n.MFPCLK = solved(out("MFPCLK_MUX", "MFPCLK", mfpMax));
    } else {
      d.mfpclk_enabled = true;
      n.MFPCLK_4M = solved(osc(4, "MFPCLK · 4 MHz fixed"));
      n.MFPCLK = {
        kind: "gate", inputs: ["MFPCLK_4M"], field: "mfpclk_enabled",
        label: "MFPCLK · 4 MHz fixed", max: 4 * MHz, solve: true,
      };
    }
  }

  const mclkInputs = ["SYSOSC_SEL", ...(caps.hasHsclk ? ["HSCLK"] : []), "LFCLK"];
  const mclkKeys = ["SYSOSC", ...(caps.hasHsclk ? ["HSCLK"] : []), "LFCLK"];
  d.mclk_source = caps.hasPll && maxFreq > 32 ? "HSCLK" : "SYSOSC";
  n.MCLK_MUX = {
    ...mux(mclkInputs, "mclk_source", "MCLK source", "SYSOSC"),
    keys: mclkKeys, fallback: "SYSOSC",
  };
  d.mclk_div = 1;
  n.MCLK_DIV = div("MCLK_MUX", range(1, 16), "mclk_div", "MCLK divider", maxFreq);
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));
  n.CPUCLK = solved(out("MCLK", "CPUCLK", maxFreq));

  if (caps.hasUdiv) {
    const ulpMax = Math.min(maxFreq, 40);
    d.udiv = 2;
    n.ULPCLK_DIV = div("MCLK", caps.udivValues, "udiv", "ULPCLK divider", ulpMax);
    n.ULPCLK = solved(out("ULPCLK_DIV", "ULPCLK", ulpMax));
  } else {
    n.ULPCLK = solved(out("MCLK", "ULPCLK", maxFreq));
  }

  if (ctx.usb || ctx.usbHs) {
    if (caps.hasUsbFll) {
      n.PERIPH_USB = solved(out("USBFLL", "USB FS", 48));
    } else {
      n.USB_PLL = solved(osc(48, "USB FLL · 48 MHz"));
      n.PERIPH_USB = solved(out("USB_PLL", "USB FS", 48));
    }
    g.usb = "PERIPH_USB";
  }

  g.system = "MCLK";
  return g;
}

function tiSeries(part, rawSeries) {
  const s = String(rawSeries || "").toUpperCase();
  if (MSP430[s] || MSPM0_SERIES[s]) return s;
  const p = String(part || "").toUpperCase();
  if (p.startsWith("CC430")) return "CC430";
  if (p.startsWith("MSP430AFE")) return "MSP430AFE2";
  if (p.startsWith("MSP430F1")) return "MSP430F1";
  if (p.startsWith("MSP430F2")) return "MSP430F2";
  if (p.startsWith("MSP430F5")) return "MSP430F5";
  if (p.startsWith("MSP430FR5")) return "MSP430FR5";
  if (p.startsWith("MSP430G2")) return "MSP430G2";
  if (p.startsWith("MSPM0C")) return "MSPM0C";
  if (p.startsWith("MSPM0H")) return "MSPM0H";
  if (p.startsWith("MSPM0L")) return "MSPM0L";
  if (p.startsWith("MSPM0G")) return "MSPM0G";
  if (p.startsWith("MSPS003")) return "MSPS003";
  return p.startsWith("MSP430") ? "MSP430F2" : "MSPM0G";
}

export function resolve(row, ctx = {}) {
  const part = String(ctx.part || row?.part_number || row?.internal_mcu || "").toUpperCase();
  const series = tiSeries(part, ctx.series || row?.series);
  if (MSP430[series]) return msp430Graph(row || {}, ctx, series);
  return mspm0Graph(row || {}, ctx, series);
}