import {
  MHz,
  range,
  bounds,
  apb,
  osc,
  out,
  mux,
  div,
  numDiv,
  numMul,
  add,
  base,
  low,
  usb,
} from "../clock-profiles.mjs";

export const vendor = "HPMicro (先楫)";

const AHB_MAX = 200;
const APB_MAX = 100;
const V2_VCO_MIN = 384;
const V2_VCO_MAX = 1032;
const V67_VCO_MIN = 375;
const V67_VCO_MAX = 2000;
const SUB_DIV = range(1, 16);
const V2_POSTDIV = Array.from({ length: 64 }, (_, i) => 1 + i / 5);
const V67_POSTDIV = [1, 2, 3, 4, 5, 6, 7];
const USB_DIVS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24];
const USB_DIV = 10;
const CLOCK_DIV_RANGE = range(1, 256);

const SRC_53 = [
  "OSC0",
  "PLL0_CLK0",
  "PLL0_CLK1",
  "PLL0_CLK2",
  "PLL1_CLK0",
  "PLL1_CLK1",
  "PLL1_CLK2",
  "PLL1_CLK3",
];

const SRC_62 = [
  "OSC0",
  "PLL0_CLK0",
  "PLL0_CLK1",
  "PLL0_CLK2",
  "PLL1_CLK0",
  "PLL1_CLK1",
  "PLL2_CLK0",
  "PLL2_CLK1",
];

const SRC_67 = [
  "OSC0",
  "PLL0_CLK0",
  "PLL1_CLK0",
  "PLL1_CLK1",
  "PLL2_CLK0",
  "PLL2_CLK1",
  "PLL3_CLK0",
  "PLL4_CLK0",
];

const SRC_6E = [
  "OSC0",
  "PLL0_CLK0",
  "PLL0_CLK1",
  "PLL1_CLK0",
  "PLL1_CLK1",
  "PLL1_CLK2",
  "PLL2_CLK0",
  "PLL2_CLK1",
];

const SERIES = {
  HPM5300: {
    max: 480,
    pll: "v2",
    pllCount: 2,
    sysSources: SRC_53,
    bus: "sub-ahb",
  },
  HPM5E00: {
    max: 480,
    pll: "v2",
    pllCount: 3,
    sysSources: SRC_6E,
    bus: "clock-array",
  },
  HPM6200: {
    max: 600,
    pll: "v2",
    pllCount: 3,
    sysSources: SRC_62,
    bus: "sub-axi-ahb",
  },
  HPM6300: {
    max: 600,
    busMax: 166,
    pll: "v2",
    pllCount: 3,
    sysSources: SRC_62,
    bus: "sub-axi-ahb",
  },
  HPM6400: {
    max: 816,
    pll: "v67",
    pllCount: 5,
    sysSources: SRC_67,
    bus: "clock-array",
  },
  HPM6700: {
    max: 816,
    pll: "v67",
    pllCount: 5,
    sysSources: SRC_67,
    bus: "clock-array",
  },
  HPM6800: {
    max: 600,
    pll: "v2",
    pllCount: 5,
    sysSources: SRC_67,
    bus: "clock-array",
  },
  HPM6E00: {
    max: 600,
    pll: "v2",
    pllCount: 3,
    sysSources: SRC_6E,
    bus: "clock-array",
  },
  HPM6P00: {
    max: 600,
    pll: "v2",
    pllCount: 3,
    sysSources: SRC_6E,
    bus: "clock-array",
  },
};

const PART_SERIES = [
  ["HPM53", "HPM5300"],
  ["HPM5E", "HPM5E00"],
  ["HPM62", "HPM6200"],
  ["HPM63", "HPM6300"],
  ["HPM64", "HPM6400"],
  ["HPM67", "HPM6700"],
  ["HPM68", "HPM6800"],
  ["HPM6E", "HPM6E00"],
  ["HPM6P", "HPM6P00"],
];

const PLL_VCO_DEFAULTS = [0, 480, 600, 614.4, 594];

function seriesKey(row, ctx) {
  const declared = String(ctx?.series || row?.series || "").trim().toUpperCase();
  if (SERIES[declared]) return declared;
  const part = String(ctx?.part || row?.internal_mcu || row?.part_number || "").toUpperCase();
  return PART_SERIES.find(([prefix]) => part.startsWith(prefix))?.[1] || "HPM6700";
}

function firstDivisor(input, limit, divisors) {
  return divisors.find((d) => input / d <= limit + 1e-9) ?? divisors[divisors.length - 1];
}

function ratioParts(vcoMhz) {
  const ratio = vcoMhz / 24;
  let fbdiv = Math.floor(ratio + 1e-12);
  let frac = Math.round((ratio - fbdiv) * 0x1000000);
  if (frac >= 0x1000000) {
    fbdiv += 1;
    frac = 0;
  }
  return { fbdiv, frac };
}

