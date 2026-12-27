import { MHz, bounds, osc, out, mux, div, mul, numDiv, numMul, add, base } from "../clock-profiles.mjs";

export const vendor = "Microchip";

const normPart = value => String(value || "").toUpperCase().replace(/[-/].*$/, "");
const AVR_DIVS = [1, 2, 4, 8, 16, 32, 64, 128, 256];
const CLKCTRL_DIVS = [1, 2, 4, 8, 16, 32, 64, 128];
const SAM_BUS_DIVS = [1, 2, 4, 8, 16, 32, 64, 128];

function crystal32k(label, pins = "OSC_LSE") {
  return {
    ...osc(0.032768, label),
    field: "lse_enabled",
    tune: "lse_khz",
    unit: 1000,
    pins,
    solve: true,
    ranges: [[30000, 40000]],
  };
}

function avrReference(part, series) {
  if (series === "ATtiny" || part.startsWith("ATTINY")) {
    if (/^ATTINY(?:202|204|402|404|406)$/.test(part)) {
      return "Microchip ATtiny202/204/402/404/406 Data Sheet (DS40001969 / 50002687) · CLKCTRL – Clock Controller";
    }
    if (/^ATTINY(?:414|416|417)$/.test(part)) {
      return "Microchip ATtiny414/416/417 Data Sheet (40001912 / 40001913 / 40001901) · CLKCTRL – Clock Controller";
    }
    if (/^ATTINY(?:424|426|427)$/.test(part)) {
      return "Microchip ATtiny424/426/427 Data Sheet DS40002311 · CLKCTRL – Clock Controller";
    }
    if (/^ATTINY13(?:A|V)?$/.test(part)) {
      return "Microchip ATtiny13/13A Data Sheet (Atmel-8126) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:24|44|84)(?:A|V)?$/.test(part)) {
      return "Microchip ATtiny24A/44A/84A Data Sheet (Atmel-8183) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:25|45|85)(?:A|V)?$/.test(part)) {
      return "Microchip ATtiny25/45/85 Data Sheet (Atmel-2586) · Clock Systems and their Distribution; PLL; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:261|461|861)(?:A|V)?$/.test(part)) {
      return "Microchip ATtiny261/461/861 Data Sheet (Atmel-8197) · Clock Systems and their Distribution; PLL; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:441|841)$/.test(part)) {
      return "Microchip ATtiny441/841 Data Sheet (Atmel-8495) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY43U$/.test(part)) {
      return "Microchip ATtiny43U Data Sheet (Atmel-8048) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:48|88)$/.test(part)) {
      return "Microchip ATtiny48/88 Data Sheet (Atmel-8008) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:4|5|9|10)$/.test(part)) {
      return "Microchip ATtiny4/5/9/10 Data Sheet (Atmel-8127) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY20$/.test(part)) {
      return "Microchip ATtiny20 Data Sheet (Atmel-8235) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY40$/.test(part)) {
      return "Microchip ATtiny40 Data Sheet (Atmel-8263) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY(?:102|104)$/.test(part)) {
      return "Microchip ATtiny102/104 Data Sheet (Atmel-42505) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    if (/^ATTINY4313$/.test(part)) {
      return "Microchip ATtiny4313 Data Sheet (Atmel-8246) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
    }
    return "Microchip tinyAVR Data Sheet · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }

  if (/^ATMEGA(?:3208|3209)$/.test(part)) {
    return "Microchip megaAVR 0-series ATmega3208/3209 Data Sheet (40002017) · CLKCTRL – Clock Controller";
  }
  if (/^ATMEGA(?:4808|4809)$/.test(part)) {
    return "Microchip megaAVR 0-series ATmega4808/4809 Data Sheet (40002016) · CLKCTRL – Clock Controller";
  }
  if (/^ATMEGA(?:48|88|168|324|328)PB$/.test(part)) {
    return "Microchip ATmega48PB/88PB/168PB (40001909), ATmega324PB (40001908), ATmega328PB (40001906) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:16|32)U4(?:RC)?$/.test(part)) {
    return "Microchip ATmega16U4/32U4 Data Sheet (Atmel-7766) · Clock Systems and their Distribution; PLL; USB clock";
  }
  if (/^ATMEGA(?:8|16|32)U2$/.test(part)) {
    return "Microchip ATmega8U2/16U2/32U2 Data Sheet (Atmel-7799) · Clock Systems and their Distribution; PLL; USB clock";
  }
  if (/^ATMEGA(?:16|32|64)M1$/.test(part)) {
    return "Microchip ATmega16M1/32M1/64M1 Data Sheet (Atmel-8209) · Clock Systems and their Distribution; PLL; CAN clock";
  }
  if (/^ATMEGA(?:164|324|644|1284)/.test(part)) {
    return "Microchip ATmega164A/PA, 324A/PA, 644A/PA, 1284/P Data Sheet (Atmel-8272) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:640|1280|1281|2560|2561)/.test(part)) {
    return "Microchip ATmega640/1280/1281/2560/2561 Data Sheet (Atmel-2549) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA162/.test(part)) {
    return "Microchip ATmega162 Data Sheet (Atmel-2513) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:165|325|645)/.test(part)) {
    return "Microchip ATmega165A/PA, 325A/PA, 3250A/PA, 645A/P, 6450A/P Data Sheet (Atmel-8285) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:169|329|649)/.test(part)) {
    return "Microchip ATmega169A/PA, 329A/PA, 3290A/PA, 649A/P, 6490A/P Data Sheet (Atmel-8284) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:8515|8535)/.test(part)) {
    return "Microchip ATmega8515/8535 Data Sheet (Atmel-2512) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA8(?:A|L)?$/.test(part)) {
    return "Microchip ATmega8/8A Data Sheet (Atmel-2486 / 40001974) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:16|32)(?:A|L)?$/.test(part)) {
    return "Microchip ATmega16A/32A Data Sheet (Atmel-8154 / 8155) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:64|128)(?:A|L)?$/.test(part)) {
    return "Microchip ATmega64A/128A Data Sheet (Atmel-8160 / 8151) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  if (/^ATMEGA(?:48|88|168|328)(?:A|PA|P|V|PV)?$/.test(part)) {
    return "Microchip ATmega48A/PA, 88A/PA, 168A/PA, 328/P Data Sheet (DS40002061 / 40001984) · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
  }
  return "Microchip megaAVR Data Sheet · Clock Systems and their Distribution; CLKPR – Clock Prescaler Register";
}

function samReference(series, part) {
  const s = String(series || "").toUpperCase();
  if (s === "SAM" || part.startsWith("ATSAMDA1")) {
    return "Microchip SAM DA1 Family Data Sheet (SAM D21/DA1 DS40001882) · SYSCTRL – System Controller; GCLK – Generic Clock Generator; PM – Power Manager";
  }
  if (s === "SAMD09") {
    return "Microchip SAM D09 Data Sheet (Atmel-42414) · SYSCTRL – System Controller; GCLK – Generic Clock Generator; PM – Power Manager";
  }
  if (s === "SAMD10") {
    return "Microchip SAM D10 Data Sheet (Atmel-42242) · SYSCTRL – System Controller; GCLK – Generic Clock Generator; PM – Power Manager";
  }
  if (s === "SAMD11") {
    return "Microchip SAM D11 Data Sheet (Atmel-42363) · SYSCTRL – System Controller; GCLK – Generic Clock Generator; PM – Power Manager";
  }
  if (s === "SAMD21") {
    return "Microchip SAM D21/DA1 Family Data Sheet DS40001882 · SYSCTRL – System Controller; GCLK – Generic Clock Generator; PM – Power Manager";
  }
  if (s === "SAML21") {
    return "Microchip SAM L21 Family Data Sheet DS60001477 · OSCCTRL / OSC32KCTRL (XOSC, XOSC32K, OSCULP32K, OSC16M, DFLL48M, DPLL96M); GCLK; MCLK";
  }
  if (s === "SAMD51") {
    return "Microchip SAM D51/E51/E53/E54 Family Data Sheet DS60001507 · OSCCTRL / OSC32KCTRL (OSC16M, DFLL48M, DPLL0/DPLL1); GCLK; MCLK; USB";
  }
  if (s === "SAME51" || s === "SAME53" || s === "SAME54") {
    return `Microchip ${series} (SAM D51/E51/E53/E54 Family) Data Sheet DS60001507 · OSCCTRL / OSC32KCTRL (OSC16M, DFLL48M, DPLL0/DPLL1); GCLK; MCLK; USB`;
  }
  if (s === "SAME70") {
    return "Microchip SAME70 (SAM E70/S70/V70/V71 Family) Data Sheet DS60001527 · PMC – Power Management Controller (MAINCK, PLLA/PLLB, UPLL, PMC_MCKR); USBHS – High-Speed USB";
  }
  if (s === "SAMV71") {
    return "Microchip SAMV71 (SAM E70/S70/V70/V71 Family) Data Sheet DS60001527 · PMC – Power Management Controller (MAINCK, PLLA/PLLB, UPLL, PMC_MCKR); USBHS – High-Speed USB";
  }
  return "Microchip SAM Family Data Sheet · Clock System; Generic Clock Controller; Power Manager";
}

function defaultHz(g) {
  const vals = {};
  const visiting = new Set();
  const seen = new Set();
  const order = [];
  const visit = key => {
    if (seen.has(key)) return;
    if (visiting.has(key)) throw new Error(`microchip: cycle at ${key}`);
    const n = g.nodes[key];
    if (!n) throw new Error(`microchip: missing node ${key}`);
    visiting.add(key);
    for (const input of n.inputs || []) visit(input);
    visiting.delete(key);
    seen.add(key);
    order.push(key);
  };
  for (const key of Object.keys(g.nodes)) visit(key);

  const parentHz = key => (key === undefined ? 0 : vals[key] ?? 0);
  for (const key of order) {
    const n = g.nodes[key];
    const fieldValue = n.field ? g.defaults[n.field] : undefined;
    const numeric = n.field && n.kind !== "mux" && n.kind !== "osc" &&
      Number.isFinite(n.value_min) && Number.isFinite(n.value_max) && n.value_max > 0;
    let value = 0;
    if (n.kind === "osc") {
      let hz = n.hz || 0;
      if (n.tune) hz = (g.defaults[n.tune] || 0) * (n.unit || (n.hz < 1e6 ? 1000 : 1e6));
      value = n.field && fieldValue === false ? 0 : hz;
    } else if (n.kind === "mux") {
      const options = n.keys?.length ? n.keys : (n.inputs || []);
      const index = options.indexOf(fieldValue);
      if (index < 0) throw new Error(`microchip: invalid mux default ${key}`);
      value = parentHz(n.inputs?.[index]);
    } else if (n.kind === "mul" || n.kind === "div") {
      let factor = 1;
      if (numeric) factor = fieldValue * (n.scale || 1) + (n.offset || 0);
      else if (n.field && fieldValue !== undefined) factor = fieldValue;
      else if (n.values?.length === 1) factor = n.values[0];
      const input = parentHz(n.inputs?.[0]);
      value = n.kind === "mul" ? input * factor : input / factor;
    } else if (n.kind === "add") {
      value = (n.inputs || []).reduce((sum, input) => sum + parentHz(input), 0);
    } else if (n.kind === "timer") {
      const input = n.inputs?.[0];
      value = input && (vals[input] || 0) > 0 ? parentHz(input) * 2 : 0;
    } else if (n.kind === "gate") {
      value = fieldValue === false ? 0 : parentHz(n.inputs?.[0]);
    } else if (n.kind === "output") {
      value = parentHz(n.inputs?.[0]);
    } else {
      throw new Error(`microchip: unknown kind ${n.kind}`);
    }
    if (!Number.isFinite(value) || value < 0) throw new Error(`microchip: bad output at ${key}`);
    vals[key] = value;
  }
  return vals[g.system] || 0;
}

function finalize(g, maxMhz) {
  g.layout = "auto";
  g.scope = "main";
  const systemHz = defaultHz(g);
  const systemMhz = systemHz / MHz;
  if (!(systemMhz > 0)) throw new Error(`microchip: no default system clock for ${g.reference}`);
  g.defaults.target_sysclk_mhz = Number(systemMhz.toFixed(9));
  const system = g.nodes[g.system];
  if (!system || !(system.max > 0)) throw new Error(`microchip: system node missing max for ${g.reference}`);
  if (maxMhz && system.max / MHz < maxMhz - 0.01) {
    throw new Error(`microchip: system max ${system.max / MHz}MHz < catalog ${maxMhz}MHz for ${g.reference}`);
  }
  return g;
}

function avrGraph(row, ctx) {
  const part = normPart(ctx.part || row.part_number);
  const series = ctx.series || row.series || (part.startsWith("ATTINY") ? "ATtiny" : "ATmega");
  const max = Math.max(1, Number(ctx.maxFreq || row.max_freq_mhz) || 16);
  const isTiny = series === "ATtiny" || part.startsWith("ATTINY");
  const mega0 = !isTiny && /^ATMEGA(?:3208|3209|4808|4809)$/.test(part);
  const tiny0 = isTiny && /^ATTINY(?:2|4|8|16|32)(?:02|04|06|07|12|14|16|17|24|26|27)$/.test(part);
  const modern = mega0 || tiny0;
  const usb = !isTiny && (/^ATMEGA(?:8|16|32)U2$/.test(part) || /^ATMEGA(?:16|32)U4(?:RC)?$/.test(part));
  const can = !isTiny && /^ATMEGA(?:16|32|64)M1$/.test(part);
  const tiny25 = isTiny && /^ATTINY(?:25|45|85)(?:A|V)?$/.test(part);
  const tiny261 = isTiny && /^ATTINY(?:261|461|861)(?:A|V)?$/.test(part);
  const hasCrystal = !(isTiny && /^ATTINY(?:4|5|9|10|20|40|102|104)$/.test(part));
  const ref = avrReference(part, series);
  const g = base(ref, max, "auto");
  const d = g.defaults, n = g.nodes;
  const rcMhz = modern || !hasCrystal ? max : 8;
  const useXtalByDefault = hasCrystal && !modern;

  Object.assign(d, {
    hse_enabled: useXtalByDefault,
    hse_mhz: max,
    lse_enabled: false,
    lse_khz: 32.768,
    rc_enabled: true,
    rc_mhz: rcMhz,
    clock_source: useXtalByDefault ? "XTAL" : "RC",
    clkpr_div: 1,
    pll_source: "XTAL",
    pll_mul: usb ? 6 : can ? 4 : 8,
  });

  n.RC = {
    ...osc(rcMhz, modern ? `Internal RC oscillator · ${rcMhz} MHz` : `Internal RC oscillator (${rcMhz} MHz nominal)`),
    field: "rc_enabled",
    tune: "rc_mhz",
    solve: true,
    ranges: bounds(0.125, 20),
  };
  n.XTAL = {
    ...osc(max, hasCrystal ? "External crystal / ceramic resonator" : "External clock input"),
    field: "hse_enabled",
    tune: "hse_mhz",
    solve: true,
    ranges: bounds(0.4, 20),
    ...(hasCrystal ? { pins: "OSC_HSE" } : {}),
  };

  if (modern) {
    n.XOSC32K = crystal32k("XOSC32K · External 32.768 kHz crystal");
    n.OSC32K = osc(0.032768, "OSC32K · 32.768 kHz RC");
    n.OSCULP32K = osc(0.032768, "OSCULP32K · 32.768 kHz ULP RC");
    n.SYS_MUX = mux(["RC", "XTAL", "XOSC32K", "OSC32K", "OSCULP32K"], "clock_source", "CLKCTRL · Main clock source", "RC");
    n.CLKPR = div("SYS_MUX", CLKCTRL_DIVS, "clkpr_div", "CLKCTRL · Main clock prescaler");
  } else {
    if (tiny25) {
      n.PLL = mul("RC", [8], "pll_mul", "PLL · 8 MHz RC × 8 (64 MHz)", 64);
      n.PLL_DIV4 = div("PLL", [4], null, "PLL ÷ 4 (16 MHz)", 16);
    }
    if (tiny261) {
      d.pll_lsm_div = 1;
      n.PLL = mul("RC", [8], null, "PLL · 8 MHz internal RC × 8 (≤64 MHz)", 64);
      n.PLL_LSM = div("PLL", [1, 2], "pll_lsm_div", "PLL · Low Speed Mode ÷2 (32 MHz)", 64);
      n.TCC1_CLK = out("PLL_LSM", "Timer/Counter1 · PLL clock", 64);
    }
    if (usb) {
      n.PLL_MUX = mux(["XTAL", "RC"], "pll_source", "PLL source", "XTAL");
      n.PLL = mul("PLL_MUX", [2, 3, 4, 6, 8, 12, 16], "pll_mul", "PLL · USB/system PLL", 96);
      n.PLL_USB_DIV = div("PLL", [2], null, "PLL ÷ 2 · USB 48 MHz", 48);
      n.PERIPH_USB = out("PLL_USB_DIV", "USB FS · 48 MHz", 48);
      g.usb = "PERIPH_USB";
    }
    if (can) {
      n.PLL_MUX = mux(["XTAL", "RC"], "pll_source", "PLL source", "XTAL");
      n.PLL = mul("PLL_MUX", [2, 3, 4, 6, 8], "pll_mul", "PLL · CAN bit-timing clock", 96);
      n.CAN_CLK = out("PLL", "CAN controller clock", 96);
    }

    const muxInputs = tiny25 ? ["RC", "XTAL", "PLL_DIV4"] : ["RC", "XTAL"];
    n.SYS_MUX = mux(muxInputs, "clock_source", "Clock source select", "RC");
    n.CLKPR = div("SYS_MUX", AVR_DIVS, "clkpr_div", "CLKPR · Clock prescaler");
  }

  n.SYSCLK = out("CLKPR", "SYSCLK", max);
  n.CPU = out("SYSCLK", "CPU · clk_CPU");
  return finalize(g, max);
}

function samDlGraph(row, ctx) {
  const part = normPart(ctx.part || row.part_number);
  const series = ctx.series || row.series || "";
  const s = String(series).toUpperCase();
  const lowPower = s === "SAML21";
  const d5x = ["SAMD51", "SAME51", "SAME53", "SAME54"].includes(s);
  const max = Math.max(1, Number(ctx.maxFreq || row.max_freq_mhz) || (d5x ? 120 : 48));
  const rcName = lowPower || d5x ? "OSC16M" : "OSC8M";
  const rcHz = lowPower || d5x ? 16 : 8;
  const rcDivField = rcName === "OSC16M" ? "osc16m_div" : "osc8m_div";
  const fracBits = lowPower || d5x ? 5 : 4;
  const dpllMax = d5x ? 200 : 96;
  const dpllRef = d5x ? "DFLL48M" : "OSC32K";
  const dpllLdr = d5x ? 1 : 2928;
  const dpllFracMax = (1 << fracBits) - 1;
  const dpllFrac = d5x ? 16 : (fracBits === 5 ? 22 : 11);
  const gclkSource = d5x ? "DPLL96M" : "DFLL48M";
  const ref = samReference(series, part);
  const g = base(ref, max, "auto");
  const d = g.defaults, n = g.nodes;

  Object.assign(d, {
    hse_enabled: false,
    hse_mhz: 12,
    lse_enabled: false,
    lse_khz: 32.768,
    dfll_ref: "OSC32K",
    dfll_mul: 1463,
    dfll_frac: 55296,
    dpll_ref: dpllRef,
    dpll_ref_div: 1,
    dpll_ldr: dpllLdr,
    dpll_frac: dpllFrac,
    gclk_source: gclkSource,
    gclk_div: 1,
    cpu_div: 1,
    ahb_div: 1,
    apba_div: 1,
    apbb_div: 1,
    [rcDivField]: 1,
  });

  n.XOSC = {
    ...osc(12, "XOSC · External crystal / clock"),
    field: "hse_enabled",
    tune: "hse_mhz",
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(0.4, 32),
  };
  n.XOSC32K = crystal32k("XOSC32K · External 32.768 kHz crystal");
  n.OSCULP32K = osc(0.032768, "OSCULP32K · 32.768 kHz ULP RC");
  n.OSC32K = osc(0.032768, "OSC32K · 32.768 kHz RC");
  n[rcName] = osc(rcHz, `${rcName} · Internal ${rcHz} MHz RC`);
  n[`${rcName}_DIV`] = div(rcName, [1, 2, 4, 8], rcDivField, `${rcName} prescaler`);

  n.DFLL_REF_MUX = mux(["OSC32K", "OSCULP32K", "XOSC32K", "XOSC"], "dfll_ref", "DFLL48M · Reference clock", "OSC32K");
  n.DFLL_COARSE = numMul("DFLL_REF_MUX", "dfll_mul", "DFLL48M · Coarse multiplier (MUL+1)", 0, 2047, { offset: 1, fit: true });
  n.DFLL_FRAC = numMul("DFLL_REF_MUX", "dfll_frac", "DFLL48M · Fine multiplier", 0, 65535, { scale: 1 / 65536, fit: true, fit_fine: true });
  n.DFLL48M = add(["DFLL_COARSE", "DFLL_FRAC"], "DFLL48M · 48 MHz digital frequency locked loop");
  n.DFLL48M.max = 48 * MHz;

  n.DPLL_REF_MUX = mux(["DFLL48M", "OSC32K", "OSCULP32K", "XOSC32K", "XOSC"], "dpll_ref", "DPLL96M · Reference clock", dpllRef);
  n.DPLL_REF_DIV = div("DPLL_REF_MUX", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], "dpll_ref_div", "DPLL96M · Reference divider");
  n.DPLL_MUL = numMul("DPLL_REF_DIV", "dpll_ldr", "DPLL96M · LDR+1", 0, 4095, { offset: 1, fit: true });
  n.DPLL_FRAC = numMul("DPLL_REF_DIV", "dpll_frac", "DPLL96M · LDRFRAC", 0, dpllFracMax, {
    scale: 1 / (dpllFracMax + 1),
    fit: true,
    fit_fine: true,
  });
  n.DPLL_SUM = add(["DPLL_MUL", "DPLL_FRAC"], "DPLL96M · Σ");
  n.DPLL96M = out("DPLL_SUM", d5x ? "DPLL96M / DPLL0 · Fractional PLL (≤200 MHz)" : "DPLL96M · 48–96 MHz fractional PLL", dpllMax);

  n.GCLK_MUX = mux(
    ["OSCULP32K", "OSC32K", "XOSC32K", `${rcName}_DIV`, "XOSC", "DFLL48M", "DPLL96M"],
    "gclk_source",
    "GCLK0 · Generic clock source",
    gclkSource
  );
  n.GCLK = numDiv("GCLK_MUX", "gclk_div", "GCLK0 · Generic clock divider", 1, 256, { fit: true });
  n.GCLK.max = max * MHz;
  n.SYSCLK = out("GCLK", "SYSCLK · GCLK0", max);

  n.CPU_DIV = div("SYSCLK", SAM_BUS_DIVS, "cpu_div", "CPU clock prescaler", max);
  n.CPU = out("CPU_DIV", "CPU", max);
  n.AHB = out("CPU", "AHB", max);
  n.APBA = div("AHB", SAM_BUS_DIVS, "apba_div", "APBA / APB1", max);
  n.APBB = div("AHB", SAM_BUS_DIVS, "apbb_div", "APBB / APB2", max);

  if (ctx.usb || ctx.usbHs || row.periph_counts?.usb_fs || row.periph_counts?.usb_hs) {
    n.PERIPH_USB = out("DFLL48M", "USB FS · 48 MHz", 48);
    g.usb = "PERIPH_USB";
  }
  return finalize(g, max);
}

