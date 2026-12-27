import { MHz, bounds, osc, out, mux, div, numMul, base } from "../clock-profiles.mjs";

export const vendor = "Renesas (瑞萨)";

const LOW_HZ = 32768;
const KR = 1000;
const RA0_REF = "Renesas RA0E1/RA0E2/RA0E3/RA0L1 User's Manual: Hardware · CGC / Clock Generation Circuit; FSP 6.7.0 BSP clock tree";
const RA2_REF = "Renesas RA2A1/RA2A2/RA2E1/RA2E2/RA2E3/RA2L1/RA2L2/RA2T1 User's Manual: Hardware · CGC / Clock Generation Circuit; FSP 6.7.0 BSP clock tree";
const RA4_REF = "Renesas RA4C1/RA4E1/RA4E2/RA4L1/RA4M1/RA4M2/RA4M3/RA4T1/RA4W1 User's Manual: Hardware · CGC / Clock Generation Circuit; FSP 6.7.0 BSP clock tree";
const RA6_REF = "Renesas RA6E1/RA6E2/RA6M1/RA6M2/RA6M3/RA6M4/RA6M5/RA6T1/RA6T2/RA6T3 User's Manual: Hardware · CGC / Clock Generation Circuit; FSP 6.7.0 BSP clock tree";
const RA8_REF = "Renesas RA8D1/RA8D2/RA8E1/RA8E2/RA8M1/RA8M2/RA8P1/RA8T1/RA8T2 User's Manual: Hardware · CGC / Clock Generation Circuit; FSP 6.7.0 BSP clock tree · PCLKE (RA8 only; no PCLKF) · USBHS U60CK";

function fresh(reference, target, system = "ICLK") {
  const g = base(reference, target, "auto", "main");
  g.system = system;
  g.scope = "main";
  return g;
}

function addFrequencyMux(g, id, freqs, field, label, defaultFreq) {
  const ids = [];
  for (const f of freqs) {
    const child = `${id}_${String(f).replace(".", "_")}M`;
    g.nodes[child] = osc(f, `${label} · ${f} MHz`);
    ids.push(child);
  }
  const fallback = `${id}_${String(defaultFreq).replace(".", "_")}M`;
  g.nodes[id + "_MUX"] = mux(ids, field, label, fallback);
  g.nodes[id] = out(id + "_MUX", label);
  g.defaults[field] = fallback;
  return id;
}

function addMain(g, mhz, maxMhz, label = "MAIN", minMhz = 1) {
  g.nodes[label] = {
    ...osc(mhz, `${label} · main crystal`),
    field: "hse_enabled",
    tune: "hse_mhz",
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(minMhz, maxMhz),
  };
  g.defaults.hse_mhz = mhz;
  return label;
}

function addSub(g, label = "SUB") {
  g.nodes[label] = {
    kind: "osc",
    hz: LOW_HZ,
    label: `${label} · sub-clock crystal`,
    field: "lse_enabled",
    tune: "lse_khz",
    pins: "OSC_LSE",
    solve: true,
    unit: KR,
  };
  g.defaults.lse_enabled = false;
  g.defaults.lse_khz = 32.768;
  return label;
}

function addLoco(g, label = "LOCO") {
  g.nodes[label] = { kind: "osc", hz: LOW_HZ, label: `${label} · 32.768 kHz` };
  return label;
}

function chooseDiv(freq, limit, divisors = [1, 2, 4, 8, 16, 32, 64]) {
  return divisors.find((d) => freq / d <= limit + 1e-9) ?? divisors[divisors.length - 1];
}

function addBusDiv(g, id, input, field, label, values, limit, divisor) {
  g.nodes[id] = div(input, values, field, label, limit);
  g.defaults[field] = divisor;
  return id;
}

function addUsbPath(g, { source, sourceField = "usb_source", divField = "usb_div", values = [1], divisor = 1, label = "USB · 48 MHz" }) {
  g.nodes.USBCLK_MUX = mux(source, sourceField, "USB clock source", source[source.length - 1]);
  if (values.length > 1) {
    g.nodes.USBCLK_DIV = div("USBCLK_MUX", values, divField, "USBCLK divider");
    g.defaults[divField] = divisor;
    g.nodes.PERIPH_USB = out("USBCLK_DIV", label);
  } else {
    g.nodes.PERIPH_USB = out("USBCLK_MUX", label);
  }
  g.usb = "PERIPH_USB";
  return g;
}

function addPll(g, { id, sourceInputs, sourceField, sourceDefault, preValues, preField, preDefault, mulField, mulMin, mulMax, mulStep, mulDefault, outMin, outMax, ranges }) {
  g.nodes[id + "_SRC"] = mux(sourceInputs, sourceField, `${id} source`, sourceDefault);
  g.nodes[id + "_PRE"] = div(id + "_SRC", preValues, preField, `${id} pre-divider`);
  g.defaults[preField] = preDefault;
  const node = {
    ...numMul(id + "_PRE", mulField, `${id} · feedback multiplier`, mulMin, mulMax, { step: mulStep, fit: true, max: outMax }),
    ranges: ranges ?? bounds(outMin, outMax),
  };
  g.nodes[id] = node;
  g.defaults[mulField] = mulDefault;
  return id;
}

