// GigaDevice GD32 clock trees. References: Zephyr hal_gigadevice RCC
// sources (gd32a50x, gd32c2x1, gd32e10x, gd32e50x, gd32f30x, gd32f3x0,
// gd32f403, gd32f4xx, gd32f527, gd32h73x_75x, gd32l23x, gd32vf103) and
// GigaDevice official system/RCC configuration files.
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

export const vendor = "GigaDevice (兆易创新)";

const AHB_DIVS = [1, 2, 4, 8, 16, 64, 128, 256, 512];
const APB_DIVS = [1, 2, 4, 8, 16];

function fresh(series, reference, target) {
  const g = base(reference, target, "auto", "main");
  g.defaults = { target_sysclk_mhz: target };
  g.nodes = {};
  g.system = "SYSCLK";
  g.layout = "auto";
  g.scope = "main";
  return g;
}

function pickDiv(freq, limit, values) {
  return values.find((d) => freq / d <= limit + 1e-9) ?? values[values.length - 1];
}

function addHxtal(g, mhz = 8, enabled = true, lo = 4, hi = 32) {
  g.nodes.HXTAL = {
    ...osc(mhz, `HXTAL · ${mhz} MHz`),
    field: "hse_enabled",
    tune: "hse_mhz",
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(lo, hi),
  };
  g.defaults.hse_enabled = enabled;
  g.defaults.hse_mhz = mhz;
}

function addLow(g, fixedId, fixedHz, fixedLabel, rtcDiv = { values: [128], default: 128, label: "HXTAL ÷ 128" }) {
  g.nodes[fixedId] = { kind: "osc", hz: fixedHz, label: fixedLabel };
  g.nodes.LXTAL = {
    kind: "osc",
    hz: 32768,
    label: "LXTAL · 32.768 kHz",
    field: "lse_enabled",
    tune: "lse_khz",
    pins: "OSC_LSE",
    solve: true,
    unit: 1000,
  };
  g.defaults.lse_enabled = false;
  g.defaults.lse_khz = 32.768;
  if (rtcDiv.min !== undefined) {
    g.nodes.RTC_HSE_DIV = numDiv("HXTAL", "rtc_hse_div", rtcDiv.label ?? "RTC HSE divider", rtcDiv.min, rtcDiv.max);
    g.defaults.rtc_hse_div = rtcDiv.default;
  } else {
    g.nodes.RTC_HSE_DIV = div("HXTAL", rtcDiv.values, "rtc_hse_div", rtcDiv.label ?? "RTC HSE divider", 1);
    g.defaults.rtc_hse_div = rtcDiv.default ?? rtcDiv.values[0];
  }
  g.nodes.RTC_MUX = mux([fixedId, "LXTAL", "RTC_HSE_DIV"], "rtc_source", "RTC source", fixedId);
  g.defaults.rtc_source = fixedId;
  g.nodes.RTC = out("RTC_MUX", "RTC", 1);
}

function addBus(g, cfg) {
  const {
    ahbMax,
    apbLimits,
    ahbDivs = AHB_DIVS,
    apbDivs = APB_DIVS,
    coreInput = "AHB",
    coreMax = ahbMax,
    apbNames,
  } = cfg;
  const d = g.defaults;
  d.ahb_div = pickDiv(d.target_sysclk_mhz, ahbMax, ahbDivs);
  g.nodes.AHB = div("SYSCLK", ahbDivs, "ahb_div", "HCLK", ahbMax);
  g.nodes.CORE = out(coreInput === "SYSCLK" ? "SYSCLK" : "AHB", "CPU · core", coreMax);
  const hclk = d.target_sysclk_mhz / d.ahb_div;
  apbLimits.forEach((limit, index) => {
    const name = apbNames?.[index] ?? `APB${index + 1}`;
    const field = `${name.toLowerCase()}_div`;
    d[field] = pickDiv(hclk, limit, apbDivs);
    g.nodes[name] = div("AHB", apbDivs, field, `PCLK${index + 1}`, limit);
    g.nodes[`${name}_TIM`] = { ...out(name, `${name} timers`), kind: "timer" };
  });
}

function buildA503() {
  const g = fresh("GD32A503", "GigaDevice GD32A503 · RCU / PLL", 100);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true, 2, 40);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.IRC8M_DIV2 = div("IRC8M", [2], null, "IRC8M ÷ 2");
  // RCU_CFG0.DPLL (bit 17) resets to 1 (PLL clock); clearing it selects double-PLL mode.
  // Neither the manual nor rcu_clock_freq_get() defines a separate double-PLL multiplier.
  n.PLL_PREDV = numDiv("HXTAL", "pll_predv", "HXTAL → PLL pre-divider", 1, 16);
  d.pll_predv = 2;
  n.PLL_REF = mux(["PLL_PREDV", "IRC8M_DIV2"], "pll_ref", "PLL source (PLLSEL)", "HXTAL");
  n.PLL_REF.keys = ["HXTAL", "IRC8M_DIV2"];
  d.pll_ref = "HXTAL";
  n.PLL = numMul("PLL_REF", "pll_mul", "PLL multiplier · 2–31× (≤100 MHz)", 2, 31, { max: 100 });
  d.pll_mul = 25;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 100 MHz", 100);
  addBus(g, { ahbMax: 100, apbLimits: [50, 100] });
  n.ADC_SRC = mux(["AHB", "APB2"], "adc_source", "ADC source", "AHB");
  d.adc_source = "AHB";
  n.ADC_DIV = div("ADC_SRC", range(2, 32, 2), "adc_div", "ADC clock divider", 50);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 100);
  return g;
}

