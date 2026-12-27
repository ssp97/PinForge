import {
  MHz,
  bounds,
  osc,
  out,
  mux,
  div,
  mul,
  numMul,
  base,
  buses,
} from "../clock-profiles.mjs";

export const vendor = "Puya (普冉)";

const HSI_DIVS = [1, 2, 4, 8, 16, 32, 64, 128];
const F0_HSI_CHOICES = [4, 8, 16, 22.12, 24];
const F002A_HSI_CHOICES = [8, 24];
const F002B_HSI_CHOICES = [4, 8, 24];
const T020_HSI_CHOICES = [24, 48];
const MS32C001B_HSI_CHOICES = [24, 48];

function hsiOscillator(mhz, choices = F0_HSI_CHOICES) {
  return {
    ...osc(mhz, "HSI · internal RC"),
    tune: "hsi_mhz",
    unit: MHz,
    solve: true,
    ranges: choices.map((value) => [value * MHz, value * MHz]),
    max: Math.max(...choices) * MHz,
  };
}

function hseOscillator(maxMhz = 32) {
  return {
    ...osc(8, "HSE · crystal / clock"),
    field: "hse_enabled",
    tune: "hse_mhz",
    unit: MHz,
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(4, maxMhz),
    max: maxMhz * MHz,
  };
}

function addLowSources(g, {
  rtc = true,
  lse = true,
  rtcHseDivs = [],
  lsc = false,
  lsco = false,
  lsiHz = 32768,
} = {}) {
  const n = g.nodes;
  const d = g.defaults;
  n.LSI = { kind: "osc", hz: lsiHz, label: `LSI · ${lsiHz / 1000} kHz` };
  if (lse) {
    d.lse_khz = 32.768;
    n.LSE = {
      kind: "osc",
      hz: 32768,
      label: "LSE · 32.768 kHz",
      field: "lse_enabled",
      tune: "lse_khz",
      pins: "OSC_LSE",
      solve: true,
      unit: 1000,
    };
  }

  if (rtc) {
    d.rtc_source = "LSI";
    const inputs = lse ? ["LSE", "LSI"] : ["LSI"];
    for (const divisor of rtcHseDivs) {
      const id = `HSE_DIV${divisor}`;
      n[id] = div("HSE", [divisor], null, `HSE ÷ ${divisor} · RTC`);
      inputs.push(id);
    }
    n.RTC_MUX = {
      ...mux(inputs, "rtc_source", "RTC clock mux", "LSI"),
      required: true,
    };
    n.RTC = { ...out("RTC_MUX", "RTC"), unit: 1000 };
  }

  if (lse && lsc) {
    d.lsc_source = "LSI";
    n.LSC_MUX = mux(["LSI", "LSE"], "lsc_source", "Low-speed clock mux", "LSI");
    n.LSC = out("LSC_MUX", "LSC");
  }

  if (lse && lsco) {
    d.lsco_source = "LSI";
    n.LSCO_MUX = mux(["LSI", "LSE"], "lsco_source", "LSCO clock mux", "LSI");
    n.LSCO = out("LSCO_MUX", "LSCO");
  }
}

function addLptim(g, maxFreq, { lse = true } = {}) {
  const n = g.nodes;
  const d = g.defaults;
  d.lptim_source = "APB1";
  const inputs = ["APB1", "LSI"];
  if (lse) inputs.push("LSE");
  n.LPTIM_MUX = mux(inputs, "lptim_source", "LPTIM1 clock source", "APB1");
  n.LPTIM = out("LPTIM_MUX", "LPTIM1", maxFreq);
}

function addAdc(g, bus, divisors, label = "ADC clock") {
  const n = g.nodes;
  const d = g.defaults;
  d.adc_div = 2;
  n.ADC_DIV = div(bus, divisors, "adc_div", `${label} divider`);
  n.ADC = out("ADC_DIV", label);
}