/* RA0: HOCO/MOCO/LOCO or MAIN/SUB select the system clock directly. */
function buildRa0(row, ctx, part) {
  const maxFreq = Number(ctx.maxFreq) || 32;
  const target = maxFreq;
  const g = fresh(RA0_REF, target, "ICLK");
  const n = g.nodes;
  const d = g.defaults;
  Object.assign(d, {
    hoco_freq: "HOCO_32M",
    sysclk_source: "HOCO_DIV",
    hoco_div: 1,
    moco_div: 1,
    main_div: 1,
    iclk_div: 1,
    hse_enabled: false,
    hse_mhz: 20,
    lse_enabled: false,
    lse_khz: 32.768,
  });

  if (/^R7FA0E3/.test(part)) {
    // RA0E3 has HOCO and LOCO only; no MOCO, main crystal or sub-clock.
    n.HOCO = osc(32, "HOCO · 32 MHz");
    addLoco(g);
    addBusDiv(g, "HOCO_DIV", "HOCO", "hoco_div", "HOCO divider", [1, 2, 4, 8, 16, 32], 32, 1);
    n.ICLK_MUX = mux(["HOCO_DIV", "LOCO"], "sysclk_source", "ICLK source", "HOCO_DIV");
  } else {
    addFrequencyMux(g, "HOCO", [24, 32], "hoco_freq", "HOCO", 32);
    n.MOCO = osc(4, "MOCO · 4 MHz");
    addMain(g, 20, 20, "MAIN");
    addSub(g, "SUB");
    addLoco(g);
    addBusDiv(g, "HOCO_DIV", "HOCO", "hoco_div", "HOCO divider", [1, 2, 4, 8, 16, 32], 32, 1);
    addBusDiv(g, "MOCO_DIV", "MOCO", "moco_div", "MOCO divider", [1, 2, 4], 4, 1);
    n.MAIN_DIV = div("MAIN", [1, 2, 4, 8, 16], "main_div", "MAIN divider", 20);
    d.main_div = 1;
    n.ICLK_MUX = mux(["HOCO_DIV", "MOCO_DIV", "MAIN_DIV", "SUB", "LOCO"], "sysclk_source", "ICLK source", "HOCO_DIV");
  }

  addBusDiv(g, "ICLK", "ICLK_MUX", "iclk_div", "ICLK", [1, 2, 4, 8, 16, 32], 32, 1);
  n.PCLKB = out("ICLK", "PCLKB · shared with ICLK", 32);
  return g;
}

/* RA2: clock.source fans out to ICLK/PCLKB/PCLKD; RA2A1 also has FCLK.
   FSP 6.7.0: RA2E2 omits XTAL/SUB; RA2T1 omits SUB; RA2A2 PLL is not a system clock source. */
function buildRa2(row, ctx, part) {
  const maxFreq = Number(ctx.maxFreq) || 48;
  const target = maxFreq;
  const g = fresh(RA2_REF, target, "ICLK");
  const n = g.nodes;
  const d = g.defaults;
  const hasXtal = !/^R7FA2E2/.test(part);
  const hasSub = !/^R7FA2(E2|T1)/.test(part);
  const hasFclk = /^R7FA2A1/.test(part);
  const usb = Boolean(ctx.usb);

  addFrequencyMux(g, "HOCO", [24, 32, 48, 64], "hoco_freq", "HOCO", 48);
  n.MOCO = osc(8, "MOCO · 8 MHz");
  addLoco(g);
  if (hasXtal) addMain(g, 20, 20, "MAIN");
  if (hasSub) addSub(g, "SUB");
  Object.assign(d, {
    hse_enabled: false,
    hse_mhz: 20,
    lse_enabled: false,
    lse_khz: 32.768,
    sysclk_source: "HOCO",
    iclk_div: 1,
    pclkb_div: 2,
    pclkd_div: 1,
  });

  const inputs = ["HOCO", "MOCO", "LOCO"];
  if (hasXtal) inputs.push("MAIN");
  if (hasSub) inputs.push("SUB");
  n.CLOCK_MUX = mux(inputs, "sysclk_source", "Clock source", "HOCO");
  const divs = [1, 2, 4, 8, 16, 32, 64];
  addBusDiv(g, "ICLK", "CLOCK_MUX", "iclk_div", "ICLK", divs, 48, 1);
  addBusDiv(g, "PCLKB", "CLOCK_MUX", "pclkb_div", "PCLKB", divs, 32, 2);
  addBusDiv(g, "PCLKD", "CLOCK_MUX", "pclkd_div", "PCLKD", divs, 64, 1);
  if (hasFclk) addBusDiv(g, "FCLK", "CLOCK_MUX", "fclk_div", "FCLK", divs, 32, 2);

  if (usb) {
    // RA2A1/RA2L2 derive UCLK directly from HOCO 48 MHz.
    d.hoco_freq = "HOCO_48M";
    n.PERIPH_USB = out("HOCO", "USB · 48 MHz (HOCO)");
    g.usb = "PERIPH_USB";
  }
  return g;
}