function buildC231() {
  const g = fresh("GD32C231", "GigaDevice GD32C231 · RCU / IRC48M", 48);
  const n = g.nodes, d = g.defaults;
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addHxtal(g, 8, false);
  addLow(g, "IRC32K", 32000, "IRC32K · 32 kHz", { values: [32], default: 32, label: "HXTAL ÷ 32" });
  n.IRC48M_SYS = div("IRC48M", [1, 2, 4, 8, 16, 32, 64, 128], "irc48mdiv_sys", "IRC48M SYS divider", 48);
  d.irc48mdiv_sys = 1;
  n.IRC48M_PER = div("IRC48M", range(1, 8), "irc48mdiv_per", "IRC48M peripheral divider", 48);
  d.irc48mdiv_per = 1;
  n.SYS_MUX = mux(["IRC48M_SYS", "HXTAL", "IRC32K", "LXTAL"], "sysclk_source", "System clock source", "IRC48M_SYS");
  d.sysclk_source = "IRC48M_SYS";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 48 MHz", 48);
  addBus(g, { ahbMax: 48, apbLimits: [48], apbNames: ["APB"] });
  n.USART0_MUX = mux(["APB", "IRC48M", "LXTAL"], "usart0_source", "USART0 source", "APB");
  d.usart0_source = "APB";
  n.USART0 = out("USART0_MUX", "USART0", 48);
  n.I2C_MUX = mux(["APB", "IRC48M"], "i2c_source", "I2C source", "APB");
  d.i2c_source = "APB";
  n.I2C = out("I2C_MUX", "I2C", 48);
  n.I2S_MUX = mux(["APB", "IRC48M_PER"], "i2s_source", "I2S source", "APB");
  d.i2s_source = "APB";
  n.I2S = out("I2S_MUX", "I2S", 48);
  n.ADC_SRC = mux(["SYS_MUX", "IRC48M_PER", "HXTAL"], "adc_source", "ADC source", "SYS_MUX");
  d.adc_source = "SYS_MUX";
  n.ADC_DIV = div("ADC_SRC", [1, 2, 4, 6, 8, 10, 12, 16, 32, 64, 128, 256], "adc_div", "ADC divider", 48);
  d.adc_div = 1;
  n.ADC = out("ADC_DIV", "ADC", 48);
  return g;
}