function addPll(g, index, kind, target) {
  const n = g.nodes;
  const d = g.defaults;
  const prefix = `PLL${index}`;
  const field = `pll${index}`;
  const vcoDefault = index === 0 ? target : PLL_VCO_DEFAULTS[index] ?? 600;
  const { fbdiv, frac } = ratioParts(vcoDefault);
  const fbMin = kind === "v67" ? 20 : 16;
  const fbMax = kind === "v67" ? 240 : 42;
  const vcoMin = kind === "v67" ? V67_VCO_MIN : V2_VCO_MIN;
  const vcoMax = kind === "v67" ? V67_VCO_MAX : V2_VCO_MAX;
  const refNode = `${prefix}_REF`;

  let pllInput = refNode;
  if (kind === "v67") {
    // PLLCTL v67 has a fixed 24 MHz XTAL reference and a real REFDIV.
    n[refNode] = out("XTAL24M", `${prefix} · fixed XTAL24M reference`);
    n[`${prefix}_REF_DIV`] = numDiv(
      refNode,
      `${field}_refdiv`,
      `${prefix} · REFDIV`,
      1,
      63,
      { fit: true, max: 24 },
    );
    d[`${field}_refdiv`] = 1;
    pllInput = `${prefix}_REF_DIV`;
  } else {
    // PLLCTLV2 uses CONFIG.REFSEL and has no REFDIV; DIV[3] provides CLK0..CLK2.
    n[refNode] = mux(
      ["XTAL24M", "IRC24M"],
      `${field}_ref_source`,
      `${prefix} · reference select`,
      "XTAL24M",
    );
    d[`${field}_ref_source`] = "XTAL24M";
  }

  n[`${prefix}_INT`] = numMul(
    pllInput,
    `${field}_fbdiv`,
    `${prefix} · FBDIV / MFI`,
    fbMin,
    fbMax,
    { fit: true },
  );
  n[`${prefix}_FRAC`] = numMul(
    pllInput,
    `${field}_frac`,
    `${prefix} · FRAC / 2^24`,
    0,
    0xFFFFFF,
    { fit: true, fit_fine: true, scale: 1 / 0x1000000 },
  );
  n[`${prefix}_VCO`] = add(
    [`${prefix}_INT`, `${prefix}_FRAC`],
    `${prefix} · VCO`,
  );
  n[`${prefix}_VCO`].ranges = bounds(vcoMin, vcoMax);
  n[`${prefix}_VCO`].max = vcoMax * MHz;

  d[`${field}_fbdiv`] = fbdiv;
  d[`${field}_frac`] = frac;

  if (kind === "v67") {
    n[`${prefix}_POSTDIV1`] = div(
      `${prefix}_VCO`,
      V67_POSTDIV,
      `${field}_postdiv1`,
      `${prefix} · POSTDIV1`,
      V67_VCO_MAX,
    );
    d[`${field}_postdiv1`] = 1;

    if (index === 1 || index === 2) {
      n[`${prefix}_CLK0`] = numDiv(
        `${prefix}_POSTDIV1`,
        `${field}_div0`,
        `${prefix} CLK0 · DIV0`,
        1,
        256,
        { fit: true, max: V67_VCO_MAX },
      );
      n[`${prefix}_CLK1`] = numDiv(
        `${prefix}_POSTDIV1`,
        `${field}_div1`,
        `${prefix} CLK1 · DIV1`,
        1,
        256,
        { fit: true, max: V67_VCO_MAX },
      );
      d[`${field}_div0`] = 1;
      d[`${field}_div1`] = 2;
    } else {
      n[`${prefix}_CLK0`] = out(
        `${prefix}_POSTDIV1`,
        `${prefix} CLK0 · POSTDIV1`,
        V67_VCO_MAX,
      );
    }
  } else {
    const divDefaults = [V2_POSTDIV[0], V2_POSTDIV[1], V2_POSTDIV[3]];
    for (let output = 0; output < 3; output++) {
      const divField = `${field}_div${output}`;
      n[`${prefix}_CLK${output}`] = div(
        `${prefix}_VCO`,
        V2_POSTDIV,
        divField,
        `${prefix} CLK${output} · POSTDIV${output}`,
        V2_VCO_MAX,
      );
      d[divField] = divDefaults[output];
    }
  }
}

