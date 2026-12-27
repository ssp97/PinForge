import { MHz, osc, out, mux, div, numDiv, numMul, base, bounds } from "../clock-profiles.mjs";

export const vendor = "Espressif";

const configs = {
  ESP32: {
    soc: "esp32", xtal: 40, xtalMin: 26, xtalMax: 40, max: 240,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 2, apbDiv: 6, apbMax: 80,
    rcFast: 8, rcSlow: 150, rtc: "RC_SLOW", usb: false,
  },
  "ESP32-S2": {
    soc: "esp32s2", xtal: 40, xtalMin: 40, xtalMax: 40, max: 240,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 2, apbDiv: 6, apbMax: 80,
    rcFast: 8, rcSlow: 90, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-S3": {
    soc: "esp32s3", xtal: 40, xtalMin: 40, xtalMax: 40, max: 240,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 2, apbDiv: 6, apbMax: 80,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-C2": {
    soc: "esp32c2", xtal: 40, xtalMin: 26, xtalMax: 40, max: 120,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 4, apbDiv: 12, apbMax: 80,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: false,
  },
  "ESP32-C3": {
    soc: "esp32c3", xtal: 40, xtalMin: 40, xtalMax: 40, max: 160,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 3, apbDiv: 6, apbMax: 80,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-C5": {
    soc: "esp32c5", xtal: 48, xtalMin: 48, xtalMax: 48, max: 240,
    pll: 480, pllMul: 10, pllMax: 480, cpuDiv: 2, apbDiv: 6, apbMax: 80,
    rcFast: 20, rcSlow: 130, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-C6": {
    soc: "esp32c6", xtal: 40, xtalMin: 40, xtalMax: 40, max: 160,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 3, apbDiv: 6, apbMax: 80,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-C61": {
    soc: "esp32c61", xtal: 40, xtalMin: 40, xtalMax: 40, max: 160,
    pll: 480, pllMul: 12, pllMax: 480, cpuDiv: 3, apbDiv: 6, apbMax: 80,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-H2": {
    soc: "esp32h2", xtal: 32, xtalMin: 32, xtalMax: 32, max: 96,
    pll: 96, pllMul: 3, pllMax: 96, cpuDiv: 1, apbDiv: 3, apbMax: 32,
    rcFast: 8, rcSlow: 130, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-P4": {
    soc: "esp32p4", xtal: 40, xtalMin: 40, xtalMax: 40, max: 400,
    multi: { cpll: 400, cpllMul: 10, spll: 480, spllMul: 12, mpll: 400, mpllMul: 10 },
    cpuSource: "CPLL", cpuDiv: 1, apbSource: "SPLL", apbDiv: 6, apbMax: 80,
    usbSource: "SPLL", usbDiv: 10,
    rcFast: 20, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
  "ESP32-S31": {
    soc: "esp32s31", xtal: 40, xtalMin: 40, xtalMax: 40, max: 320,
    multi: { cpll: 320, cpllMul: 8, spll: 480, spllMul: 12, mpll: 400, mpllMul: 10, primaryName: "BBPLL" },
    cpuSource: "CPLL", cpuDiv: 1, apbSource: "SPLL", apbDiv: 6, apbMax: 80,
    usbSource: "SPLL", usbDiv: 10,
    rcFast: 17.5, rcSlow: 136, rtc: "RC_SLOW", usb: true,
  },
};

function lowClocks(g, cfg) {
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    lse_enabled: false,
    lse_khz: 32.768,
    rtc_source: cfg.rtc,
  });
  n.XTAL32K = {
    kind: "osc", hz: 32768, label: "XTAL32K · 32.768 kHz",
    field: "lse_enabled", tune: "lse_khz", pins: "OSC_LSE", solve: true, unit: 1000,
  };
  n.RC32K = { kind: "osc", hz: 32768, label: "RC32K · 32.768 kHz" };
  n.RC_SLOW = { kind: "osc", hz: Math.round(cfg.rcSlow * 1000), label: `RC slow · ${cfg.rcSlow} kHz` };
  n.RTC_MUX = mux(["XTAL32K", "RC32K", "RC_SLOW"], "rtc_source", "RTC slow clock", cfg.rtc);
  n.RTC = out("RTC_MUX", "RTC");
}