// FSP 6.7.0: RA4E1/M2/M3 have two PLLs; the other RA4 variants expose one PLL.
// RA4M1/W1 have XTAL as their only PLL source; other RA4 variants also allow HOCO.
function ra4Config(part, maxFreq) {
  if (/^R7FA4M1/.test(part)) return { kind: "ra4", target: 48, hoco: [24, 32, 48, 64], hocoDefault: 48, xtalMax: 20, xtalDefault: 12, hasPll2: false, usb: false, pllPre: [2, 4], pllPreDefault: 2, pllMul: { min: 8, max: 31, step: 1, default: 8 }, pllRange: [24, 64], pp: false, bus: { iclk: 48, pclka: 48, pclkb: 32, pclkc: 64, pclkd: 64, fclk: 32 } };
  if (/^R7FA4W1/.test(part)) return { kind: "ra4", target: 48, hoco: [24, 32, 48, 64], hocoDefault: 48, xtalMax: 20, xtalDefault: 12, hasPll2: false, usb: true, pllPre: [2, 4], pllPreDefault: 2, pllMul: { min: 8, max: 31, step: 1, default: 8 }, pllRange: [24, 64], pp: false, bus: { iclk: 48, pclka: 48, pclkb: 32, pclkc: 64, pclkd: 64, fclk: 32 } };
  if (/^R7FA4C1/.test(part)) return { kind: "ra4", target: 80, hoco: [24, 32, 40, 48, 64, 80], hocoDefault: 48, xtalMax: 20, xtalDefault: 20, hasPll2: false, usb: false, pllPre: [1, 4, 6], pllPreDefault: 1, pllMul: { min: 4, max: 15.5, step: 0.5, default: 4 }, pllRange: [24, 80], pp: true, bus: { iclk: 80, pclka: 80, pclkb: 40, pclkc: 48, pclkd: 80, fclk: 48 } };
  if (/^R7FA4L1/.test(part)) return { kind: "ra4", target: 80, hoco: [24, 32, 40, 48, 64, 80], hocoDefault: 48, xtalMax: 20, xtalDefault: 20, hasPll2: false, usb: true, pllPre: [1, 4, 6], pllPreDefault: 1, pllMul: { min: 4, max: 15.5, step: 0.5, default: 4 }, pllRange: [24, 80], pp: true, bus: { iclk: 80, pclka: 80, pclkb: 40, pclkc: 48, pclkd: 80, fclk: 48 } };
  if (/^R7FA4E2/.test(part)) return { kind: "ra4", target: 96, maxTarget: 100, hoco: [16, 18, 20], hocoDefault: 20, xtalMax: 24, xtalDefault: 24, hasPll2: false, usb: true, pllPre: [1, 2, 3], pllPreDefault: 2, pllMul: { min: 10, max: 30, step: 0.5, default: 16 }, pllRange: [100, 240], pp: false, bus: { iclk: 100, pclka: 100, pclkb: 50, pclkc: 50, pclkd: 100, fclk: 50 } };
  if (/^R7FA4T1/.test(part)) return { kind: "ra4", target: 100, hoco: [16, 18, 20], hocoDefault: 20, xtalMax: 24, xtalDefault: 20, hasPll2: false, usb: false, pllPre: [1, 2, 3], pllPreDefault: 1, pllMul: { min: 10, max: 30, step: 0.5, default: 10 }, pllRange: [100, 240], pp: false, bus: { iclk: 100, pclka: 100, pclkb: 50, pclkc: 50, pclkd: 100, fclk: 50 } };
  if (/^R7FA4(E1|M2|M3)/.test(part)) return { kind: "ra4", target: 100, hoco: [16, 18, 20], hocoDefault: 20, xtalMax: 24, xtalDefault: 20, hasPll2: true, usb: true, pllPre: [1, 2, 3], pllPreDefault: 1, pllMul: { min: 10, max: 30, step: 0.5, default: 10 }, pllRange: [100, 200], pp: false, bus: { iclk: 100, pclka: 100, pclkb: 50, pclkc: 50, pclkd: 100, fclk: 50 } };
  if (maxFreq === 48) return { kind: "ra4", target: 48, hoco: [24, 32, 48, 64], hocoDefault: 48, xtalMax: 20, xtalDefault: 12, hasPll2: false, usb: false, pllPre: [2, 4], pllPreDefault: 2, pllMul: { min: 8, max: 31, step: 1, default: 8 }, pllRange: [24, 64], pp: false, bus: { iclk: 48, pclka: 48, pclkb: 32, pclkc: 64, pclkd: 64, fclk: 32 } };
  if (maxFreq === 80) return { kind: "ra4", target: 80, hoco: [24, 32, 40, 48, 64, 80], hocoDefault: 48, xtalMax: 20, xtalDefault: 20, hasPll2: false, usb: false, pllPre: [1, 4, 6], pllPreDefault: 1, pllMul: { min: 4, max: 15.5, step: 0.5, default: 4 }, pllRange: [24, 80], pp: true, bus: { iclk: 80, pclka: 80, pclkb: 40, pclkc: 48, pclkd: 80, fclk: 48 } };
  return { kind: "ra4", target: 100, hoco: [16, 18, 20], hocoDefault: 20, xtalMax: 24, xtalDefault: 20, hasPll2: false, usb: false, pllPre: [1, 2, 3], pllPreDefault: 1, pllMul: { min: 10, max: 30, step: 0.5, default: 10 }, pllRange: [100, 240], pp: false, bus: { iclk: 100, pclka: 100, pclkb: 50, pclkc: 50, pclkd: 100, fclk: 50 } };
}

