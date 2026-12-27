// Hand-reviewed NXP main clock trees for PinForge.
// Clock graph values are Hz. The vendor module intentionally keeps the
// hardware-family topology separate from the catalog row metadata.
import {
  MHz, bounds, osc, out, mux, div, numDiv, numMul, base,
} from "../clock-profiles.mjs";

export const vendor = "NXP";

const PLL_FIT = { fit: true };
const HIGH_CRYSTAL_PINS = "OSC_HSE";

function fmtMHz(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

function makeGraph(reference, target) {
  const g = base(reference, target, "auto", "main");
  g.defaults = { target_sysclk_mhz: target };
  return g;
}

function addMux(g, id, inputs, field, label, initial) {
  if (!inputs.includes(initial)) {
    throw new Error(`NXP ${id}: default ${initial} is not an input`);
  }
  g.nodes[id] = mux(inputs, field, label, initial);
  g.defaults[field] = initial;
  return g.nodes[id];
}

function addDiv(g, id, input, values, field, label, max, initial) {
  g.nodes[id] = div(input, values, field, label, max);
  g.defaults[field] = initial;
  return g.nodes[id];
}

function addNumDiv(g, id, input, field, label, min, max, initial, opts = {}) {
  g.nodes[id] = numDiv(input, field, label, min, max, { ...PLL_FIT, ...opts });
  g.defaults[field] = initial;
  return g.nodes[id];
}

function addNumMul(g, id, input, field, label, min, max, initial, opts = {}) {
  g.nodes[id] = numMul(input, field, label, min, max, { ...PLL_FIT, ...opts });
  g.defaults[field] = initial;
  return g.nodes[id];
}

function addOut(g, id, input, label, max) {
  g.nodes[id] = out(input, label, max);
  return g.nodes[id];
}

function addCrystal(g, id, defaultMHz, label, loMHz, hiMHz, field, tune) {
  g.nodes[id] = {
    ...osc(defaultMHz, label),
    field,
    tune,
    unit: MHz,
    pins: HIGH_CRYSTAL_PINS,
    solve: true,
    ranges: bounds(loMHz, hiMHz),
  };
  g.defaults[field] = true;
  g.defaults[tune] = defaultMHz;
  return g.nodes[id];
}

function pickDivisor(value, limit, values) {
  return values.find((d) => value / d <= limit + 1e-9) ?? values[values.length - 1];
}

function pllDefaults(refMHz, targetMHz, options = {}) {
  const mMax = options.mMax ?? 32;
  const nMin = options.nMin ?? 8;
  const nMax = options.nMax ?? 1024;
  const pMax = options.pMax ?? 16;
  const vcoMin = options.vcoMin ?? 96;
  const vcoMax = options.vcoMax ?? Math.max(960, targetMHz * 2);
  const pOrder = [];
  if (pMax >= 2) pOrder.push(2);
  for (let p = 1; p <= pMax; p += 1) if (p !== 2) pOrder.push(p);

  let best = null;
  for (const p of pOrder) {
    for (let m = 1; m <= mMax; m += 1) {
      const rawN = (targetMHz * m * p) / refMHz;
      const n = Math.round(rawN);
      if (n < nMin || n > nMax || Math.abs(rawN - n) > 1e-7) continue;
      const vco = (refMHz * n) / m;
      if (vco < vcoMin - 1e-6 || vco > vcoMax + 1e-6) continue;
      const score = Math.abs(p - 2) * 10000 + m * 10 + Math.abs(vco - targetMHz * 2);
      if (!best || score < best.score) best = { m, n, p, vco, score };
    }
  }
  if (!best) {
    throw new Error(`NXP PLL: no integer defaults for ${refMHz} MHz -> ${targetMHz} MHz`);
  }
  return best;
}

// M/N/P is kept as a numeric fit path for large PLL ranges. P is usually the
// post-divider and 2 is preferred so VCO = 2 * PLL output by default.
function addPll(g, config) {
  const {
    id,
    prefix = id.toLowerCase(),
    input,
    refMHz,
    target,
    label = id,
    mMax = 32,
    nMin = 8,
    nMax = 1024,
    pMax = 16,
    vcoMin = 96,
    vcoMax = Math.max(960, target * 2),
    pllMax = Math.max(target, vcoMax),
  } = config;
  const d = pllDefaults(refMHz, target, { mMax, nMin, nMax, pMax, vcoMin, vcoMax });
  addNumDiv(g, `${id}_M`, input, `${prefix}_m`, `${label} · M`, 1, mMax, d.m, { fit: true });
  addNumMul(g, `${id}_VCO`, `${id}_M`, `${prefix}_n`, `${label} · VCO`, nMin, nMax, d.n,
    { fit: true, max: vcoMax });
  g.nodes[`${id}_VCO`].ranges = bounds(vcoMin, vcoMax);
  addNumDiv(g, id, `${id}_VCO`, `${prefix}_p`, `${label} · ${fmtMHz(target)} MHz`,
    1, pMax, d.p, { fit: true, max: pllMax });
  return { ...d, pllMax };
}

function kinetisReference(series) {
  const s = series.toLowerCase();
  const refs = [
    ["k0x", "NXP MK02F12810RM · MCG (FLL/PLL) + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/k0x"],
    ["k2x", "NXP K22P121M120SF7RM / K64P144M120SF5RM · Ch. 9 MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/k2x"],
    ["k32lx", "NXP K32L2/K32L3 Reference Manual · MCG/SCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/k32lx"],
    ["k6x", "NXP K64P144M120SF5RM / K66P144M180SF5RM · Ch. 9 MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/k6x"],
    ["k8x", "NXP K80P144M150SF3RM · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/k8x"],
    ["ke1xf", "NXP MKE18F16RM · MCG/SCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/ke1xf"],
    ["ke1xz", "NXP MKE1xZ Reference Manual · SCG/MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/ke1xz"],
    ["kl2x", "NXP KL25P80M48SF0RM · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/kl2x"],
    ["km3x", "NXP MKM35Z7RM · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/km3x"],
    ["kv3x", "NXP KV31F128RM · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/kv3x"],
    ["kv5x", "NXP KV58F24RM · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/kv5x"],
    ["kwx", "NXP MKW24D5 / MKW41Z4 Reference Manual · MCG + SIM CLKDIV; hal_nxp/dts/nxp/kinetis/kwx"],
  ];
  return refs.find(([key]) => s.includes(key))?.[1]
    ?? "NXP Kinetis Reference Manual · MCG/FLL/PLL + SIM CLKDIV; hal_nxp/dts/nxp/kinetis";
}

function buildKinetis(ctx) {
  const max = ctx.maxFreq || 120;
  const g = makeGraph(kinetisReference(ctx.series), max);
  const n = g.nodes;
  const d = g.defaults;

  addCrystal(g, "OSC", 8, "OSC · external crystal", 4, 40, "osc_enabled", "osc_mhz");
  n.IRC32K = { kind: "osc", hz: 32768, label: "MCG IRC · 32.768 kHz" };
  addDiv(g, "FLL_EXT", "OSC", [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024],
    "mcg_frdiv", "MCG FRDIV", 0, 1024);
  addMux(g, "FLL_MUX", ["IRC32K", "FLL_EXT"], "mcg_fll_source", "MCG FLL reference", "IRC32K");
  addNumMul(g, "MCG_FLL", "FLL_MUX", "mcg_fll_mult", "MCG FLL", 512, 1280, 640,
    { fit: true, max: 60 });

  addMux(g, "PLL_MUX", ["OSC", "IRC32K"], "mcg_pll_source", "MCG PLL reference", "OSC");
  addPll(g, {
    id: "MCG_PLL", prefix: "mcg_pll", input: "PLL_MUX", refMHz: 8, target: max,
    label: "MCG PLL", vcoMin: 96, vcoMax: Math.max(960, max * 2),
    pllMax: Math.max(240, max), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addOut(g, "PLL", "MCG_PLL", "PLL", max);

  addMux(g, "MCG_MUX", ["MCG_PLL", "MCG_FLL", "OSC", "IRC32K"],
    "mcg_clk_source", "MCG OUTCLK mux", "MCG_PLL");
  addOut(g, "MCG_OUT", "MCG_MUX", "MCG OUTCLK", max);

  addDiv(g, "SIM_CLKDIV1_OUTDIV1", "MCG_OUT", [1, 2, 4, 8, 16, 32],
    "sim_outdiv1", "SIM CLKDIV1 · OUTDIV1", max, 1);
  addOut(g, "SYSCLK", "SIM_CLKDIV1_OUTDIV1", "SYSCLK", max);
  addOut(g, "CORE", "SIM_CLKDIV1_OUTDIV1", "CORE_CLK", max);
  addDiv(g, "SIM_CLKDIV1_OUTDIV2", "MCG_OUT", [1, 2, 4, 8, 16, 32],
    "sim_outdiv2", "SIM CLKDIV1 · OUTDIV2", max / 2, 2);
  addOut(g, "BUS", "SIM_CLKDIV1_OUTDIV2", "BUS_CLK", max / 2);
  addDiv(g, "SIM_CLKDIV1_OUTDIV4", "MCG_OUT", [1, 2, 4, 8, 16, 32],
    "sim_outdiv4", "SIM CLKDIV1 · OUTDIV4", max / 4, 4);
  addOut(g, "FLASH", "SIM_CLKDIV1_OUTDIV4", "FLASH_CLK", max / 4);

  if (ctx.usb || ctx.usbHs) {
    addMux(g, "USB_SRC", ["OSC", "MCG_PLL"], "usb_source", "USB clock source", "OSC");
    addNumMul(g, "USB_PLL", "USB_SRC", "usb_pll_n", "USB PLL", 4, 128, 60,
      { fit: true, max: 960 });
    addDiv(g, "USB_CLK", "USB_PLL", [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 40, 60],
      "usb_div", "USB CLKDIV", 480, 10);
    addOut(g, "PERIPH_USB", "USB_CLK", "USB FS · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  d.target_sysclk_mhz = max;
  return g;
}

function lpcReference(series) {
  if (/LPC51/i.test(series)) {
    return "NXP LPC51U68 User Manual (UM11061) · Ch. 4 SYSCON/CLOCKING: XTAL, PLL0, AHBCLKDIV, APB; hal_nxp/dts/nxp/lpc/lpc51u68";
  }
  if (/LPC55/i.test(series)) {
    return "NXP LPC55xx User Manual (UM11126/UM11232) · Ch. 4 SYSCON/CLOCKING: XTAL, PLL0/PLL1, AHB, APB; hal_nxp/dts/nxp/lpc/lpc55xxx";
  }
  return "NXP LPC540xx/LPC5410x/LPC546xx User Manual · Ch. 4 SYSCON/CLOCKING: XTAL, PLL0/PLL1, AHB, APB; hal_nxp/dts/nxp/lpc/lpc54xxx";
}

function buildLpc(ctx) {
  const is55 = /LPC55/i.test(ctx.series);
  const xtalMHz = is55 ? 16 : 12;
  const max = ctx.maxFreq || (is55 ? 150 : /LPC54/i.test(ctx.series) ? 180 : 150);
  const froMHz = is55 ? 192 : 96;
  const g = makeGraph(lpcReference(ctx.series), max);
  const n = g.nodes;

  addCrystal(g, "XTAL", xtalMHz, "XTAL · external crystal", 1, 25, "xtal_enabled", "xtal_mhz");
  n.FRO = osc(froMHz, `FRO · ${froMHz} MHz`);
  addDiv(g, "FRO_DIV", "FRO", [1, 2, 4, 8, 16], "fro_div", "FRO divider", froMHz, froMHz / 48);

  addMux(g, "PLL_SRC", ["FRO_DIV", "XTAL"], "pll_source", "PLL0 source", "XTAL");
  addPll(g, {
    id: "PLL", prefix: "pll", input: "PLL_SRC", refMHz: xtalMHz, target: max,
    label: "PLL0 · System PLL", vcoMin: 192, vcoMax: Math.max(640, max * 2),
    pllMax: Math.max(240, max), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addOut(g, "PLL0", "PLL", "PLL0", Math.max(240, max));

  addMux(g, "SYS_MUX", ["FRO_DIV", "XTAL", "PLL"], "sysclk_source",
    "SYSCON MAINCLKSEL", "PLL");
  addDiv(g, "SYS_DIV", "SYS_MUX", [1, 2, 4, 8, 16], "sys_div", "MAINCLKDIV", max, 1);
  addOut(g, "SYSCLK", "SYS_DIV", "SYSCLK", max);
  addDiv(g, "AHB", "SYS_DIV", [1, 2, 4, 8, 16], "ahb_div", "AHBCLKDIV · AHB", max, 1);
  addOut(g, "CORE", "AHB", "CPU · AHB", max);
  addDiv(g, "APB", "AHB", [1, 2, 4, 8, 16], "apb_div", "APB · PCLK", max / 2, 2);
  addOut(g, "APB_CLK", "APB", "APB / PCLK", max / 2);
  addDiv(g, "FLASH", "SYS_DIV", [1, 2, 4, 8, 16], "flash_div", "FCLKDIV · Flash", max / 2, 2);
  addOut(g, "FLASH_CLK", "FLASH", "FLASH_CLK", max / 2);

  addMux(g, "USB_SRC", ["FRO_DIV", "XTAL"], "usb_source", "PLL1 USB source", "XTAL");
  addPll(g, {
    id: "PLL1", prefix: "pll1", input: "USB_SRC", refMHz: xtalMHz, target: 480,
    label: "PLL1 · USB PLL", vcoMin: 384, vcoMax: 1200, pllMax: 960,
    mMax: 16, nMin: 8, nMax: 128, pMax: 16,
  });
  if (ctx.usb || ctx.usbHs) {
    addDiv(g, "USB_CLK", "PLL1", [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 40],
      "usb_div", "USBCLKDIV", 480, 10);
    addOut(g, "PERIPH_USB", "USB_CLK", "USB FS · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  return g;
}

function mcxReference(series) {
  const refs = {
    MCXA: "NXP MCX A Reference Manual · SCG (FRO/FIRC/SIRC/PLL) + SYSCLK/AHB/APB; hal_nxp/dts/nxp/mcx/mcxa",
    MCXC: "NXP MCX C Reference Manual · SCG (FRO/FIRC/SIRC/PLL) + SYSCLK/AHB/APB; hal_nxp/dts/nxp/mcx/mcxc",
    MCXE: "NXP MCX E Reference Manual · SCG (FRO/PLL/SYSCLK) + bus dividers; hal_nxp/dts/nxp/mcx/mcxe",
    MCXL: "NXP MCX L Reference Manual · SCG (FRO/PLL/SYSCLK) + bus dividers; hal_nxp/dts/nxp/mcx/mcxl",
    MCXN: "NXP MCX N Reference Manual · SCG (FRO/PLL/SYSCLK) + AHB/APB and USB; hal_nxp/dts/nxp/mcx/mcxn",
    MCXW: "NXP MCX W Reference Manual · SCG (FRO/PLL/SYSCLK) + bus dividers; hal_nxp/dts/nxp/mcx/mcxw",
  };
  return refs[series] ?? "NXP MCX Reference Manual · SCG FRO/PLL/SYSCLK and bus dividers; hal_nxp/dts/nxp/mcx";
}

function buildMcx(ctx) {
  const max = ctx.maxFreq || ({ MCXA: 96, MCXC: 48, MCXE: 112, MCXL: 96, MCXN: 150, MCXW: 96 }[ctx.series] ?? 96);
  const g = makeGraph(mcxReference(ctx.series), max);
  const n = g.nodes;

  n.FRO = osc(192, "FRO · 192 MHz");
  addDiv(g, "FRO_DIV", "FRO", [1, 2, 4, 8, 16], "fro_div", "SCG FRO divider", 192, 4);
  n.FIRC = osc(48, "FIRC · 48 MHz");
  n.SIRC = osc(8, "SIRC · 8 MHz");
  addDiv(g, "SIRC_DIV", "SIRC", [1, 4], "sirc_div", "SCG SIRC divider", 8, 1);
  addCrystal(g, "SOSC", 8, "SOSC · external crystal", 4, 40, "sosc_enabled", "sosc_mhz");

  addMux(g, "PLL_SRC", ["FRO_DIV", "FIRC", "SOSC"], "pll_source", "SCG PLL source", "FRO_DIV");
  addPll(g, {
    id: "PLL", prefix: "pll", input: "PLL_SRC", refMHz: 48, target: max,
    label: "SCG PLL", vcoMin: 96, vcoMax: Math.max(640, max * 2),
    pllMax: Math.max(240, max), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });

  addMux(g, "SYS_MUX", ["FRO_DIV", "FIRC", "SIRC_DIV", "SOSC", "PLL"],
    "sysclk_source", "SCG SYSCLK source", "PLL");
  addDiv(g, "SYS_DIV", "SYS_MUX", [1, 2, 4, 8, 16], "sys_div", "SCG SYSCLK divider", max, 1);
  addOut(g, "SYSCLK", "SYS_DIV", "SYSCLK", max);
  addDiv(g, "AHB", "SYS_DIV", [1, 2, 4, 8, 16], "ahb_div", "AHB clock divider", max, 1);
  addOut(g, "CORE", "AHB", "CPU · AHB", max);
  addDiv(g, "APB", "AHB", [1, 2, 4, 8, 16], "apb_div", "APB clock divider", max / 2, 2);
  addOut(g, "APB_CLK", "APB", "APB / PCLK", max / 2);
  addDiv(g, "FLASH", "AHB", [1, 2, 4, 8, 16], "flash_div", "FLASH clock divider", max / 2, 2);
  addOut(g, "FLASH_CLK", "FLASH", "FLASH_CLK", max / 2);

  if (ctx.usb || ctx.usbHs) {
    addMux(g, "USB_SRC", ["FRO_DIV", "FIRC", "PLL"], "usb_source", "USB clock source", "FRO_DIV");
    addDiv(g, "USB_DIV", "USB_SRC", [1, 2, 4, 8, 16], "usb_div", "USB clock divider", 48, 1);
    addOut(g, "PERIPH_USB", "USB_DIV", "USB FS · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  return g;
}

function imxrtKind(series) {
  const s = series.toLowerCase();
  if (s.includes("rt1180")) return "rt1180";
  if (s.includes("rt1170") || s.includes("rt11")) return "rt1170";
  if (s.includes("rt500")) return "rt500";
  if (s.includes("rt600")) return "rt600";
  if (s.includes("rt700")) return "rt700";
  return "rt10xx";
}

function imxrtReference(kind) {
  const refs = {
    rt10xx: "NXP i.MX RT1060 Reference Manual (IMXRT1060RM) · Ch. 9 CCM / CCM_ANALOG: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, ARM_PODF/AHB_PODF/IPG_PODF, USB HS/FS; hal_nxp/dts/nxp/imxrt/imxrt10xx",
    rt1170: "NXP i.MX RT1170 Reference Manual (IMXRT1170RM) · CCM / CCM_ANALOG clock roots: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, M7/M4 CCM dividers, USB HS/FS; hal_nxp/dts/nxp/imxrt/imxrt11xx",
    rt1180: "NXP i.MX RT1180 Reference Manual (IMXRT1180RM) · CCM / CCM_ANALOG clock roots: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, CCM dividers, USB HS/FS; hal_nxp/dts/nxp/imxrt/imxrt118x",
    rt500: "NXP i.MX RT500 Reference Manual · CCM / FRO / PLL: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, AHB/APB, USB; hal_nxp/dts/nxp/imxrt/imxrt5xx",
    rt600: "NXP i.MX RT600 Reference Manual · CCM / FRO / PLL: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, AHB/APB, USB; hal_nxp/dts/nxp/imxrt/imxrt6xx",
    rt700: "NXP i.MX RT700 Reference Manual · CCM / FRO / PLL: 24 MHz XTAL, PLL ARM/SYS/DIG/AUDIO/USB, AHB/APB, USB; hal_nxp/dts/nxp/imxrt/imxrt7xx",
  };
  return refs[kind];
}

function buildImxrt(ctx) {
  const kind = imxrtKind(ctx.series);
  const maxByKind = { rt10xx: 600, rt1170: 1000, rt1180: 800, rt500: 200, rt600: 300, rt700: 325 };
  const max = ctx.maxFreq || maxByKind[kind];
  const lowPower = kind === "rt500" || kind === "rt600" || kind === "rt700";
  const multiCore = kind === "rt1170" || kind === "rt1180";
  const g = makeGraph(imxrtReference(kind), max);
  const n = g.nodes;

  addCrystal(g, "XTAL24", 24, "24 MHz XTAL", 24, 24, "xtal_enabled", "xtal_mhz");
  if (lowPower) {
    n.FRO = osc(192, "FRO · 192 MHz");
    addDiv(g, "FRO_DIV", "FRO", [1, 2, 4, 8, 16], "fro_div", "FRO divider", 192, 4);
  }

  const armTarget = max;
  const sysTarget = multiCore ? Math.min(max, 800) : Math.min(max, 528);
  const digTarget = multiCore ? max : Math.min(max, 528);
  addPll(g, {
    id: "PLL_ARM", prefix: "pll_arm", input: "XTAL24", refMHz: 24, target: armTarget,
    label: "PLL ARM", vcoMin: 192, vcoMax: Math.max(2400, armTarget * 2),
    pllMax: Math.max(1200, armTarget), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addPll(g, {
    id: "PLL_SYS", prefix: "pll_sys", input: "XTAL24", refMHz: 24, target: sysTarget,
    label: "PLL SYS", vcoMin: 192, vcoMax: Math.max(2400, sysTarget * 2),
    pllMax: Math.max(1200, sysTarget), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addPll(g, {
    id: "PLL_DIG", prefix: "pll_dig", input: "XTAL24", refMHz: 24, target: digTarget,
    label: "PLL DIG", vcoMin: 192, vcoMax: Math.max(2400, digTarget * 2),
    pllMax: Math.max(1200, digTarget), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addNumMul(g, "PLL_AUDIO", "XTAL24", "pll_audio", "PLL AUDIO", 0, 1200, 24.576,
    { step: 0.001, scale: 1 / 24, fit: true, fit_fine: true, max: 1200 });
  addPll(g, {
    id: "PLL_USB", prefix: "pll_usb", input: "XTAL24", refMHz: 24, target: 480,
    label: "PLL USB", vcoMin: 384, vcoMax: 1200, pllMax: 960,
    mMax: 16, nMin: 8, nMax: 128, pMax: 16,
  });

  const sysInputs = ["PLL_ARM", "PLL_SYS", "PLL_DIG", "XTAL24"];
  if (lowPower) sysInputs.unshift("FRO_DIV");
  addMux(g, "SYS_MUX", sysInputs, "sysclk_source", "CCM ARM / SYSCLK mux", "PLL_ARM");
  addDiv(g, "ARM_PODF", "SYS_MUX", [1, 2, 4, 8], "arm_podf", "CCM ARM_PODF", max, 1);
  addOut(g, "SYSCLK", "ARM_PODF", "SYSCLK · ARM_CLK_ROOT", max);
  addOut(g, "CORE", "ARM_PODF", lowPower ? "Cortex-M33 / DSP core" : "Cortex-M7 core", max);

  if (multiCore) {
    addMux(g, "M4_MUX", ["PLL_SYS", "PLL_DIG", "PLL_ARM", "XTAL24"],
      "m4_source", "CCM CM4 / CM33 clock source", "PLL_SYS");
    const m4Div = pickDivisor(sysTarget, 400, [1, 2, 4, 8]);
    addDiv(g, "M4_PODF", "M4_MUX", [1, 2, 4, 8], "m4_podf", "CCM CM4 / CM33 PODF", 400, m4Div);
    addOut(g, "M4", "M4_PODF", kind === "rt1180" ? "Cortex-M33 clock" : "Cortex-M4 clock", 400);
    addMux(g, "DIG_MUX", ["PLL_DIG", "PLL_SYS", "XTAL24"],
      "dig_source", "CCM DIG clock source", "PLL_DIG");
    addDiv(g, "DIG_PODF", "DIG_MUX", [1, 2, 4, 8], "dig_podf", "CCM DIG_PODF", max, 1);
    addOut(g, "DIG_CLK", "DIG_PODF", "DIG_CLK_ROOT", max);
  }

  addMux(g, "AHB_SRC_MUX", ["PLL_SYS", "PLL_DIG", "PLL_ARM", "XTAL24"],
    "ahb_source", "CCM AHB root source", "PLL_SYS");
  addDiv(g, "AHB_PODF", "AHB_SRC_MUX", [1, 1.5, 2, 3, 4, 6, 8, 12, 16],
    "ahb_podf", "CCM AHB_PODF", max, 1);
  addOut(g, "AHB", "AHB_PODF", "AHB_CLK_ROOT", max);

  const ipgDivs = [1, 2, 3, 4, 6, 8, 12, 16];
  const ipgDiv = pickDivisor(sysTarget, 150, ipgDivs);
  addDiv(g, "IPG", "AHB", ipgDivs, "ipg_podf", "CCM IPG_PODF", 150, ipgDiv);
  addOut(g, "IPG_CLK", "IPG", "IPG_CLK_ROOT", 150);
  const perclkDivs = [1, 2, 4, 8, 16];
  const perclkDiv = pickDivisor(sysTarget / ipgDiv, 66, perclkDivs);
  addDiv(g, "PERCLK_DIV", "IPG", perclkDivs, "perclk_div", "CCM PERCLK_DIV", 66, perclkDiv);
  addOut(g, "PERCLK", "PERCLK_DIV", "PERCLK_CLK_ROOT", 66);

  addDiv(g, "USB_PODF", "PLL_USB", [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 20, 24, 30, 40, 60],
    "usb_div", "CCM USB_PODF", 480, 10);
  addOut(g, "PERIPH_USB", "USB_PODF", "USB FS · 48 MHz", 48);
  addOut(g, "USB_HS", "PLL_USB", "USB HS PHY · 480 MHz", 480);
  g.usb = "PERIPH_USB";
  return g;
}

function s32Reference(series) {
  if (/S32K3/i.test(series)) {
    return "NXP S32K3xx Reference Manual · SCG (SOS/FIRC/SIRC/PLL/SPLL) + MC_CGM clock dividers; hal_nxp/dts/nxp/s32/pinctrl";
  }
  return "NXP S32K1xx Reference Manual (S32K1xxRM) · Ch. 24 SCG (SOS/FIRC/SIRC/SPLL) + SIM clock dividers; hal_nxp/dts/nxp/s32/pinctrl";
}

function buildS32(ctx) {
  const k3 = /S32K3/i.test(ctx.series);
  const max = ctx.maxFreq || (k3 ? 160 : 112);
  const g = makeGraph(s32Reference(ctx.series), max);
  const n = g.nodes;

  addCrystal(g, "SOS", 8, "SOS · external oscillator", 4, 40, "sos_enabled", "sos_mhz");
  n.FIRC = osc(48, "FIRC · 48 MHz");
  n.SIRC = osc(8, "SIRC · 8 MHz");
  addDiv(g, "SIRC_DIV", "SIRC", [1, 4], "sirc_div", "SCG SIRCDIV", 8, 1);
  addDiv(g, "FIRC_DIV", "FIRC", [1, 2, 4, 8], "firc_div", "SCG FIRCDIV", 48, 1);
  addDiv(g, "SOS_DIV", "SOS", [1, 2, 4, 8, 16, 32, 64, 128],
    "sos_div", "SCG SOSCDIV", 40, 1);

  addMux(g, "PLL_SRC", ["SOS_DIV", "FIRC_DIV", "SIRC_DIV"],
    "pll_source", "SCG PLL source", "SOS_DIV");
  addPll(g, {
    id: "PLL", prefix: "pll", input: "PLL_SRC", refMHz: 8, target: max,
    label: "SCG SPLL", vcoMin: 96, vcoMax: Math.max(480, max * 2),
    pllMax: Math.max(160, max), mMax: 16, nMin: 8, nMax: 256, pMax: 16,
  });
  addOut(g, "SPLL", "PLL", "SPLL", Math.max(160, max));

  addMux(g, "SCG_SYS_MUX", ["SIRC_DIV", "FIRC_DIV", "SOS_DIV", "PLL", "SPLL"],
    "sysclk_source", "SCG System Clock Source", "PLL");
  addDiv(g, "SCG_SYS_DIV", "SCG_SYS_MUX", [1, 2, 4, 8, 16, 32, 64, 128, 256, 512],
    "sysclk_div", "SCG System Clock Divider", max, 1);
  addOut(g, "SYSCLK", "SCG_SYS_DIV", "SYSCLK", max);
  addOut(g, "CORE", "SYSCLK", "CORE_CLK", max);

  if (k3) {
    addDiv(g, "AXI", "SYSCLK", [1, 2, 4, 8], "axi_div", "MC_CGM AXI_CLK divider", max, 1);
    addOut(g, "AXI_CLK", "AXI", "AXI_CLK", max);
    addDiv(g, "AHB", "AXI", [1, 2, 4, 8, 16], "ahb_div", "MC_CGM AHB_CLK divider", max / 2, 2);
    addOut(g, "AHB_CLK", "AHB", "AHB_CLK", max / 2);
    addDiv(g, "APB", "AHB", [1, 2, 4, 8, 16], "apb_div", "MC_CGM APB_CLK divider", max / 4, 2);
    addOut(g, "APB_CLK", "APB", "APB_CLK", max / 4);
    addDiv(g, "FLASH", "SYSCLK", [1, 2, 4, 8, 16], "flash_div", "MC_CGM FLASH_CLK divider", max / 4, 4);
    addOut(g, "FLASH_CLK", "FLASH", "FLASH_CLK", max / 4);
  } else {
    addDiv(g, "BUS_DIV", "SYSCLK", [1, 2, 4, 8, 16], "bus_div", "SIM BUS_CLK divider", max / 2, 2);
    addOut(g, "BUS_CLK", "BUS_DIV", "BUS_CLK", max / 2);
    addDiv(g, "FLASH_DIV", "SYSCLK", [1, 2, 4, 8, 16], "flash_div", "SIM FLASH_CLK divider", max / 4, 4);
    addOut(g, "FLASH_CLK", "FLASH_DIV", "FLASH_CLK", max / 4);
    addDiv(g, "APB_DIV", "BUS_DIV", [1, 2, 4, 8, 16], "apb_div", "SIM APB_CLK divider", max / 2, 1);
    addOut(g, "APB_CLK", "APB_DIV", "APB_CLK", max / 2);
  }
  return g;
}

function buildRw61x(ctx) {
  const max = ctx.maxFreq || 260;
  const g = makeGraph(
    "NXP RW61x Reference Manual · Clock Controller/SYSCLK: 24 MHz XTAL, FRO, PLL, AHB/APB; hal_nxp/dts/nxp/rw/pinctrl",
    max,
  );
  const n = g.nodes;

  addCrystal(g, "XTAL", 24, "24 MHz XTAL", 24, 24, "xtal_enabled", "xtal_mhz");
  n.FRO = osc(192, "FRO · 192 MHz");
  addDiv(g, "FRO_DIV", "FRO", [1, 2, 4, 8, 16], "fro_div", "FRO divider", 192, 4);
  addMux(g, "PLL_SRC", ["XTAL", "FRO_DIV"], "pll_source", "PLL source", "XTAL");
  addPll(g, {
    id: "PLL", prefix: "pll", input: "PLL_SRC", refMHz: 24, target: max,
    label: "PLL · System PLL", vcoMin: 96, vcoMax: Math.max(960, max * 2),
    pllMax: Math.max(600, max), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addMux(g, "SYS_MUX", ["XTAL", "FRO_DIV", "PLL"], "sysclk_source", "SYSCLK source", "PLL");
  addDiv(g, "SYS_DIV", "SYS_MUX", [1, 2, 4, 8, 16], "sys_div", "SYSCLK divider", max, 1);
  addOut(g, "SYSCLK", "SYS_DIV", "SYSCLK", max);
  addDiv(g, "AHB", "SYS_DIV", [1, 2, 4, 8, 16], "ahb_div", "AHB clock divider", max, 1);
  addOut(g, "CORE", "AHB", "CPU · AHB", max);
  addDiv(g, "APB", "AHB", [1, 2, 4, 8, 16], "apb_div", "APB clock divider", max / 2, 2);
  addOut(g, "APB_CLK", "APB", "APB / PCLK", max / 2);
  return g;
}

function buildGeneric(ctx) {
  const max = ctx.maxFreq || 100;
  const g = makeGraph("NXP generic MCU clock tree · XTAL / FRO / PLL / SYSCLK / AHB / APB", max);
  const n = g.nodes;
  addCrystal(g, "XTAL", 24, "24 MHz XTAL", 4, 40, "xtal_enabled", "xtal_mhz");
  n.FRO = osc(48, "FRO · 48 MHz");
  addMux(g, "PLL_SRC", ["XTAL", "FRO"], "pll_source", "PLL source", "XTAL");
  addPll(g, {
    id: "PLL", prefix: "pll", input: "PLL_SRC", refMHz: 24, target: max,
    label: "PLL", vcoMin: 96, vcoMax: Math.max(640, max * 2),
    pllMax: Math.max(240, max), mMax: 32, nMin: 8, nMax: 1024, pMax: 16,
  });
  addMux(g, "SYS_MUX", ["XTAL", "FRO", "PLL"], "sysclk_source", "SYSCLK source", "PLL");
  addDiv(g, "SYS_DIV", "SYS_MUX", [1, 2, 4, 8, 16], "sys_div", "SYSCLK divider", max, 1);
  addOut(g, "SYSCLK", "SYS_DIV", "SYSCLK", max);
  addDiv(g, "AHB", "SYS_DIV", [1, 2, 4, 8, 16], "ahb_div", "AHB divider", max, 1);
  addOut(g, "CORE", "AHB", "CPU · AHB", max);
  addDiv(g, "APB", "AHB", [1, 2, 4, 8, 16], "apb_div", "APB divider", max / 2, 2);
  addOut(g, "APB_CLK", "APB", "APB", max / 2);
  return g;
}

export function resolve(row, ctx = {}) {
  const series = ctx.series || row?.series || "";
  const maxFreq = Number(ctx.maxFreq) || Number(row?.max_freq_mhz) || 0;
  const normalized = {
    ...ctx,
    part: ctx.part || row?.internal_mcu || row?.part_number || "",
    series,
    maxFreq,
    usb: Boolean(ctx.usb ?? row?.periph_counts?.usb_fs ?? row?.periph_counts?.usb_hs),
    usbHs: Boolean(ctx.usbHs ?? row?.periph_counts?.usb_hs),
  };

  if (/^i\.MX RT/i.test(series)) return buildImxrt(normalized);
  if (/^Kinetis-/i.test(series) || /^MK/i.test(normalized.part)) return buildKinetis(normalized);
  if (/^(LPC51|LPC54|LPC55)/i.test(series) || /^LPC/i.test(normalized.part)) return buildLpc(normalized);
  if (/^MCX/i.test(series) || /^MCX/i.test(normalized.part)) return buildMcx(normalized);
  if (/^S32K/i.test(series) || /^S32K/i.test(normalized.part)) return buildS32(normalized);
  if (/^RW61/i.test(series) || /^RW61/i.test(normalized.part)) return buildRw61x(normalized);
  return buildGeneric(normalized);
}
