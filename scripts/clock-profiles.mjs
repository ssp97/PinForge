// Reviewed clock paths. Frequencies in this file are MHz, the graph uses Hz.
const MHz = 1e6;
const range = (lo,hi,step=1) => Array.from({length: Math.floor((hi-lo)/step)+1},(_,i)=>lo+i*step);
const ahb = [1,2,4,8,16,64,128,256,512];
const apb = [1,2,4,8,16];
const even = [2,4,6,8];
const bounds = (a,b) => [[a*MHz,b*MHz]];
const osc = (f, label) => ({kind:"osc",hz:f*MHz,label});
const out = (input,label,max) => ({kind:"output",inputs:[input],label,...(max ? {max:max*MHz}:{})});
const mux = (inputs,field,label,fallback) => ({kind:"mux",inputs,field,label,fallback,solve:true});
const factor = (kind,input,values,field,label,max) => ({...out(input,label,max),kind,values,
  ...(field ? {field,solve:true,...(/^pll[mnpq]$/.test(field)?{lock:field.toUpperCase()}:{})}:{})});
const div = (...args) => factor("div",...args);
const mul = (...args) => factor("mul",...args);
const numFactor = (kind,input,field,label,min,max,opts={}) => ({
  kind, inputs:[input], field, label, solve:true,
  value_min:min, value_max:max, value_step:opts.step ?? 1,
  scale:opts.scale ?? 1, offset:opts.offset ?? 0,
  fit:opts.fit ?? true, fit_fine:!!opts.fit_fine,
  ...(opts.max ? {max:opts.max*MHz}:{}), ...(opts.lock ? {lock:opts.lock}:{})
});
const numDiv = (input,field,label,min,max,opts={}) => numFactor("div",input,field,label,min,max,opts);
const numMul = (input,field,label,min,max,opts={}) => numFactor("mul",input,field,label,min,max,opts);
const add = (inputs,label) => ({kind:"add",inputs,label});

function base(reference, target, layout="main", scope="main") {
  return {reference,layout,scope,system:"SYSCLK",
    defaults:{target_sysclk_mhz:target,hse_enabled:false,lse_enabled:false,rtc_source:"LSI",systick_div:1,sysclk_source:"PLL",pll_source:"HSI",hse_mhz:8,
      pllm:1,plln:1,pllp:1,pllq:2,apb1_div:1,apb2_div:1},nodes:{}};
}
function high(g,hsi,hse,limits=[4,26]) {
  g.nodes.HSI=osc(hsi,"HSI RC");
  if (hse) {
    g.nodes.HSE={...osc(hse,"HSE"),field:"hse_enabled",tune:"hse_mhz",pins:"OSC_HSE",solve:true,ranges:bounds(...limits)};
    g.defaults.hse_mhz=hse;
  }
}
function low(g,lsi=32) {
  Object.assign(g.nodes,{
    LSI:{kind:"osc",hz:lsi*1000,label:"LSI RC"},
    LSE:{kind:"osc",hz:32768,field:"lse_enabled",tune:"lse_khz",pins:"OSC_LSE",solve:true,unit:1000},
    RTC_MUX:{...mux(["LSE","LSI"],"rtc_source","RTC Mux","LSI"),required:true},
    RTC:{...out("RTC_MUX","RTC"),unit:1000},
  });
}
function wchLow(g) {
  Object.assign(g.nodes,{
    LSI:{kind:"osc",hz:32000,label:"LSI RC · 32 kHz"},
    LSE:{kind:"osc",hz:32768,label:"LSE · 32.768 kHz",field:"lse_enabled",tune:"lse_khz",pins:"OSC_LSE",solve:true,unit:1000},
    CK32K:{...mux(["LSE","LSI"],"rtc_source","CK32K 源选择","LSI"),required:true},
    RTC:{...out("CK32K","RTC"),unit:1000},
  });
}
function system(g,max,inputs=["HSE","PLL","HSI"]) {
  g.nodes.SYS_MUX=mux(inputs,"sysclk_source","System Clock Mux","HSI");
  g.nodes.SYSCLK=out("SYS_MUX","SYSCLK",max);
}
function buses(g,max,p1=max,p2=max,options={}) {
  const {cpu="SYSCLK",divisors=ahb,timers=true,st=true}=options;
  const list = [p1,p2,...(options.extra??[])];
  g.nodes.AHB=div(cpu,divisors,"ahb_div","HCLK",max);
  const divisor=(f,limit,allowed)=>allowed.find(x=>f/x<=limit);
  g.defaults.ahb_div=divisor(g.defaults.target_sysclk_mhz,max,divisors);
  const hclk=g.defaults.target_sysclk_mhz/g.defaults.ahb_div;
  if (!g.defaults.ahb_div) throw Error("No valid HB divider for "+g.reference);
  if (st) g.nodes.SYSTICK=div("AHB",[1,8],"systick_div","SysTick");
  g.nodes.CORE=out(cpu==="SYSCLK" && !options.coreDirect ? "AHB":cpu,options.coreLabel??"CPU · DMA");
  list.forEach((limit,i)=>{
    if (!limit) return;
    const id="APB"+(i+1), field=id.toLowerCase()+"_div";
    g.defaults[field]=divisor(hclk,limit,apb);
    g.nodes[id]=div("AHB",apb,field,"PCLK"+(i+1),limit);
    if (timers && i<2) g.nodes[id+"_TIM"]={...out(id,id+" timers"),kind:"timer"};
  });
}
function usb(g,src,options,initial=1) {
  g.usb="PERIPH_USB";
  if (!options) {
    g.nodes[src]=osc(48,src);
    g.nodes.PERIPH_USB=out(src,"USB FS");
  } else {
    g.defaults.usb_div=initial;
    g.nodes.PERIPH_USB={...div(src,options,"usb_div","USB · PLL"),lock:"PLLQ"};
  }
}

const maxima={STM32C0:48,STM32F3:72,STM32L0:32,STM32L4:80,STM32L5:110,STM32G4:170,STM32H5:250,
  STM32U0:56,STM32U3:96,STM32U5:160,STM32WB:64,STM32WB0:64,STM32WBA:100,STM32WL3:64,STM32WL4:64,
  STM32WL:48,STM32N6:800,CH32H415:400,CH32H416:400,CH32H417:400,CH564:120,CH645:125};
const treeMax={STM32F4_F401:84,STM32F722:216,STM32H7RS:600,STM32H7:480,STM32L4RS:120,STM32WBA2:64};
export function frequencyLimit(tree,family,part="") {
  // STM32MP A/C and D/F speed grades. The board's PLL example is independent.
  const mp=part.match(/^STM32MP(13|15|2\d)\d([ACDF])/);
  if(mp) {
    const fast="DF".includes(mp[2]);
    if(mp[1]==="13")return fast?1000:650;
    if(mp[1]==="15")return fast?800:650;
    return fast?1500:1200;
  }
  return treeMax[tree] ?? maxima[family];
}