function buildRa4(row, ctx, part) {
  const cfg = ra4Config(part, Number(ctx.maxFreq) || 0);
  const maxFreq = Number(ctx.maxFreq) || (cfg.maxTarget ?? cfg.target);
  const target = cfg.target;
  const g = fresh(RA4_REF, target, "ICLK");
  const n = g.nodes;
  const d = g.defaults;
  const usb = Boolean(ctx.usb);

  addFrequencyMux(g, "HOCO", cfg.hoco, "hoco_freq", "HOCO", cfg.hocoDefault);
  n.MOCO = osc(8, "MOCO · 8 MHz");
  addLoco(g);
  addMain(g, cfg.xtalDefault, cfg.xtalMax, "MAIN");
  addSub(g, "SUB");

  const pllSourceDefault = "MAIN";
  const pllSourceInputs = cfg.target === 48 ? ["MAIN"] : ["MAIN", "HOCO"];
  addPll(g, {
    id: "PLL",
    sourceInputs: pllSourceInputs,
    sourceField: "pll_source",
    sourceDefault: pllSourceDefault,
    preValues: cfg.pllPre,
    preField: "pll_pre_div",
    preDefault: cfg.pllPreDefault,
    mulField: "pll_mul",
    mulMin: cfg.pllMul.min,
    mulMax: cfg.pllMul.max,
    mulStep: cfg.pllMul.step,
    mulDefault: cfg.pllMul.default,
    outMin: cfg.pllRange[0],
    outMax: cfg.pllRange[1],
  });

  if (cfg.hasPll2) {
    addPll(g, {
      id: "PLL2",
      sourceInputs: ["MAIN", "HOCO"],
      sourceField: "pll2_source",
      sourceDefault: "MAIN",
      preValues: [1, 2, 3],
      preField: "pll2_pre_div",
      preDefault: 1,
      mulField: "pll2_mul",
      mulMin: 10,
      mulMax: 30,
      mulStep: 0.5,
      mulDefault: 12,
      outMin: 120,
      outMax: 240,
    });
  }

  Object.assign(d, {
    hse_enabled: cfg.target === 48 ? false : true,
    hse_mhz: cfg.xtalDefault,
    lse_enabled: false,
    lse_khz: 32.768,
    pll_source: pllSourceDefault,
    pll_pre_div: cfg.pllPreDefault,
    pll_mul: cfg.pllMul.default,
    sysclk_source: cfg.target === 48 ? "HOCO" : "PLL",
    iclk_div: cfg.target === 48 ? 1 : cfg.target === 80 ? 1 : 2,
    pclka_div: cfg.target === 48 ? 1 : cfg.target === 80 ? 1 : 2,
    pclkb_div: cfg.target === 48 ? 2 : cfg.target === 80 ? 2 : 4,
    pclkc_div: cfg.target === 48 ? 1 : cfg.target === 80 ? 2 : 4,
    pclkd_div: cfg.target === 48 ? 1 : cfg.target === 80 ? 1 : 2,
    fclk_div: cfg.target === 48 ? 2 : cfg.target === 80 ? 2 : 4,
  });
  if (cfg.hasPll2) {
    d.pll2_source = "MAIN";
    d.pll2_pre_div = 1;
    d.pll2_mul = 12;
  }

  const sysInputs = ["HOCO", "MOCO", "LOCO", "MAIN", "SUB", "PLL"];
  n.SYS_MUX = mux(sysInputs, "sysclk_source", "System clock source", d.sysclk_source);
  const divs = [1, 2, 4, 8, 16, 32, 64];
  addBusDiv(g, "ICLK", "SYS_MUX", "iclk_div", "ICLK", divs, cfg.bus.iclk, d.iclk_div);
  addBusDiv(g, "PCLKA", "SYS_MUX", "pclka_div", "PCLKA", divs, cfg.bus.pclka, d.pclka_div);
  addBusDiv(g, "PCLKB", "SYS_MUX", "pclkb_div", "PCLKB", divs, cfg.bus.pclkb, d.pclkb_div);
  addBusDiv(g, "PCLKC", "SYS_MUX", "pclkc_div", "PCLKC", divs, cfg.bus.pclkc, d.pclkc_div);
  addBusDiv(g, "PCLKD", "SYS_MUX", "pclkd_div", "PCLKD", divs, cfg.bus.pclkd, d.pclkd_div);
  addBusDiv(g, "FCLK", "SYS_MUX", "fclk_div", "FCLK", divs, cfg.bus.fclk, d.fclk_div);

  if (usb) {
    if (cfg.target === 48) {
      addUsbPath(g, { source: ["HOCO", "PLL"], sourceField: "usb_source", values: [1], label: "USB · 48 MHz" });
      d.usb_source = "HOCO";
    } else if (cfg.target === 80) {
      addUsbPath(g, { source: ["HOCO", "PLL"], sourceField: "usb_source", values: [1], label: "USB · 48 MHz" });
      d.usb_source = "HOCO";
    } else if (cfg.hasPll2) {
      addUsbPath(g, { source: ["PLL", "PLL2"], sourceField: "usb_source", values: [3, 4, 5], divisor: 5, label: "USB · 48 MHz" });
      d.usb_source = "PLL2";
    } else {
      // RA4E2 has one PLL: PLL 192 MHz / 2 gives ICLK 96 MHz and / 4 gives USB 48 MHz.
      addUsbPath(g, { source: ["PLL"], sourceField: "usb_source", values: [3, 4, 5], divisor: 4, label: "USB · 48 MHz" });
      d.usb_source = "PLL";
    }
  }
  return g;
}