function buildE103() {
  const g = fresh("GD32E103", "GigaDevice GD32E103 · RCU / PLL1 / CK48M", 120);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.PLL_REF = mux(["HXTAL", "IRC48M"], "pll_ref", "PLL reference source", "HXTAL");
  d.pll_ref = "HXTAL";
  n.PREDV1 = numDiv("PLL_REF", "predv1", "PLL1 pre-divider", 1, 16);
  d.predv1 = 2;
  n.PLL1 = mul("PREDV1", [8, 9, 10, 11, 12, 13, 14, 16, 20], "pll1_mul", "PLL1 multiplier", 200);
  d.pll1_mul = 10;
  n.PREDV0_SRC = mux(["PLL_REF", "PLL1"], "predv0_source", "PREDV0 source", "PLL_REF");
  d.predv0_source = "PLL_REF";
  n.PREDV0 = numDiv("PREDV0_SRC", "predv0", "PLL pre-divider", 1, 16);
  d.predv0 = 2;
  const mainMul = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 6.5, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];
  n.PLL = mul("PREDV0", mainMul, "pll_mul", "PLL · 120 MHz", 200);
  d.pll_mul = 30;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 120 MHz", 120);
  addBus(g, { ahbMax: 120, apbLimits: [60, 120] });
  n.USB_DIV = div("PLL", [1.5, 1, 2.5, 2, 3, 3.5, 4], "usb_div", "USB FS divider", 48);
  d.usb_div = 2.5;
  n.CK48M_MUX = mux(["USB_DIV", "IRC48M"], "usb48_source", "CK48M source", "USB_DIV");
  d.usb48_source = "USB_DIV";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.ADC_SRC = mux(["APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = div("ADC_SRC", [2, 3, 4, 5, 6, 7, 8, 9, 12, 16], "adc_div", "ADC clock divider", 60);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 60);
  return g;
}

function buildE507() {
  const g = fresh("GD32E507", "GigaDevice GD32E507 · RCU / PLL1 / PLL2 / PLLUSB", 180);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 25, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.PLL_REF = mux(["HXTAL", "IRC48M"], "pll_ref", "PLL source (PLLPRESEL)", "HXTAL");
  d.pll_ref = "HXTAL";
  n.PREDV1 = numDiv("PLL_REF", "predv1", "PLL1/PLL2 pre-divider", 1, 16);
  d.predv1 = 5;
  n.PLL1 = mul("PREDV1", [8, 9, 10, 11, 12, 13, 14, 16, 20], "pll1_mul", "PLL1 multiplier");
  d.pll1_mul = 8;
  const pll2Mul = [8, 9, 10, 11, 12, 13, 14, 16, 18, 19, 20, ...range(21, 32), ...range(34, 64), 80];
  n.PLL2 = mul("PREDV1", pll2Mul, "pll2_mul", "PLL2 multiplier");
  d.pll2_mul = 10;
  n.PREDV0_SRC = mux(["PLL_REF", "PLL1"], "predv0_source", "PREDV0 source (PREDV0SEL)", "PLL1");
  d.predv0_source = "PLL1";
  n.PREDV0 = numDiv("PREDV0_SRC", "predv0", "PLL pre-divider", 1, 16);
  d.predv0 = 10;
  const mainMul = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 6.5, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64];
  n.PLL = mul("PREDV0", mainMul, "pll_mul", "PLL · 180 MHz max", 180);
  d.pll_mul = 45;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 180 MHz", 180);
  addBus(g, { ahbMax: 180, apbLimits: [90, 180] });
  // PLLUSBPRESEL selects HXTAL/IRC48M; PLLUSBPREDVSEL adds CK_PLL1 as an alternative.
  // The manual advises against IRC48M when configuring PLLUSB to 480 MHz.
  n.PLLUSB_SRC = mux(["HXTAL", "IRC48M"], "pllusb_source", "PLLUSB source (PLLUSBPRESEL)", "HXTAL");
  d.pllusb_source = "HXTAL";
  n.PLLUSB_PREDV_SRC = mux(["PLLUSB_SRC", "PLL1"], "pllusb_predv_source", "PLLUSB pre-divider source (PLLUSBPREDVSEL)", "PLLUSB_SRC");
  d.pllusb_predv_source = "PLLUSB_SRC";
  n.PLLUSB_PREDV = numDiv("PLLUSB_PREDV_SRC", "pllusb_predv", "PLLUSB pre-divider", 1, 15);
  d.pllusb_predv = 5;
  n.PLLUSB = numMul("PLLUSB_PREDV", "pllusb_mul", "PLLUSB VCO · ≤480 MHz", 16, 127, { max: 480 });
  d.pllusb_mul = 96;
  n.PLLUSB_48M = div("PLLUSB", [2, 4, 6, 8, 10, 12, 14, 16], "pllusb_48m_div", "PLLUSB / USBHSDV", 48);
  d.pllusb_48m_div = 10;
  n.PLL_USBPRE = div("PLL", [1.5, 1, 2.5, 2, 3, 3.5, 4], "usbhs_psc", "CK_PLL / USBHSPSC");
  d.usbhs_psc = 4;
  n.CK48M_MUX = mux(["PLL_USBPRE", "IRC48M", "PLLUSB_48M", "PLL2"], "ck48m_source", "CK48M source (CK48MSEL)", "PLLUSB_48M");
  d.ck48m_source = "PLLUSB_48M";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB HS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  // ADC clock: APB2 ÷2/4/6/8/12/16 or AHB ÷5/6/10/20; 35 MHz max at VDDA 2.4–3.6 V (14 MHz below 2.4 V).
  n.ADC_APB2_DIV = div("APB2", [2, 4, 6, 8, 12, 16], "adc_apb2_div", "ADC APB2 divider", 35);
  d.adc_apb2_div = 6;
  n.ADC_AHB_DIV = div("AHB", [5, 6, 10, 20], "adc_ahb_div", "ADC AHB divider", 35);
  d.adc_ahb_div = 6;
  n.ADC_SRC = mux(["ADC_APB2_DIV", "ADC_AHB_DIV"], "adc_source", "ADC source", "APB2");
  n.ADC_SRC.keys = ["APB2", "AHB"];
  d.adc_source = "APB2";
  n.ADC = out("ADC_SRC", "ADC · 35 MHz max", 35);
  return g;
}

