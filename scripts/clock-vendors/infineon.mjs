import fs from "node:fs";
import path from "node:path";
import {
  MHz,
  range,
  bounds,
  osc,
  out,
  mux,
  div,
  mul,
  numDiv,
  numMul,
  add,
  base,
} from "../clock-profiles.mjs";

export const vendor = "Infineon (英飞凌)";

const FALLBACK_DEVICE_DB = "4.43.0.11698";
let cachedDeviceDbVersion = "";

function deviceDbVersion(ctx) {
  if (cachedDeviceDbVersion) return cachedDeviceDbVersion;
  try {
    if (ctx?.cache) {
      const file = path.join(ctx.cache, "infineon-device-db", "version.dat");
      if (fs.existsSync(file)) {
        const value = fs.readFileSync(file, "utf8").trim();
        if (value) {
          cachedDeviceDbVersion = value;
          return value;
        }
      }
    }
  } catch {
    // Keep the profile deterministic when the optional upstream cache is absent.
  }
  cachedDeviceDbVersion = FALLBACK_DEVICE_DB;
  return cachedDeviceDbVersion;
}

function fresh(reference, target, system) {
  const g = base(reference, target, "auto", "main");
  g.defaults = { target_sysclk_mhz: target };
  g.system = system;
  return g;
}

function firstDivisor(values, fromMhz, limitMhz) {
  if (!(limitMhz > 0)) return values[0];
  return values.find((value) => fromMhz / value <= limitMhz + 1e-9) ?? values[values.length - 1];
}

function addExtSource(nodes, defaults, { id, label, mhz, min, max, prefix, pins }) {
  nodes[id] = {
    ...osc(mhz, label),
    field: `${prefix}_enabled`,
    tune: `${prefix}_mhz`,
    solve: true,
    ranges: bounds(min, max),
    unit: MHz,
    ...(pins ? { pins } : {}),
  };
  defaults[`${prefix}_enabled`] = false;
  defaults[`${prefix}_mhz`] = mhz;
}

function addUsb(nodes, graph, defaults, usbHs) {
  if (usbHs) {
    nodes.USB_PHY480 = osc(480, "USB HS PHY 480 MHz");
    nodes.USB48 = div("USB_PHY480", [10], "usb_div", "USB 48 MHz", 48);
    defaults.usb_div = 10;
    nodes.PERIPH_USB = out("USB48", "USB FS/HS 48 MHz", 48);
  } else {
    nodes.USB48 = osc(48, "USB 48 MHz");
    nodes.PERIPH_USB = out("USB48", "USB FS 48 MHz", 48);
  }
  graph.usb = "PERIPH_USB";
}

