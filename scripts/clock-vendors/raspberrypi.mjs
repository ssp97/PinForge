import { MHz, osc, out, mux, factor, div, mul, numDiv, numMul, add, base } from "../clock-profiles.mjs";

export const vendor = "Raspberry Pi";

function rp2040(row) {
  const g = base("RP2040 · CLOCKS / PLL", 133, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 133,
    xosc_enabled: true,
    xosc_mhz: 12,
    hfxo_enabled: false,
    hfxo_mhz: 12,
    lfxo_enabled: false,
    lfxo_khz: 32.768,
    pll_sys_source: "XOSC",
    pll_usb_source: "XOSC",
    pll_sys_refdiv: 1,
    pll_sys_fbdiv: 133,
    pll_sys_frac: 0,
    pll_sys_postdiv1: 6,
    pll_sys_postdiv2: 2,
    pll_usb_refdiv: 1,
    pll_usb_fbdiv: 100,
    pll_usb_frac: 0,
    pll_usb_postdiv1: 5,
    pll_usb_postdiv2: 5,
    clk_ref_source: "XOSC",
    sysclk_source: "PLL_SYS",
    clk_peri_source: "SYSCLK",
    clk_usb_source: "PLL_USB",
    clk_adc_source: "PLL_USB",
    clk_rtc_source: "CLK_REF", clk_hstx_source: "PLL_USB",
    lfclk_source: "LFRC",
  });

  n.XOSC = {
    ...osc(12, "XOSC · 12 MHz"),
    field: "xosc_enabled", tune: "xosc_mhz", pins: "OSC_HSE", solve: true,
    ranges: [[1 * MHz, 15 * MHz]],
  };
  n.ROSC = osc(6.5, "ROSC · ~6.5 MHz");
  n.LFRC = { kind: "osc", hz: 32768, label: "LFRC · 32.768 kHz" };
  n.LFXO = {
    kind: "osc", hz: 32768, label: "LFXO · 32.768 kHz",
    field: "lfxo_enabled", tune: "lfxo_khz", pins: "OSC_LSE", solve: true, unit: 1000,
  };

  n.PLL_SYS_MUX = mux(["XOSC", "ROSC"], "pll_sys_source", "PLL_SYS source", "XOSC");
  n.PLL_SYS_FBDIV = numMul("PLL_SYS_MUX", "pll_sys_fbdiv", "PLL_SYS · FBDIV", 16, 320, { fit: true });
  n.PLL_SYS_FRAC = numMul("PLL_SYS_MUX", "pll_sys_frac", "PLL_SYS · FRAC", 0, 0xFFFFFF,
    { fit: true, fit_fine: true, scale: 1 / 0x1000000 });
  n.PLL_SYS_SUM = add(["PLL_SYS_FBDIV", "PLL_SYS_FRAC"], "PLL_SYS · Σ");
  n.PLL_SYS_VCO = numDiv("PLL_SYS_SUM", "pll_sys_refdiv", "PLL_SYS · VCO", 1, 63,
    { fit: true, ranges: [[750 * MHz, 1600 * MHz]] });
  n.PLL_SYS_POST1 = numDiv("PLL_SYS_VCO", "pll_sys_postdiv1", "PLL_SYS · POSTDIV1", 1, 7, { fit: true });
  n.PLL_SYS = numDiv("PLL_SYS_POST1", "pll_sys_postdiv2", "PLL_SYS", 1, 7, { fit: true, max: 400 });

  n.PLL_USB_MUX = mux(["XOSC", "ROSC"], "pll_usb_source", "PLL_USB source", "XOSC");
  n.PLL_USB_FBDIV = numMul("PLL_USB_MUX", "pll_usb_fbdiv", "PLL_USB · FBDIV", 16, 320, { fit: true });
  n.PLL_USB_FRAC = numMul("PLL_USB_MUX", "pll_usb_frac", "PLL_USB · FRAC", 0, 0xFFFFFF,
    { fit: true, fit_fine: true, scale: 1 / 0x1000000 });
  n.PLL_USB_SUM = add(["PLL_USB_FBDIV", "PLL_USB_FRAC"], "PLL_USB · Σ");
  n.PLL_USB_VCO = numDiv("PLL_USB_SUM", "pll_usb_refdiv", "PLL_USB · VCO", 1, 63,
    { fit: true, ranges: [[750 * MHz, 1600 * MHz]] });
  n.PLL_USB_POST1 = numDiv("PLL_USB_VCO", "pll_usb_postdiv1", "PLL_USB · POSTDIV1", 1, 7, { fit: true });
  n.PLL_USB = numDiv("PLL_USB_POST1", "pll_usb_postdiv2", "PLL_USB", 1, 7, { fit: true, max: 400 });

  n.CLK_REF = mux(["ROSC", "XOSC", "PLL_USB"], "clk_ref_source", "clk_ref", "XOSC");
  n.SYS_MUX = mux(["CLK_REF", "PLL_SYS", "PLL_USB", "ROSC", "XOSC"],
    "sysclk_source", "System Clock Mux", "PLL_SYS");
  n.SYSCLK = out("SYS_MUX", "SYSCLK", 133);
  n.CLK_PERI = mux(["SYSCLK", "PLL_SYS", "PLL_USB", "ROSC", "XOSC"],
    "clk_peri_source", "clk_peri", "SYSCLK");
  n.PERIPH_PERI = out("CLK_PERI", "Peripheral clock");
  n.CLK_USB = mux(["PLL_USB", "PLL_SYS", "ROSC", "XOSC"],
    "clk_usb_source", "clk_usb", "PLL_USB");
  n.PERIPH_USB = out("CLK_USB", "USB · 48 MHz", 48);
  n.CLK_ADC = mux(["PLL_USB", "PLL_SYS", "ROSC", "XOSC"],
    "clk_adc_source", "clk_adc", "PLL_USB");
  n.PERIPH_ADC = out("CLK_ADC", "ADC", 48);
  n.CLK_RTC = mux(["CLK_REF", "PLL_USB", "ROSC", "XOSC"],
    "clk_rtc_source", "clk_rtc", "CLK_REF");
  n.PERIPH_RTC = out("CLK_RTC", "RTC");
  n.LFCLK_MUX = mux(["LFXO", "LFRC"], "lfclk_source", "LFCLK source", "LFRC");
  n.LFCLK = { kind: "output", inputs: ["LFCLK_MUX"], label: "LFCLK · 32.768 kHz", max: 32768 };

  g.system = "SYSCLK";
  g.usb = "PERIPH_USB";
  return g;
}

