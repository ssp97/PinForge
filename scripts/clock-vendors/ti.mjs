import fs from "node:fs";
import path from "node:path";
import { MHz, range, osc, out, mux, div, numDiv, numMul, add, base } from "../clock-profiles.mjs";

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

const MSP430 = {
  MSP430G2: {
    reference: "TI MSP430x2xx Family User's Guide (SLAU144) · Basic Clock Module+ / FLL+",
    hasFll: true, hasRefo: false, dividers: [1, 2, 4, 8], fllRefDividers: [1, 2, 4, 8],
    defaultFreq: 16, hasXt2Pins: false,
  },
  MSP430F2: {
    reference: "TI MSP430x2xx Family User's Guide (SLAU144) · Basic Clock Module+ / FLL+",
    hasFll: true, hasRefo: false, dividers: [1, 2, 4, 8], fllRefDividers: [1, 2, 4, 8],
    defaultFreq: 16, hasXt2Pins: part => /^MSP430F2618(?:-|$)/i.test(part),
  },
  MSP430AFE2: {
    reference: "TI MSP430AFE2xx Family User's Guide · Basic Clock Module / FLL",
    hasFll: true, hasRefo: false, dividers: [1, 2, 4, 8], fllRefDividers: [1, 2, 4, 8],
    defaultFreq: 16, hasXt2Pins: true,
  },
  MSP430F1: {
    reference: "TI MSP430x1xx Family User's Guide (SLAU049) · Basic Clock Module",
    hasFll: false, hasRefo: false, dividers: [1, 2, 4, 8], fllRefDividers: null,
    defaultFreq: 8, hasXt2Pins: false,
  },
  MSP430F5: {
    reference: "TI MSP430x5xx and MSP430x6xx Family User's Guide (SLAU208) · UCS / FLL",
    hasFll: true, hasRefo: true, dividers: [1, 2, 4, 8, 16, 32, 64, 128], fllRefDividers: [1, 2, 4, 8, 12, 16],
    defaultFreq: 25, hasXt2Pins: true,
  },
  MSP430FR5: {
    reference: "TI MSP430FR57xx Family User's Guide (SLAU272) · Clock System / FLL",
    hasFll: true, hasRefo: true, dividers: [1, 2, 4, 8, 16, 32, 64, 128], fllRefDividers: [1, 2, 4, 8, 12, 16],
    defaultFreq: 16, hasXt2Pins: false,
  },
  CC430: {
    reference: "TI CC430 Family User's Guide · UCS / FLL",
    hasFll: true, hasRefo: true, dividers: [1, 2, 4, 8, 16, 32, 64, 128], fllRefDividers: [1, 2, 4, 8, 12, 16],
    defaultFreq: 25, hasXt2Pins: true,
  },
};