function samE70Graph(row, ctx) {
  const part = normPart(ctx.part || row.part_number);
  const series = ctx.series || row.series || "";
  const max = Math.max(1, Number(ctx.maxFreq || row.max_freq_mhz) || 300);
  const ref = samReference(series, part);
  const g = base(ref, max, "auto");
  const d = g.defaults, n = g.nodes;

  Object.assign(d, {
    hse_enabled: true,
    hse_mhz: 12,
    lse_enabled: false,
    lse_khz: 32.768,
    rc_div: 1,
    slck_source: "OSCULP32K",
    mainck_source: "XOSC",
    plla_mula: 24,
    plla_diva: 1,
    pllb_mulb: 3,
    pllb_divb: 1,
    upll_mul: 40,
    mck_source: "PLLA",
    mck_pres: 1,
    cpu_div: 1,
    ahb_div: 2,
    apb1_div: 1,
    apb2_div: 1,
  });

  n.OSCULP32K = osc(0.032768, "OSCULP32K · 32 kHz internal slow RC (SLCK)");
  n.XOSC32K = crystal32k("XOSC32K · External 32.768 kHz crystal");
  n.SLCK_MUX = mux(["OSCULP32K", "XOSC32K"], "slck_source", "SLCK · Slow clock mux", "OSCULP32K");
  n.SLCK = out("SLCK_MUX", "SLCK · 32 kHz");
  n.RC = osc(12, "Internal RC oscillator · 12 MHz");
  n.RC_DIV = div("RC", [1, 1.5, 3], "rc_div", "Internal RC · 12/8/4 MHz");
  n.XOSC = {
    ...osc(12, "XOSC · 3–20 MHz crystal / clock"),
    field: "hse_enabled",
    tune: "hse_mhz",
    pins: "OSC_HSE",
    solve: true,
    ranges: bounds(3, 20),
  };
  n.MAINCK_MUX = mux(["RC_DIV", "XOSC"], "mainck_source", "MAINCK · Main clock mux", "XOSC");
  n.MAINCK = out("MAINCK_MUX", "MAINCK", 20);

  n.PLLA_MUL = numMul("MAINCK_MUX", "plla_mula", "PLLA · MULA+1", 0, 4095, { offset: 1, fit: true });
  n.PLLA_DIV = numDiv("PLLA_MUL", "plla_diva", "PLLA · DIVA", 1, 255, { fit: true });
  n.PLLA = out("PLLA_DIV", "PLLA · High-speed fractional PLL (≤300 MHz)", 300);

  n.PLLB_MUL = numMul("MAINCK_MUX", "pllb_mulb", "PLLB · MULB+1", 0, 4095, { offset: 1, fit: true });
  n.PLLB_DIV = numDiv("PLLB_MUL", "pllb_divb", "PLLB · DIVB", 1, 255, { fit: true });
  n.PLLB = out("PLLB_DIV", "PLLB · Peripheral / USB PLL", 150);

  n.UPLL_MUL = numMul("MAINCK_MUX", "upll_mul", "UPLL · USB HS PLL multiplier", 1, 80, { fit: true });
  n.UPLL = out("UPLL_MUL", "UPLL · 480 MHz USB HS PHY PLL", 480);
  n.USB_HS_480 = out("UPLL", "USB HS PHY · 480 MHz", 480);
  n.PERIPH_USB = div("UPLL", [10], null, "USB · 48 MHz", 48);
  g.usb = "PERIPH_USB";

  n.MCK_SRC = mux(["SLCK", "MAINCK", "PLLA", "PLLB"], "mck_source", "PMC Master Clock Source", "PLLA");
  n.MCK_PRES = div("MCK_SRC", [1, 2, 4, 8, 16, 32, 64], "mck_pres", "PMC_MCKR · PRES", max);
  n.MCK = out("MCK_PRES", "MCK · Master clock", max);
  n.SYSCLK = out("MCK", "SYSCLK", max);
  n.CPU_DIV = div("SYSCLK", [1, 2, 4], "cpu_div", "PMC_MCKR · MDIV / CPU prescaler", max);
  n.CPU = out("CPU_DIV", "CPU", max);
  n.AHB = div("CPU", [1, 2], "ahb_div", "HCLK / AHB", Math.min(max, 150));
  n.APB1 = div("AHB", [1, 2, 4, 8], "apb1_div", "PCLK1 · APB1", Math.min(max, 150));
  n.APB2 = div("AHB", [1, 2, 4, 8], "apb2_div", "PCLK2 · APB2", Math.min(max, 150));

  // SAM E70/V71 use PMC PLLA/PLLB rather than the M0+/D5x GCLK/DFLL block names.
  // Expose the corresponding PMC stages with the common SAM model names as well.
  n.DPLL96M = out("PLLA", "DPLL96M-class high-speed PLL output (PLLA)", max);
  n.DFLL48M = out("PERIPH_USB", "DFLL48M-class USB 48 MHz clock", 48);
  n.GCLK = out("MCK", "GCLK-class master clock distribution (PMC)", max);

  return finalize(g, max);
}

