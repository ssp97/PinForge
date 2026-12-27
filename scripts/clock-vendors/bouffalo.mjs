import { MHz, osc, out, mux, div, numDiv, numMul, base, bounds } from "../clock-profiles.mjs";

export const vendor = "Bouffalo Lab (博流)";

function addOscillators(g) {
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    xtal_enabled: true,
    xtal_mhz: 40,
    xclk_source: "XTAL",
    lse_enabled: false,
    lse_khz: 32.768,
    f32k_source: "RC32K",
  });
  n.XTAL = {
    ...osc(40, "XTAL · 40 MHz"),
    field: "xtal_enabled", tune: "xtal_mhz", pins: "OSC_HSE", solve: true,
    ranges: bounds(24, 40),
  };
  n.RC32M = osc(32, "RC32M · 32 MHz");
  n.XCLK = mux(["RC32M", "XTAL"], "xclk_source", "XCLK source", "XTAL");
  n.RC32K = { kind: "osc", hz: 32000, label: "RC32K · 32 kHz" };
  n.XTAL32K = {
    kind: "osc", hz: 32768, label: "XTAL32K · 32.768 kHz",
    field: "lse_enabled", tune: "lse_khz", pins: "OSC_LSE", solve: true, unit: 1000,
  };
  n.F32K = mux(["RC32K", "XTAL32K"], "f32k_source", "F32K clock", "RC32K");
  n.RTC = { kind: "output", inputs: ["F32K"], label: "RTC · 32 kHz", max: 32768 };
}

function smallGraph(cfg) {
  const g = base(`Bouffalo Lab ${cfg.soc} · bl_mcu_sdk ${cfg.sof}`, cfg.max, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: cfg.max,
    pll_mul: cfg.pllMul,
    sysclk_source: "PLL_MAIN",
    hclk_div: 1,
    bclk_div: cfg.bclkDiv,
  });
  addOscillators(g);

  n.PLL_VCO = numMul("XTAL", "pll_mul", "PLL · VCO multiplier", 1, 24,
    { step: 0.1, fit: true, max: cfg.pllMax });
  n.PLL_MAIN = out("PLL_VCO", "PLL · main", cfg.max);
  if (cfg.taps) {
    for (const [id, ratio, label, max] of cfg.taps) {
      n[id] = div("PLL_VCO", [ratio], null, label, max);
    }
  }
  if (cfg.audioPll) {
    n.AUPLL = osc(cfg.audioPll, `Audio PLL · ${cfg.audioPll} MHz`);
    n.AUPLL_DIV2 = div("AUPLL", [2], null, "Audio PLL ÷ 2", cfg.audioPll / 2);
  }

  const sysInputs = ["XCLK", "PLL_MAIN", ...(cfg.taps ? cfg.taps.map(t => t[0]) : [])];
  n.MCU_MUX = mux(sysInputs, "sysclk_source", "MCU root clock", "PLL_MAIN");
  n.HCLK = numDiv("MCU_MUX", "hclk_div", "HCLK", 1, 256, { fit: true, max: cfg.max });
  n.SYSCLK = out("HCLK", "SYSCLK", cfg.max);
  n.CORE = out("HCLK", "CPU · FCLK", cfg.max);
  n.BCLK = numDiv("HCLK", "bclk_div", "Peripheral BCLK", 1, 256,
    { fit: true, max: cfg.bclkMax || cfg.max });
  n.PERIPH = out("BCLK", "Peripheral bus", cfg.bclkMax || cfg.max);

  if (cfg.taps?.length) {
    const uartInput = cfg.taps.find(t => t[0] === cfg.uartTap)?.[0] || "BCLK";
    d.uart_source = uartInput;
    d.uart_div = cfg.uartDiv || 1;
    n.UART_MUX = mux(["BCLK", uartInput], "uart_source", "UART clock source", uartInput);
    n.UART_CLK = numDiv("UART_MUX", "uart_div", "UART clock", 1, 256,
      { fit: true, max: cfg.uartMax || 80 });
    n.PERIPH_UART = out("UART_CLK", "UART", cfg.uartMax || 80);
  }

  g.system = "SYSCLK";
  return g;
}