function addUsb(g) {
  const n = g.nodes;
  const d = g.defaults;
  d.usb_div = 1.5;
  n.USB_DIV = div("PLL", [1, 1.5], "usb_div", "USB · 48 MHz", 48);
  n.PERIPH_USB = out("USB_DIV", "USB FS · 48 MHz", 48);
  g.usb = "PERIPH_USB";
}

function noPllGraph({
  reference,
  maxFreq,
  hsiChoices,
  hsiMhz,
  hsiMax,
  lptim = true,
  rtc = false,
  lse = true,
  lsc = false,
  lsco = false,
  rtcHseDivs = [],
  hseMax = 32,
  targetMhz,
}) {
  const g = base(reference, maxFreq, "auto");
  const n = g.nodes;
  const d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: targetMhz ?? hsiMhz,
    hsi_mhz: hsiMhz,
    hsi_div: 1,
    hse_enabled: false,
    hse_mhz: 8,
    sysclk_source: "HSI",
  });
  n.HSI = hsiOscillator(hsiMhz, hsiChoices);
  n.HSI_DIV = div("HSI", HSI_DIVS, "hsi_div", "HSISYS · HSI prescaler", hsiMax);
  n.HSE = hseOscillator(hseMax);
  addLowSources(g, { rtc, lse, rtcHseDivs, lsc, lsco });
  const sysInputs = ["HSI_DIV", "HSE", "LSI"];
  const sysKeys = ["HSI", "HSE", "LSI"];
  if (lse) {
    sysInputs.push("LSE");
    sysKeys.push("LSE");
  }
  n.SYS_MUX = {
    ...mux(sysInputs, "sysclk_source", "System Clock Mux", "HSI"),
    keys: sysKeys,
  };
  n.SYSCLK = out("SYS_MUX", "SYSCLK", maxFreq);
  buses(g, maxFreq, maxFreq, null);
  if (lptim) addLptim(g, maxFreq, { lse });
  return g;
}

function f030Graph(maxFreq, { rtc = true } = {}) {
  const g = base("Puya PY32F0x / M0x / MD3x0 · RCC (rcc_f030.yaml / PY32F0xx HAL)", maxFreq, "auto");
  const n = g.nodes;
  const d = g.defaults;
  const hsiMhz = 24;
  const sysclkSource = maxFreq >= 48 ? "PLL" : "HSI";
  Object.assign(d, {
    target_sysclk_mhz: maxFreq,
    hsi_mhz: hsiMhz,
    hsi_div: 1,
    hse_enabled: false,
    hse_mhz: 8,
    pll_source: "HSI",
    sysclk_source: sysclkSource,
  });
  n.HSI = hsiOscillator(hsiMhz, F0_HSI_CHOICES);
  n.HSI_DIV = div("HSI", HSI_DIVS, "hsi_div", "HSISYS · HSI prescaler", 24);
  n.HSE = hseOscillator();
  addLowSources(g, { rtc, lse: true, rtcHseDivs: [128], lsco: true });
  n.PLL_MUX = {
    ...mux(["HSI", "HSE"], "pll_source", "PLL clock source", "HSI"),
    ranges: bounds(16, 24),
  };
  n.PLL = mul("PLL_MUX", [2], null, "PLL · ×2", Math.max(48, maxFreq));
  n.SYS_MUX = {
    ...mux(["HSI_DIV", "HSE", "PLL", "LSI", "LSE"], "sysclk_source", "System Clock Mux", sysclkSource),
    keys: ["HSI", "HSE", "PLL", "LSI", "LSE"],
  };
  n.SYSCLK = out("SYS_MUX", "SYSCLK", maxFreq);
  buses(g, maxFreq, maxFreq, null);
  addLptim(g, maxFreq, { lse: true });
  return g;
}