function addBusTree(g, cfg, target) {
  const n = g.nodes;
  const d = g.defaults;
  const busMax = cfg.busMax ?? AHB_MAX;

  n.CORE = out("SYSCLK", "CPU · core clock", target);

  if (cfg.bus === "sub-ahb") {
    n.AHB_DIV = div("SYSCLK", SUB_DIV, "ahb_div", "AHB divider (SUB0_DIV)", busMax);
    d.ahb_div = firstDivisor(target, busMax, SUB_DIV);
    n.AHB = out("AHB_DIV", "AHB bus", busMax);
  } else if (cfg.bus === "sub-axi-ahb") {
    n.AXI_DIV = div("SYSCLK", SUB_DIV, "axi_div", "AXI divider (SUB0_DIV)", busMax);
    d.axi_div = firstDivisor(target, busMax, SUB_DIV);
    n.AXI = out("AXI_DIV", "AXI bus", busMax);

    n.AHB_DIV = div("SYSCLK", SUB_DIV, "ahb_div", "AHB divider (SUB1_DIV)", busMax);
    d.ahb_div = firstDivisor(target, busMax, SUB_DIV);
    n.AHB = out("AHB_DIV", "AHB bus", busMax);
  } else {
    n.AXI_DIV = numDiv("SYSCLK", "axi_div", "AXI divider", 1, 256, { fit: true, max: busMax });
    d.axi_div = firstDivisor(target, busMax, CLOCK_DIV_RANGE);
    n.AXI = out("AXI_DIV", "AXI bus", busMax);

    n.AHB_DIV = numDiv("SYSCLK", "ahb_div", "AHB divider", 1, 256, { fit: true, max: busMax });
    d.ahb_div = firstDivisor(target, busMax, CLOCK_DIV_RANGE);
    n.AHB = out("AHB_DIV", "AHB bus", busMax);
  }

  const ahbDefault = target / d.ahb_div;
  n.APB0 = div("AHB", apb, "apb0_div", "APB0 / peripheral bus", APB_MAX);
  n.APB1 = div("AHB", apb, "apb1_div", "APB1 / peripheral bus", APB_MAX);
  d.apb0_div = firstDivisor(ahbDefault, APB_MAX, apb);
  d.apb1_div = firstDivisor(ahbDefault, APB_MAX, apb);

  n.SYSTICK = div("AHB", [1, 8], "systick_div", "SysTick / MCHTMR", AHB_MAX);
  d.systick_div = 1;
}

function addUsb(g, source) {
  usb(g, source, USB_DIVS, USB_DIV);
  const divider = g.nodes.PERIPH_USB;
  delete divider.lock;
  g.nodes.USB_DIV = {
    ...divider,
    label: "USB HS PHY divider",
    max: 48 * MHz,
  };
  g.nodes.PERIPH_USB = out("USB_DIV", "PERIPH_USB · 48 MHz", 48);
  g.usb = "PERIPH_USB";
}

export function resolve(row, ctx = {}) {
  const key = seriesKey(row, ctx);
  const cfg = SERIES[key];
  const target = Math.max(
    Number(row?.max_freq_mhz) || 0,
    Number(ctx?.maxFreq) || 0,
    cfg.max,
  );

  const g = base(
    `HPMicro ${key} · ${cfg.pll === "v67" ? "PLLCTL v67" : "PLLCTLV2"} + SYSCTL`,
    target,
    "auto",
  );
  g.scope = "main";
  g.layout = "auto";
  const n = g.nodes;
  const d = g.defaults;

  Object.assign(d, {
    target_sysclk_mhz: target,
    hse_enabled: true,
    hse_mhz: 24,
    lse_enabled: false,
    lse_khz: 32.768,
    rtc_source: "LSI",
    osc0_source: "XTAL24M",
    sysclk_source: "PLL0_CLK0",
    cpu_div: 1,
  });

  n.XTAL24M = {
    ...osc(24, "XTAL24M · 24 MHz"),
    field: "hse_enabled",
    tune: "hse_mhz",
    unit: MHz,
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(24, 24),
  };
  n.IRC24M = osc(24, "IRC24M · 24 MHz");
  n.OSC0 = mux(
    ["XTAL24M", "IRC24M"],
    "osc0_source",
    "OSC0 · 24 MHz source",
    "XTAL24M",
  );
  low(g);

  for (let pll = 0; pll < cfg.pllCount; pll++) {
    addPll(g, pll, cfg.pll, target);
  }

  const sources = cfg.sysSources.filter((source) => n[source]);
  n.SYS_MUX = mux(
    sources,
    "sysclk_source",
    "CLOCK_CPU / CLOCK[CPU] source mux",
    "PLL0_CLK0",
  );
  n.CPU_DIV = numDiv(
    "SYS_MUX",
    "cpu_div",
    "CPU clock divider",
    1,
    256,
    { fit: true, max: target },
  );
  n.SYSCLK = out("CPU_DIV", "SYSCLK", target);
  g.system = "SYSCLK";

  addBusTree(g, cfg, target);
  addUsb(g, "PLL1_CLK0");
  return g;
}