// PSoC 4 and the M0S8-derived CCG/PMG/WLC/PAG2S families.
// IMO is 24 MHz on low-speed and high-speed PSoC 4500H parts, and 48 MHz on
// the main 48 MHz PSoC 4 / M0S8 generation.
function buildPsoc4({ reference, maxFreq, usb, usbHs }) {
  const imoMhz = maxFreq >= 100 ? 24 : maxFreq <= 24 ? 24 : 48;
  const target = maxFreq === 49 ? 48 : maxFreq;
  const g = fresh(reference, target, "SYSCLK");
  const n = g.nodes;
  const d = g.defaults;

  n.IMO = osc(imoMhz, `IMO ${imoMhz} MHz`);
  addExtSource(n, d, {
    id: "EXTCLK",
    label: "EXTCLK",
    mhz: 24,
    min: 1,
    max: 48,
    prefix: "ext",
  });

  n.PLL_SRC = mux(["IMO", "EXTCLK"], "pll_source", "PLL source", "IMO");
  n.PLL_PRE = numDiv("PLL_SRC", "pll_p", "PLL P", 1, 64, { fit: true });

  // PLL default is 48 MHz on the 24/48 MHz families and 150 MHz on PSoC 4500H.
  // Pick a small post divider so the default PLL path is exact.
  const pllTarget = maxFreq >= 100 ? 150 : 48;
  const divCandidates = [1, 2, 3, 4, 5, 6, 8, 12, 16, 24, 32, 48, 64];
  let pllDiv = divCandidates.find((divisor) => {
    const multiplier = (pllTarget * divisor) / imoMhz;
    return Number.isInteger(multiplier) && multiplier >= 1 && multiplier <= 255;
  });
  if (!pllDiv) {
    pllDiv = 1;
  }
  const pllMul = Math.round((pllTarget * pllDiv) / imoMhz);

  n.PLL_N = numMul("PLL_PRE", "pll_n", "PLL N", 1, 255, { fit: true });
  const maxPll = Math.max(200, maxFreq * 2);
  n.PLL = numDiv("PLL_N", "pll_div", "PLL", 1, 64, { fit: true, max: maxPll });

  const defaultSys = maxFreq <= 24 ? "IMO" : "PLL";
  n.SYS_MUX = mux(["IMO", "EXTCLK", "PLL"], "sysclk_source", "System Clock Mux", defaultSys);
  n.SYSCLK = out("SYS_MUX", "SYSCLK", maxFreq);
  n.CPU = out("SYSCLK", "CPU", maxFreq);

  const hfMax = Math.min(maxFreq, 48);
  const hfDiv = firstDivisor([1, 2, 4, 8, 16], target, hfMax);
  n.HFCLK = div("SYSCLK", [1, 2, 4, 8, 16], "hf_div", "HFCLK", hfMax);

  const periMax = Math.min(maxFreq, 48);
  const periDiv = firstDivisor([1, 2, 4, 8, 16], target / hfDiv, periMax);
  n.PERI = div("HFCLK", [1, 2, 4, 8, 16], "peri_div", "PERI", periMax);

  Object.assign(d, {
    pll_source: "IMO",
    pll_p: 1,
    pll_n: pllMul,
    pll_div: pllDiv,
    sysclk_source: defaultSys,
    hf_div: hfDiv,
    peri_div: periDiv,
  });

  if (usb || usbHs) addUsb(n, g, d, usbHs);
  return g;
}