function msp430Graph(row, ctx, alternateSeries) {
  const part = String(ctx.part || row.part_number || row.internal_mcu || "").toUpperCase();
  const rawSeries = String(alternateSeries || ctx.series || row.series || "").toUpperCase();
  const series = MSP430[rawSeries] ? rawSeries : "MSP430F2";
  const cfg = MSP430[series];
  const maxFreq = frequency(ctx.maxFreq ?? row.max_freq_mhz, cfg.defaultFreq);
  const g = graphFor(cfg.reference, maxFreq);
  const n = g.nodes, d = g.defaults;
  const hasXt2Pins = typeof cfg.hasXt2Pins === "function" ? cfg.hasXt2Pins(part) : cfg.hasXt2Pins;

  d.lfxt1_enabled = false;
  d.lfxt1_khz = 32.768;
  n.VLO = solved(osc(0.01, "VLO · 10 kHz"));
  n.LFXT1 = {
    ...osc(0.032768, "LFXT1 · 32.768 kHz"),
    field: "lfxt1_enabled", tune: "lfxt1_khz", unit: 1000, pins: "OSC_LSE", solve: true,
    ranges: [[32768, 32768], [4 * MHz, maxFreq * MHz]],
    max: maxFreq * MHz,
  };

  const xt2Default = Math.min(8, maxFreq);
  d.xt2_enabled = false;
  d.xt2_mhz = xt2Default;
  n.XT2 = {
    ...osc(xt2Default, "XT2 · high-frequency crystal"),
    field: "xt2_enabled", tune: "xt2_mhz", unit: MHz, solve: true,
    ranges: [[1 * MHz, maxFreq * MHz]],
    max: maxFreq * MHz,
    ...(hasXt2Pins ? { pins: "OSC_HSE" } : {}),
  };

  n.DCO_BASE = solved(osc(1, "DCO · 1 MHz reference"));
  const dcoMaxKHz = Math.max(1, Math.round(maxFreq * 1000));
  d.dco_khz = dcoMaxKHz;
  n.DCO = numMul("DCO_BASE", "dco_khz", "DCO · tunable kHz", 1, dcoMaxKHz, {
    scale: 1 / 1000, fit: true, step: 1, max: maxFreq,
  });

  if (cfg.hasRefo) {
    n.REFO = solved(osc(0.032768, "REFO · 32.768 kHz"));
  }

  if (cfg.hasFll) {
    const fllInputs = ["LFXT1", "VLO", ...(cfg.hasRefo ? ["REFO"] : []), "XT2"];
    n.FLL_REF_MUX = mux(fllInputs, "fll_ref_source", "FLL reference", "VLO");
    d.fll_ref_source = "VLO";
    n.FLL_REF_DIV = div("FLL_REF_MUX", cfg.fllRefDividers, "fll_ref_div", "FLL reference divider", maxFreq);
    d.fll_ref_div = 1;
    d.fll_multiplier = Math.max(1, Math.round(maxFreq * 100));
    n.FLL_MUL = numMul("FLL_REF_DIV", "fll_multiplier", "FLL ×N", 1, 4096, {
      fit: true, step: 1, max: maxFreq,
    });
    n.FLL = solved(out("FLL_MUL", "FLL", maxFreq));
  }

  const aclkInputs = ["VLO", "LFXT1", ...(cfg.hasRefo ? ["REFO"] : [])];
  n.ACLK_MUX = mux(aclkInputs, "aclk_source", "ACLK source", "VLO");
  d.aclk_source = "VLO";
  n.ACLK_DIV = div("ACLK_MUX", cfg.dividers, "aclk_div", "ACLK divider", 0.05);
  d.aclk_div = 1;
  n.ACLK = solved(out("ACLK_DIV", "ACLK", 0.05));

  const smclkInputs = ["DCO", ...(cfg.hasFll ? ["FLL"] : []), "LFXT1", "XT2"];
  n.SMCLK_MUX = mux(smclkInputs, "smclk_source", "SMCLK source", "DCO");
  d.smclk_source = "DCO";
  n.SMCLK_DIV = div("SMCLK_MUX", cfg.dividers, "smclk_div", "SMCLK divider", maxFreq);
  d.smclk_div = 1;
  n.SMCLK = solved(out("SMCLK_DIV", "SMCLK", maxFreq));

  const mclkInputs = ["DCO", ...(cfg.hasFll ? ["FLL"] : []), "LFXT1", "XT2", "VLO", ...(cfg.hasRefo ? ["REFO"] : [])];
  n.MCLK_MUX = mux(mclkInputs, "mclk_source", "MCLK source", "DCO");
  d.mclk_source = "DCO";
  n.MCLK_DIV = div("MCLK_MUX", cfg.dividers, "mclk_div", "MCLK divider", maxFreq);
  d.mclk_div = 1;
  n.MCLK = solved(out("MCLK_DIV", "MCLK", maxFreq));

  if (ctx.usb || ctx.usbHs) {
    n.USB_PLL = solved(osc(48, "USB PLL · 48 MHz"));
    n.PERIPH_USB = solved(out("USB_PLL", "USB FS", 48));
    g.usb = "PERIPH_USB";
  }

  g.system = "MCLK";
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
  if (series === "MSPM0C" || series === "MSPS003") return "c110x";
  if (series === "MSPM0H") return "h321x";
  if (series === "MSPM0L") return /^MSPM0L(?:110|130|134)/.test(p) ? "l110x_l130x_l134x" : "l122x_l222x";
  if (series === "MSPM0G") return /^MSPM0G(?:151|351)/.test(p) ? "g351x_g151x" : "g350x_g310x_g150x_g110x";
  return MSPM0_SERIES[series]?.version || "g350x_g310x_g150x_g110x";
}