function simpleGraph(cfg) {
  const g = base(`Espressif ${cfg.soc} · clocks.toml`, cfg.max, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: cfg.max,
    xtal_enabled: true,
    xtal_mhz: cfg.xtal,
    pll_mul: cfg.pllMul,
    sysclk_source: "PLL",
    cpu_div: cfg.cpuDiv,
    apb_source: "PLL",
    apb_div: cfg.apbDiv,
  });

  n.XTAL = {
    ...osc(cfg.xtal, `XTAL · ${cfg.xtal} MHz`),
    field: "xtal_enabled", tune: "xtal_mhz", pins: "OSC_HSE", solve: true,
    ranges: bounds(cfg.xtalMin, cfg.xtalMax),
  };
  n.RC_FAST = osc(cfg.rcFast, `RC fast · ${cfg.rcFast} MHz`);
  n.PLL = numMul("XTAL", "pll_mul", "PLL feedback", 1, 32, { fit: true, max: cfg.pllMax });
  n.CPU_MUX = mux(["XTAL", "RC_FAST", "PLL"], "sysclk_source", "CPU source", "PLL");
  n.CPU_DIV = numDiv("CPU_MUX", "cpu_div", "CPU divider", 1, 256, { fit: true, max: cfg.max });
  n.SYSCLK = out("CPU_DIV", "SYSCLK", cfg.max);

  n.APB_MUX = mux(["SYSCLK", "PLL", "XTAL"], "apb_source", "APB source", "PLL");
  n.APB_CLK = numDiv("APB_MUX", "apb_div", "APB clock", 1, 256, { fit: true, max: cfg.apbMax });

  if (cfg.usb) {
    d.usb_mux_source = "PLL";
    d.usb_div = Math.round(cfg.pll / 48);
    n.USB_MUX = mux(["PLL", "XTAL"], "usb_mux_source", "USB clock source", "PLL");
    n.USB_DIV = numDiv("USB_MUX", "usb_div", "USB divider", 1, 256, { fit: true, max: 48 });
    n.PERIPH_USB = out("USB_DIV", "USB · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }

  lowClocks(g, cfg);
  g.system = "SYSCLK";
  return g;
}

function multiGraph(cfg) {
  const g = base(`Espressif ${cfg.soc} · clocks.toml`, cfg.max, "auto");
  const n = g.nodes, d = g.defaults;
  const m = cfg.multi;
  Object.assign(d, {
    target_sysclk_mhz: cfg.max,
    xtal_enabled: true,
    xtal_mhz: cfg.xtal,
    cpll_mul: m.cpllMul,
    spll_mul: m.spllMul,
    mpll_mul: m.mpllMul,
    sysclk_source: cfg.cpuSource,
    cpu_div: cfg.cpuDiv,
    apb_source: cfg.apbSource,
    apb_div: cfg.apbDiv,
    usb_mux_source: cfg.usbSource,
    usb_div: cfg.usbDiv,
  });

  n.XTAL = {
    ...osc(cfg.xtal, `XTAL · ${cfg.xtal} MHz`),
    field: "xtal_enabled", tune: "xtal_mhz", pins: "OSC_HSE", solve: true,
    ranges: bounds(cfg.xtalMin, cfg.xtalMax),
  };
  n.RC_FAST = osc(cfg.rcFast, `RC fast · ${cfg.rcFast} MHz`);
  n.CPLL = numMul("XTAL", "cpll_mul", "CPLL feedback", 1, 32, { fit: true, max: 500 });
  n.SPLL = numMul("XTAL", "spll_mul", m.primaryName ? `${m.primaryName} feedback` : "SPLL feedback", 1, 32, { fit: true, max: 500 });
  n.MPLL = numMul("XTAL", "mpll_mul", "MPLL feedback", 1, 32, { fit: true, max: 500 });
  n.PLL_F160 = div(m.primaryName ? "SPLL" : "SPLL", [3], null, "PLL · 160 MHz", 160);
  n.PLL_F80 = div("SPLL", [6], null, "PLL · 80 MHz", 80);

  n.CPU_MUX = mux(["XTAL", "CPLL", "SPLL", "MPLL", "RC_FAST"], "sysclk_source", "CPU root clock", cfg.cpuSource);
  n.CPU_DIV = numDiv("CPU_MUX", "cpu_div", "CPU divider", 1, 256, { fit: true, max: cfg.max });
  n.MEM_DIV = div("CPU_DIV", [1], null, "Memory clock", cfg.max);
  n.SYSCLK = out("MEM_DIV", "SYSCLK", cfg.max);

  n.APB_MUX = mux(["SYSCLK", "SPLL", "CPLL", "MPLL", "XTAL"], "apb_source", "APB source", cfg.apbSource);
  n.APB_CLK = numDiv("APB_MUX", "apb_div", "APB clock", 1, 256, { fit: true, max: cfg.apbMax });

  n.USB_MUX = mux(["SPLL", "CPLL", "MPLL", "XTAL"], "usb_mux_source", "USB clock source", cfg.usbSource);
  n.USB_DIV = numDiv("USB_MUX", "usb_div", "USB divider", 1, 256, { fit: true, max: 48 });
  n.PERIPH_USB = out("USB_DIV", "USB · 48 MHz", 48);

  lowClocks(g, cfg);
  g.system = "SYSCLK";
  g.usb = "PERIPH_USB";
  return g;
}

function configFor(row, ctx) {
  const series = String(row.series || "");
  if (configs[series]) return configs[series];
  const part = String(ctx.part || row.part_number || "").toUpperCase();
  const keys = ["ESP32-S31", "ESP32-S3", "ESP32-S2", "ESP32-P4", "ESP32-C61", "ESP32-C6", "ESP32-C5", "ESP32-C3", "ESP32-H2", "ESP32-C2"];
  for (const key of keys) {
    const needle = key.replace("ESP32-", "");
    if (/^ESP32(?:-|)[A-Z0-9]*/.test(part) && part.includes(needle)) return configs[key];
  }
  return configs.ESP32;
}

export function resolve(row, ctx) {
  const cfg = configFor(row, ctx);
  return cfg.multi ? multiGraph(cfg) : simpleGraph(cfg);
}