// PREx and PLLMUL devices use a different signal path from the VCO families.
function classic(info,max) {
  const f0=info.family==="STM32F0", f1=info.family==="STM32F1";
  const g=base("ST "+info.tree+" · RCC / CFGR",max,"classic");
  high(g,8,8,[4,f1?16:32]); low(g,40);
  const d=g.defaults,n=g.nodes;
  const conn=info.tree==="STM32F105";
  const external=max>64;
  Object.assign(d,{hse_enabled:external,pll_source:external?"HSE":"HSI",plln:external?max/8:max/4});
  n.HSI_HALF=div("HSI",[2],null,"HSI ÷ 2");
  n.HSE_DIV=div("HSE",f1 && !conn && max!==24?[1,2]:range(1,16),"pllm","PREDIV");
  n.PLL_MUX={...mux(["HSE_DIV","HSI_HALF"],"pll_source","PLL source","HSI"),keys:["HSE","HSI"],ranges:bounds(f1?4:1,16)};
  n.PLL=mul("PLL_MUX",conn?range(4,9):range(2,16),"plln","PLLMUL",max);
  system(g,max);
  buses(g,max,f0?max:Math.min(max,36),f0?0:max);
  if (info.usb) {
    if (f0) usb(g,"PLL",[1]);
    else usb(g,"PLL",[1,1.5],max===72?1.5:1);
  }
  return g;
}

function vco(info,max,hal) {
  const family=info.family.slice(5), f=/^F/.test(family), h=family.startsWith("H");
  const h7=family==="H7", f2=family==="F2", g0=family==="G0", u0=family==="U0";
  const msi=/^L|^U|^WB$|^WL$/.test(family);
  const wireless=family.startsWith("W");
  const hsi=h?64:16, hse=wireless?32:8;
  const g=base("ST "+info.tree+" · RCC integer PLL",max);
  high(g,hsi,hse,wireless?[32,32]:h?[4,50]:f?[4,26]:[4,32]);
  low(g);
  const d=g.defaults,n=g.nodes;
  if(msi)n.MSI=osc(4,"MSI · 4 MHz");
  n.PLL_MUX=mux(["HSE","HSI",...(msi?["MSI"]:[])],"pll_source","PLL source","HSI");
  const key=info.tree==="STM32H7RS"?"h7rs":family.replace("+","").toLowerCase();
  const {limits,r}=hal[key];
  const legacy=f, pOutput=legacy||h||family==="WBA";
  const input=legacy ? 1 : h && max>=550 ? 2 : [250,170,110].includes(max) ? 4 : 8;
  const post=max>=550 ? 1 : max===84 ? 4 : 2;
  const divs=legacy ? even : h ? range(2,128,2) : r.length ? r : range(family==="WBA"?1:2,128);
  if (post===1) divs.unshift(1);
  const [vmin,vmax]=legacy ? [f2?192:100,432] : family==="H5" ? [150,836] :
    h7 ? [max>=550?128:192, max>=550?Math.max(560,max):960] :
    family==="U5" ? [128,544] : [64,344];
  const [minM,maxM]=limits.M?.[family==="L4"?1:0] ?? (legacy?[2,63]:[1,8]);
  const ns=range(...(limits.N?.[info.tree==="STM32H7AB"?1:0] ?? [50,432]));
  Object.assign(d,{pllm:hsi/input,plln:max*post/input,pllp:post});
  n.PLL_M={...div("PLL_MUX",range(minM,maxM),"pllm","PLLM"),ranges:legacy?bounds(1,2):h?bounds(1,16):bounds(g0||u0?2.66:4,16)};
  n.PLL_N={...mul("PLL_M",ns,"plln","VCO · PLLN"),ranges:bounds(vmin,vmax)};
  n.PLL=div("PLL_N",divs,"pllp",pOutput?"PLLP":"PLLR",max);
  system(g,max,["HSE","PLL","HSI",...(msi?["MSI"]:[])]);
  if(info.usb){
    if(family==="L4" && info.tree==="STM32L4"){
      // RM0351: PLL and PLLSAI1 share the same input prescaler.
      Object.assign(d,{sai1_n:12,sai1_q:2,pllq:4,clk48_source:"PLLSAI1Q"});
      n.PLLSAI1=mul("PLL_M",ns,"sai1_n","PLLSAI1 · N");
      n.PLLSAI1.ranges=bounds(64,344);
      n.PLLSAI1Q=div("PLLSAI1",even,"sai1_q","PLLSAI1Q");
      n.PLLQ=div("PLL_N",even,"pllq","PLLQ");
      n.CLK48=mux(["PLLQ","PLLSAI1Q"],"clk48_source","CLK48 Mux");
      n.PERIPH_USB=out("CLK48","USB FS");
      g.layout="l4usb";
      g.usb="PERIPH_USB";
    }else if(legacy){
      const qs=range(...limits.Q[0]);
      d.pllq=qs.find(q=>q*48===max*post)??Math.ceil(max*post/48);
      g.usb="PERIPH_USB";
      n.PERIPH_USB=div("PLL_N",qs,"pllq","USB · PLLQ");
    }else usb(g,"HSI48");
  }
  if (h7) {
    n.CPU_DIV=div("SYSCLK",ahb,"cpu_div","CPU prescaler",max);
    d.cpu_div=1;
    buses(g,max/2,max/4,max/4,{cpu:"CPU_DIV",coreLabel:"CPU",extra:info.tree==='STM32H7RS'?[0,max/4,max/4]:[max/4,max/4]});
  } else if (legacy) {
    buses(g,max,max<=100?max/2:max/4,max<=100?max:max/2);
  } else buses(g,max,max,g0?0:max,{extra:family==="H5"?[max]:[]});
  return g;
}