// PSoC 6 and PSoC Control use the SRSS/PATH model: IMO/EXTCLK/ECO sources,
// editable PLL and FLL, PATH muxes, CLK_HF0/1/2 and CPU/bus domains.
function buildSocClock({ reference, maxFreq, imoMhz, cpuId, usb, usbHs }) {
  const g = fresh(reference, maxFreq, cpuId);
  const n = g.nodes;
  const d = g.defaults;

  n.IMO = osc(imoMhz, `IMO ${imoMhz} MHz`);
  addExtSource(n, d, {
    id: "ECO",
    label: "ECO",
    mhz: 16,
    min: 4,
    max: 35,
    prefix: "eco",
    pins: "OSC_HSE",
  });
  addExtSource(n, d, {
    id: "EXTCLK",
    label: "EXTCLK",
    mhz: 24,
    min: 1,
    max: 60,
    prefix: "ext",
  });
  n.ILO = osc(0.032, "ILO 32 kHz");

  n.PLL_SRC = mux(["IMO", "ECO", "EXTCLK"], "pll_source", "PLL source", "IMO");
  n.PLL_PRE = numDiv("PLL_SRC", "pll_p", "PLL P", 1, 8, { fit: true });

  const ratio = maxFreq / imoMhz;
  const pllN = Math.floor(ratio + 1e-9);
  const pllFrac = Math.round((ratio - pllN) * 0x1000000);

  n.PLL_N = numMul("PLL_PRE", "pll_n", "PLL N", 1, 128, { fit: true });
  n.PLL_FRAC = numMul("PLL_PRE", "pll_frac", "PLL FRAC", 0, 0xFFFFFF, {
    fit: true,
    fit_fine: true,
    scale: 1 / 0x1000000,
  });
  n.PLL_SUM = add(["PLL_N", "PLL_FRAC"], "PLL SUM");

  const maxPll = Math.max(300, maxFreq * 2);
  n.PLL0 = div("PLL_SUM", [1, 2, 4, 8], "pll0_q", "PLL0", maxPll);
  n.PLL = out("PLL0", "PLL", maxPll);

  const fllN = imoMhz === 24 ? 4 : 12.5;
  n.FLL_N = numMul("IMO", "fll_n", "FLL N", 1, 32, { fit: true, step: 0.5 });
  n.FLL = div("FLL_N", [1, 2, 4], "fll_div", "FLL", 300);

  const paths = ["IMO", "ECO", "EXTCLK", "FLL", "PLL"];
  n.PATH0 = mux(paths, "path0_source", "PATH MUX0", "PLL");
  n.PATH1 = mux(paths, "path1_source", "PATH MUX1", "PLL");
  n.PATH2 = mux(paths, "path2_source", "PATH MUX2", "PLL");

  n.CLK_HF0 = out("PATH0", "CLK_HF0", maxFreq);
  n.SYSCLK = out("CLK_HF0", "SYSCLK", maxFreq);
  n[cpuId] = out("SYSCLK", cpuId, maxFreq);

  const busMax = Math.min(100, maxFreq);
  const hf1Div = firstDivisor([1, 2, 4, 8, 16], maxFreq, busMax);
  n.CLK_HF1 = div("PATH1", [1, 2, 4, 8, 16], "hf1_div", "CLK_HF1", busMax);

  const periMax = Math.min(100, maxFreq);
  const hf2Div = firstDivisor([1, 2, 4, 8, 16], maxFreq, periMax);
  n.CLK_HF2 = div("PATH2", [1, 2, 4, 8, 16], "hf2_div", "CLK_HF2", periMax);
  n.PERI = out("CLK_HF2", "PERI", periMax);

  if (cpuId !== "CM0") {
    n.CM0 = out("CLK_HF1", "CM0", busMax);
  } else {
    n.PERI_BUS = out("CLK_HF1", "PERIPH", busMax);
  }

  n.AHB = div("SYSCLK", [1, 2, 4, 8, 16], "ahb_div", "AHB", maxFreq);
  n.APB = div("AHB", [1, 2, 4, 8, 16], "apb_div", "APB", periMax);

  Object.assign(d, {
    pll_source: "IMO",
    pll_p: 1,
    pll_n: pllN,
    pll_frac: pllFrac,
    pll0_q: 1,
    fll_n: fllN,
    fll_div: 1,
    path0_source: "PLL",
    path1_source: "PLL",
    path2_source: "PLL",
    hf1_div: hf1Div,
    hf2_div: hf2Div,
    ahb_div: 1,
    apb_div: hf2Div,
  });

  if (usb || usbHs) addUsb(n, g, d, usbHs);
  return g;
}