function bl808Graph() {
  const g = base("Bouffalo Lab BL808 · bl_mcu_sdk bl808_clock.c", 480, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 480,
    cpupll_mul: 12,
    wpll_mul: 24,
    sysclk_source: "CPUPLL_480",
    mcu_hclk_div: 1,
    mcu_bclk_div: 3,
    dsp_source: "WPLL_320",
    dsp_hclk_div: 1,
    dsp_bclk_div: 2,
    lp_div: 2,
  });
  addOscillators(g);

  n.CPU_PLL = numMul("XTAL", "cpupll_mul", "CPU PLL · VCO multiplier", 1, 24,
    { step: 0.1, fit: true, max: 600 });
  n.CPUPLL_480 = out("CPU_PLL", "CPU PLL · 480 MHz", 480);
  n.CPUPLL_400 = div("CPU_PLL", [1.2], null, "CPU PLL · 400 MHz", 400);
  n.CPUPLL_200 = div("CPU_PLL", [2.4], null, "CPU PLL · 200 MHz", 200);

  n.WIFI_PLL = numMul("XTAL", "wpll_mul", "WiFi PLL · VCO multiplier", 1, 30,
    { step: 0.1, fit: true, max: 1000 });
  n.WPLL_320 = div("WIFI_PLL", [3], null, "WiFi PLL · 320 MHz", 320);
  n.WPLL_240 = div("WIFI_PLL", [4], null, "WiFi PLL · 240 MHz", 240);
  n.WPLL_160 = div("WIFI_PLL", [6], null, "WiFi PLL · 160 MHz", 160);
  n.WPLL_80 = div("WIFI_PLL", [12], null, "WiFi PLL · 80 MHz", 80);

  n.AUPLL = osc(491.52, "Audio PLL · 491.52 MHz");
  n.AUPLL_DIV1 = out("AUPLL", "Audio PLL", 491.52);
  n.AUPLL_DIV2 = div("AUPLL", [2], null, "Audio PLL ÷ 2", 245.76);

  n.MCU_MUX = mux(["XCLK", "CPUPLL_480", "CPUPLL_400", "WPLL_320", "WPLL_240"],
    "sysclk_source", "MCU root clock", "CPUPLL_480");
  n.MCU_HCLK = numDiv("MCU_MUX", "mcu_hclk_div", "MCU HCLK", 1, 256,
    { fit: true, max: 480 });
  n.SYSCLK = out("MCU_HCLK", "SYSCLK", 480);
  n.MCU_CLK = out("MCU_HCLK", "MCU · FCLK", 480);
  n.MCU_BCLK = numDiv("MCU_HCLK", "mcu_bclk_div", "MCU BCLK", 1, 256,
    { fit: true, max: 160 });
  n.MCU_PERIPH = out("MCU_BCLK", "MCU peripheral bus", 160);

  n.DSP_MUX = mux(["XCLK", "CPUPLL_480", "CPUPLL_400", "WPLL_320", "WPLL_240"],
    "dsp_source", "DSP root clock", "WPLL_320");
  n.DSP_HCLK = numDiv("DSP_MUX", "dsp_hclk_div", "DSP HCLK", 1, 256,
    { fit: true, max: 400 });
  n.DSP_CLK = out("DSP_HCLK", "DSP clock", 400);
  n.DSP_BCLK = numDiv("DSP_HCLK", "dsp_bclk_div", "DSP BCLK", 1, 256,
    { fit: true, max: 160 });
  n.DSP_PERIPH = out("DSP_BCLK", "DSP peripheral bus", 160);

  n.LP_CLK = numDiv("MCU_BCLK", "lp_div", "LP clock", 1, 256,
    { fit: true, max: 160 });
  n.LP_PERIPH = out("LP_CLK", "LP peripheral clock", 160);

  g.system = "SYSCLK";
  return g;
}

const configs = {
  "BL60x": {
    soc: "BL602/BL604", sof: "bl602_clock.c", max: 192, pllMul: 4.8, pllMax: 240, bclkDiv: 2, bclkMax: 160,
    taps: [
      ["PLL_48", 4, "PLL · 48 MHz", 48],
      ["PLL_120", 1.6, "PLL · 120 MHz", 120],
      ["PLL_160", 1.2, "PLL · 160 MHz", 160],
    ],
    audioPll: 0, uartTap: "PLL_160", uartDiv: 2, uartMax: 80,
  },
  "BL61x": {
    soc: "BL616/BL618", sof: "bl616_clock.c", max: 320, pllMul: 8, pllMax: 400, bclkDiv: 2, bclkMax: 160,
    taps: [
      ["WPLL_240", 1.3333333333333333, "WiFi PLL · 240 MHz", 240],
      ["WPLL_160", 2, "WiFi PLL · 160 MHz", 160],
      ["WPLL_80", 4, "WiFi PLL · 80 MHz", 80],
    ],
    audioPll: 491.52, uartTap: "WPLL_160", uartDiv: 2, uartMax: 80,
  },
  "BL70x": {
    soc: "BL702/BL704/BL706", sof: "bl702_clock.c", max: 144, pllMul: 3.6, pllMax: 192, bclkDiv: 2, bclkMax: 96,
    taps: [
      ["PLL_96", 1.5, "PLL · 96 MHz", 96],
      ["PLL_120", 1.2, "PLL · 120 MHz", 120],
      ["PLL_57", 2.5, "PLL · 57.6 MHz", 57.6],
    ],
    audioPll: 24, uartTap: "PLL_96", uartDiv: 2, uartMax: 48,
  },
  "BL70xL": {
    soc: "BL702L/BL704L", sof: "bl702_clock.c", max: 128, pllMul: 3.2, pllMax: 192, bclkDiv: 2, bclkMax: 96,
    taps: [
      ["PLL_96", 1.3333333333333333, "PLL · 96 MHz", 96],
      ["PLL_64", 2, "PLL · 64 MHz", 64],
    ],
    audioPll: 24, uartTap: "PLL_96", uartDiv: 2, uartMax: 48,
  },
};

export function resolve(row, ctx) {
  if (row.series === "BL808") return bl808Graph();
  const key = configs[row.series] ? row.series : "BL60x";
  return smallGraph(configs[key]);
}