// N6 and MPx expose their real multi-domain trees instead of a board-only path.
function application(info, examples, max) {
  if (info.family === "STM32N6") {
    const g = base("ST STM32N6 · RCC / IC domains", 800, "auto");
    const n = g.nodes, d = g.defaults;
    high(g, 64, 24, [4, 50]);
    n.MSI4 = osc(4, "MSI · 4 MHz");
    n.MSI16 = osc(16, "MSI · 16 MHz");
    n.MSI = mux(["MSI4", "MSI16"], "msi_source", "MSI clock", "MSI4");
    n.HSI_DIV = div("HSI", [1, 2, 4, 8], "hsi_div", "HSI prescaler");
    Object.assign(d, { target_sysclk_mhz: 800, msi_source: "MSI4", hsi_div: 1 });
    for (let k = 1; k <= 4; k++) {
      const p = `pll${k}`;
      n[`PLL${k}_MUX`] = mux(["HSI_DIV", "MSI", "HSE"], `${p}_source`, `PLL${k} source`, "HSI_DIV");
      n[`PLL${k}_M`] = numDiv(`PLL${k}_MUX`, `${p}_m`, `PLL${k} · M`, 1, 63, {fit: true});
      n[`PLL${k}_N`] = numMul(`PLL${k}_M`, `${p}_n`, `PLL${k} · N`, 16, 640, {fit: true});
      n[`PLL${k}_FRAC`] = numMul(`PLL${k}_M`, `${p}_fracn`, `PLL${k} · FRACN`, 0, 0xFFFFFF,
        {fit: true, fit_fine: true, scale: 1 / 0x1000000});
      n[`PLL${k}_SUM`] = add([`PLL${k}_N`, `PLL${k}_FRAC`], `PLL${k} · Σ`);
      n[`PLL${k}_P1`] = numDiv(`PLL${k}_SUM`, `${p}_p1`, `PLL${k} · P1`, 1, 7, {fit: true});
      n[`PLL${k}`] = numDiv(`PLL${k}_P1`, `${p}_p2`, `PLL${k} · P2`, 1, 7, {fit: true});
      Object.assign(d, { [`${p}_source`]: "HSI_DIV", [`${p}_m`]: 1, [`${p}_n`]: 25,
        [`${p}_fracn`]: 0, [`${p}_p1`]: 1, [`${p}_p2`]: 1 });
    }
    for (const [id, field, label, initial] of [
      ["IC1", "ic1", "IC1 · CPU", 2],
      ["IC2", "ic2", "IC2 · SYSCLK", 2],
      ["IC6", "ic6", "IC6 · NPU", 8],
      ["IC11", "ic11", "IC11 · NPU RAM", 8],
    ]) {
      n[`${id}_MUX`] = mux(["PLL1", "PLL2", "PLL3", "PLL4"], `${field}_source`, `${label} source`, "PLL1");
      n[id] = numDiv(`${id}_MUX`, `${field}_div`, label, 1, 256, {fit: true});
      Object.assign(d, { [`${field}_source`]: "PLL1", [`${field}_div`]: initial });
    }
    n.CPU_MUX = mux(["HSI_DIV", "MSI", "HSE", "IC1"], "cpu_source", "CPU Clock Mux", "IC1");
    n.CPU = out("CPU_MUX", "CPU", max);
    n.SYSCLK_MUX = mux(["HSI_DIV", "MSI", "HSE", "IC2"], "sysclk_source", "System Clock Mux", "IC2");
    n.SYSCLK = out("SYSCLK_MUX", "SYSCLK", max);
    n.AHB = div("SYSCLK", [1, 2, 4, 8, 16, 32, 64, 128], "ahb_div", "HCLK", 400);
    n.APB1 = div("AHB", [1, 2, 4, 8, 16, 32, 64, 128], "apb1_div", "APB1", 200);
    n.APB2 = div("AHB", [1, 2, 4, 8, 16, 32, 64, 128], "apb2_div", "APB2", 200);
    n.APB4 = div("AHB", [1, 2, 4, 8, 16, 32, 64, 128], "apb4_div", "APB4", 200);
    n.APB5 = div("AHB", [1, 2, 4, 8, 16, 32, 64, 128], "apb5_div", "APB5", 200);
    n.CORE = out("AHB", "CPU · AHB");
    Object.assign(d, { cpu_source: "IC1", sysclk_source: "IC2", hse_mhz: 24,
      ahb_div: 2, apb1_div: 2, apb2_div: 2, apb4_div: 2, apb5_div: 2 });
    g.system = "SYSCLK";
    return g;
  }

  if (info.family === "STM32MP1") {
    const tree = info.tree, mp13 = tree === "STM32MP13";
    const sample = examples?.find(e => e.mcu.startsWith(mp13 ? "STM32MP13" : "STM32MP15"));
    const g = base(sample ? "ST · " + sample.file : "ST " + tree + " · RCC / MPU domains", 650, "auto");
    const n = g.nodes, d = g.defaults;
    high(g, 64, 24, [4, 40]);
    d.hse_enabled = true;
    n.CSI = osc(4, "CSI oscillator");
    n.HSI_DIV = div("HSI", [1, 2, 4, 8], "hsi_div", "HSI_DIV");
    d.hsi_div = 1;
    const pllDefaults = [
      [3, 81, 2048, 1],
      [3, 66, 5120, 2],
      [2, 34, 6660, 2],
      [2, 34, 6660, 2],
    ];
    for (let k = 1; k <= 4; k++) {
      const p = `pll${k}`, [m, nValue, frac, pdiv] = pllDefaults[k - 1];
      const maxN = k <= 2 ? 100 : 200;
      // RCC_RCK12SELR is shared. Only PLL3/4 can take CSI.
      const source = k <= 2 ? "PLL1_MUX" : `PLL${k}_MUX`;
      if (k !== 2) n[source] = mux(k === 1 ? ["HSI_DIV","HSE"] : ["HSI_DIV","HSE","CSI"],
        `${p}_source`, k === 1 ? "PLL1/2 source" : `PLL${k} source`, "HSE");
      if (k === 2) {
        n.PLL1_MUX.legacy_mux = ["pll2_source", "PLL2_MUX"];
        n.PLL2_MUX = out(source, "PLL2 reference");
      }
      n[`PLL${k}_M`] = numDiv(k === 2 ? "PLL2_MUX" : source, `${p}_m`, `PLL${k} · M`, 1, 64, {fit: true});
      n[`PLL${k}_N`] = numMul(`PLL${k}_M`, `${p}_n`, `PLL${k} · N`, 25, maxN, {fit: true});
      n[`PLL${k}_FRAC`] = numMul(`PLL${k}_M`, `${p}_fracv`, `PLL${k} · FRACV`, 0, 8191,
        {fit: true, fit_fine: true, scale: 1 / 8192});
      n[`PLL${k}_SUM`] = add([`PLL${k}_N`, `PLL${k}_FRAC`], `PLL${k} · Σ`);
      n[`PLL${k}_P`] = numDiv(`PLL${k}_SUM`, `${p}_p`, `PLL${k} · P`, 1, 128, {fit: true});
      if (k !== 2) d[`${p}_source`] = "HSE";
      Object.assign(d, { [`${p}_m`]: m,
        [`${p}_n`]: nValue, [`${p}_fracv`]: frac, [`${p}_p`]: pdiv });
    }
    n.MPU_DIV = div("PLL1_P", [2, 4, 8, 16], "mpu_div", "MPUDIV");
    n.MPU_MUX = mux(["HSI_DIV", "HSE", "PLL1_P", "MPU_DIV"], "mpu_source", "MPUSS mux", "PLL1_P");
    n.MPU = out("MPU_MUX", "MPU", max || 650);
    n.AXI_MUX = mux(["HSI_DIV", "HSE", "PLL2_P"], "axi_source", "AXISS mux", "PLL2_P");
    n.AXISS = out("AXI_MUX", "AXISS");
    n.ACLK = div("AXISS", [1, 2, 3, 4], "axi_div", "ACLK");
    if (mp13) {
      n.MLH_MUX = mux(["HSI_DIV", "HSE", "CSI", "PLL3_P"], "mlahb_source", "MLAHBS mux", "PLL3_P");
      n.MLHCLK = div("MLH_MUX", [1, 2, 4, 8, 16, 32, 64, 128, 256, 512], "mlahb_div", "MLHCLK");
      Object.assign(d, { mlahb_source: "PLL3_P", mlahb_div: 2 });
    } else {
      n.MLH_MUX = mux(["HSI_DIV", "HSE", "CSI", "PLL3_P"], "mcu_source", "MCUSS mux", "PLL3_P");
      n.MLHCLK = div("MLH_MUX", [1, 2, 4, 8, 16, 32, 64, 128, 256, 512], "mcu_div", "MLHCLK");
      Object.assign(d, { mcu_source: "PLL3_P", mcu_div: 2 });
    }
    const apbs = mp13 ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
    for (const i of apbs) {
      const root = i <= 3 ? "MLHCLK" : "ACLK";
      n[`PCLK${i}`] = div(root, [1, 2, 4, 8, 16], `apb${i}_div`, `PCLK${i}`);
      d[`apb${i}_div`] = 1;
    }
    Object.assign(d, { target_sysclk_mhz: 650, hse_mhz: 24, mpu_source: "PLL1_P",
      mpu_div: 2, axi_source: "PLL2_P", axi_div: 1 });
    g.system = "MPU";
    return g;
  }

  if (info.family === "STM32MP2") {
    const tree = info.tree, mp21 = tree === "STM32MP21";
    const sample = examples?.find(e => e.mcu.startsWith(mp21 ? "STM32MP21" : "STM32MP25"));
    const g = base(sample ? "ST · " + sample.file : "ST " + tree + " · RCC / XBAR domains", 1200, "auto");
    const n = g.nodes, d = g.defaults;
    high(g, 64, 40, [4, 64]);
    d.hse_enabled = true;
    for (const k of [1, 4]) {
      const p = `pll${k}`;
      n[`PLL${k}_MUX`] = mux(["HSI", "HSE"], `${p}_source`, `PLL${k} source`, "HSE");
      n[`PLL${k}_FBDIV`] = numMul(`PLL${k}_MUX`, `${p}_fbdiv`, `PLL${k} · FBDIV`, 1, 4095, {fit: true});
      n[`PLL${k}_FRAC`] = numMul(`PLL${k}_MUX`, `${p}_fracin`, `PLL${k} · FRACIN`, 0, 0xFFFFFF,
        {fit: true, fit_fine: true, scale: 1 / 0x1000000});
      n[`PLL${k}_SUM`] = add([`PLL${k}_FBDIV`, `PLL${k}_FRAC`], `PLL${k} · Σ`);
      n[`PLL${k}_FREF`] = numDiv(`PLL${k}_SUM`, `${p}_frefdiv`, `PLL${k} · FREFDIV`, 1, 63, {fit: true});
      n[`PLL${k}_POST1`] = numDiv(`PLL${k}_FREF`, `${p}_postdiv1`, `PLL${k} · POSTDIV1`, 1, 7, {fit: true});
      n[`PLL${k}`] = numDiv(`PLL${k}_POST1`, `${p}_postdiv2`, `PLL${k} · POSTDIV2`, 1, 7, {fit: true});
      Object.assign(d, { [`${p}_source`]: "HSE", [`${p}_fbdiv`]: 30, [`${p}_fracin`]: 0,
        [`${p}_frefdiv`]: 1, [`${p}_postdiv1`]: 1, [`${p}_postdiv2`]: 1 });
    }
    // RM0457 §21: FLEXGEN routes PLL4..8 and oscillators, not the CPU PLL.
    n.XBAR_SRC = mux(["PLL4", "HSI", "HSE"], "xbar_source", "XBAR0 source", "PLL4");
    n.XBAR_PREDIV = {...div("XBAR_SRC", [1,2,4,1024], "xbar_prediv", "XBAR0 · PREDIV"), lock:"XBAR0"};
    n.XBAR_FINDIV = numDiv("XBAR_PREDIV", "xbar_findiv", "XBAR0 · FINDIV", 1, 64);
    n.XBAR0 = out("XBAR_FINDIV", "XBAR0");
    n.LSMCU = div("XBAR0", [1, 2], "lsmcu_div", "LSMCU clock");
    for (let i = 1; i <= 5; i++) {
      n[`APB${i}`] = div("LSMCU", [1, 2, 4, 8, 16], `apb${i}_div`, `APB${i}`);
      d[`apb${i}_div`] = 1;
    }
    n.CA35 = out("PLL1", "CA35");
    n.SYSCLK = out("PLL1", "SYSCLK", max || 1200);
    Object.assign(d, { target_sysclk_mhz: 1200, hse_mhz: 40, xbar_source: "PLL4",
      xbar_findiv: mp21 ? 4 : 3, xbar_prediv: 1, lsmcu_div: 2 });
    g.system = "SYSCLK";
    return g;
  }
}