// XMC1000 / XMC4000 SCU path: fOFI / fOSC / EXT -> fPLL(K2DIV, N, P, DIV)
// -> fSYSCLK -> CPU/PERIPH. XMC1000 runs fOFI at 48 MHz; XMC4000 at 24 MHz.
function buildXmcScu({ reference, maxFreq, usb, usbHs }) {
  const xmc4 = maxFreq > 48;
  const fofiMhz = xmc4 ? 24 : 48;
  const g = fresh(reference, maxFreq, "fSYSCLK");
  const n = g.nodes;
  const d = g.defaults;

  n.fOFI = osc(fofiMhz, `fOFI ${fofiMhz} MHz`);
  addExtSource(n, d, {
    id: "fOSC",
    label: "fOSC",
    mhz: 8,
    min: 4,
    max: xmc4 ? 40 : 25,
    prefix: "osc",
    pins: "OSC_HSE",
  });
  addExtSource(n, d, {
    id: "EXT",
    label: "EXT",
    mhz: 12,
    min: 1,
    max: xmc4 ? 60 : 48,
    prefix: "ext",
  });

  n.PLL_SRC = mux(["fOFI", "fOSC", "EXT"], "pll_source", "PLL source", "fOFI");
  n.fPLL_K2DIV = numDiv("PLL_SRC", "pll_k2div", "fPLL K2DIV", 1, 64, { fit: true });
  n.fPLL_N = numMul("fPLL_K2DIV", "pll_n", "fPLL N", 1, 1024, { fit: true });
  n.fPLL_P = div("fPLL_N", range(1, 16), "pll_p", "fPLL P", 4000);

  const divCandidates = [1, 2, 3, 4, 5, 6, 8, 12, 16];
  let pllDiv = divCandidates.find((divisor) => {
    const multiplier = (maxFreq * divisor) / fofiMhz;
    return Number.isInteger(multiplier) && multiplier >= 1 && multiplier <= 1024;
  });
  if (!pllDiv) {
    pllDiv = 1;
  }
  const pllN = Math.round((maxFreq * pllDiv) / fofiMhz);
  const maxPll = Math.max(200, maxFreq * 2);

  n.fPLL = div("fPLL_P", range(1, 16), "pll_div", "fPLL", maxPll);
  n.fSYSCLK_MUX = mux(["fPLL", "fOFI", "fOSC", "EXT"], "sysclk_source", "fSYSCLK mux", "fPLL");
  n.fSYSCLK = out("fSYSCLK_MUX", "fSYSCLK", maxFreq);
  n.CPU = div("fSYSCLK", [1, 2, 4, 8], "cpu_div", "CPU", maxFreq);
  n.PERIPH = div("fSYSCLK", [1, 2, 4, 8, 16], "periph_div", "PERIPH", maxFreq);

  Object.assign(d, {
    pll_source: "fOFI",
    pll_k2div: 1,
    pll_n: pllN,
    pll_p: 1,
    pll_div: pllDiv,
    sysclk_source: "fPLL",
    cpu_div: 1,
    periph_div: 1,
  });

  if (usb || usbHs) addUsb(n, g, d, usbHs);
  return g;
}