// FSP 6.7.0: RA6E1/M4/M5/T2 have two PLLs; the other RA6 variants expose one PLL.
// RA6T2 omits SUB; RA6M5 has a U60CK node in FSP, but catalog entries expose USB FS only, so no USBHS target is added.
function ra6Config(part, maxFreq, usb) {
  if (/^R7FA6T2/.test(part) || maxFreq === 240) {
    return { target: 240, pllRange: [120, 240], pllMin: 120, pllMax: 240, hasPll2: true, hasBclk: false, hasSub: false, directUsb: false };
  }
  if (maxFreq === 120 || /^R7FA6(T1|M[123])/.test(part)) {
    return { target: 120, pllRange: [120, 240], pllMin: 120, pllMax: 240, hasPll2: false, hasBclk: /^R7FA6M[123]/.test(part), hasSub: true, directUsb: /^R7FA6M1/.test(part) };
  }
  if (/^R7FA6(E2|T3)/.test(part)) {
    return { target: 192, maxTarget: 200, pllRange: [120, 240], pllMin: 120, pllMax: 240, hasPll2: false, hasBclk: false, hasSub: true, directUsb: false, defaultPll: 192, defaultHoco: 16 };
  }
  if (maxFreq === 200 || /^R7FA6(E1|M[45])/.test(part)) {
    return { target: 200, pllRange: [120, 200], pllMin: 120, pllMax: 200, hasPll2: /^R7FA6(E1|M[45])/.test(part), hasBclk: /^R7FA6M[45]/.test(part), hasSub: true, directUsb: false };
  }
  return { target: 200, pllRange: [120, 240], pllMin: 120, pllMax: 240, hasPll2: false, hasBclk: false, hasSub: true, directUsb: false };
}