export function stm32(info, examples, hal, part = "") {
  const {family,tree}=info;
  const max=info.mhz || frequencyLimit(tree,family,part);
  if (family.startsWith("STM32MP") || family==="STM32N6") return application(info,examples,max);
  if (!max) return;
  if (/^STM32F[013]$/.test(family)) return classic(info,max);
  if (/^STM32(F[247]|H[57]|G[04]|L4\+?|L5|U[05]|WB|WBA|WL)$/.test(family)) return vco(info,max,hal);
  const g=base("ST "+tree+" · RCC",max,"compact");
  const n=g.nodes,d=g.defaults;
  if (family==="STM32L0" || family==="STM32L1") {
    g.layout="lowpower";
    high(g,16,8,[1,24]); low(g,37);
    n.MSI=osc(2.097152,"MSI");
    n.PLL_MUX=mux(["HSE","HSI"],"pll_source","PLL source","HSI");
    n.PLL_N={...mul("PLL_MUX",[3,4,6,8,12,16,24,32,48],"plln","PLLMUL"),ranges:bounds(48,96)};
    n.PLL=div("PLL_N",[2,3,4],"pllp","PLLDIV",32);
    Object.assign(d,{plln:6,pllp:3});
    system(g,max,["HSE","PLL","HSI","MSI"]);
    buses(g,max);
    if(info.usb && family==="STM32L0") usb(g,"HSI48");
    if(info.usb && family==="STM32L1") usb(g,"PLL_N",[2],2);
  } else if (family==="STM32C0") {
    high(g,48,8,[4,48]); low(g);
    n.HSI_DIV=div("HSI",[1,2,4,8,16,32,64,128],"hsi_div","HSIDIV");
    Object.assign(d,{hsi_div:1,sysclk_source:"HSI_DIV"});
    system(g,max,["HSE","HSI_DIV","LSI","LSE"]);
    n.SYS_MUX.fallback="HSI_DIV";
    buses(g,max,max,0);
    if(info.usb)usb(g,"HSIUSB48");
  } else if(family==="STM32U3") {
    g.layout="u3";
    high(g,16,16,[4,50]); low(g);
    n.MSI0=osc(96,"MSIRC0"); n.MSI1=osc(24,"MSIRC1");
    n.MSI_MUX=mux(["MSI0","MSI1"],"msi_source","MSI source");
    n.MSI=div("MSI_MUX",[1,2,4,8],"msi_div","MSIS");
    Object.assign(d,{msi_div:1,msi_source:"MSI0",sysclk_source:"MSI"});
    system(g,max,["HSE","MSI","HSI"]); buses(g,max);
    if(info.usb)usb(g,"HSI48");
  } else if(["STM32WB0","STM32WL3","STM32WL4"].includes(family)) {
    const wb=family==="STM32WB0", limit=max||64;
    g.layout="auto";
    high(g,64,wb?32:48,wb?[32,32]:[48,48]);
    const hseDivs=wb?[1,2,4,8,16,32]:[1,2,3,6,12,24,48];
    const sysDivs=[1,2,4,8,16,32,64];
    n.HSE_DIV=div("HSE",hseDivs,"hse_div","HSE prescaler");
    n.HSI_DIV=div("HSI",sysDivs,"hsi_div","HSI prescaler");
    n.PLL=mul("HSE",[wb?2:4/3],null,"RC64MPLL");
    n.PLL_DIV=div("PLL",sysDivs,"pll_div","RC64MPLL prescaler");
    n.SYS_MUX={...mux(["HSE_DIV","HSI_DIV","PLL_DIV"],"sysclk_source","System Clock Mux","HSI"),keys:["HSE","HSI","PLL"]};
    n.SYSCLK=out("SYS_MUX","SYSCLK",limit);
    n.AHB=out("SYSCLK","AHB");
    n.CORE=out("SYSCLK","CPU · DMA");
    n.APB1=out("SYSCLK","APB1");
    Object.assign(d,{sysclk_source:"HSI",hse_div:1,hsi_div:1,pll_div:1});
  } else return;
  return g;
}

