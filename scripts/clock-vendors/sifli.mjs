import { osc, out, mux, div, numDiv, numMul, base, bounds } from "../clock-profiles.mjs";

export const vendor = "SiFli (思澈)";

function build(usb) {
  const g = base("SiFli SF32LB52x/56x/57x/58x · HPSYS RCC", 240, "auto");
  const n = g.nodes, d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 240,
    hxt48_enabled: true,
    hxt48_mhz: 48,
    lse_enabled: false,
    lse_khz: 32.768,
    sysclk_source: "DLL1",
    dll1_stg: 10,
    dll2_stg: 10,
    hdiv: 1,
    pclk1_div: 2,
    pclk2_div: 32,
    rtc_source: "LRC10K",
  });

  n.HRC48 = osc(48, "HRC48 · 48 MHz");
  n.HXT48 = {
    ...osc(48, "HXT48 · 48 MHz"),
    field: "hxt48_enabled", tune: "hxt48_mhz", pins: "OSC_HSE", solve: true,
    ranges: bounds(48, 48),
  };
  n.HXT32 = {
    kind: "osc", hz: 32768, label: "HXT32 · 32.768 kHz",
    field: "lse_enabled", tune: "lse_khz", pins: "OSC_LSE", solve: true, unit: 1000,
  };
  n.LRC10K = { kind: "osc", hz: 10000, label: "LRC10K · 10 kHz" };

  n.DLL_REF = div("HXT48", [2], null, "DLL reference · 24 MHz");
  n.DLL1 = numMul("DLL_REF", "dll1_stg", "DLL1 · 24 MHz step", 1, 16, { fit: true, max: 384 });
  n.DLL2 = numMul("DLL_REF", "dll2_stg", "DLL2 · 24 MHz step", 1, 16, { fit: true, max: 384 });

  n.SYS_MUX = mux(["HRC48", "HXT48", "DLL1", "DLL2"], "sysclk_source", "HPSYS system clock", "DLL1");
  n.SYSCLK = out("SYS_MUX", "SYSCLK", 240);

  n.HCLK = numDiv("SYSCLK", "hdiv", "HCLK", 1, 255, { fit: true, max: 240 });
  n.CORE = out("HCLK", "CPU · HCLK", 240);
  n.PCLK1 = div("HCLK", [1, 2, 4, 8, 16, 32, 64, 128], "pclk1_div", "PCLK1", 120);
  n.PCLK2 = div("HCLK", [2, 4, 8, 16, 32, 64, 128], "pclk2_div", "PCLK2", 7.5);
  n.PERI = out("PCLK1", "PERI", 120);
  n.PERI_DIV2 = div("PERI", [2], null, "PERI ÷ 2", 60);

  n.RTC_MUX = mux(["LRC10K", "HXT32"], "rtc_source", "Low-power clock", "LRC10K");
  n.RTC = { kind: "output", inputs: ["RTC_MUX"], label: "RTC", max: 32768 };

  if (usb) {
    d.usb_mux_source = "DLL2";
    d.usb_div = 5;
    n.USB_MUX = mux(["DLL2", "HXT48"], "usb_mux_source", "USB kernel clock", "DLL2");
    n.USB_DIV = numDiv("USB_MUX", "usb_div", "USB divider", 1, 16, { fit: true, max: 48 });
    n.PERIPH_USB = out("USB_DIV", "USB · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }

  g.system = "SYSCLK";
  return g;
}

export function resolve(row, ctx) {
  return build(Boolean(ctx.usb));
}