export function resolve(row, ctx = {}) {
  const part = normPart(ctx.part || row?.internal_mcu || row?.part_number);
  const series = String(ctx.series || row?.series || "").trim();
  const maxFreq = Math.max(1, Number(ctx.maxFreq || row?.max_freq_mhz) || 0);
  const usb = Boolean(ctx.usb || row?.periph_counts?.usb_fs || row?.periph_counts?.usb_hs);
  const usbHs = Boolean(ctx.usbHs || row?.periph_counts?.usb_hs);
  const resolvedCtx = { ...ctx, part, series, maxFreq, usb, usbHs };
  const upperSeries = series.toUpperCase();

  if (upperSeries.startsWith("ATMEGA") || upperSeries === "ATMEGA" || part.startsWith("ATMEGA") ||
      upperSeries.startsWith("ATTINY") || upperSeries === "ATTINY" || part.startsWith("ATTINY")) {
    return avrGraph(row || {}, resolvedCtx);
  }
  if (upperSeries === "SAME70" || upperSeries === "SAMV71") {
    return samE70Graph(row || {}, resolvedCtx);
  }
  if (upperSeries === "SAM" || upperSeries === "SAMD09" || upperSeries === "SAMD10" ||
      upperSeries === "SAMD11" || upperSeries === "SAMD21" || upperSeries === "SAML21" ||
      upperSeries === "SAMD51" || upperSeries === "SAME51" || upperSeries === "SAME53" ||
      upperSeries === "SAME54" || part.startsWith("ATSAM")) {
    return samDlGraph(row || {}, resolvedCtx);
  }
  if (part.startsWith("AT")) return avrGraph(row || {}, resolvedCtx);
  return samDlGraph(row || {}, resolvedCtx);
}