function mspm0FallbackSignals(version) {
  const v = String(version || "").toLowerCase();
  if (v.includes("l110") || v.includes("l130") || v.includes("l134")) return new Set();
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
  const version = String(sysctl?.version || fallbackVersion);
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
  const isC = v.includes("c110");
  const isL110 = v.includes("l110") || v.includes("l130") || v.includes("l134");
  const isLP = v.includes("l122") || v.includes("l222") || v.includes("h321");
  const isG = v.includes("g350") || v.includes("g310") || v.includes("g150") || v.includes("g110") ||
    v.includes("g351") || v.includes("g151");

  if (isC || series === "MSPM0C" || series === "MSPS003") {
    const hasHfclkIn = has("HFCLKIN");
    return {
      hasHfxt: false, hasLfxt: false, hasLfclkIn: has("LFCLKIN"),
      hasHfclkIn, hasHfclk: hasHfclkIn, hasHsclk: hasHfclkIn,
      hasPll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, hasMfclk: true,
      hfxtMax: 0, hfclkMax: maxFreq,
    };
  }

  if (isL110 || series === "MSPM0L" && /^MSPM0L(?:110|130|134)/.test(String(series))) {
    return {
      hasHfxt: false, hasLfxt: false, hasLfclkIn: false,
      hasHfclkIn: false, hasHfclk: false, hasHsclk: false,
      hasPll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: false, hasMfclk: true,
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
      hasPll: false, hasUdiv: false, udivValues: null,
      hasMfpclk: true, hasMfclk: true,
      hfxtMax: Math.min(maxFreq, 32), hfclkMax: maxFreq,
    };
  }

  const hasHfxt = has("HFXIN");
  const hasHfclkIn = has("HFCLKIN");
  const hasHfclk = hasHfxt || hasHfclkIn;
  const is351 = v.includes("g351") || v.includes("g151");
  return {
    hasHfxt, hasLfxt: has("LFXIN"), hasLfclkIn: has("LFCLKIN"),
    hasHfclkIn, hasHfclk, hasHsclk: hasHfclk,
    hasPll: true, hasUdiv: true, udivValues: is351 ? [1, 2] : [1, 2, 3],
    hasMfpclk: true, hasMfclk: true,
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

  if (caps.hasPll) {
    const hsInputs = ["SYSPLL", ...(caps.hasHfclk ? ["HFCLK"] : [])];
    if (hsInputs.length === 1) {
      n.HSCLK = solved(out("SYSPLL", "HSCLK", maxFreq));
    } else {
      d.hsclk_source = "SYSPLL";
      n.HSCLK_MUX = {
        ...mux(hsInputs, "hsclk_source", "HSCLK source", "SYSPLL"),
        keys: ["SYSPLL", "HFCLK"], fallback: "SYSPLL",
      };
      n.HSCLK = solved(out("HSCLK_MUX", "HSCLK", maxFreq));
    }
  } else if (caps.hasHsclk && caps.hasHfclk) {
    n.HSCLK = solved(out("HFCLK", "HSCLK", maxFreq));
  }

  if (caps.hasMfclk) {
    d.mfclk_enabled = true;
    n.MFCLK_4M = solved(osc(4, "MFCLK · 4 MHz source"));
    n.MFCLK = {
      kind: "gate", inputs: ["MFCLK_4M"], field: "mfclk_enabled", label: "MFCLK · 4 MHz",
      max: 4 * MHz, solve: true,
    };
  }

  if (caps.hasMfpclk && caps.hasHfclk) {
    const mfpMax = Math.max(32, maxFreq);
    d.hfclk4mfpclk_div = 1;
    n.HFCLK_TO_MFPCLK = div("HFCLK", range(1, 16), "hfclk4mfpclk_div", "HFCLK → MFPCLK", mfpMax);
    d.mfpclk_source = "SYSOSC";
    n.MFPCLK_MUX = {
      ...mux(["SYSOSC_SEL", "HFCLK_TO_MFPCLK"], "mfpclk_source", "MFPCLK source", "SYSOSC"),
      keys: ["SYSOSC", "HFCLK"], fallback: "SYSOSC",
    };
    n.MFPCLK = solved(out("MFPCLK_MUX", "MFPCLK", mfpMax));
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
    n.USB_PLL = solved(osc(48, "USB FLL · 48 MHz"));
    n.PERIPH_USB = solved(out("USB_PLL", "USB FS", 48));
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