// CAT1-family SRSS used by TRAVEO T2G, PSoC Edge, EZ-USB FX2G3/FX3G2 and
// the TRAVEO-T2G-based XMC5000/XMC7000 parts: ECO/ILO, PATH muxes, PLL0/PLL1,
// CLK_HF domains, and AHB/APB bus dividers.
function buildCat1({ reference, maxFreq, cpuId, busId, busMax, usb, usbHs }) {
  const g = fresh(reference, maxFreq, cpuId);
  const n = g.nodes;
  const d = g.defaults;

  n.IMO = osc(8, "IMO 8 MHz");
  addExtSource(n, d, {
    id: "ECO",
    label: "ECO",
    mhz: 24,
    min: 4,
    max: 35,
    prefix: "eco",
    pins: "OSC_HSE",
  });
  addExtSource(n, d, {
    id: "EXTCLK",
    label: "EXTCLK",
    mhz: 24,
    min: 1,
    max: 60,
    prefix: "ext",
  });
  n.ILO = osc(0.032, "ILO 32 kHz");

  n.PLL_SRC = mux(["IMO", "ECO", "EXTCLK"], "pll_source", "PLL source", "IMO");
  n.PLL_PRE = numDiv("PLL_SRC", "pll_p", "PLL P", 1, 32, { fit: true });

  const ratio = maxFreq / 8;
  const pllN = Math.floor(ratio + 1e-9);
  const pllFrac = Math.round((ratio - pllN) * 0x1000000);

  n.PLL_N = numMul("PLL_PRE", "pll_n", "PLL N", 1, 128, { fit: true });
  n.PLL_FRAC = numMul("PLL_PRE", "pll_frac", "PLL FRAC", 0, 0xFFFFFF, {
    fit: true,
    fit_fine: true,
    scale: 1 / 0x1000000,
  });
  n.PLL_SUM = add(["PLL_N", "PLL_FRAC"], "PLL SUM");

  const maxPll = Math.max(450, maxFreq * 1.25);
  n.PLL0 = div("PLL_SUM", [1, 2, 4, 8], "pll0_q", "PLL0", maxPll);
  n.PLL = out("PLL0", "PLL", maxPll);
  n.PLL1_N = numMul("PLL_PRE", "pll1_n", "PLL1 N", 1, 128, { fit: true });
  n.PLL1 = div("PLL1_N", [1, 2, 4, 8], "pll1_q", "PLL1", maxPll);
  n.FLL = mul("IMO", [12.5], null, "FLL 100 MHz", 240);

  const paths = ["IMO", "ECO", "EXTCLK", "FLL", "PLL0", "PLL1"];
  n.PATH0 = mux(paths, "path0_source", "PATH MUX0", "PLL0");
  n.PATH1 = mux(paths, "path1_source", "PATH MUX1", "PLL0");
  n.PATH2 = mux(paths, "path2_source", "PATH MUX2", "PLL0");

  n.CLK_HF0 = div("PATH0", [1, 2, 4, 8], "hf0_div", "CLK_HF0", maxFreq);
  n[cpuId] = out("CLK_HF0", cpuId, maxFreq);

  const hf1Div = firstDivisor([1, 2, 4, 8, 16, 32], maxFreq, busMax);
  n.CLK_HF1 = div("PATH1", [1, 2, 4, 8, 16, 32], "hf1_div", "CLK_HF1", busMax);
  n[busId] = out("CLK_HF1", busId, busMax);

  const periMax = Math.min(100, maxFreq);
  const hf2Div = firstDivisor([1, 2, 4, 8, 16, 32], maxFreq, periMax);
  n.CLK_HF2 = div("PATH2", [1, 2, 4, 8, 16, 32], "hf2_div", "CLK_HF2", periMax);
  n.PERI = out("CLK_HF2", "PERI", periMax);

  n.AHB = div(cpuId, [1, 2, 4, 8, 16], "ahb_div", "AHB", maxFreq);
  const apbDiv = firstDivisor([1, 2, 4, 8, 16, 32], maxFreq, periMax);
  n.APB = div("AHB", [1, 2, 4, 8, 16, 32], "apb_div", "APB", periMax);

  Object.assign(d, {
    pll_source: "IMO",
    pll_p: 1,
    pll_n: pllN,
    pll_frac: pllFrac,
    pll0_q: 1,
    pll1_n: 6,
    pll1_q: 1,
    path0_source: "PLL0",
    path1_source: "PLL0",
    path2_source: "PLL0",
    hf0_div: 1,
    hf1_div: hf1Div,
    hf2_div: hf2Div,
    ahb_div: 1,
    apb_div: apbDiv,
  });

  if (usb || usbHs) addUsb(n, g, d, usbHs);
  return g;
}

// AIROC CYW20829/CYW89829 exposes IHO/IMO, FLL, PATH_MUX and CLK_HF domains.
function buildAiroc({ reference, maxFreq }) {
  const target = maxFreq > 0 ? maxFreq : 96;
  const g = fresh(reference, target, "CM33");
  const n = g.nodes;
  const d = g.defaults;

  n.IMO = osc(8, "IMO 8 MHz");
  n.IHO = osc(96, "IHO 96 MHz");
  addExtSource(n, d, {
    id: "EXTCLK",
    label: "EXTCLK",
    mhz: 24,
    min: 1,
    max: 60,
    prefix: "ext",
  });
  n.ILO = osc(0.032, "ILO 32 kHz");

  const fllN = Math.max(1, Math.min(64, Math.round((target / 8) * 2) / 2));
  const maxFll = Math.max(200, target * 2);
  n.FLL_N = numMul("IMO", "fll_n", "FLL N", 1, 64, { fit: true, step: 0.5 });
  n.FLL = div("FLL_N", [1, 2], "fll_div", "FLL", maxFll);

  const paths = ["IHO", "IMO", "EXTCLK", "FLL"];
  n.PATH0 = mux(paths, "path0_source", "PATH MUX0", "FLL");
  n.PATH1 = mux(paths, "path1_source", "PATH MUX1", "FLL");
  n.PATH2 = mux(paths, "path2_source", "PATH MUX2", "FLL");

  n.CLK_HF0 = out("PATH0", "CLK_HF0", target);
  n.SYSCLK = out("CLK_HF0", "SYSCLK", target);
  n.CM33 = out("SYSCLK", "CM33", target);

  n.CLK_HF1 = div("PATH1", [1, 2, 4, 8], "hf1_div", "CLK_HF1", target);
  n.PERI = out("CLK_HF1", "PERI", target);
  n.CLK_HF2 = div("PATH2", [1, 2, 4, 8], "hf2_div", "CLK_HF2", target);

  n.AHB = div("SYSCLK", [1, 2, 4, 8], "ahb_div", "AHB", target);
  n.APB = div("AHB", [1, 2, 4, 8, 16], "apb_div", "APB", target);

  Object.assign(d, {
    fll_n: fllN,
    fll_div: 1,
    path0_source: "FLL",
    path1_source: "FLL",
    path2_source: "FLL",
    hf1_div: 1,
    hf2_div: 1,
    ahb_div: 1,
    apb_div: 1,
  });

  return g;
}