function enumNumbers(names, prefix) {
  return (names??[]).filter(s=>s.startsWith(prefix)).map(s=>Number(s.slice(prefix.length).replace("_","."))).filter(Number.isFinite);
}

function e8051Outputs(g, max) {
  const n=g.nodes;
  n.HCLK=out("SYS_DIV","HCLK · Fsys",max);
  n.CORE=out("HCLK","CPU");
  n.BUS=out("HCLK","SFR / 总线");
  n.PERIPH=out("HCLK","外设时钟");
  g.system="HCLK";
}

export function wch(info, registers, sdk) {
  const {tree,family}=info, fields=registers[tree] ?? {};
  const part=(info.part||"").toUpperCase();
  const ref="ch32-data · RCC "+tree+" / WCH ";
  if (["v003","v00x","ch641","x0"].includes(tree)) {
    const direct=tree==="x0", ext=/^CH32V/.test(family) || /^CH32M006/.test(part);
    const source=tree==="v003"?"ch32v003":tree==="v00x"?"ch32v002_004_005_006_007":
      tree==="ch641"?"ch641":family==="CH643"?"ch643":"ch32x035";
    const freq=Math.max(...sdk[source].rates);
    const g=base(ref+source,freq,"small"),n=g.nodes;
    high(g,direct?48:24,ext?24:0,[4,24]);
    if (!direct) {
      if (ext)n.PLL_MUX=mux(["HSE","HSI"],"pll_source","PLL source","HSI");
      n.PLL=mul(ext?"PLL_MUX":"HSI",[2],null,"PLL × 2");
      system(g,48,ext?["HSE","PLL","HSI"]:["PLL","HSI"]);
    }else{
      g.defaults.sysclk_source="HSI";
      n.SYSCLK=out("HSI","SYSCLK",48);
    }
    g.system="AHB";
    buses(g,48,0,0,{divisors:info.divs,st:false});
    n.APB1=out("AHB","外设输入");
    if (info.usb && direct) { n.PERIPH_USB=out("HSI","USB FS · RC"); g.usb="PERIPH_USB"; }
    return g;
  }
  if (["v1","l1","v3","v3_d8c","v205"].includes(tree)) {
    const old=tree==="v1", fast=tree==="v205";
    const id=old?"ch32v103":tree==="l1"?"ch32l103":family.startsWith("CH32F")?"ch32f20x":
      family.startsWith("CH32V3")?"ch32v307":"ch32v20x";
    const max=fast?192:family==="CH32M103"?72:Math.max(...sdk[id].rates);
    const g=base(ref+family,max,"compact"),n=g.nodes;
    high(g,8,8,[4,16]);low(g,40);
    n.HSI_DIV=div("HSI",[1,2],"hsi_div","HSI pre");
    n.HSE_DIV=div("HSE",[1,2],"pllm","HSE pre");
    n.PLL_MUX={...mux(["HSE_DIV","HSI_DIV"],"pll_source","PLL source","HSI"),keys:["HSE","HSI"]};
    const values=enumNumbers(fields.PLL_MUL,"MUL").filter(Number.isInteger);
    n.PLL=mul("PLL_MUX",values,"plln","PLLMUL",max);
    Object.assign(g.defaults,{plln:max/8,hsi_div:1});
    system(g,max);
    buses(g,max,max,max,{divisors:info.divs,st:false});
    const usbDiv=enumNumbers(fields.USBPRE,"DIV");
    if (info.usb && usbDiv.includes(max/48))usb(g,"PLL",usbDiv,max/48);
    return g;
  }
  if(tree==="m030"){
    const g=base(ref+family,72,"small");
    high(g,8,8,[8,8]);
    g.nodes.PLL_MUX=mux(["HSE","HSI"],"pll_source","PLL source","HSI");
    g.nodes.PLL=mul("PLL_MUX",[18],null,"PLL × 18");
    system(g,144);g.system="AHB";
    buses(g,72,0,0,{divisors:sdk.ch32m030.rates.map(v=>144/v).sort((a,b)=>a-b),st:false});
    g.defaults.ahb_div=2;
    return g;
  }
  if (tree==="v4x7") {
    const g=base(ref+family,200,"auto"), n=g.nodes, d=g.defaults;
    high(g,20,25,[4,25]);
    Object.assign(d,{hse_enabled:false,hse_mhz:25,sysclk_source:"PLL",pll_source:"HSI",
      syspll_div:1,syspll_mul:20,ahb_div:2,apb1_div:1,apb2_div:1});
    n.USBHS480=osc(480,"USBHS PLL · 480 MHz");
    n.ETH500=osc(500,"ETH PLL · 500 MHz");
    n.USBSS320=osc(320,"USBSS PLL · 320 MHz");
    n.ETH333=osc(333,"ETH PLL · 333 MHz");
    n.PLL_MUX=mux(["HSI","HSE"],"pll_source","PLL source","HSI");
    n.PLL=mul("PLL_MUX",[8,9,10,11,12,12.5,13,13.5,14,14.5,15,15.5,16,16.5,17,17.5,18,18.5,19,19.5,20,21,22,24,26,28,30,32,34,36,38,40],"syspll_mul","SYSPLL",500);
    n.SYSPLL_SEL=mux(["PLL","USBHS480","ETH500","USBSS320","ETH333"],"sysclk_source","SYSCLK selection","PLL");
    // CFGR2.SYSPLLDIV is a three-bit, zero-based divider after SYSPLLSRC.
    n.PLL_DIV=div("SYSPLL_SEL",range(1,8),"syspll_div","SYSPLLDIV");
    n.SYSCLK=out("PLL_DIV","SYSCLK",500);
    n.AHB=div("SYSCLK",ahb,"ahb_div","HCLK · CPU",200);
    n.APB1=div("AHB",apb,"apb1_div","APB1");
    n.APB2=div("AHB",apb,"apb2_div","APB2");
    g.system="AHB";
    return g;
  }
  if (tree==="h4") {
    const g=base(ref+family,400,"auto"), n=g.nodes, d=g.defaults;
    const usbDivs=[1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6,6.5,7.5,8,9.5,10];
    high(g,25,25,[4,25]);
    Object.assign(d,{hse_enabled:false,hse_mhz:25,pll_source:"HSI",pll_src_div:1,
      syspll_mul:16,serdes_mul:25,syspll_sel:"PLL",sysclk_source:"PLL",fpre:1,
      ahb_div:4,apb1_div:1,apb2_div:1,usbfs_source:"USBHS480",usb_div:10});
    n.USBHS480=osc(480,"USBHS PLL · 480 MHz");
    n.ETH500=osc(500,"ETH PLL · 500 MHz");
    n.USBSS125=osc(125,"USBSS PLL · 125 MHz");
    n.SERDES_MUL=mul("HSE",[25,28,30,32,35,38,40,45,50,56,60,64,70,76,80,90],"serdes_mul","SERDES PLL · MUL");
    n.SERDES=div("SERDES_MUL",[2],null,"SERDES PLL ÷ 2");
    n.PLL_MUX=mux(["HSI","HSE","USBHS480","ETH500","USBSS125","SERDES"],"pll_source","PLL source","HSI");
    n.PLL_SRC_DIV=numDiv("PLL_MUX","pll_src_div","PLL source divider",1,64,{fit:true});
    n.PLL=mul("PLL_SRC_DIV",[4,6,7,8,8.5,9,9.5,10,10.5,11,11.5,12,12.5,13,14,15,16,17,18,19,20,22,24,26,28,30,32,34,36,38,40,59],"syspll_mul","PLL");
    n.SYSPLL_SEL=mux(["PLL","USBHS480","ETH500","SERDES","USBSS125"],"syspll_sel","SYSPLL output","PLL");
    n.SYS_MUX={...mux(["HSI","HSE","SYSPLL_SEL"],"sysclk_source","System Clock Mux","HSI"),keys:["HSI","HSE","PLL"]};
    n.SYSCLK=out("SYS_MUX","SYSCLK",400);
    n.V5F=div("SYSCLK",[1,2,4],"fpre","V5F core",400);
    n.HCLK=div("SYSCLK",ahb,"ahb_div","HCLK · V3F",160);
    n.CORE=out("HCLK","V3F core",160);
    n.APB1=div("HCLK",apb,"apb1_div","APB1");
    n.APB2=div("HCLK",apb,"apb2_div","APB2");
    n.USB_FS_MUX=mux(["PLL","USBHS480"],"usbfs_source","USBFS source","USBHS480");
    n.PERIPH_USB=div("USB_FS_MUX",usbDivs,"usb_div","USB FS");
    g.usb="PERIPH_USB";
    g.system="V5F";
    return g;
  }
  if (tree==="x315") {
    const g=base(ref+family,480,"auto"), n=g.nodes, d=g.defaults;
    high(g,20,20,[4,20]);
    Object.assign(d,{hse_enabled:false,hse_mhz:20,sysclk_source:"PLL",plldiv_source:"USBHS_PLL",
      plldiv:2,pllhs_source:"480",ahb_div:1,fpre:2,apb2_div:1});
    n.USBHS_PLL=osc(480,"USBHS PLL");
    n.USBSS_PLL=osc(625,"USBSS PLL");
    n.PLL125=osc(125,"PLL · 125 MHz");
    n.PLL357=osc(357,"PLL · 357 MHz");
    n.PLLDIV_SRC=mux(["USBHS_PLL","USBSS_PLL"],"plldiv_source","PLLDIV source","USBHS_PLL");
    n.PLLDIV=div("PLLDIV_SRC",range(2,16),"plldiv","PLLDIV");
    n.PLLHS_MUX={...mux(["PLL125","PLL357","USBSS_PLL","USBHS_PLL","PLLDIV"],"pllhs_source","PLLHS source","480"),keys:["125","357","625","480","PLLDIV"]};
    n.SYS_MUX={...mux(["HSI","HSE","PLLHS_MUX"],"sysclk_source","System Clock Mux","HSI"),keys:["HSI","HSE","PLL"]};
    n.SYSCLK=out("SYS_MUX","SYSCLK",625);
    n.CORE=div("SYSCLK",ahb,"ahb_div","CORE",480);
    n.HCLK=div("CORE",[1,2],"fpre","HCLK",240);
    n.APB1=out("HCLK","APB1");
    n.APB2=div("HCLK",apb,"apb2_div","APB2");
    g.system="CORE";
    return g;
  }
  if (tree==="CH564") {
    const g=base("CH564DS0 Fig 1-3",120,"auto"), n=g.nodes;
    high(g,20,0);
    n.PLL_N=mul("HSI",[24],null,"USB PLL");
    n.PLL=div("PLL_N",[4,5,6,8,16],"pllp","PLL DIV",120);
    n.SYSCLK=out("PLL","SYSCLK",120);
    n.CORE=out("SYSCLK","CPU");
    g.defaults.pllp=4;
    return g;
  }
  if (tree==="CH569") {
    const g=base("WCH CH56x_clk.c",120,"auto"), n=g.nodes, d=g.defaults;
    n.OSC_2M=osc(2,"OSC · 2 MHz");
    n.HSE={...osc(30,"HSE · 30 MHz"),field:"hse_enabled",tune:"hse_mhz",pins:"OSC_HSE",solve:true,ranges:bounds(4,40)};
    n.USB_PHY_PLL=osc(480,"USB PHY PLL");
    n.PLL_DIV=numDiv("USB_PHY_PLL","pllp","PLL DIV",1,16,{fit:true,lock:"PLLP"});
    n.OSC_DIV=numDiv("HSE","osc_div","OSC DIV",1,15,{fit:true});
    n.PLL_SOURCE=mux(["HSE","PLL_DIV"],"pll_source","PLL source","PLL_DIV");
    n.OSC_SOURCE=mux(["OSC_2M","OSC_DIV"],"osc_source","OSC source","OSC_2M");
    n.SYS_MUX={...mux(["OSC_SOURCE","PLL_SOURCE"],"sysclk_source","System Clock Mux","PLL"),keys:["OSC","PLL"]};
    n.SYSCLK=out("SYS_MUX","SYSCLK",120);
    n.CORE=out("SYSCLK","CPU");
    Object.assign(d,{hse_enabled:false,hse_mhz:30,pll_source:"PLL_DIV",osc_source:"OSC_2M",
      sysclk_source:"PLL",pllp:4,osc_div:1});
    return g;
  }
  if (tree==="CH572") {
    const g=base("CH572DS1 §6.3 · CH572/CH570",100,"auto"), n=g.nodes, d=g.defaults;
    n.HSE=osc(32,"HSE · 固定 32 MHz 晶振");
    n.LSI=osc(0.032,"LSI RC · 32 kHz (24~42 kHz)");
    n.PLL=mul("HSE",[18.75],null,"PLL × 18.75 · 600 MHz",600);
    n.SYS_MUX=mux(["HSE","PLL","LSI"],"sysclk_source","系统时钟源","HSE");
    n.SYS_DIV=div("SYS_MUX",range(2,32),"pllp","HCLK 分频",100);
    n.SYS_DIV.bypass="LSI";
    n.SYS_DIV.ranges=[...bounds(1,16),...bounds(18.75,100)];
    n.HCLK=out("SYS_DIV","HCLK · Fsys",100);
    n.CORE=out("HCLK","CPU · DMA");
    n.BUS=out("HCLK","总线 / RAM");
    n.PERIPH=out("HCLK","外设");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    n.RTC=out("LSI","RTC · LSI"); n.RTC.unit=1000;
    if(info.usb){
      n.USB_DIV=div("PLL",[25],null,"USB 中间时钟 · PLL / 25",24);
      n.PERIPH_USB=mul("USB_DIV",[2],null,"USB FS · 48 MHz",48);
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    Object.assign(d,{hse_enabled:true,hse_mhz:32,pllp:6,sysclk_source:"PLL",target_sysclk_mhz:100});
    g.system="HCLK";
    return g;
  }
  if (tree==="CH584") {
    const g=base("CH585DS1 §6.3 · CH584/CH585",78,"auto"), n=g.nodes, d=g.defaults;
    wchLow(g);
    n.HSE=osc(32,"HSE · X32MI/X32MO · 32 MHz");
    n.HSI=osc(16,"HSI · 16 MHz");
    n.HSE_HALF=div("HSE",[2],null,"HSE / 2");
    n.OSC32M_MUX={...mux(["HSE_HALF","HSI"],"osc32m_sel","CK32M / CK16M 与 PLL 参考源","HSI"),keys:["HSE","HSI"]};
    n.PLL=mul("OSC32M_MUX",[39],null,"PLL × 39 · 624 MHz",624);
    n.PLL_DIV2=div("PLL",[2],null,"PLL / 2 · 312 MHz",312);
    n.DIV_SRC={...mux(["HSE","HSI","PLL_DIV2"],"sys_div_source","分频输入选择","PLL"),keys:["HSE","HSI","PLL"]};
    n.SYS_DIV=div("DIV_SRC",range(2,32),"pllp","HCLK 分频",78);
    n.SYS_MUX={...mux(["CK32K","HSE","HSI","SYS_DIV"],"sysclk_source","系统时钟源","PLL"),keys:["CK32K","HSE","HSI","PLL"]};
    n.HCLK=out("SYS_MUX","HCLK · Fsys",78);
    n.CORE=out("HCLK","CPU · DMA");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    if(info.usb){
      n.PERIPH_USB=div("PLL",[13],null,"USB FS · PLL / 13",48);
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    if(part.startsWith("CH585")){
      n.USBPLL=osc(480,"USB HS PLL · 480 MHz");
      n.PERIPH_USBHS=out("USBPLL","USB HS · 480 MHz",480);
    }
    Object.assign(d,{hse_enabled:true,hse_mhz:32,lse_enabled:false,rtc_source:"LSI",osc32m_sel:"HSE",
      sys_div_source:"PLL",pllp:4,sysclk_source:"PLL",target_sysclk_mhz:78});
    g.system="HCLK";
    return g;
  }
  if (tree==="CH587") {
    const g=base("CH587DS1 §6.3 · CH586/CH587",124.8,"auto"), n=g.nodes, d=g.defaults;
    wchLow(g);
    n.HSE=osc(32,"HSE · X32MI/X32MO · 32 MHz");
    n.HSI=osc(16,"HSI · 16 MHz");
    n.HSE_HALF=div("HSE",[2],null,"HSE / 2");
    n.OSC32M_MUX={...mux(["HSE_HALF","HSI"],"osc32m_sel","CK32M / CK16M 与 PLL 参考源","HSI"),keys:["HSE","HSI"]};
    n.PLL=mul("OSC32M_MUX",[30,39],"plln","PLL × 30 / 39 · 480 / 624 MHz",624);
    n.DIV_SRC={...mux(["HSE","HSI","PLL"],"sys_div_source","分频输入选择","PLL"),keys:["HSE","HSI","PLL"]};
    n.SYS_DIV=div("DIV_SRC",range(2,32),"pllp","HCLK 分频",124.8);
    n.SYS_MUX={...mux(["CK32K","HSE","HSI","SYS_DIV"],"sysclk_source","系统时钟源","PLL"),keys:["CK32K","HSE","HSI","PLL"]};
    n.HCLK=out("SYS_MUX","HCLK · Fsys",124.8);
    n.CORE=out("HCLK","CPU · DMA");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    if(info.usb){
      n.PERIPH_USB=div("PLL",[10,13],"usb_div","USB FS · PLL / 10 或 / 13",48);
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    if(part.startsWith("CH587")){
      n.USBPLL=osc(480,"USB HS PLL · 480 MHz");
      n.PERIPH_USBHS=out("USBPLL","USB HS · 480 MHz",480);
      if(part==="CH587W") n.PERIPH_PD=out("HCLK","USB PD · HCLK 域门控");
    }
    Object.assign(d,{hse_enabled:true,hse_mhz:32,lse_enabled:false,rtc_source:"LSI",osc32m_sel:"HSE",
      sys_div_source:"PLL",plln:39,pllp:5,usb_div:13,sysclk_source:"PLL",target_sysclk_mhz:124.8});
    g.system="HCLK";
    return g;
  }
  if (tree==="CH595") {
    const g=base("CH595DS1 / CH596DS1 §6.3",80,"auto"), n=g.nodes, d=g.defaults;
    wchLow(g);
    n.HSE=osc(32,"HSE · X32MI/X32MO · 32 MHz");
    n.HSI=osc(16,"HSI · 16 MHz");
    n.HSE_HALF=div("HSE",[2],null,"HSE / 2");
    n.OSC32M_MUX={...mux(["HSE_HALF","HSI"],"osc32m_sel","CK32M / CK16M 与 PLL 参考源","HSI"),keys:["HSE","HSI"]};
    n.PLL=mul("OSC32M_MUX",[30],null,"PLL × 30 · 480 MHz",480);
    n.DIV_SRC={...mux(["HSE","HSI","PLL"],"sys_div_source","分频输入选择","PLL"),keys:["HSE","HSI","PLL"]};
    n.SYS_DIV=div("DIV_SRC",range(2,32),"pllp","HCLK 分频",80);
    n.SYS_MUX={...mux(["CK32K","HSE","HSI","SYS_DIV"],"sysclk_source","系统时钟源","PLL"),keys:["CK32K","HSE","HSI","PLL"]};
    n.HCLK=out("SYS_MUX","HCLK · Fsys",80);
    n.CORE=out("HCLK","CPU · DMA");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    if(info.usb){
      n.PERIPH_USB=div("PLL",[10],null,"USB FS · PLL / 10",48);
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    Object.assign(d,{hse_enabled:true,hse_mhz:32,lse_enabled:false,rtc_source:"LSI",osc32m_sel:"HSE",
      sys_div_source:"PLL",pllp:6,sysclk_source:"PLL",target_sysclk_mhz:80});
    g.system="HCLK";
    return g;
  }
  if (tree==="CH577") {
    const g=base("CH578DS1 §6.3 · CH577",32,"auto"), n=g.nodes, d=g.defaults;
    wchLow(g);
    n.HSI=osc(32,"HSI · 32 MHz");
    n.HSE=osc(32,"HSE · 32 MHz 晶振");
    n.REF_MUX=mux(["HSI","HSE"],"osc32m_xt","CK32M 源选择","HSI");
    n.SYS_DIV=div("REF_MUX",range(2,32),"pllp","HCLK 分频",32);
    n.SYS_MUX=mux(["CK32K","REF_MUX","SYS_DIV"],"sysclk_source","系统时钟源","REF_MUX");
    n.HCLK=out("SYS_MUX","HCLK · Fsys",32);
    n.CORE=out("HCLK","CPU · DMA");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    Object.assign(d,{hse_enabled:true,hse_mhz:32,lse_enabled:false,rtc_source:"LSI",osc32m_xt:"HSI",
      pllp:5,sysclk_source:"REF_MUX",target_sysclk_mhz:32});
    g.system="HCLK";
    return g;
  }
  if (tree==="CH579") {
    const g=base("CH578DS1 / CH579DS1 §6.3 · CH578/CH579",40,"auto"), n=g.nodes, d=g.defaults;
    wchLow(g);
    n.HSI=osc(32,"HSI · 32 MHz");
    n.HSE=osc(32,"HSE · 32 MHz 晶振");
    n.REF_MUX=mux(["HSI","HSE"],"osc32m_xt","CK32M 源选择","HSI");
    n.PLL=mul("REF_MUX",[15],null,"PLL × 15 · 480 MHz",480);
    n.DIV_SRC={...mux(["REF_MUX","PLL"],"sys_div_source","分频输入选择","PLL"),keys:["REF_MUX","PLL"]};
    n.SYS_DIV=div("DIV_SRC",range(2,32),"pllp","HCLK 分频",40);
    n.SYS_MUX={...mux(["CK32K","REF_MUX","SYS_DIV"],"sysclk_source","系统时钟源","PLL"),keys:["CK32K","REF_MUX","PLL"]};
    n.HCLK=out("SYS_MUX","HCLK · Fsys",40);
    n.CORE=out("HCLK","CPU · DMA");
    n.IWDG=out("LSI","IWDG · LSI"); n.IWDG.unit=1000;
    if(info.usb){
      n.PERIPH_USB=div("PLL",[10],null,"USB FS · PLL / 10",48);
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    if(info.eth) n.PERIPH_ETH=div("PLL",[8],null,"Ethernet · PLL / 8 · 60 MHz",60);
    Object.assign(d,{hse_enabled:true,hse_mhz:32,lse_enabled:false,rtc_source:"LSI",osc32m_xt:"HSI",
      sys_div_source:"PLL",pllp:12,sysclk_source:"PLL",target_sysclk_mhz:40});
    g.system="HCLK";
    return g;
  }
  if (tree==="e8051-a") {
    const g=base("CH543DS1 §6.1 · CH541/CH543",24,"auto"), n=g.nodes, d=g.defaults;
    n.OSC=osc(48,"Fosc · 内部 48 MHz");
    n.SYS_DIV=div("OSC",[128,16,4,3,2],"pllp","Fsys 分频",24);
    e8051Outputs(g,24);
    if(info.usb){ n.PERIPH_USB=out("OSC","USB FS · Fosc 48 MHz",48); g.usb="PERIPH_USB"; }
    Object.assign(d,{pllp:2,target_sysclk_mhz:24});
    return g;
  }
  if (tree==="e8051-b") {
    const g=base("CH547DS1 / CH552DS1 §6.1 · E8051",32,"auto"), n=g.nodes, d=g.defaults;
    n.HSI24=osc(24,"HSI · 24 MHz RC");
    n.HSE={...osc(24,"HSE · 外部晶振 6~24 MHz"),field:"hse_enabled",tune:"hse_mhz",pins:"OSC_HSE",solve:true,ranges:bounds(6,24)};
    n.OSC_MUX=mux(["HSI24","HSE"],"osc_source","Fosc 选择","HSI24");
    n.PLL=mul("OSC_MUX",[4],null,"PLL × 4 · 96 MHz",96);
    n.SYS_DIV=div("PLL",[512,128,32,8,6,4,3],"pllp","Fsys 分频",32);
    e8051Outputs(g,32);
    if(info.usb){ n.PERIPH_USB=div("PLL",[2],null,"USB FS · Fpll / 2",48); g.usb="PERIPH_USB"; g.usb_source="PLL"; }
    Object.assign(d,{hse_enabled:false,hse_mhz:24,osc_source:"HSI24",pllp:3,target_sysclk_mhz:32});
    return g;
  }
  if (tree==="e8051-c") {
    const g=base("CH552DS1 §6.1 · CH551/CH552/CH554",24,"auto"), n=g.nodes, d=g.defaults;
    n.HSI24=osc(24,"HSI · 24 MHz RC");
    n.HSE={...osc(24,"HSE · 外部晶振 6~25 MHz"),field:"hse_enabled",tune:"hse_mhz",pins:"OSC_HSE",solve:true,ranges:bounds(6,25)};
    n.OSC_MUX=mux(["HSI24","HSE"],"osc_source","Fosc 选择","HSI24");
    n.PLL=mul("OSC_MUX",[4],null,"PLL × 4 · 96 MHz",96);
    n.SYS_DIV=div("PLL",[512,128,32,16,8,6,4],"pllp","Fsys 分频",24);
    e8051Outputs(g,24);
    if(info.usb){ n.PERIPH_USB=div("PLL",[2],null,"USB FS · Fpll / 2",48); g.usb="PERIPH_USB"; g.usb_source="PLL"; }
    Object.assign(d,{hse_enabled:false,hse_mhz:24,osc_source:"HSI24",pllp:4,target_sysclk_mhz:24});
    return g;
  }
  if (tree==="e8051-d") {
    const g=base("CH558DS1 / CH559DS1 §6.1",56,"auto"), n=g.nodes, d=g.defaults;
    n.HSI12=osc(12,"HSI · 12 MHz RC");
    n.HSE={...osc(12,"HSE · 外部晶振 4~20 MHz"),field:"hse_enabled",tune:"hse_mhz",pins:"OSC_HSE",solve:true,ranges:bounds(4,20)};
    n.OSC_MUX=mux(["HSI12","HSE"],"osc_source","Fosc 选择","HSI12");
    n.PLL=numMul("OSC_MUX","plln","PLL 倍频",1,31,{fit:true,lock:"PLLN",max:350});
    n.PLL.ranges=bounds(24,350);
    n.SYS_DIV=numDiv("PLL","pllp","Fsys 分频",1,32,{fit:true,lock:"PLLP",max:56});
    if(info.usb){
      n.PERIPH_USB=numDiv("PLL","usb_div","USB · Fpll / Kusb",1,8,{fit:true,lock:"USB4XDIV",max:48});
      g.usb="PERIPH_USB"; g.usb_source="PLL";
    }
    e8051Outputs(g,56);
    Object.assign(d,{hse_enabled:false,hse_mhz:12,osc_source:"HSI12",plln:28,pllp:6,usb_div:7,target_sysclk_mhz:56});
    return g;
  }
  if (tree==="mini-6m") {
    const g=base("WCH 极简汇编系列 · 内置 6 MHz RC",6,"auto","partial"), n=g.nodes, d=g.defaults;
    n.OSC=osc(6,"内部 RC · 6 MHz");
    n.HCLK=out("OSC","SCLK",6);
    n.CORE=out("HCLK","CPU");
    d.target_sysclk_mhz=6;
    g.system="HCLK";
    return g;
  }
  if (tree==="mini-12m") {
    const g=base("WCH CH531 简介/框图 · 12/6 MHz 档",12,"auto","partial"), n=g.nodes, d=g.defaults;
    n.OSC=osc(12,"内部振荡器 / PLL · 6/12 MHz 档");
    n.HCLK=out("OSC","SCLK",12);
    n.CORE=out("HCLK","CPU");
    d.target_sysclk_mhz=12;
    g.system="HCLK";
    return g;
  }
  if (tree==="mini-12m-xtal") {
    const g=base("WCH CH532 简介/框图 · 内置/外部 XI-XO",12,"auto","partial"), n=g.nodes, d=g.defaults;
    n.OSC=osc(12,"内置时钟 / 外部 XI-XO（频率范围未公开）");
    n.HCLK=out("OSC","SCLK",12);
    n.CORE=out("HCLK","CPU");
    d.target_sysclk_mhz=12;
    g.system="HCLK";
    return g;
  }
}

export { MHz, range, ahb, apb, even, bounds, osc, out, mux, factor, div, mul, numFactor, numDiv, numMul, add, base, high, low, system, buses, usb };