function f072Graph(maxFreq, usb, { lsc = false } = {}) {
  const g = base("Puya PY32F07x / M0x0 / MD4x0 · RCC (rcc_f072.yaml / PY32F0xx HAL)", maxFreq, "auto");
  const n = g.nodes;
  const d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: maxFreq,
    hsi_mhz: 24,
    hsi_div: 1,
    hse_enabled: false,
    hse_mhz: 8,
    pll_source: "HSI",
    pll_mul: 3,
    sysclk_source: "PLL",
  });
  n.HSI = hsiOscillator(24, F0_HSI_CHOICES);
  n.HSI_DIV = div("HSI", HSI_DIVS, "hsi_div", "HSISYS · HSI prescaler", 24);
  n.HSE = hseOscillator();
  addLowSources(g, { rtc: true, lse: true, rtcHseDivs: [128], lsc, lsco: !lsc });
  n.PLL_MUX = {
    ...mux(["HSI", "HSE"], "pll_source", "PLL clock source", "HSI"),
    ranges: bounds(16, 24),
  };
  n.PLL = mul("PLL_MUX", [2, 3], "pll_mul", "PLL", 72);
  n.SYS_MUX = {
    ...mux(["HSI_DIV", "HSE", "PLL", "LSI", "LSE"], "sysclk_source", "System Clock Mux", "PLL"),
    keys: ["HSI", "HSE", "PLL", "LSI", "LSE"],
  };
  n.SYSCLK = out("SYS_MUX", "SYSCLK", maxFreq);
  buses(g, maxFreq, maxFreq, null);
  addAdc(g, "APB1", [2, 4, 6, 8]);
  addLptim(g, maxFreq, { lse: true });
  if (usb) addUsb(g);
  return g;
}

function f403Graph() {
  const g = base("Puya PY32F403 · RCC (PY32F403xx.svd / OpenPuya PY32F4xx HAL)", 144, "auto");
  const n = g.nodes;
  const d = g.defaults;
  Object.assign(d, {
    target_sysclk_mhz: 144,
    hsi_mhz: 8,
    hse_enabled: false,
    hse_mhz: 8,
    pll_source: "HSI",
    pll_mul: 18,
    sysclk_source: "PLL",
  });
  n.HSI = osc(8, "HSI · 8 MHz");
  n.HSI48 = osc(48, "HSI48 · 48 MHz");
  n.HSE = hseOscillator();
  addLowSources(g, { rtc: true, lse: true, rtcHseDivs: [128], lsiHz: 40000 });
  n.HSE_DIV2 = div("HSE", [2], null, "HSE ÷ 2 · PLL");
  n.PLL_MUX = mux(["HSI", "HSE", "HSE_DIV2"], "pll_source", "PLL clock source", "HSI");
  n.PLL = numMul("PLL_MUX", "pll_mul", "PLL · ×2–63", 2, 63, { fit: true, max: 144 });
  n.SYS_MUX = mux(["HSI", "HSE", "PLL"], "sysclk_source", "System Clock Mux", "PLL");
  n.SYSCLK = out("SYS_MUX", "SYSCLK", 144);
  buses(g, 144, 72, 72);
  addAdc(g, "APB2", [2, 4, 6, 8, 12, 16]);
  return g;
}

function infoFor(row, ctx = {}) {
  const catalogMax = Number(row?.max_freq_mhz);
  const contextMax = Number(ctx?.maxFreq);
  const maxFreq = Math.max(
    Number.isFinite(catalogMax) ? catalogMax : 0,
    Number.isFinite(contextMax) ? contextMax : 0,
  ) || 48;
  const series = String(ctx?.series ?? row?.series ?? "").toUpperCase();
  const usb = Boolean(ctx?.usb || row?.periph_counts?.usb_fs || row?.periph_counts?.usb_hs);
  return { series, maxFreq, usb };
}