function fallbackMax(series, part) {
  if (/^PSoC4/i.test(series) && /HVPA/i.test(series)) return 49;
  if (/^PSoC4500H/i.test(series)) return 150;
  if (/^PSC1/i.test(series)) return 48;
  if (/^PSC3/i.test(series)) return 180;
  if (/^PSE8/i.test(series)) return 400;
  if (/^CYT2B6/i.test(series)) return 80;
  if (/^CYT2/i.test(series)) return 160;
  if (/^CYT3BB|^CYT4BB/i.test(series)) return 250;
  if (/^CYT4BF/i.test(series)) return 350;
  if (/^CYT/i.test(series)) return 320;
  if (/^FX2G3$/i.test(series)) return 150;
  if (/^FX3G2/i.test(series)) return 150;
  if (/^(20829|89829)$/i.test(series) || /^CYW(20829|89829)/i.test(part)) return 96;
  if (/^XMC1[1-3]/i.test(series)) return 32;
  if (/^XMC1400/i.test(series)) return 48;
  if (/^XMC(4100|4200)/i.test(series)) return 80;
  if (/^XMC(4400|4500)/i.test(series)) return 120;
  if (/^XMC(4300|4700|4800)/i.test(series)) return 144;
  if (/^XMC51/i.test(series)) return 80;
  if (/^XMC5/i.test(series)) return 160;
  if (/^XMC71/i.test(series)) return 250;
  if (/^XMC72/i.test(series)) return 350;
  if (/^PSoC4.*48|^PSoC4HV/i.test(series)) return 48;
  if (/^PSoC6/i.test(series)) return 150;
  return 48;
}

