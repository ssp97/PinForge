import { MHz, osc, out, mux, div, mul, base } from "../clock-profiles.mjs";

export const vendor = "Nordic";

function commonLow(g) {
  const n = g.nodes, d = g.defaults;
  d.lfxo_enabled = false;
  d.lfxo_khz = 32.768;
  d.lfclk_source = "LFRC";
  n.LFRC = { kind: "osc", hz: 32768, label: "LFRC · 32.768 kHz" };
  n.LFXO = {
    kind: "osc", hz: 32768, label: "LFXO · 32.768 kHz",
    field: "lfxo_enabled", tune: "lfxo_khz", pins: "OSC_LSE", solve: true, unit: 1000,
  };
  n.LFCLK_MUX = mux(["LFXO", "LFRC"], "lfclk_source", "LFCLK source", "LFRC");
  n.LFCLK = { kind: "output", inputs: ["LFCLK_MUX"], label: "LFCLK · 32.768 kHz", max: 32768 };
  n.RTC = out("LFCLK_MUX", "RTC");
}

function nrf51(row) {
  const g = base("nRF51 · CLOCK", 16, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 16,
    hfxo_enabled: false, hfxo_mhz: 16,
    hfclk_source: "HFRC",
  });
  n.HFXO = { ...osc(16, "HFXO · 16 MHz"), field: "hfxo_enabled", tune: "hfxo_mhz", pins: "OSC_HSE", solve: true };
  n.HFRC = osc(16, "HFRC · 16 MHz");
  n.HFCLK_MUX = mux(["HFXO", "HFRC"], "hfclk_source", "HFCLK source", "HFRC");
  n.HFCLK = out("HFCLK_MUX", "HFCLK · 16 MHz", 16);
  n.CPU = out("HFCLK", "CPU · 16 MHz", 16);
  commonLow(g);
  g.system = "CPU";
  return g;
}

function nrf52(row) {
  const g = base("nRF52 · CLOCK / HFCLK", 64, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 64,
    hfxo_enabled: false, hfxo_mhz: 32,
    hfclk_source: "HFRC",
  });
  n.HFXO = { ...osc(32, "HFXO · 32 MHz"), field: "hfxo_enabled", tune: "hfxo_mhz", pins: "OSC_HSE", solve: true };
  n.HFXO_DBL = mul("HFXO", [2], null, "HFXO doubler · 64 MHz", 64);
  n.HFRC = osc(64, "HFRC · 64 MHz");
  n.HFCLK_MUX = { ...mux(["HFXO_DBL", "HFRC"], "hfclk_source", "HFCLK source", "HFRC"), keys: ["HFXO", "HFRC"] };
  n.HFCLK = out("HFCLK_MUX", "HFCLK · 64 MHz", 64);
  n.CPU = out("HFCLK", "CPU · 64 MHz", 64);

  const part = String(row.part_number || "").toUpperCase();
  if (/^NRF528(20|33|40)/.test(part)) {
    n.USB_CLK = mul("HFCLK", [0.75], null, "USB · 48 MHz", 48);
    n.PERIPH_USB = out("USB_CLK", "USB · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  commonLow(g);
  g.system = "CPU";
  return g;
}

function nrf53(row) {
  const g = base("nRF5340 · CLOCK / dual-core", 128, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 128,
    hfxo_enabled: false, hfxo_mhz: 32,
    hfclk_source: "HFRC",
    app_cpu_source: "PLL",
  });
  n.HFXO = { ...osc(32, "HFXO · 32 MHz"), field: "hfxo_enabled", tune: "hfxo_mhz", pins: "OSC_HSE", solve: true };
  n.HFXO_DBL = mul("HFXO", [2], null, "HFXO doubler · 64 MHz", 64);
  n.HFRC = osc(64, "HFRC · 64 MHz");
  n.HFCLK_MUX = { ...mux(["HFXO_DBL", "HFRC"], "hfclk_source", "HFCLK source", "HFRC"), keys: ["HFXO", "HFRC"] };
  n.HFCLK = out("HFCLK_MUX", "HFCLK · 64 MHz", 64);
  n.PLL = mul("HFCLK", [2], null, "PLL · 128 MHz", 128);
  n.APP_MUX = mux(["HFCLK", "PLL"], "app_cpu_source", "Application CPU source", "PLL");
  n.APP_CPU = out("APP_MUX", "APP CPU · 128 MHz", 128);
  n.NET_CPU = out("HFCLK", "Network CPU · 64 MHz", 64);
  n.HFCLK192M = mul("HFCLK", [3], null, "HFCLK192M · 192 MHz", 192);
  n.USB_CLK = div("HFCLK192M", [4], null, "USB · 48 MHz", 48);
  n.PERIPH_USB = out("USB_CLK", "USB · 48 MHz", 48);
  commonLow(g);
  g.system = "APP_CPU";
  g.usb = "PERIPH_USB";
  return g;
}

function nrf91(row) {
  const g = base("nRF91 · CLOCK / HFCLK", 64, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 64,
    hfxo_enabled: false, hfxo_mhz: 32,
    hfclk_source: "HFRC",
  });
  n.HFXO = { ...osc(32, "HFXO · 32 MHz"), field: "hfxo_enabled", tune: "hfxo_mhz", pins: "OSC_HSE", solve: true };
  n.HFXO_DBL = mul("HFXO", [2], null, "HFXO doubler · 64 MHz", 64);
  n.HFRC = osc(64, "HFRC · 64 MHz");
  n.HFCLK_MUX = { ...mux(["HFXO_DBL", "HFRC"], "hfclk_source", "HFCLK source", "HFRC"), keys: ["HFXO", "HFRC"] };
  n.HFCLK = out("HFCLK_MUX", "HFCLK · 64 MHz", 64);
  n.CPU = out("HFCLK", "CPU · 64 MHz", 64);
  n.MODEM = out("HFCLK", "Modem · 64 MHz", 64);
  commonLow(g);
  g.system = "CPU";
  return g;
}

export function resolve(row, ctx) {
  const part = String(ctx.part || row.part_number || "").toUpperCase();
  if (/^NRF51/.test(part) || row.series === "nRF51") return nrf51(row);
  if (/^NRF5340/.test(part) || row.series === "nRF53") return nrf53(row);
  if (/^NRF91/.test(part) || row.series === "nRF91") return nrf91(row);
  return nrf52(row);
}