function buildF303() {
  const g = fresh("GD32F303", "GigaDevice GD32F303 · RCU / PLL / CK48M", 120);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.IRC8M_DIV2 = div("IRC8M", [2], null, "IRC8M ÷ 2");
  n.PLL_REF = mux(["HXTAL", "IRC48M"], "pll_ref", "PLL reference source", "HXTAL");
  d.pll_ref = "HXTAL";
  n.PLL_SRC = mux(["IRC8M_DIV2", "PLL_REF"], "pll_source", "PLL source", "PLL_REF");
  d.pll_source = "PLL_REF";
  n.PLL_PREDV = div("PLL_SRC", [1, 2], "pll_predv", "PLL pre-divider", 100);
  d.pll_predv = 2;
  n.PLL = mul("PLL_PREDV", range(2, 63), "pll_mul", "PLL multiplier", 200);
  d.pll_mul = 30;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 120 MHz", 120);
  addBus(g, { ahbMax: 120, apbLimits: [60, 120] });
  n.USB_DIV = div("PLL", [1.5, 1, 2.5, 2, 3, 3.5, 4], "usb_div", "USB FS divider", 48);
  d.usb_div = 2.5;
  n.CK48M_MUX = mux(["USB_DIV", "IRC48M"], "usb48_source", "CK48M source", "USB_DIV");
  d.usb48_source = "USB_DIV";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.SDIO = out("AHB", "SDIO · AHB clock");
  n.ADC_SRC = mux(["APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = div("ADC_SRC", [2, 3, 4, 5, 6, 7, 8, 9, 12, 16], "adc_div", "ADC clock divider", 60);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 60);
  return g;
}

function buildF350() {
  const g = fresh("GD32F350", "GigaDevice GD32F350 · RCU / PLL / IRC28M", 96);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  n.IRC28M = osc(28, "IRC28M · 28 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [32], default: 32, label: "HXTAL ÷ 32" });
  n.IRC8M_DIV2 = div("IRC8M", [2], null, "IRC8M ÷ 2");
  n.IRC28M_DIV2 = div("IRC28M", [2], null, "IRC28M ÷ 2");
  n.PLL_REF = mux(["HXTAL", "IRC48M"], "pll_ref", "PLL reference source", "HXTAL");
  d.pll_ref = "HXTAL";
  n.PLL_SRC = mux(["IRC8M_DIV2", "PLL_REF"], "pll_source", "PLL source", "PLL_REF");
  d.pll_source = "PLL_REF";
  n.PLL_PREDV = div("PLL_SRC", [1, 2], "pll_predv", "PLL pre-divider", 100);
  d.pll_predv = 1;
  n.PLL = mul("PLL_PREDV", range(2, 64), "pll_mul", "PLL multiplier", 200);
  d.pll_mul = 12;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL", "IRC28M", "IRC48M"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 108 MHz", 108);
  addBus(g, { ahbMax: 108, apbLimits: [54, 54] });
  n.USB_DIV = div("PLL", [1.5, 1, 2.5, 2, 3, 3.5], "usb_div", "USB FS divider", 48);
  d.usb_div = 2;
  n.CK48M_MUX = mux(["USB_DIV", "IRC48M"], "usb48_source", "CK48M source", "USB_DIV");
  d.usb48_source = "USB_DIV";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.ADC_SRC = mux(["IRC28M_DIV2", "APB2", "AHB"], "adc_source", "ADC source", "IRC28M_DIV2");
  d.adc_source = "IRC28M_DIV2";
  n.ADC_DIV = div("ADC_SRC", range(2, 9), "adc_div", "ADC clock divider", 54);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 54);
  return g;
}

function buildF403() {
  const g = fresh("GD32F403", "GigaDevice GD32F403 · RCU / PLL1 / CK48M", 168);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.PLL_REF = mux(["HXTAL", "IRC48M"], "pll_ref", "PLL reference source", "HXTAL");
  d.pll_ref = "HXTAL";
  n.PREDV1 = numDiv("PLL_REF", "predv1", "PLL1 pre-divider", 1, 16);
  d.predv1 = 2;
  n.PLL1 = mul("PREDV1", [8, 9, 10, 11, 12, 13, 14, 16, 20], "pll1_mul", "PLL1 multiplier", 200);
  d.pll1_mul = 10;
  n.PREDV0_SRC = mux(["PLL_REF", "PLL1"], "predv0_source", "PREDV0 source", "PLL_REF");
  d.predv0_source = "PLL_REF";
  n.PREDV0 = numDiv("PREDV0_SRC", "predv0", "PLL pre-divider", 1, 16);
  d.predv0 = 2;
  const mainMul = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 6.5, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63];
  n.PLL = mul("PREDV0", mainMul, "pll_mul", "PLL · 168 MHz", 300);
  d.pll_mul = 42;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 168 MHz", 168);
  addBus(g, { ahbMax: 168, apbLimits: [84, 168] });
  n.USB_DIV = div("PLL", [1.5, 1, 2.5, 2, 3, 3.5, 4], "usb_div", "USB FS divider", 48);
  d.usb_div = 3.5;
  n.CK48M_MUX = mux(["USB_DIV", "IRC48M"], "usb48_source", "CK48M source", "USB_DIV");
  d.usb48_source = "USB_DIV";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.SDIO = out("AHB", "SDIO · AHB clock");
  n.ADC_SRC = mux(["APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = div("ADC_SRC", [2, 3, 4, 5, 6, 7, 8, 9, 12, 16], "adc_div", "ADC clock divider", 84);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 84);
  return g;
}

const F4_CONFIG = {
  GD32F405: { target: 168, max: 168, plln: 84, pllq: 7, usbSource: "PLL_Q", apb1Max: 42, apb2Max: 84 },
  GD32F407: { target: 168, max: 168, plln: 84, pllq: 7, usbSource: "PLL_Q", apb1Max: 42, apb2Max: 84 },
  GD32F450: { target: 200, max: 200, plln: 100, pllq: 10, usbSource: "PLLSAI_P", apb1Max: 50, apb2Max: 100 },
  GD32F470: { target: 240, max: 240, plln: 120, pllq: 10, usbSource: "PLL_Q", apb1Max: 60, apb2Max: 120 },
  GD32F527: { target: 200, max: 200, plln: 100, pllq: 10, usbSource: "PLLSAI_P", apb1Max: 50, apb2Max: 100 },
};

function buildF4xx(series) {
  const cfg = F4_CONFIG[series];
  const g = fresh(series, `GigaDevice ${series} · RCU / PLL / PLLI2S / PLLSAI`, cfg.target);
  const n = g.nodes, d = g.defaults;
  n.IRC16M = osc(16, "IRC16M · 16 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addHxtal(g, 8, true);
  addLow(g, "IRC32K", 32000, "IRC32K · 32 kHz", { min: 2, max: 31, default: 8, label: "RTC HSE divider" });
  n.PLL_SRC = mux(["IRC16M", "HXTAL"], "pll_source", "PLL source", "HXTAL");
  d.pll_source = "HXTAL";
  n.PLL_PSC = numDiv("PLL_SRC", "pll_psc", "PLL pre-divider", 2, 63);
  d.pll_psc = 2;
  n.PLL_N = numMul("PLL_PSC", "pll_n", "PLL N", 64, 500);
  d.pll_n = cfg.plln;
  n.PLL_VCO = out("PLL_N", "PLL VCO");
  n.PLL_VCO.ranges = bounds(192, 1000);
  n.PLL_VCO.max = 1000 * MHz;
  n.PLL_P = div("PLL_VCO", [2, 4, 6, 8], "pll_p", "PLL P", cfg.max);
  d.pll_p = 2;
  n.PLL_Q = numDiv("PLL_VCO", "pll_q", "PLL Q", 2, 15);
  d.pll_q = cfg.pllq;

  n.PLLI2S_N = numMul("PLL_PSC", "plli2s_n", "PLLI2S N", 50, 500);
  d.plli2s_n = 192;
  n.PLLI2S_VCO = out("PLLI2S_N", "PLLI2S VCO");
  n.PLLI2S_VCO.ranges = bounds(192, 1000);
  n.PLLI2S_VCO.max = 1000 * MHz;
  n.PLLI2S_Q = numDiv("PLLI2S_VCO", "plli2s_q", "PLLI2S Q", 2, 15);
  d.plli2s_q = 4;
  n.PLLI2S_R = numDiv("PLLI2S_VCO", "plli2s_r", "PLLI2S R", 2, 7);
  d.plli2s_r = 2;

  n.PLLSAI_N = numMul("PLL_PSC", "pllsai_n", "PLLSAI N", 50, 500);
  d.pllsai_n = 96;
  n.PLLSAI_VCO = out("PLLSAI_N", "PLLSAI VCO");
  n.PLLSAI_VCO.ranges = bounds(192, 1000);
  n.PLLSAI_VCO.max = 1000 * MHz;
  n.PLLSAI_P = div("PLLSAI_VCO", [2, 4, 6, 8], "pllsai_p", "PLLSAI P", cfg.max);
  d.pllsai_p = 8;
  n.PLLSAI_Q = numDiv("PLLSAI_VCO", "pllsai_q", "PLLSAI Q", 2, 15);
  d.pllsai_q = 8;
  n.PLLSAI_R = numDiv("PLLSAI_VCO", "pllsai_r", "PLLSAI R", 2, 7);
  d.pllsai_r = 2;

  n.SYS_MUX = mux(["IRC16M", "HXTAL", "PLL_P"], "sysclk_source", "System clock source", "PLL_P");
  d.sysclk_source = "PLL_P";
  n.SYSCLK = out("SYS_MUX", `SYSCLK · ${cfg.max} MHz`, cfg.max);
  addBus(g, { ahbMax: cfg.max, apbLimits: [cfg.apb1Max, cfg.apb2Max] });

  n.PLL48M_MUX = mux(["PLL_Q", "PLLSAI_P"], "pll48m_source", "PLL48M source", cfg.usbSource);
  d.pll48m_source = cfg.usbSource;
  n.CK48M_MUX = mux(["PLL48M_MUX", "IRC48M"], "ck48m_source", "CK48M source", "PLL48M_MUX");
  d.ck48m_source = "PLL48M_MUX";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PERIPH_USB = out("CK48M", "USB · 48 MHz", 48);
  n.SDIO = out("CK48M", "SDIO · 48 MHz", 48);
  g.usb = "PERIPH_USB";

  if (series === "GD32F527") {
    n.PLLI2SQ_DIV = numDiv("PLLI2S_Q", "plli2sq_div", "PLLI2S Q divider", 1, 32);
    d.plli2sq_div = 1;
    n.PLLSAIR_DIV = div("PLLSAI_R", [2, 4, 8, 16], "pllsair_div", "PLLSAI R divider", 500);
    d.pllsair_div = 2;
    n.I2S_CKIN = osc(12.288, "I2S_CKIN · external");
    n.I2C3_MUX = mux(["APB1", "PLLSAIR_DIV", "IRC16M"], "i2c3_source", "I2C3 source", "APB1");
    d.i2c3_source = "APB1";
    n.I2C3 = out("I2C3_MUX", "I2C3", cfg.max);
    n.SAI_MUX = mux(["PLLSAI_Q", "PLLI2SQ_DIV", "I2S_CKIN"], "sai_source", "SAI source", "PLLSAI_Q");
    d.sai_source = "PLLSAI_Q";
    n.SAI = out("SAI_MUX", "SAI", 1000);
  }

  n.ADC_SRC = mux(["APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = div("ADC_SRC", [2, 4, 5, 6, 8, 10, 20], "adc_div", "ADC clock divider", 80);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 80);
  return g;
}

function buildH7(series) {
  const g = fresh(series, `GigaDevice ${series} · RCU / HXTAL / PLL0-2 / USBHS`, 600);
  const n = g.nodes, d = g.defaults;
  n.IRC64M = osc(64, "IRC64M · 64 MHz");
  n.LPIRC4M = osc(4, "LPIRC4M · 4 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addHxtal(g, 25, true);
  addLow(g, "IRC32K", 32000, "IRC32K · 32 kHz", { min: 2, max: 63, default: 8, label: "RTC HSE divider" });
  n.IRC64MDIV = div("IRC64M", [1, 2, 4, 8], "irc64mdiv", "IRC64M divider", 64);
  d.irc64mdiv = 1;
  n.PLL_SRC = mux(["IRC64MDIV", "LPIRC4M", "HXTAL"], "pll_source", "PLL source", "HXTAL");
  d.pll_source = "HXTAL";
  const pllDefaults = [
    { n: 120, p: 1, q: 10, r: 2 },
    { n: 96, p: 2, q: 10, r: 2 },
    { n: 96, p: 10, q: 10, r: 2 },
  ];
  for (let k = 0; k < 3; k++) {
    const prefix = `PLL${k}`;
    const field = `pll${k}`;
    n[`${prefix}_PSC`] = numDiv("PLL_SRC", `${field}_psc`, `${prefix} pre-divider`, 1, 63);
    d[`${field}_psc`] = 5;
    n[`${prefix}_N`] = numMul(`${prefix}_PSC`, `${field}_n`, `${prefix} N`, 9, 512);
    d[`${field}_n`] = pllDefaults[k].n;
    n[`${prefix}_FRAC`] = numMul(`${prefix}_PSC`, `${field}_frac`, `${prefix} fraction`, 0, 8191, { step: 1, scale: 1 / 8192 });
    d[`${field}_frac`] = 0;
    n[`${prefix}_VCO`] = add([`${prefix}_N`, `${prefix}_FRAC`], `${prefix} VCO`);
    n[`${prefix}_VCO`].ranges = bounds(192, 836);
    n[`${prefix}_VCO`].max = 836 * MHz;
    n[`${prefix}_P`] = numDiv(`${prefix}_VCO`, `${field}_p`, `${prefix} P`, 1, 128, { max: 600 });
    d[`${field}_p`] = pllDefaults[k].p;
    n[`${prefix}_Q`] = numDiv(`${prefix}_VCO`, `${field}_q`, `${prefix} Q`, 1, 128);
    d[`${field}_q`] = pllDefaults[k].q;
    n[`${prefix}_R`] = numDiv(`${prefix}_VCO`, `${field}_r`, `${prefix} R`, 1, 128);
    d[`${field}_r`] = pllDefaults[k].r;
  }
  n.PLL1_Q_DIV = numDiv("PLL1_Q", "pll1_q_div", "PLL1 Q divider", 1, 32);
  d.pll1_q_div = 1;
  n.SYS_MUX = mux(["IRC64MDIV", "LPIRC4M", "HXTAL", "PLL0_P"], "sysclk_source", "System clock source", "PLL0_P");
  d.sysclk_source = "PLL0_P";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 600 MHz", 600);
  addBus(g, { ahbMax: 300, apbLimits: [150, 300, 150, 150], coreInput: "SYSCLK", coreMax: 600 });
  n.PER_MUX = mux(["IRC64MDIV", "LPIRC4M", "HXTAL"], "per_source", "PER source", "HXTAL");
  d.per_source = "HXTAL";
  n.PER = out("PER_MUX", "PER", 64);
  n.ADC01_SRC = mux(["PLL1_P", "PLL2_R", "PER"], "adc01_source", "ADC01 source", "PER");
  d.adc01_source = "PER";
  n.ADC01 = out("ADC01_SRC", "ADC01", 100);
  n.ADC2_SRC = mux(["PLL1_P", "PLL2_R", "PER"], "adc2_source", "ADC2 source", "PER");
  d.adc2_source = "PER";
  n.ADC2 = out("ADC2_SRC", "ADC2", 100);
  for (const index of [0, 1, 2, 5]) {
    const id = `USART${index}`;
    n[`${id}_MUX`] = mux(["APB1", "AHB", "LXTAL", "IRC64MDIV"], `usart${index}_source`, `${id} source`, "APB1");
    d[`usart${index}_source`] = "APB1";
    n[id] = out(`${id}_MUX`, id, 300);
  }
  n.PLL48M_MUX = mux(["PLL0_Q", "PLL2_P"], "pll48m_source", "PLL48M source", "PLL2_P");
  d.pll48m_source = "PLL2_P";
  n.CK48M_MUX = mux(["PLL48M_MUX", "IRC48M"], "ck48m_source", "CK48M source", "PLL48M_MUX");
  d.ck48m_source = "PLL48M_MUX";
  n.CK48M = out("CK48M_MUX", "CK48M · 48 MHz", 48);
  n.PLLUSBHS_SRC = mux(["HXTAL", "IRC48M"], "pllusbhs_source", "PLLUSBHS source", "HXTAL");
  d.pllusbhs_source = "HXTAL";
  n.PLLUSBHS_PREDV = numDiv("PLLUSBHS_SRC", "pllusbhs_predv", "PLLUSBHS pre-divider", 1, 15);
  d.pllusbhs_predv = 5;
  n.PLLUSBHS = numMul("PLLUSBHS_PREDV", "pllusbhs_mul", "PLLUSBHS VCO", 16, 127);
  d.pllusbhs_mul = 96;
  n.PLLUSBHS_48M = div("PLLUSBHS", [2, 4, 6, 8, 10, 12, 14, 16], "pllusbhs_48m_div", "PLLUSBHS 48 MHz divider", 48);
  d.pllusbhs_48m_div = 10;
  n.USBHS0_SRC = mux(["PLL0_R", "PLLUSBHS_48M", "PLL1_Q_DIV", "IRC48M"], "usbhs0_source", "USBHS0 48M source", "PLLUSBHS_48M");
  d.usbhs0_source = "PLLUSBHS_48M";
  n.PERIPH_USB = out("USBHS0_SRC", "USB HS0 · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.USBHS1_SRC = mux(["PLL0_R", "PLLUSBHS_48M", "PLL1_Q_DIV", "IRC48M"], "usbhs1_source", "USBHS1 48M source", "PLLUSBHS_48M");
  d.usbhs1_source = "PLLUSBHS_48M";
  n.PERIPH_USB1 = out("USBHS1_SRC", "USB HS1 · 48 MHz", 48);
  if (series === "GD32H759") {
    n.SDIO0 = out("CK48M_MUX", "SDIO0 · 48 MHz", 48);
    n.SDIO1 = out("CK48M_MUX", "SDIO1 · 48 MHz", 48);
  }
  return g;
}

function buildL233() {
  const g = fresh("GD32L233", "GigaDevice GD32L233 · RCU / PLL", 64);
  const n = g.nodes, d = g.defaults;
  n.IRC16M = osc(16, "IRC16M · 16 MHz");
  n.IRC48M = osc(48, "IRC48M · 48 MHz");
  addHxtal(g, 8, false);
  addLow(g, "IRC32K", 32000, "IRC32K · 32 kHz", { values: [32], default: 32, label: "HXTAL ÷ 32" });
  n.PLL_SRC = mux(["IRC16M", "HXTAL", "IRC48M"], "pll_source", "PLL source", "IRC16M");
  d.pll_source = "IRC16M";
  n.PLL_PREDV = numDiv("PLL_SRC", "pll_predv", "PLL pre-divider", 1, 16);
  d.pll_predv = 1;
  n.PLL = numMul("PLL_PREDV", "pll_mul", "PLL multiplier", 4, 127);
  d.pll_mul = 4;
  n.SYS_MUX = mux(["IRC16M", "HXTAL", "PLL", "IRC48M"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 64 MHz", 64);
  addBus(g, { ahbMax: 64, apbLimits: [32, 64] });
  n.IRC16M_DIV = div("IRC16M", [1, 2, 4, 8, 16], "irc16m_div", "IRC16M divider", 16);
  d.irc16m_div = 1;
  for (const id of ["USART0", "USART1", "LPUART"]) {
    const field = `${id.toLowerCase()}_source`;
    n[`${id}_MUX`] = mux(["APB1", "SYS_MUX", "LXTAL", "IRC16M_DIV"], field, `${id} source`, "APB1");
    d[field] = "APB1";
    n[id] = out(`${id}_MUX`, id, 64);
  }
  n.LPTIMER_MUX = mux(["APB1", "IRC32K", "LXTAL", "IRC16M_DIV"], "lptimer_source", "LPTIMER source", "APB1");
  d.lptimer_source = "APB1";
  n.LPTIMER = out("LPTIMER_MUX", "LPTIMER", 64);
  n.ADC_SRC = mux(["IRC48M", "APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = numDiv("ADC_SRC", "adc_div", "ADC clock divider", 2, 17);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 32);
  return g;
}

function buildVF103() {
  const g = fresh("GD32VF103", "GigaDevice GD32VF103 · RCU / PLL", 96);
  const n = g.nodes, d = g.defaults;
  addHxtal(g, 8, true);
  n.IRC8M = osc(8, "IRC8M · 8 MHz");
  addLow(g, "IRC40K", 40000, "IRC40K · 40 kHz", { values: [128], default: 128, label: "HXTAL ÷ 128" });
  n.IRC8M_DIV2 = div("IRC8M", [2], null, "IRC8M ÷ 2");
  n.PREDV1 = numDiv("HXTAL", "predv1", "PLL1 pre-divider", 1, 16);
  d.predv1 = 1;
  n.PLL1 = mul("PREDV1", [8, 9, 10, 11, 12, 13, 14, 15, 16, 20], "pll1_mul", "PLL1 multiplier", 200);
  d.pll1_mul = 10;
  n.PREDV0_SRC = mux(["HXTAL", "PLL1"], "predv0_source", "PREDV0 source", "HXTAL");
  d.predv0_source = "HXTAL";
  n.PREDV0 = numDiv("PREDV0_SRC", "predv0", "PLL pre-divider", 1, 16);
  d.predv0 = 1;
  n.PLL_SRC = mux(["IRC8M_DIV2", "PREDV0"], "pll_source", "PLL source", "PREDV0");
  d.pll_source = "PREDV0";
  const mainMul = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 6.5, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  n.PLL = mul("PLL_SRC", mainMul, "pll_mul", "PLL · 96 MHz", 200);
  d.pll_mul = 12;
  n.SYS_MUX = mux(["IRC8M", "HXTAL", "PLL"], "sysclk_source", "System clock source", "PLL");
  d.sysclk_source = "PLL";
  n.SYSCLK = out("SYS_MUX", "SYSCLK · 108 MHz", 108);
  addBus(g, { ahbMax: 108, apbLimits: [54, 108] });
  n.USB_DIV = div("PLL", [1.5, 1, 2.5, 2], "usb_div", "USB FS divider", 48);
  d.usb_div = 2;
  n.PERIPH_USB = out("USB_DIV", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
  n.ADC_SRC = mux(["APB2", "AHB"], "adc_source", "ADC source", "APB2");
  d.adc_source = "APB2";
  n.ADC_DIV = div("ADC_SRC", [2, 3, 4, 5, 6, 7, 8, 9, 12, 16], "adc_div", "ADC clock divider", 54);
  d.adc_div = 2;
  n.ADC = out("ADC_DIV", "ADC", 54);
  return g;
}

const BUILDERS = {
  GD32A503: buildA503,
  GD32C231: buildC231,
  GD32E103: buildE103,
  GD32E507: buildE507,
  GD32F303: buildF303,
  GD32F350: buildF350,
  GD32F403: buildF403,
  GD32F405: () => buildF4xx("GD32F405"),
  GD32F407: () => buildF4xx("GD32F407"),
  GD32F450: () => buildF4xx("GD32F450"),
  GD32F470: () => buildF4xx("GD32F470"),
  GD32F527: () => buildF4xx("GD32F527"),
  GD32H759: () => buildH7("GD32H759"),
  GD32H75E: () => buildH7("GD32H75E"),
  GD32L233: buildL233,
  GD32VF103: buildVF103,
};

export function resolve(row, ctx = {}) {
  const declared = String(ctx?.series || row?.series || "").trim().toUpperCase();
  if (BUILDERS[declared]) return BUILDERS[declared](row, ctx);
  const part = String(ctx?.part || row?.internal_mcu || row?.part_number || "").toUpperCase();
  for (const key of Object.keys(BUILDERS)) {
    if (part.startsWith(key)) return BUILDERS[key](row, ctx);
  }
  return buildF4xx("GD32F405");
}