export function resolve(row, ctx = {}) {
  const series = String(ctx.series ?? row?.series ?? "");
  const part = String(ctx.part ?? row?.internal_mcu ?? row?.part_number ?? "");
  const shard = String(row?.shard ?? "");
  const rawMax = Number(ctx.maxFreq ?? row?.max_freq_mhz);
  const maxFreq = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : fallbackMax(series, part);
  const usb = Boolean(
    ctx.usb ?? row?.periph_counts?.usb_fs ?? row?.periph_counts?.usb_hs ??
      (row?.periph_counts?.usb_fs || row?.periph_counts?.usb_hs),
  );
  const usbHs = Boolean(ctx.usbHs ?? row?.periph_counts?.usb_hs);
  const version = deviceDbVersion(ctx);

  if (/^PSoC4/i.test(series) || shard === "IFX_PSOC4") {
    return buildPsoc4({
      reference: `Infineon PSoC 4 / M0S8 Architecture TRM / SRSS; device-db ${version}`,
      maxFreq,
      usb,
      usbHs,
    });
  }

  if (/^PSoC6/i.test(series) || shard === "IFX_PSOC6") {
    return buildSocClock({
      reference: `Infineon PSoC 6 MCU Architecture TRM / SRSS PATH; device-db ${version}`,
      maxFreq,
      imoMhz: 8,
      cpuId: "CM4",
      usb,
      usbHs,
    });
  }

  if (/^PSC1/i.test(series)) {
    return buildSocClock({
      reference: `Infineon PSoC Control C1 SRSS/PATH; device-db ${version}`,
      maxFreq,
      imoMhz: 24,
      cpuId: "CM0",
      usb,
      usbHs,
    });
  }

  if (/^PSC3/i.test(series)) {
    return buildSocClock({
      reference: `Infineon PSoC Control C3 SRSS/PATH; device-db ${version}`,
      maxFreq,
      imoMhz: 8,
      cpuId: "CM33",
      usb,
      usbHs,
    });
  }

  if (/^PSE8/i.test(series)) {
    return buildCat1({
      reference: `Infineon PSoC Edge MXS22 SRSS / ECO-ILO-PATH-PLL-CLK_HF; device-db ${version}`,
      maxFreq,
      cpuId: "CM55",
      busId: "CM33",
      busMax: 240,
      usb,
      usbHs,
    });
  }

  if (/^CYT/i.test(series) || shard === "IFX_TRAVEO") {
    const entry = /^CYT2/i.test(series);
    return buildCat1({
      reference: entry
        ? `Infineon TRAVEO T2G Body Entry SRSS / ECO-ILO-PATH-PLL-CLK_HF; device-db ${version}`
        : `Infineon TRAVEO T2G Body High SRSS / ECO-ILO-PATH-PLL-CLK_HF; device-db ${version}`,
      maxFreq,
      cpuId: entry ? "CM4" : "CM7",
      busId: "CM0",
      busMax: entry ? 80 : 100,
      usb,
      usbHs,
    });
  }

  if (/^FX2G3|^FX3G2/i.test(series)) {
    return buildCat1({
      reference: `Infineon EZ-USB FX2G3/FX3G2 SRSS / PATH-PLL-CLK_HF; device-db ${version}`,
      maxFreq,
      cpuId: "CM4",
      busId: "CM0",
      busMax: Math.min(100, maxFreq),
      usb,
      usbHs,
    });
  }

  if (/^(20829|89829)$/i.test(series) || /^CYW(20829|89829)/i.test(part)) {
    return buildAiroc({
      reference: `Infineon AIROC CYW20829/CYW89829 SRSS / PATH-FLL-CLK_HF; device-db ${version}`,
      maxFreq,
    });
  }

  if (/^XMC(5|7)/i.test(series)) {
    const high = /^XMC7/i.test(series);
    return buildCat1({
      reference: `Infineon XMC5000/7000 (TRAVEO T2G CAT1) SRSS / ECO-ILO-PATH-PLL-CLK_HF; device-db ${version}`,
      maxFreq,
      cpuId: high ? "CM7" : "CM4",
      busId: "CM0",
      busMax: high ? 100 : 80,
      usb,
      usbHs,
    });
  }

  if (/^XMC/i.test(series) || shard === "IFX_XMC") {
    return buildXmcScu({
      reference: `Infineon XMC1000/XMC4000 Family Reference Manual / SCU Clocking; device-db ${version}`,
      maxFreq,
      usb,
      usbHs,
    });
  }

  if (/^(CCG|PMG|WLC|PAG2S)/i.test(series) || shard === "IFX_OTHER") {
    return buildPsoc4({
      reference: `Infineon PSoC 4 / M0S8 Architecture TRM / SRSS; device-db ${version}`,
      maxFreq,
      usb,
      usbHs,
    });
  }

  // The catalog currently covers every Infineon series above; keep the
  // fallback non-null so future SKUs still receive an editable main path.
  return buildPsoc4({
    reference: `Infineon PSoC 4 / M0S8 Architecture TRM / SRSS; device-db ${version}`,
    maxFreq,
    usb,
    usbHs,
  });
}