function buildRa6(row, ctx, part) {
  const cfg = ra6Config(part, Number(ctx.maxFreq) || 0, Boolean(ctx.usb));
  const maxFreq = Number(ctx.maxFreq) || (cfg.maxTarget ?? cfg.target);
  const g = fresh(RA6_REF, cfg.target, "ICLK");
  const n = g.nodes;
  const d = g.defaults;
  const usb = Boolean(ctx.usb);
  const hocoDefault = cfg.defaultHoco ?? 20;
  const pllMulDefault = cfg.defaultPll ? 12 : (cfg.target === 120 ? 12 : cfg.target === 240 ? 12 : cfg.target === 200 && cfg.hasPll2 ? 10 : 10);
  const pllDefault = cfg.defaultPll ?? (cfg.target === 120 ? 240 : cfg.target === 240 ? 240 : 200);

  addFrequencyMux(g, "HOCO", [16, 18, 20], "hoco_freq", "HOCO", hocoDefault);
  n.MOCO = osc(8, "MOCO · 8 MHz");
  addLoco(g);
  addMain(g, 24, 24, "MAIN");
  if (cfg.hasSub) addSub(g, "SUB");

  addPll(g, {
    id: "PLL",
    sourceInputs: ["MAIN", "HOCO"],
    sourceField: "pll_source",
    sourceDefault: "HOCO",
    preValues: [1, 2, 3],
    preField: "pll_pre_div",
    preDefault: 1,
    mulField: "pll_mul",
    mulMin: 10,
    mulMax: 30,
    mulStep: 0.5,
    mulDefault: pllMulDefault,
    outMin: cfg.pllRange[0],
    outMax: cfg.pllRange[1],
  });
  if (cfg.hasPll2) {
    addPll(g, {
      id: "PLL2",
      sourceInputs: ["MAIN", "HOCO"],
      sourceField: "pll2_source",
      sourceDefault: "HOCO",
      preValues: [1, 2, 3],
      preField: "pll2_pre_div",
      preDefault: 1,
      mulField: "pll2_mul",
      mulMin: 10,
      mulMax: 30,
      mulStep: 0.5,
      mulDefault: 12,
      outMin: 120,
      outMax: 240,
    });
  }

  Object.assign(d, {
    hse_enabled: false,
    hse_mhz: 24,
    lse_enabled: false,
    lse_khz: 32.768,
    pll_source: "HOCO",
    pll_pre_div: 1,
    pll_mul: pllMulDefault,
    sysclk_source: "PLL",
  });
  if (cfg.hasPll2) {
    d.pll2_source = "HOCO";
    d.pll2_pre_div = 1;
    d.pll2_mul = 12;
  }

  const sysInputs = ["HOCO", "MOCO", "LOCO", "MAIN"];
  if (cfg.hasSub) sysInputs.push("SUB");
  sysInputs.push("PLL");
  n.SYS_MUX = mux(sysInputs, "sysclk_source", "System clock source", "PLL");

  const divs = [1, 2, 4, 8, 16, 32, 64];
  const bus = cfg.target === 120
    ? { iclk: 120, pclka: 120, pclkb: 60, pclkc: 60, pclkd: 120, fclk: 60 }
    : cfg.target === 240
      ? { iclk: 240, pclka: 120, pclkb: 60, pclkc: 60, pclkd: 120, fclk: 60 }
      : { iclk: 200, pclka: 100, pclkb: 50, pclkc: 50, pclkd: 100, fclk: 50 };
  const defs = cfg.target === 120
    ? { iclk: 2, pclka: 2, pclkb: 4, pclkc: 4, pclkd: 2, fclk: 4 }
    : cfg.target === 240
      ? { iclk: 1, pclka: 2, pclkb: 4, pclkc: 4, pclkd: 2, fclk: 4 }
      : { iclk: cfg.target === 192 ? 1 : 1, pclka: 2, pclkb: 4, pclkc: 4, pclkd: 2, fclk: 4 };
  Object.assign(d, {
    iclk_div: defs.iclk,
    pclka_div: defs.pclka,
    pclkb_div: defs.pclkb,
    pclkc_div: defs.pclkc,
    pclkd_div: defs.pclkd,
    fclk_div: defs.fclk,
  });
  addBusDiv(g, "ICLK", "SYS_MUX", "iclk_div", "ICLK", divs, bus.iclk, defs.iclk);
  addBusDiv(g, "PCLKA", "SYS_MUX", "pclka_div", "PCLKA", divs, bus.pclka, defs.pclka);
  addBusDiv(g, "PCLKB", "SYS_MUX", "pclkb_div", "PCLKB", divs, bus.pclkb, defs.pclkb);
  addBusDiv(g, "PCLKC", "SYS_MUX", "pclkc_div", "PCLKC", divs, bus.pclkc, defs.pclkc);
  addBusDiv(g, "PCLKD", "SYS_MUX", "pclkd_div", "PCLKD", divs, bus.pclkd, defs.pclkd);
  addBusDiv(g, "FCLK", "SYS_MUX", "fclk_div", "FCLK", divs, bus.fclk, defs.fclk);
  if (cfg.hasBclk) {
    d.bclk_div = cfg.target === 120 ? 2 : 2;
    g.nodes.BCLK = div("SYS_MUX", divs, "bclk_div", "BCLK", cfg.target === 120 ? 120 : 100);
    g.defaults.bclk_div = cfg.target === 120 ? 2 : 2;
  }

  if (usb) {
    if (cfg.directUsb) {
      addUsbPath(g, { source: ["SYS_MUX"], sourceField: "usb_source", values: [3, 4, 5], divisor: 5, label: "USB · 48 MHz" });
      d.usb_source = "SYS_MUX";
    } else if (cfg.hasPll2) {
      addUsbPath(g, { source: ["PLL", "PLL2"], sourceField: "usb_source", values: [3, 4, 5], divisor: 5, label: "USB · 48 MHz" });
      d.usb_source = "PLL2";
    } else {
      // RA6E2/T3 have one PLL: 192 MHz / 4 supplies USB 48 MHz; 200 MHz full speed conflicts with USB.
      const divisor = cfg.target === 192 ? 4 : 5;
      addUsbPath(g, { source: ["PLL"], sourceField: "usb_source", values: [3, 4, 5], divisor, label: "USB · 48 MHz" });
      d.usb_source = "PLL";
    }
  }
  return g;
}

