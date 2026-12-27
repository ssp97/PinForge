import {
  MHz,
  bounds,
  osc,
  out,
  mux,
  div,
  numDiv,
  numMul,
  add,
  base,
} from "../clock-profiles.mjs";

export const vendor = "Nuvoton (新唐)";

const APB_SMALL = [1, 2, 4, 8, 16];
const APB_WIDE = [1, 2, 4, 8, 16, 32];
const HCLK_DIVS = [1, 2, 4, 8, 16, 32];
const PLL_OUT = [1, 2, 4];
const DIVS_16 = Array.from({ length: 16 }, (_, i) => i + 1);

function referenceFor(series, note = "") {
  const trm = `Nuvoton ${series} Series TRM · Clock Controller (CLK) chapter`;
  return note ? `${trm}; ${note}` : trm;
}

function fresh(series, target, note = "") {
  const g = base(referenceFor(series, note), target, "auto", "main");
  g.scope = "main";
  g.layout = "auto";
  g.system = "HCLK";
  g.defaults = { target_sysclk_mhz: target };
  return g;
}

function addSources(g, opts = {}) {
  const n = g.nodes;
  const d = g.defaults;
  const hirc = opts.hirc ?? 22.1184;
  const hxt = opts.hxt ?? 12;
  const hxtMin = opts.hxtMin ?? 4;
  const hxtMax = opts.hxtMax ?? 32;
  const lircKhz = opts.lircKhz ?? 10;

  n.HIRC = osc(hirc, `HIRC · ${hirc} MHz`);
  if (opts.hircDiv4) n.HIRC_DIV4 = div("HIRC", [4], null, "HIRC ÷ 4 · PLL input");
  if (opts.hircDiv2) n.HIRC_DIV2 = div("HIRC", [2], null, "HIRC ÷ 2 · PLL input");
  if (opts.hirc48) n.HIRC48 = osc(48, "HIRC48 · 48 MHz");
  if (opts.mirc) n.MIRC = osc(opts.mirc, `MIRC · ${opts.mirc} MHz`);

  n.HXT = {
    ...osc(hxt, "HXT · external high-speed crystal"),
    field: "hxt_enabled",
    tune: "hxt_mhz",
    pins: "OSC_HSE",
    solve: true,
    unit: MHz,
    ranges: bounds(hxtMin, hxtMax),
    max: hxtMax * MHz,
  };
  d.hxt_enabled = Boolean(opts.hxtEnabled);
  d.hxt_mhz = hxt;

  n.LIRC = osc(lircKhz / 1000, `LIRC · ${lircKhz} kHz`);
  n.LXT = {
    ...osc(0.032768, "LXT · 32.768 kHz"),
    field: "lxt_enabled",
    tune: "lxt_khz",
    pins: "OSC_LSE",
    solve: true,
    unit: 1000,
    ranges: [[32000, 40000]],
    max: 40000,
  };
  d.lxt_enabled = false;
  d.lxt_khz = 32.768;

  n.RTC_MUX = mux(["LXT", "LIRC"], "rtc_source", "RTC clock source", "LIRC");
  d.rtc_source = "LIRC";
  n.RTC = out("RTC_MUX", "RTC");
  n.RTC.unit = 1000;
}

function addClksel(g, inputs, source, field = "sysclk_source", id = "CLKSEL", label = "HCLK clock source (CLKSEL)") {
  g.nodes[id] = mux(inputs, field, label, source);
  g.defaults[field] = source;
  return id;
}

function addPll(g, cfg) {
  const n = g.nodes;
  const d = g.defaults;
  const id = cfg.id || "PLL";
  const p = id.toLowerCase();
  const label = cfg.label || id;
  const sourceField = cfg.sourceField || `${p}_source`;
  const nrField = cfg.nrField || `${p}_indiv`;
  const nfField = cfg.nfField || `${p}_fbdiv`;
  const outField = cfg.outField || `${p}_outdiv`;

  n[`${id}_SRC`] = mux(cfg.sources, sourceField, `${label} clock source`, cfg.source);
  d[sourceField] = cfg.source;

  n[`${id}_INDIV`] = numDiv(
    `${id}_SRC`,
    nrField,
    `${label} · INDIV / NR`,
    cfg.nrMin ?? 0,
    cfg.nrMax ?? 31,
    { fit: true, scale: cfg.nrScale ?? 1, offset: cfg.nrOffset ?? 2 },
  );
  d[nrField] = cfg.nr;

  n[`${id}_FBDIV`] = numMul(
    `${id}_INDIV`,
    nfField,
    `${label} · FBDIV / NF`,
    cfg.nfMin ?? 0,
    cfg.nfMax ?? 511,
    { fit: true, scale: cfg.nfScale ?? 1, offset: cfg.nfOffset ?? 2 },
  );
  n[`${id}_FBDIV`].ranges = bounds(cfg.vcoMin ?? 100, cfg.vcoMax ?? 200);
  d[nfField] = cfg.nf;

  n[`${id}_OUTDIV`] = div(
    `${id}_FBDIV`,
    cfg.outValues ?? PLL_OUT,
    outField,
    `${label} · OUTDIV / NO`,
  );
  d[outField] = cfg.out;
  n[id] = out(`${id}_OUTDIV`, label);
  return id;
}

function addBus(g, cfg) {
  const n = g.nodes;
  const d = g.defaults;
  const target = cfg.target;
  const inputMhz = cfg.inputMhz;
  const hclkMax = cfg.hclkMax ?? Math.max(target, inputMhz);
  const hclkDivs = cfg.hclkValues ?? HCLK_DIVS;
  const hclkDiv = cfg.hclkDiv ?? hclkDivs.find((v) => inputMhz / v <= hclkMax + 1e-9) ?? 1;
  if (Math.abs(inputMhz / hclkDiv - target) > 1e-6) {
    throw Error(`Nuvoton ${cfg.series || ""}: default HCLK ${inputMhz}/${hclkDiv} != target ${target}`);
  }

  n.HCLK = div(cfg.input || "CLKSEL", hclkDivs, "hclk_div", "HCLK · AHB clock", hclkMax);
  d.hclk_div = hclkDiv;
  n.CORE = out("HCLK", "CPU · DMA", hclkMax);

  if (cfg.apbMax) {
    const apbValues = cfg.apbValues ?? APB_SMALL;
    const apbDiv = cfg.apbDiv ?? apbValues.find((v) => target / v <= cfg.apbMax + 1e-9) ?? apbValues[apbValues.length - 1];
    n.APB0 = div("HCLK", apbValues, "apb0_div", "APB0 · PCLK0", cfg.apbMax);
    d.apb0_div = apbDiv;
    n.APB0_TIM = { ...out("APB0", "APB0 timers"), kind: "timer" };
    n.APB1 = div("HCLK", apbValues, "apb1_div", "APB1 · PCLK1", cfg.apbMax);
    d.apb1_div = apbDiv;
    n.APB1_TIM = { ...out("APB1", "APB1 timers"), kind: "timer" };
  }
  g.system = "HCLK";
}