function rp2350(row) {
  const g = rp2040(row);
  const n = g.nodes, d = g.defaults;
  g.reference = "RP2350 · CLOCKS / PLL";
  d.target_sysclk_mhz = 150;
  d.pll_sys_fbdiv = 125;
  d.pll_sys_postdiv1 = 5;
  d.pll_sys_postdiv2 = 2;
  d.pll_sys_refdiv = 1;
  d.pll_sys_frac = 0;
  d.pll_usb_fbdiv = 100;
  d.pll_usb_postdiv1 = 5;
  d.pll_usb_postdiv2 = 5;
  n.XOSC.hz = 12 * MHz;
  n.XOSC.tune = "xosc_mhz";
  n.SYSCLK.max = 150 * MHz;
  n.PLL_SYS.max = 400 * MHz;
  n.PLL_USB.max = 400 * MHz;
  n.CLK_HSTX = mux(["PLL_USB", "PLL_SYS", "ROSC", "XOSC"],
    "clk_hstx_source", "clk_hstx", "PLL_USB");
  n.PERIPH_HSTX = out("CLK_HSTX", "HSTX");
  g.usb = "PERIPH_USB";
  return g;
}

export function resolve(row, ctx) {
  const part = String(ctx.part || row.part_number || "").toUpperCase();
  if (part.includes("RP2350") || part.includes("RP2354") || row.series === "RP2350") return rp2350(row);
  return rp2040(row);
}