function buildRa8(row, ctx, part) {
  const maxFreq = Number(ctx.maxFreq) || 480;
  const usb = Boolean(ctx.usb);
  const usbHs = Boolean(ctx.usbHs);
  const family = maxFreq >= 1000 ? 1000 : maxFreq >= 480 ? 480 : 360;
  const g = fresh(RA8_REF, maxFreq, "CPUCLK");
  const n = g.nodes;
  const d = g.defaults;

  const is1G = family === 1000;
  const xtalDefault = is1G ? 24 : 20;
  const topDivs = is1G ? [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64] : [1, 2, 3, 4, 6, 8, 12, 16, 32, 64];
  const preDivs = is1G ? [1, 2, 3] : [1, 2, 3, 4];
  const pDivs = is1G ? [2, 3, 4, 6, 8, 16] : [2, 4, 6, 8, 16];
  const qrDivs = is1G ? [1.5, 2, 3, 4, 5, 6, 8, 9] : [2, 3, 4, 5, 6, 8, 9];
  const vcoMin = is1G ? 960 : 640;
  const vcoMax = is1G ? 2400 : 1440;
  const pllOutMax = is1G ? 1200 : 480;
  const pllPMin = is1G ? 60 : 40;
  const pllQrMin = is1G ? 106.6 : 71;
  const pllPreMin = is1G ? 8 : 6;
  const pllPreMax = is1G ? 24 : 12;
  const mulMin = is1G ? 40 : 53;
  const mulMax = is1G ? 300.66 : 180.66;
  // FSP 6.7.0 RA8 PLL constraints: source before /DIV 8-48 MHz; after /DIV 6-12 MHz
  // (RA8D1/E1/E2/M1/T1) or 8-24 MHz (RA8D2/M2/P1/T2); VCO 640-1440 or 960-2400 MHz;
  // PLLxP 40-480 or 60-1200 MHz and PLLxQ/R 71-480 or 106.6-1200 MHz.
  // FSP also caps CPUCLK at 360 MHz (<=480 MHz parts) or 960 MHz (1 GHz parts) when HOCO drives
  // PLL1. That conditional depends on pll1_source and cannot be represented by a per-node range.
  // Flash wait states and voltage/package speed grades are outside this clock graph.

  addFrequencyMux(g, "HOCO", [16, 18, 20, 32, 48], "hoco_freq", "HOCO", 48);
  n.MOCO = osc(8, "MOCO · 8 MHz");
  addLoco(g);
  addMain(g, xtalDefault, 48, "MAIN", 8);
  addSub(g, "SUB");

  let pll1Source, pll1Pre, pll1Mul;
  let pll2Source, pll2Pre, pll2Mul;
  let p2pDiv = 2, p2qDiv = 2, p2rDiv = 2;
  let cpuDiv = 1;

  if (family === 360) {
    pll1Source = "HOCO";
    pll1Pre = 4;
    pll1Mul = 60;
    pll2Source = "HOCO";
    pll2Pre = 4;
    pll2Mul = 60;
  } else if (family === 480) {
    pll1Source = "MAIN";
    pll1Pre = 2;
    pll1Mul = 96;
    if (usbHs) {
      pll2Source = "MAIN";
      pll2Pre = 2;
      pll2Mul = 144;
      p2pDiv = 4;
      p2qDiv = 6;
      p2rDiv = 6;
    } else {
      pll2Source = "MAIN";
      pll2Pre = 2;
      pll2Mul = 96;
    }
  } else {
    pll1Source = "MAIN";
    pll1Pre = 3;
    pll1Mul = 250;
    if (usbHs) {
      pll2Source = "MAIN";
      pll2Pre = 1;
      pll2Mul = 90;
      p2pDiv = 4;
      p2qDiv = 6;
      p2rDiv = 6;
    } else {
      pll2Source = "MAIN";
      pll2Pre = 3;
      pll2Mul = 250;
    }
  }

  d.hse_enabled = family !== 360;
  d.hse_mhz = xtalDefault;
  d.lse_enabled = false;
  d.lse_khz = 32.768;
  d.pll1_source = pll1Source;
  d.pll1_pre_div = pll1Pre;
  d.pll1_mul = pll1Mul;
  d.pll1p_div = 2;
  d.pll1q_div = 2;
  d.pll1r_div = 2;
  d.pll2_source = pll2Source;
  d.pll2_pre_div = pll2Pre;
  d.pll2_mul = pll2Mul;
  d.pll2p_div = p2pDiv;
  d.pll2q_div = p2qDiv;
  d.pll2r_div = p2rDiv;
  d.sysclk_source = "PLL1P";

  const pllSourceRange = bounds(8, 48);
  const pllPreRange = bounds(pllPreMin, pllPreMax);
  const pllPRange = bounds(pllPMin, pllOutMax);
  const pllQrRange = bounds(pllQrMin, pllOutMax);
  n.PLL1_SRC = { ...mux(["MAIN", "HOCO"], "pll1_source", "PLL1 source", pll1Source), ranges: pllSourceRange };
  n.PLL1_PRE = { ...div("PLL1_SRC", preDivs, "pll1_pre_div", "PLL1 pre-divider"), ranges: pllPreRange };
  n.PLL1 = {
    ...numMul("PLL1_PRE", "pll1_mul", "PLL1 · VCO multiplier", mulMin, mulMax, { step: 0.01, fit: true, max: vcoMax }),
    ranges: bounds(vcoMin, vcoMax),
  };
  n.PLL1P = { ...div("PLL1", pDivs, "pll1p_div", "PLL1P", pllOutMax), ranges: pllPRange };
  n.PLL1Q = { ...div("PLL1", qrDivs, "pll1q_div", "PLL1Q", pllOutMax), ranges: pllQrRange };
  n.PLL1R = { ...div("PLL1", qrDivs, "pll1r_div", "PLL1R", pllOutMax), ranges: pllQrRange };

  n.PLL2_SRC = { ...mux(["MAIN", "HOCO"], "pll2_source", "PLL2 source", pll2Source), ranges: pllSourceRange };
  n.PLL2_PRE = { ...div("PLL2_SRC", preDivs, "pll2_pre_div", "PLL2 pre-divider"), ranges: pllPreRange };
  n.PLL2 = {
    ...numMul("PLL2_PRE", "pll2_mul", "PLL2 · VCO multiplier", mulMin, mulMax, { step: 0.01, fit: true, max: vcoMax }),
    ranges: bounds(vcoMin, vcoMax),
  };
  n.PLL2P = { ...div("PLL2", pDivs, "pll2p_div", "PLL2P", pllOutMax), ranges: pllPRange };
  n.PLL2Q = { ...div("PLL2", qrDivs, "pll2q_div", "PLL2Q", pllOutMax), ranges: pllQrRange };
  n.PLL2R = { ...div("PLL2", qrDivs, "pll2r_div", "PLL2R", pllOutMax), ranges: pllQrRange };

  n.SYS_MUX = mux(["HOCO", "MOCO", "MAIN", "SUB", "PLL1P"], "sysclk_source", "System clock source", "PLL1P");
  // FSP 6.7.0 RA8 1 GHz parts require the System Clock input (before divider) to be <= 1 GHz.
  if (is1G) n.SYS_MUX.max = 1000 * MHz;
  d.cpuclk_div = cpuDiv;
  n.CPUCLK = div("SYS_MUX", topDivs, "cpuclk_div", "CPUCLK · CK", maxFreq);
  g.nodes[g.system] = n.CPUCLK;
  n.ICLK = div("SYS_MUX", topDivs, "iclk_div", "ICLK", family === 1000 ? 250 : 240);
  // PCLKE is RA8-only in FSP 6.7.0 (no PCLKF); it divides SYS_MUX and is capped at 240/250 MHz.
  const busMax = family === 1000
    ? { pclka: 125, pclkb: 62.5, pclkc: 125, pclkd: 250, pclke: 250, bclk: 125 }
    : { pclka: 120, pclkb: 60, pclkc: 60, pclkd: 120, pclke: 240, bclk: 120 };
  const iclkDiv = chooseDiv(maxFreq, family === 1000 ? 250 : 240, topDivs);
  d.iclk_div = iclkDiv;
  n.ICLK.values = topDivs;
  g.nodes.ICLK = div("SYS_MUX", topDivs, "iclk_div", "ICLK", family === 1000 ? 250 : 240);
  d.iclk_div = iclkDiv;
  for (const [key, limit] of Object.entries(busMax)) {
    const id = key.toUpperCase();
    const divId = id.toLowerCase() + "_div";
    const value = chooseDiv(maxFreq, limit, topDivs);
    d[divId] = value;
    n[id] = div("SYS_MUX", topDivs, divId, id, limit);
  }
  if (family !== 1000) {
    const fclkDiv = chooseDiv(maxFreq, 60, topDivs);
    d.fclk_div = fclkDiv;
    n.FCLK = div("SYS_MUX", topDivs, "fclk_div", "FCLK", 60);
  }

  // FSP 6.7.0: USB FS UCK must be 48 MHz; USBHS U60CK/USB60CLK must be 60 MHz.
  if (usb) {
    const usbDivs = family === 1000 ? [1, 2, 3, 4, 5, 6, 8, 10, 16, 32] : [1, 2, 3, 4, 5, 6, 8];
    d.usb_source = "HOCO";
    d.usb_div = 1;
    n.USB_SRC = mux(["HOCO", "MOCO", "MAIN", "PLL1P", "PLL1Q", "PLL1R", "PLL2P", "PLL2Q", "PLL2R"], "usb_source", "UCK clock source", "HOCO");
    n.USB_DIV = div("USB_SRC", usbDivs, "usb_div", "UCK · USB 48 MHz");
    d.usb_div = 1;
    n.PERIPH_USB = { ...out("USB_DIV", "USB FS · 48 MHz"), ranges: bounds(48, 48) };
    g.usb = "PERIPH_USB";
  }
  if (usbHs) {
    const u60Divs = family === 1000 ? [1, 2, 3, 4, 5, 6, 8, 10, 16, 32] : [1, 2, 3, 4, 5, 6, 8];
    d.usb60_source = "PLL2Q";
    d.usb60_div = family === 1000 ? 6 : 4;
    n.USB60_SRC = mux(["HOCO", "MOCO", "MAIN", "PLL1P", "PLL1Q", "PLL1R", "PLL2P", "PLL2Q", "PLL2R"], "usb60_source", "USB60CLK source", "PLL2Q");
    n.USB60_DIV = div("USB60_SRC", u60Divs, "usb60_div", "USB HS UTMI · 60 MHz");
    n.PERIPH_USB60 = { ...out("USB60_DIV", "USB HS · 60 MHz"), ranges: bounds(60, 60) };
  }
  return g;
}

export function resolve(row, ctx = {}) {
  const series = String(ctx.series || row?.series || "").toUpperCase();
  const part = String(ctx.part || row?.internal_mcu || row?.part_number || "").toUpperCase();
  const maxFreq = Number(ctx.maxFreq ?? row?.max_freq_mhz) || 0;
  const usb = ctx.usb !== undefined ? Boolean(ctx.usb) : Boolean(row?.periph_counts?.usb_fs || row?.periph_counts?.usb_hs);
  const usbHs = ctx.usbHs !== undefined ? Boolean(ctx.usbHs) : Boolean(row?.periph_counts?.usb_hs);
  const c = { ...ctx, part, series, maxFreq, usb, usbHs };

  if (series === "RA0" || /^R7FA0/.test(part)) return buildRa0(row, c, part);
  if (series === "RA2" || /^R7FA2/.test(part)) return buildRa2(row, c, part);
  if (series === "RA4" || /^R7FA4/.test(part)) return buildRa4(row, c, part);
  if (series === "RA8" || /^R[7JKA]+A8|^R7[FJKA]A8/.test(part)) return buildRa8(row, c, part);
  return buildRa6(row, c, part);
}