function addUsb(g, cfg) {
  const n = g.nodes;
  const d = g.defaults;
  const sources = cfg.sources?.length ? cfg.sources : [cfg.defaultSource];
  const defaultSource = cfg.defaultSource || sources[0];
  n.USB_MUX = mux(sources, "usb_source", "USB clock source", defaultSource);
  d.usb_source = defaultSource;
  let input = "USB_MUX";
  if (cfg.divisors?.length) {
    if (cfg.divisors.length > 1) {
      n.USB_DIV = div(input, cfg.divisors, "usb_div", "USB clock divider", 48);
      d.usb_div = cfg.defaultDiv ?? 1;
    } else {
      n.USB_DIV = div(input, cfg.divisors, null, "USB clock divider", 48);
    }
    input = "USB_DIV";
  }
  n.PERIPH_USB = out(input, cfg.usbHs ? "USB FS/HS · 48 MHz" : "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
}

function standardGraph(cfg) {
  const series = cfg.series;
  const maxFreq = cfg.maxFreq;
  const target = cfg.target ?? maxFreq;
  const note = cfg.note ?? "NuMicro DFP clk.h / clk_reg.h / system_*.c";
  const g = fresh(series, target, note);
  const hirc = cfg.hirc ?? 22.1184;
  const hirc48 = Boolean(cfg.hirc48);
  const pllSource = cfg.pllSource ?? "HXT";
  const hxtEnabled = Boolean(cfg.hxtEnabled || pllSource === "HXT");

  addSources(g, {
    hirc,
    hircDiv4: cfg.hircDiv4,
    hircDiv2: cfg.hircDiv2,
    hirc48,
    mirc: cfg.mirc,
    hxt: cfg.hxt ?? 12,
    hxtMin: cfg.hxtMin ?? 4,
    hxtMax: cfg.hxtMax ?? 32,
    hxtEnabled,
    lircKhz: cfg.lircKhz ?? 10,
  });

  const pllOut = cfg.pllOut ?? target * (cfg.hclkDiv ?? 1);
  addPll(g, {
    id: "PLL",
    label: cfg.pllLabel || "PLL",
    sources: cfg.pllSources ?? ["HXT", "HIRC"],
    source: pllSource,
    nrMin: cfg.nrMin,
    nrMax: cfg.nrMax,
    nrScale: cfg.nrScale,
    nrOffset: cfg.nrOffset,
    nr: cfg.nrRaw,
    nfMin: cfg.nfMin,
    nfMax: cfg.nfMax,
    nfScale: cfg.nfScale,
    nfOffset: cfg.nfOffset,
    nf: cfg.nfRaw,
    outValues: cfg.outValues ?? PLL_OUT,
    out: cfg.outDefault ?? 2,
    vcoMin: cfg.vcoMin ?? 100,
    vcoMax: cfg.vcoMax ?? 200,
  });

  const clkDefault = cfg.clkDefault ?? "PLL";
  const clkSources = cfg.clkSources ?? (hirc48
    ? ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC48"]
    : ["HXT", "LXT", "PLL", "LIRC", "HIRC"]);
  addClksel(g, clkSources, clkDefault);

  addBus(g, {
    series,
    input: "CLKSEL",
    inputMhz: clkDefault === "PLL" ? pllOut : (cfg.clkMhz ?? pllOut),
    target,
    hclkMax: cfg.hclkMax ?? Math.max(maxFreq, target),
    hclkDiv: cfg.hclkDiv ?? 1,
    hclkValues: cfg.hclkValues ?? HCLK_DIVS,
    apbMax: cfg.apbMax ?? target,
    apbDiv: cfg.apbDiv,
    apbValues: cfg.apbValues ?? APB_SMALL,
  });

  if (cfg.usb) {
    const usbSource = cfg.usbSource ?? (hirc48 ? "HIRC48" : "PLL");
    const sources = cfg.usbSources ?? [usbSource];
    addUsb(g, {
      sources,
      defaultSource: usbSource,
      divisors: cfg.usbDivValues,
      defaultDiv: cfg.usbDivDefault ?? 1,
      usbHs: cfg.usbHs,
    });
  }
  return g;
}

function dualGraph(cfg) {
  const series = cfg.series;
  const maxFreq = cfg.maxFreq;
  const target = cfg.target ?? maxFreq;
  const note = cfg.note ?? "family-level MPU clock template; verify with official Nuvoton TRM/BSP";
  const g = fresh(series, target, note);
  const p0 = cfg.pll0;
  const p1 = cfg.pll1;

  addSources(g, {
    hirc: cfg.hirc ?? 12,
    hirc48: true,
    hxt: cfg.hxt ?? 12,
    hxtMin: 4,
    hxtMax: 32,
    hxtEnabled: true,
    lircKhz: cfg.lircKhz ?? 10,
  });

  addPll(g, {
    id: "PLL0",
    label: "PLL0",
    sources: ["HIRC", "HXT"],
    source: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nr: p0.nrRaw,
    nfMin: 0,
    nfMax: 511,
    nfScale: 2,
    nfOffset: 4,
    nf: p0.nfRaw,
    outValues: PLL_OUT,
    out: p0.out,
    vcoMin: p0.vcoMin ?? 200,
    vcoMax: p0.vcoMax ?? 500,
  });
  addPll(g, {
    id: "PLL1",
    label: "PLL1",
    sources: ["HIRC", "HXT"],
    source: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nr: p1.nrRaw,
    nfMin: 0,
    nfMax: 511,
    nfScale: 2,
    nfOffset: 4,
    nf: p1.nfRaw,
    outValues: PLL_OUT,
    out: p1.out,
    vcoMin: p1.vcoMin ?? 200,
    vcoMax: p1.vcoMax ?? 500,
  });

  const defaultClk = cfg.defaultClk ?? "PLL0";
  const clkMhz = defaultClk === "PLL0" ? cfg.pll0Mhz : defaultClk === "PLL1" ? cfg.pll1Mhz : 48;
  addClksel(g, ["HXT", "LXT", "PLL0", "PLL1", "LIRC", "HIRC", "HIRC48"], defaultClk);
  addBus(g, {
    series,
    input: "CLKSEL",
    inputMhz: clkMhz,
    target,
    hclkMax: cfg.hclkMax ?? Math.max(maxFreq, target),
    hclkDiv: 1,
    apbMax: cfg.apbMax ?? target / 2,
    apbValues: cfg.apbValues ?? APB_SMALL,
    apbDiv: cfg.apbDiv,
  });

  if (cfg.usb) {
    addUsb(g, {
      sources: ["HIRC48"],
      defaultSource: "HIRC48",
      usbHs: cfg.usbHs,
    });
  }
  return g;
}

function noPllGraph(cfg) {
  const series = cfg.series;
  const maxFreq = cfg.maxFreq;
  const target = cfg.target ?? maxFreq;
  const hirc = cfg.hirc ?? 48;
  const hclkMax = cfg.hclkMax ?? Math.max(maxFreq, target);
  const g = fresh(series, target, cfg.note ?? "family-level Nuvoton clock template; local DFP detail pending");

  addSources(g, {
    hirc,
    hxt: cfg.hxt ?? 12,
    hxtMin: cfg.hxtMin ?? 4,
    hxtMax: cfg.hxtMax ?? 24,
    hxtEnabled: false,
    lircKhz: cfg.lircKhz ?? 38.4,
  });
  addClksel(g, ["HXT", "LXT", "LIRC", "HIRC"], cfg.clkDefault ?? "HIRC");
  addBus(g, {
    series,
    input: "CLKSEL",
    inputMhz: hirc,
    target,
    hclkMax,
    hclkDiv: 1,
    apbMax: cfg.apbMax ?? hclkMax,
    apbValues: cfg.apbValues ?? APB_SMALL,
  });
  if (cfg.usb) {
    addUsb(g, { sources: ["HIRC"], defaultSource: "HIRC", usbHs: cfg.usbHs });
  }
  return g;
}

function buildM031(series, maxFreq, target = 48, usb = false, usbHs = false) {
  const is72 = target > 48;
  return standardGraph({
    series,
    maxFreq,
    target,
    hirc: 48,
    hircDiv4: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 32,
    hxtEnabled: false,
    lircKhz: 38.4,
    pllSources: ["HXT", "HIRC_DIV4"],
    pllSource: "HIRC_DIV4",
    nrRaw: 1,
    nfRaw: is72 ? 70 : 94,
    outDefault: 4,
    pllOut: is72 ? 72 : 96,
    hclkDiv: is72 ? 1 : 2,
    vcoMin: 200,
    vcoMax: 500,
    apbMax: target,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC_DIV4"],
    usb,
    usbHs,
    usbSource: "HIRC",
    usbSources: ["HIRC"],
    note: "NuMicro DFP M031Series clk.h / clk_reg.h; PLL = FIN × NF / NR / NO",
  });
}

function buildM051(series, maxFreq) {
  return standardGraph({
    series,
    maxFreq,
    target: 50,
    hirc: 22.1184,
    hircDiv4: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
    pllSources: ["HXT", "HIRC"],
    pllSource: "HXT",
    nrRaw: 1,
    nfRaw: 23,
    outDefault: 2,
    pllOut: 50,
    hclkDiv: 1,
    vcoMin: 100,
    vcoMax: 200,
    apbMax: 50,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC"],
  });
}

function buildM056(series, maxFreq) {
  return standardGraph({
    series,
    maxFreq,
    target: 50,
    hirc: 22.1184,
    hircDiv4: true,
    hirc48: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
    pllSources: ["HXT", "HIRC"],
    pllSource: "HXT",
    nrRaw: 1,
    nfRaw: 23,
    outDefault: 2,
    pllOut: 50,
    hclkDiv: 1,
    vcoMin: 100,
    vcoMax: 200,
    apbMax: 50,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC48"],
  });
}

function buildM071(series, maxFreq, usb = false) {
  return standardGraph({
    series,
    maxFreq,
    target: 48,
    hirc: 22.1184,
    hircDiv4: true,
    hirc48: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
    pllSources: ["HXT", "HIRC"],
    pllSource: "HXT",
    nrRaw: 0,
    nfRaw: 30,
    outDefault: 4,
    pllOut: 48,
    hclkDiv: 1,
    vcoMin: 100,
    vcoMax: 200,
    apbMax: 48,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC48"],
    usb,
    usbSource: "PLL",
    usbSources: ["PLL"],
  });
}

function buildNuc121(series, maxFreq, usb = false) {
  return standardGraph({
    series,
    maxFreq,
    target: 72,
    hirc: 48,
    hircDiv2: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: false,
    lircKhz: 10,
    pllSources: ["HXT", "HIRC_DIV2", "HIRC"],
    pllSource: "HIRC_DIV2",
    nrRaw: 0,
    nfRaw: 22,
    outDefault: 4,
    pllOut: 72,
    hclkDiv: 1,
    vcoMin: 200,
    vcoMax: 500,
    apbMax: 72,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC_DIV2"],
    usb,
    usbSource: "HIRC",
    usbSources: ["HIRC"],
  });
}

function legacyPll(series, maxFreq, opts = {}) {
  const target = opts.target ?? maxFreq;
  return standardGraph({
    series,
    maxFreq,
    target,
    hirc: opts.hirc ?? 22.1184,
    hircDiv4: opts.hircDiv4 ?? true,
    hircDiv2: opts.hircDiv2 ?? false,
    hirc48: opts.hirc48 ?? false,
    mirc: opts.mirc ?? 0,
    hxt: opts.hxt ?? 12,
    hxtMin: opts.hxtMin ?? 4,
    hxtMax: opts.hxtMax ?? 24,
    hxtEnabled: opts.hxtEnabled ?? true,
    lircKhz: opts.lircKhz ?? 10,
    pllSources: opts.pllSources ?? ["HXT", "HIRC"],
    pllSource: opts.pllSource ?? "HXT",
    nrMin: opts.nrMin,
    nrMax: opts.nrMax,
    nrScale: opts.nrScale,
    nrOffset: opts.nrOffset,
    nrRaw: opts.nrRaw,
    nfMin: opts.nfMin,
    nfMax: opts.nfMax,
    nfScale: opts.nfScale,
    nfOffset: opts.nfOffset,
    nfRaw: opts.nfRaw,
    outValues: opts.outValues,
    outDefault: opts.outDefault,
    pllOut: opts.pllOut,
    hclkDiv: opts.hclkDiv ?? 1,
    hclkMax: opts.hclkMax,
    vcoMin: opts.vcoMin ?? 100,
    vcoMax: opts.vcoMax ?? 200,
    apbMax: opts.apbMax ?? target,
    apbDiv: opts.apbDiv,
    clkSources: opts.clkSources,
    usb: opts.usb ?? false,
    usbHs: opts.usbHs ?? false,
    usbSource: opts.usbSource,
    usbSources: opts.usbSources,
    usbDivValues: opts.usbDivValues,
    usbDivDefault: opts.usbDivDefault,
    note: opts.note,
  });
}

function buildM4(series, maxFreq, target) {
  if (target === 48) {
    return legacyPll(series, maxFreq, {
      target: 48,
      hirc: 22.1184,
      hircDiv4: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 62,
      outDefault: 4,
      pllOut: 96,
      hclkDiv: 2,
      vcoMin: 200,
      vcoMax: 500,
      apbMax: 48,
      usbSource: "PLL",
      usbSources: ["PLL"],
      usbDivValues: [1, 2, 3, 4],
      usbDivDefault: 2,
      usb: true,
      note: "Nuvoton M451/M4521 TRM · CLK chapter; PLL = FIN × NF / NR / NO",
    });
  }
  return legacyPll(series, maxFreq, {
    target: 72,
    hirc: 22.1184,
    hircDiv4: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
    nrRaw: 0,
    nfRaw: 46,
    outDefault: 2,
    pllOut: 144,
    hclkDiv: 2,
    vcoMin: 200,
    vcoMax: 500,
    apbMax: 72,
    usbSource: "PLL",
    usbSources: ["PLL"],
    usbDivValues: [1, 2, 3, 4, 6],
    usbDivDefault: 3,
    note: "Nuvoton M451/M471M_R1S TRM · CLK chapter; PLL = FIN × NF / NR / NO",
  });
}

function buildM250(series, maxFreq, usb = false, usbHs = false) {
  return legacyPll(series, maxFreq, {
    target: 48,
    hirc: 22.1184,
    hircDiv4: true,
    mirc: 4.032,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
    pllSources: ["HXT", "HIRC", "HIRC_DIV4", "MIRC"],
    pllSource: "HXT",
    nrMin: 1,
    nrMax: 15,
    nrOffset: 0,
    nrRaw: 2,
    nfMin: 1,
    nfMax: 63,
    nfOffset: 0,
    nfRaw: 16,
    outDefault: 2,
    pllOut: 48,
    hclkDiv: 1,
    vcoMin: 64,
    vcoMax: 100,
    apbMax: 48,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC_DIV4", "MIRC"],
    usb,
    usbHs,
    usbSource: "PLL",
    usbSources: ["PLL"],
    note: "NuMicro DFP M251/M253 clk.h / clk_reg.h; PLL = FIN × NF / NR / NO",
  });
}

function buildCompact(series, maxFreq, target = 48, usb = false, usbHs = false) {
  const max = Math.max(maxFreq, target);
  const m2l = target >= 72;
  return legacyPll(series, maxFreq, {
    target,
    hirc: 48,
    hircDiv4: true,
    mirc: 4.032,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 38.4,
    pllSources: ["HXT", "HIRC", "HIRC_DIV4", "MIRC"],
    pllSource: "HXT",
    nrMin: 1,
    nrMax: 15,
    nrOffset: 0,
    nrRaw: 2,
    nfMin: 1,
    nfMax: 63,
    nfOffset: 0,
    nfRaw: m2l ? 12 : 16,
    outDefault: m2l ? 1 : 2,
    pllOut: target,
    hclkDiv: 1,
    hclkMax: max,
    vcoMin: 64,
    vcoMax: 100,
    apbMax: max,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC_DIV4", "MIRC"],
    usb,
    usbHs,
    usbSource: m2l ? "HIRC" : "HIRC",
    usbSources: ["HIRC"],
    note: "Nuvoton M23 M2/M200/CM/I9 series TRM · CLK chapter; family-level PLL template",
  });
}

function buildM235x(series, maxFreq, target) {
  const is96 = target >= 96;
  return legacyPll(series, maxFreq, {
    target,
    hirc: 12,
    hirc48: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 32,
    hxtEnabled: true,
    lircKhz: series === "M2354" ? 32 : 10,
    pllSources: ["HIRC", "HXT"],
    pllSource: "HXT",
    nrMin: 1,
    nrMax: 32,
    nrOffset: 1,
    nrRaw: is96 ? 1 : 2,
    nfMin: 0,
    nfMax: 511,
    nfScale: 2,
    nfOffset: 4,
    nfRaw: 14,
    outDefault: 2,
    pllOut: target,
    hclkDiv: 1,
    vcoMin: 96,
    vcoMax: 200,
    apbMax: target,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC48"],
    usb: true,
    usbSource: "HIRC48",
    usbSources: ["HIRC48"],
    note: "NuMicro DFP M2351/M261/M251-style clk.h; PLL = FIN × 2 × NF / NR / NO",
  });
}

function buildM480(series, maxFreq, target, usb = true, usbHs = false) {
  const is479 = target <= 72;
  return legacyPll(series, maxFreq, {
    target,
    hirc: 12,
    hirc48: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 32,
    hxtEnabled: true,
    lircKhz: 10,
    pllSources: ["HIRC", "HXT"],
    pllSource: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nrRaw: is479 ? 2 : 1,
    nfMin: 0,
    nfMax: 511,
    nfScale: 2,
    nfOffset: 4,
    nfRaw: is479 ? 34 : 30,
    outDefault: is479 ? 4 : 2,
    pllOut: target,
    hclkDiv: 1,
    vcoMin: 200,
    vcoMax: 500,
    apbMax: is479 ? 72 : 96,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC", "HIRC48"],
    usb,
    usbHs,
    usbSource: "HIRC48",
    usbSources: ["HIRC48"],
    note: "NuMicro DFP M479/M480 clk.h / clk_reg.h; PLL = FIN × 2 × NF / NR / NO",
  });
}

function addFracPll(g, cfg) {
  const n = g.nodes;
  const d = g.defaults;
  const id = cfg.id;
  const p = id.toLowerCase();
  const label = cfg.label || id;
  const sourceField = cfg.sourceField || `${p}_source`;
  const nrField = cfg.nrField || `${p}_indiv`;
  const nfField = cfg.nfField || `${p}_fbdiv`;
  const fracField = cfg.fracField || `${p}_frdiv`;
  const outField = cfg.outField || `${p}_outdiv`;
  const outMin = cfg.outMin ?? 36;
  const outMax = cfg.outMax ?? 500;
  const vcoMin = cfg.vcoMin ?? 144;
  const vcoMax = cfg.vcoMax ?? 500;

  n[`${id}_SRC`] = mux(cfg.sources, sourceField, `${label} clock source`, cfg.source);
  d[sourceField] = cfg.source;

  n[`${id}_INDIV`] = numDiv(
    `${id}_SRC`,
    nrField,
    `${label} · INDIV / NR`,
    0,
    31,
    { fit: true, scale: 1, offset: 1 },
  );
  d[nrField] = cfg.nr;
  n[`${id}_INDIV`].ranges = bounds(4, 8);

  n[`${id}_FBDIV`] = numMul(
    `${id}_INDIV`,
    nfField,
    `${label} · FBDIV / NF`,
    cfg.nfMin ?? 10,
    cfg.nfMax ?? 253,
    { fit: true, scale: 2, offset: 4 },
  );
  d[nfField] = cfg.nf;

  n[`${id}_FRAC`] = numMul(
    `${id}_INDIV`,
    fracField,
    `${label} · FRDIV / 2048`,
    0,
    4095,
    { fit: true, fit_fine: true, scale: 1 / 2048, offset: 0 },
  );
  d[fracField] = cfg.frac ?? 0;

  n[`${id}_VCO`] = add([`${id}_FBDIV`, `${id}_FRAC`], `${label} · FVCO`);
  n[`${id}_VCO`].ranges = bounds(vcoMin, vcoMax);
  n[`${id}_VCO`].max = vcoMax * MHz;

  n[`${id}_OUTDIV`] = div(
    `${id}_VCO`,
    cfg.outValues ?? PLL_OUT,
    outField,
    `${label} · OUTDIV / NO`,
    outMax,
  );
  d[outField] = cfg.out;
  n[`${id}_OUTDIV`].ranges = bounds(outMin, outMax);

  n[id] = out(`${id}_OUTDIV`, label, outMax);
  n[id].ranges = bounds(outMin, outMax);
  return id;
}

function buildM460(series, maxFreq, usb = false, usbHs = false) {
  const g = fresh(
    series,
    200,
    "OpenNuvoton/m460bsp and NuMicro M4 DFP 1.0.3 M460 clk.c / clk.h / clk_reg.h / system_m460.c; PLL = FIN × 2 × NF / (NR × NO), HCLKDIV = HCLKDIV + 1, APB = 1/2/4/8/16; M460 DFP also defines PLLFN fractional auxiliary PLL",
  );
  const n = g.nodes;
  const d = g.defaults;

  addSources(g, {
    hirc: 12,
    hirc48: true,
    hxt: 12,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 10,
  });

  addPll(g, {
    id: "PLL",
    sources: ["HXT", "HIRC"],
    source: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nr: 2,
    nfMin: 0,
    nfMax: 511,
    nfScale: 2,
    nfOffset: 4,
    nf: 23,
    outValues: PLL_OUT,
    out: 1,
    vcoMin: 200,
    vcoMax: 500,
  });
  n.PLL_INDIV.ranges = bounds(4, 8);
  n.PLL_OUTDIV.ranges = bounds(50, 500);
  n.PLL_OUTDIV.max = 500 * MHz;
  n.PLL.ranges = bounds(50, 500);
  n.PLL.max = 500 * MHz;

  addPll(g, {
    id: "PLLFN",
    label: "PLLFN",
    sources: ["HXT", "HIRC"],
    source: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nr: 1,
    nfMin: 10,
    nfMax: 253,
    nfScale: 2,
    nfOffset: 4,
    nf: 30,
    outValues: PLL_OUT,
    out: 2,
    vcoMin: 200,
    vcoMax: 500,
  });
  n.PLLFN_INDIV.ranges = bounds(1, 8);
  delete n.PLLFN_FBDIV.ranges;
  n.PLLFN_FRAC = numMul(
    "PLLFN_INDIV",
    "pllfn_frdiv",
    "PLLFN · FRDIV / 2048",
    0,
    4095,
    { fit: true, fit_fine: true, scale: 1 / 2048, offset: 0 },
  );
  d.pllfn_frdiv = 0;
  n.PLLFN_VCO = add(["PLLFN_FBDIV", "PLLFN_FRAC"], "PLLFN · FVCO");
  n.PLLFN_VCO.ranges = bounds(200, 500);
  n.PLLFN_VCO.max = 500 * MHz;
  n.PLLFN_OUTDIV.inputs = ["PLLFN_VCO"];
  n.PLLFN_OUTDIV.ranges = bounds(50, 500);
  n.PLLFN_OUTDIV.max = 500 * MHz;
  n.PLLFN.ranges = bounds(50, 500);
  n.PLLFN.max = 500 * MHz;

  n.CLKSEL = mux(["HXT", "LXT", "PLL", "LIRC", "HIRC"], "sysclk_source", "HCLK clock source (HCLKSEL)", "PLL");
  d.sysclk_source = "PLL";
  n.HCLK = div("CLKSEL", DIVS_16, "hclk_div", "HCLK · AHB clock", 200);
  d.hclk_div = 1;
  n.CORE = out("HCLK", "CPU · DMA", 200);
  n.APB0 = div("HCLK", APB_SMALL, "apb0_div", "APB0 · PCLK0", 100);
  d.apb0_div = 2;
  n.APB1 = div("HCLK", APB_SMALL, "apb1_div", "APB1 · PCLK1", 100);
  d.apb1_div = 2;
  n.APB0_TIM = { ...out("APB0", "APB0 timers"), kind: "timer" };
  n.APB1_TIM = { ...out("APB1", "APB1 timers"), kind: "timer" };
  g.system = "HCLK";

  if (usb) {
    n.PLL_DIV2 = div("PLL", [2], null, "PLL ÷ 2 · USB source");
    addUsb(g, {
      sources: ["HIRC48", "PLL_DIV2"],
      defaultSource: "HIRC48",
      divisors: DIVS_16,
      defaultDiv: 1,
      usbHs,
    });
  }
  return g;
}

function buildM333(series, maxFreq, usb = false, usbHs = false) {
  const familyBasis = ["M3333", "M3334", "M33BU"].includes(series)
    ? "m3331 DFP/BSP family structure mapped to this catalog series; independent Nuvoton BSP for this exact series was not found"
    : "m3331 DFP/BSP";
  const g = standardGraph({
    series,
    maxFreq,
    target: 180,
    hirc: 48,
    hircDiv4: true,
    hxt: 12,
    hxtEnabled: true,
    lircKhz: 38.4,
    pllSources: ["HXT", "HIRC_DIV4"],
    pllSource: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nrRaw: 2,
    nfMin: 10,
    nfMax: 253,
    nfScale: 2,
    nfOffset: 4,
    nfRaw: 43,
    outDefault: 2,
    pllOut: 180,
    hclkDiv: 1,
    hclkValues: DIVS_16,
    vcoMin: 200,
    vcoMax: 500,
    apbMax: 90,
    apbValues: APB_SMALL,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC"],
    note: `OpenNuvoton/m3331bsp and NuMicro M33 DFP 1.0.7 ${familyBasis} clk.c / clk.h / clk_reg.h; PLL = FIN × 2 × NF / (NR × NO); M333x HSUSB uses gated HIRC 48 MHz and has no USBSEL/USBDIV register in m3331 clk_reg.h`,
  });
  g.nodes.PLL_INDIV.ranges = bounds(1, 8);
  g.nodes.PLL_OUTDIV.ranges = bounds(50, 500);
  g.nodes.PLL_OUTDIV.max = 500 * MHz;
  g.nodes.PLL.ranges = bounds(50, 500);
  g.nodes.PLL.max = 500 * MHz;

  if (usb) {
    g.nodes.HSUSB_CLK = {
      kind: "gate",
      inputs: ["HIRC"],
      field: "hsusb_clk_en",
      label: "HSUSB PHY · gated HIRC 48 MHz (no USBSEL/USBDIV)",
      solve: true,
    };
    g.defaults.hsusb_clk_en = true;
    g.nodes.PERIPH_USB = out("HSUSB_CLK", usbHs ? "USB HS · 48 MHz" : "USB · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  return g;
}

function buildM3351(series, maxFreq, usb = false, usbHs = false) {
  const g = standardGraph({
    series,
    maxFreq,
    target: 180,
    hirc: 48,
    hircDiv4: true,
    hxt: 12,
    hxtEnabled: true,
    lircKhz: 38.4,
    pllSources: ["HXT", "HIRC_DIV4"],
    pllSource: "HXT",
    nrMin: 0,
    nrMax: 31,
    nrOffset: 1,
    nrRaw: 1,
    nfMin: 10,
    nfMax: 253,
    nfScale: 2,
    nfOffset: 4,
    nfRaw: 13,
    outDefault: 1,
    pllOut: 180,
    hclkDiv: 1,
    hclkValues: DIVS_16,
    vcoMin: 120,
    vcoMax: 320,
    apbMax: 90,
    apbValues: APB_SMALL,
    clkSources: ["HXT", "LXT", "PLL", "LIRC", "HIRC"],
    usb,
    usbHs,
    usbSource: "HIRC",
    usbSources: ["HIRC", "PLL"],
    usbDivValues: DIVS_16,
    usbDivDefault: 1,
    note: "NuMicro M33 DFP 1.0.7 M3351 clk.c / clk.h / clk_reg.h / system_M3351.c; PLL = FIN × 2 × NF / (NR × NO); CLK_EnablePLL supports 30..320 MHz while CLK_SetCoreClock helper clamps 30..144 MHz, conflicting with catalog 180 MHz",
  });
  g.nodes.PLL_INDIV.ranges = bounds(1, 8);
  g.nodes.PLL_OUTDIV.ranges = bounds(30, 320);
  g.nodes.PLL_OUTDIV.max = 320 * MHz;
  g.nodes.PLL.ranges = bounds(30, 320);
  g.nodes.PLL.max = 320 * MHz;
  return g;
}

function buildM55(series, maxFreq, usb = false, usbHs = false) {
  const g = fresh(
    series,
    220,
    "OpenNuvoton/M55M1BSP and NuMicro M55 DFP 3.1.6 M55M1/M5531 clk.c / clk.h / clk_reg.h / system_M55M1.c; HXT 24 MHz, SCLK = source/(SCLKDIV+1), APLL = FIN/INDIV × 2 × (NF + FRDIV/2048) / NO, HCLK0/HCLK1 = SCLK, HCLK2/PCLK divide from SCLK/HCLK0, USB selects HIRC48 or APLL1/2",
  );
  const n = g.nodes;
  const d = g.defaults;

  addSources(g, {
    hirc: 12,
    hirc48: true,
    hxt: 24,
    hxtMin: 4,
    hxtMax: 24,
    hxtEnabled: true,
    lircKhz: 32,
  });

  n.MIRC_1M = osc(1, "MIRC · 1 MHz");
  n.MIRC_2M = osc(2, "MIRC · 2 MHz");
  n.MIRC_4M = osc(4, "MIRC · 4 MHz");
  n.MIRC_8M = osc(8, "MIRC · 8 MHz");
  n.MIRC = {
    ...mux(["MIRC_1M", "MIRC_2M", "MIRC_4M", "MIRC_8M"], "mirc_sel", "MIRC frequency selector (1/2/4/8 MHz)", "1M"),
    keys: ["1M", "2M", "4M", "8M"],
  };
  d.mirc_sel = "1M";
  n.HIRC48_DIV4 = div("HIRC48", [4], null, "HIRC48 ÷ 4 · APLL input");

  addFracPll(g, {
    id: "APLL0",
    label: "APLL0",
    sources: ["HXT", "HIRC", "HIRC48_DIV4"],
    source: "HIRC",
    nr: 2,
    nf: 53,
    out: 2,
  });
  addFracPll(g, {
    id: "APLL1",
    label: "APLL1",
    sources: ["HXT", "HIRC", "HIRC48_DIV4"],
    source: "HIRC",
    nr: 2,
    nf: 28,
    out: 2,
  });

  n.SCLK_MUX = mux(["HIRC", "MIRC", "HIRC48", "HXT", "APLL0"], "sclk_source", "SCLK clock source (SCLKSEL)", "APLL0");
  d.sclk_source = "APLL0";
  n.SCLK_DIV = div("SCLK_MUX", DIVS_16, "sclk_div", "SCLK divider", 220);
  d.sclk_div = 1;
  n.SCLK = out("SCLK_DIV", "SCLK", 220);
  n.ACLK = out("SCLK", "ACLK", 220);
  n.HCLK0 = out("SCLK", "HCLK0", 220);
  n.HCLK1 = out("SCLK", "HCLK1", 220);
  n.HCLK2 = div("SCLK", DIVS_16, "hclk2_div", "HCLK2", 110);
  d.hclk2_div = 2;
  for (let i = 0; i < 4; i++) {
    const id = `PCLK${i}`;
    const field = `pclk${i}_div`;
    n[id] = div("HCLK0", DIVS_16, field, `${id} · APB clock`, 110);
    d[field] = 2;
  }
  n.PCLK4 = div("HCLK2", DIVS_16, "pclk4_div", "PCLK4 · APB clock", 55);
  d.pclk4_div = 2;
  n.PCLK5 = out("ACLK", "PCLK5 · ACLK", 220);
  n.CORE = out("HCLK0", "CPU · DMA", 220);
  g.system = "SCLK";

  if (usb) {
    n.APLL1_DIV2 = div("APLL1", [2], null, "APLL1 ÷ 2 · USB source");
    addUsb(g, {
      sources: ["HIRC48", "APLL1_DIV2"],
      defaultSource: "HIRC48",
      divisors: DIVS_16,
      defaultDiv: 1,
      usbHs,
    });
  }
  return g;
}

function buildNuc980(series, maxFreq) {
  const g = fresh(
    series,
    48,
    "OpenNuvoton/NUC980_NonOS_BSP sys.c/sys.h and NUC980-linux-4.4.y drivers/clk/nuvoton/clk-nuc980-ccf.c / clk-nuc980-apll.c / clk-nuc980-upll.c; XIN = 12 MHz, XIN32K = 32768 Hz, APLL/UPLL = 12 × N / (M × P), SYS mux selects XIN/APLL/UPLL, HCLK/HCLK1/PCLK0/PCLK1 = SYS_CLK/2, PCLK2 = HCLK1/2; catalog 48 MHz ceiling conflicts with documented 264/300 MHz PLL configurations",
  );
  const n = g.nodes;
  const d = g.defaults;

  n.XIN = osc(12, "XIN · 12 MHz");
  n.XIN32K = osc(0.032768, "XIN32K · 32.768 kHz");

  n.APLL_M = numDiv("XIN", "apll_m", "APLL · M (1..64)", 0, 63, { fit: true, scale: 1, offset: 1 });
  d.apll_m = 0;
  n.APLL_N = numMul("APLL_M", "apll_n", "APLL · N (1..128)", 0, 127, { fit: true, scale: 1, offset: 1 });
  d.apll_n = 15;
  n.APLL_P = numDiv("APLL_N", "apll_p", "APLL · P (1..8)", 0, 7, { fit: true, scale: 1, offset: 1 });
  d.apll_p = 3;
  n.APLL = out("APLL_P", "APLL", 300);

  n.UPLL_M = numDiv("XIN", "upll_m", "UPLL · M (1..64)", 0, 63, { fit: true, scale: 1, offset: 1 });
  d.upll_m = 0;
  n.UPLL_N = numMul("UPLL_M", "upll_n", "UPLL · N (1..128)", 0, 127, { fit: true, scale: 1, offset: 1 });
  d.upll_n = 21;
  n.UPLL_P = numDiv("UPLL_N", "upll_p", "UPLL · P (1..8)", 0, 7, { fit: true, scale: 1, offset: 1 });
  d.upll_p = 0;
  n.UPLL = out("UPLL_P", "UPLL", 300);

  n.SYS_MUX = mux(["XIN", "APLL", "UPLL"], "sys_source", "SYS clock source", "APLL");
  d.sys_source = "APLL";
  n.SYS_DIV = div("SYS_MUX", [1, 2], "sys_div", "SYS clock /1 or /2", 300);
  d.sys_div = 1;
  n.SYS_CLK = out("SYS_DIV", "SYS_CLK", 300);
  n.CPU = div("SYS_DIV", [1, 2], "cpu_div", "CPU clock /1 or /2", 300);
  d.cpu_div = 1;
  n.CORE = out("CPU", "CPU · DMA", 300);
  n.HCLK = div("SYS_CLK", [2], null, "HCLK = SYS_CLK / 2", 300);
  n.HCLK1 = div("SYS_CLK", [2], null, "HCLK1 = SYS_CLK / 2", 300);
  n.PCLK0 = div("SYS_CLK", [2], null, "PCLK0 = SYS_CLK / 2", 300);
  n.PCLK1 = div("SYS_CLK", [2], null, "PCLK1 = SYS_CLK / 2", 300);
  n.PCLK2 = div("HCLK1", [2], null, "PCLK2 = HCLK1 / 2", 300);
  g.system = "SYS_CLK";
  return g;
}

function buildDual(series, maxFreq, cfg) {
  return dualGraph({
    series,
    maxFreq,
    target: cfg.target,
    hclkMax: cfg.hclkMax,
    apbMax: cfg.apbMax,
    defaultClk: cfg.defaultClk ?? "PLL0",
    pll0: cfg.pll0,
    pll1: cfg.pll1,
    pll0Mhz: cfg.pll0Mhz,
    pll1Mhz: cfg.pll1Mhz,
    usb: cfg.usb,
    usbHs: cfg.usbHs,
    note: cfg.note,
    hirc: cfg.hirc ?? 12,
    lircKhz: cfg.lircKhz ?? 10,
  });
}

function buildNoPll(series, maxFreq, target, opts = {}) {
  return noPllGraph({
    series,
    maxFreq,
    target,
    hirc: opts.hirc ?? 48,
    hxt: opts.hxt ?? 12,
    hxtMin: opts.hxtMin ?? 4,
    hxtMax: opts.hxtMax ?? 24,
    lircKhz: opts.lircKhz ?? 38.4,
    hclkMax: opts.hclkMax ?? Math.max(maxFreq, target),
    apbMax: opts.apbMax ?? Math.max(maxFreq, target),
    usb: opts.usb ?? false,
    usbHs: opts.usbHs ?? false,
    note: opts.note,
  });
}

export function resolve(row, ctx = {}) {
  const series = String(ctx.series || row?.series || "").trim().toUpperCase();
  const part = String(ctx.part || row?.internal_mcu || row?.part_number || "").trim().toUpperCase();
  const maxFreq = Number(ctx.maxFreq || row?.max_freq_mhz) || 48;
  const usb = Boolean(ctx.usb || row?.periph_counts?.usb_fs || row?.periph_counts?.usb_hs);
  const usbHs = Boolean(ctx.usbHs || row?.periph_counts?.usb_hs);

  if (["M031", "M032", "M091"].includes(series)) {
    return buildM031(series, maxFreq, 48, usb, usbHs);
  }
  if (["M051", "M052", "M054", "M058", "MINI51"].includes(series)) {
    return buildM051(series, maxFreq);
  }
  if (series === "M056") return buildM056(series, maxFreq);

  if (series === "M470") {
    if (/^M479/.test(part)) return buildM480(series, maxFreq, 72, false, false);
    if (/^M471(MD|R1|SE)/.test(part)) return buildM4(series, maxFreq, 72);
    if (/^M471/.test(part)) return buildM031(series, maxFreq, 72, false, false);
    return buildM480(series, maxFreq, 72, false, false);
  }
  if (["M071M", "M071QV"].includes(series)) return buildM071(series, maxFreq, false);
  if (series === "M071R1S") return buildM071(series, maxFreq, true);
  if (series === "NUC121") return buildNuc121(series, maxFreq, usb);

  if (["M430", "M450"].includes(series)) return buildM4(series, maxFreq, 72);
  if (series === "M4521") return buildM4(series, maxFreq, 48);

  if (series === "M250") return buildM250(series, maxFreq, usb, usbHs);
  if (series === "M2L0") return buildCompact(series, maxFreq, 72, usb, usbHs);

  if ([
    "M200", "M2A0", "M2U0", "CM1003", "CM2003", "CM2052", "CM2053",
    "CM2U51", "CM2U54", "CM3033", "CM3034", "I9160", "I9361", "I94_4", "I94_6",
  ].includes(series)) {
    return buildCompact(series, maxFreq, 48, usb, usbHs);
  }

  if (["M231K", "M231L", "M231N", "M231S", "M231T", "M2351", "M261"].includes(series)) {
    return buildM235x(series, maxFreq, 64);
  }
  if (series === "M2354") return buildM235x(series, maxFreq, 96);

  if (series === "M480") return buildM480(series, maxFreq, 192, usb, usbHs);

  if (series === "M460") return buildM460(series, maxFreq, usb, usbHs);
  if (["M3333", "M3334", "M33BU"].includes(series)) return buildM333(series, maxFreq, usb, usbHs);
  if (series === "M3351") return buildM3351(series, maxFreq, usb, usbHs);
  if (["M5531", "M55M1"].includes(series)) return buildM55(series, maxFreq, usb, usbHs);

  if (series === "NUC980") return buildNuc980(series, maxFreq);

  if (series === "AX58200") {
    return buildDual(series, maxFreq, {
      target: 192,
      hclkMax: 192,
      apbMax: 96,
      defaultClk: "PLL0",
      pll0Mhz: 192,
      pll0: { nrRaw: 1, nfRaw: 30, out: 2 },
      pll1Mhz: 96,
      pll1: { nrRaw: 1, nfRaw: 30, out: 4 },
      usb,
      usbHs,
      note: "unverified catalog-frequency placeholder; no AX58200 CLK register map/BSP source was verified, so PLL/mux branches are not per-register evidence",
    });
  }

  if (["MA35D0", "MA35D1", "MA35D2", "MA35H0", "N9H30", "N9H30XXXIIM", "N9H31", "NUC970", "NUC990"].includes(series)) {
    const note = series.startsWith("MA35")
      ? "unverified catalog-frequency placeholder; local MA35D1_RTP DFP fixes the RTP-M4 SystemCoreClock at 180 MHz and does not establish the MA35 A35 main-domain clock tree or the catalog 48 MHz limit"
      : "unverified catalog-frequency placeholder; no Nuvoton official CLK register map/system clock driver was verified for this exact series";
    return buildDual(series, maxFreq, {
      target: 48,
      hclkMax: 48,
      apbMax: 48,
      defaultClk: "HIRC48",
      pll0Mhz: 192,
      pll0: { nrRaw: 1, nfRaw: 30, out: 2 },
      pll1Mhz: 96,
      pll1: { nrRaw: 1, nfRaw: 30, out: 4 },
      usb,
      usbHs,
      note,
    });
  }

  if (series === "M0A2") {
    return buildNoPll(series, maxFreq, 48, {
      hirc: 48,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      lircKhz: 38.4,
      hclkMax: 50,
      apbMax: 50,
      note: "Nuvoton M0A2 TRM · Clock Controller (CLK) chapter; no-PLL HIRC48 template",
    });
  }
  if (["MG51", "ML51", "MS51", "MUG51", "N76E", "N76S"].includes(series)) {
    return buildNoPll(series, maxFreq, 24, {
      hirc: 24,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      lircKhz: 10,
      hclkMax: 24,
      apbMax: 24,
      note: "Nuvoton 8051-series CLK template; local DFP/BSP clock detail pending",
    });
  }
  if (["ML5156", "ML56"].includes(series)) {
    return buildNoPll(series, maxFreq, 48, {
      hirc: 48,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      lircKhz: 10,
      hclkMax: 48,
      apbMax: 48,
      note: "Nuvoton ML5156/ML56 TRM · Clock Controller (CLK) chapter; no-PLL template",
    });
  }
  if (["NDA102", "NM1120", "NM1200", "NM1500", "NSC128", "N574F128", "N574F1K5"].includes(series)) {
    return buildNoPll(series, maxFreq, 48, {
      hirc: 48,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      lircKhz: 10,
      hclkMax: 50,
      apbMax: 50,
      note: "family-level Nuvoton CLK template; local DFP/BSP clock detail pending",
    });
  }
  if (series === "NUC029AE") {
    return buildNoPll(series, maxFreq, 48, {
      hirc: 48,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      lircKhz: 10,
      hclkMax: 50,
      apbMax: 50,
      note: "Nuvoton NUC029AE TRM · Clock Controller (CLK) chapter; no-PLL HIRC48 template",
    });
  }

  if (["NUC029AN", "NUC029XDE"].includes(series)) {
    return legacyPll(series, maxFreq, {
      target: 48,
      hirc: 22.1184,
      hircDiv4: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 30,
      outDefault: 4,
      pllOut: 48,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 48,
    });
  }

  if (series === "NUC125" || series === "NUC126") {
    return legacyPll(series, maxFreq, {
      target: 72,
      hirc: 22.1184,
      hircDiv4: true,
      hirc48: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 1,
      nfRaw: 34,
      outDefault: 2,
      pllOut: 72,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 72,
      usb,
      usbSource: "HIRC48",
      usbSources: ["HIRC48"],
    });
  }
  if (series === "NUC1264") {
    return legacyPll(series, maxFreq, {
      target: 48,
      hirc: 22.1184,
      hircDiv4: true,
      hirc48: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 30,
      outDefault: 4,
      pllOut: 48,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 48,
    });
  }

  if (["NUC100", "NUC120", "NUC130", "NUC140", "NUC200", "NUC220", "NUC230", "NUC240"].includes(series)) {
    return legacyPll(series, maxFreq, {
      target: 72,
      hirc: 22.1184,
      hircDiv4: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 22,
      outDefault: 2,
      pllOut: 72,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 72,
      usb: series === "NUC240" && usb,
      usbSource: "PLL",
      usbSources: ["PLL"],
      usbDivValues: [1, 1.5, 2, 3, 4, 6],
      usbDivDefault: 1.5,
    });
  }
  if (series === "NUC472") {
    return legacyPll(series, maxFreq, {
      target: 84,
      hirc: 22.1184,
      hircDiv4: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 26,
      outDefault: 2,
      pllOut: 84,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 84,
    });
  }
  if (series === "NUC505") {
    return legacyPll(series, maxFreq, {
      target: 100,
      hirc: 22.1184,
      hircDiv4: true,
      hirc48: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 1,
      nfRaw: 48,
      outDefault: 2,
      pllOut: 100,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 100,
      usb,
      usbSource: "HIRC48",
      usbSources: ["HIRC48"],
    });
  }
  if (series === "NANO100") {
    return legacyPll(series, maxFreq, {
      target: 42,
      hirc: 12,
      hircDiv4: false,
      hirc48: true,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hxtEnabled: true,
      lircKhz: 10,
      nrRaw: 0,
      nfRaw: 26,
      outDefault: 4,
      pllOut: 42,
      hclkDiv: 1,
      vcoMin: 100,
      vcoMax: 200,
      apbMax: 42,
      usb,
      usbSource: "HIRC48",
      usbSources: ["HIRC48"],
    });
  }

  if (maxFreq <= 24) {
    return buildNoPll(series || "Nuvoton", maxFreq, maxFreq, {
      hirc: 24,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hclkMax: maxFreq,
      apbMax: maxFreq,
    });
  }
  if (maxFreq <= 50) {
    return buildNoPll(series || "Nuvoton", maxFreq, 48, {
      hirc: 48,
      hxt: 12,
      hxtMin: 4,
      hxtMax: 24,
      hclkMax: Math.max(maxFreq, 48),
      apbMax: Math.max(maxFreq, 48),
    });
  }
  return buildCompact(series || "Nuvoton", maxFreq, maxFreq, usb, usbHs);
}