export function resolve(row, ctx = {}) {
  const { series, maxFreq, usb } = infoFor(row, ctx);

  if (series === "MS32C001B") {
    return noPllGraph({
      reference: "Puya MS32C001B · RCC (rcc_ms32c001b.yaml / SVD MS32C001Bxx.svd; no PLL/RTC)",
      maxFreq,
      hsiChoices: MS32C001B_HSI_CHOICES,
      hsiMhz: maxFreq >= 48 ? 48 : 24,
      hsiMax: Math.max(...MS32C001B_HSI_CHOICES),
      lptim: true,
      rtc: false,
      lse: true,
      lsc: true,
    });
  }

  if (series === "PY32T020") {
    return noPllGraph({
      reference: "Puya PY32T020 · RCC (PY32T020xx.svd / OpenPuya PY32T020_Firmware py32t020_ll_rcc.h; no PLL/LPTIM)",
      maxFreq,
      hsiChoices: T020_HSI_CHOICES,
      hsiMhz: 48,
      hsiMax: Math.max(...T020_HSI_CHOICES),
      lptim: false,
      rtc: true,
      lse: true,
      lsc: true,
      rtcHseDivs: [8, 32, 128],
    });
  }

  if (["MS32C001", "PY32F002B", "PY32L020", "PY32M010A"].includes(series)) {
    const hsiChoices = maxFreq >= 48 ? [...F002B_HSI_CHOICES, 48] : F002B_HSI_CHOICES;
    return noPllGraph({
      reference: "Puya PY32F0/L0/M0/MS32C001 · RCC (rcc_f002b.yaml / SVD; no PLL/RTC)",
      maxFreq,
      hsiChoices,
      hsiMhz: maxFreq >= 48 ? 48 : 24,
      hsiMax: Math.max(...hsiChoices),
      lptim: true,
      rtc: false,
      lse: true,
      lsco: true,
    });
  }

  if (series === "PY32F002A") {
    return noPllGraph({
      reference: "Puya PY32F002A · RCC (PY32F002Axx.svd / OpenPuya PY32F0xx_Firmware; no PLL/LSE/RTC)",
      maxFreq,
      hsiChoices: F002A_HSI_CHOICES,
      hsiMhz: 24,
      hsiMax: Math.max(...F002A_HSI_CHOICES),
      lptim: true,
      rtc: false,
      lse: false,
      hseMax: 24,
      targetMhz: 24,
    });
  }

  if (series === "PY32F003") {
    return noPllGraph({
      reference: "Puya PY32F003 · RCC (PY32F003xx.svd / rcc_f030.yaml; no PLL)",
      maxFreq,
      hsiChoices: F0_HSI_CHOICES,
      hsiMhz: 24,
      hsiMax: 24,
      lptim: true,
      rtc: true,
      lse: true,
      lsco: true,
      rtcHseDivs: [128],
      targetMhz: 24,
    });
  }

  if (["PY32F030", "PY32M020", "PY32M030", "PY32MD310", "PY32MD320"].includes(series)) {
    return f030Graph(maxFreq);
  }

  if (["PY32F031", "PY32F040", "PY32F071", "PY32F072", "PY32M031", "PY32M070", "PY32MD410", "PY32MD420"].includes(series)) {
    return f072Graph(maxFreq, usb, {
      lsc: ["PY32F031", "PY32M031", "PY32MD410", "PY32MD420"].includes(series),
    });
  }

  if (series === "PY32F403") return f403Graph();

  // Keep a non-null editable main path for future Puya variants.
  if (maxFreq >= 72) return f072Graph(maxFreq, usb);
  if (maxFreq >= 48) return f030Graph(maxFreq);
  return noPllGraph({
    reference: "Puya PY32F0 fallback · RCC",
    maxFreq,
    hsiChoices: F0_HSI_CHOICES,
    hsiMhz: 24,
    hsiMax: 24,
    lptim: true,
    rtc: true,
    lse: true,
    lsco: true,
    rtcHseDivs: [128],
  });
}
