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

// MP and N6 have multiple independent domains. Only expose the documented
// reference path, not a speculative AHB derived from the application core.
function application(info,examples) {
  const mp1=info.family==="STM32MP1", n6=info.family==="STM32N6";
  const sample=examples.find(e=>e.mcu.startsWith(n6?"STM32N6":mp1?info.tree==="STM32MP13"?"STM32MP13":"STM32MP15":info.tree==="STM32MP21"?"STM32MP21":"STM32MP25")
    && (n6?e.cpu===600e6 && e.ic1===2:mp1?e.cpu===650e6:e.feedback===30));
  if(!sample) return;
  const rate=(n6||mp1?sample.cpu:sample.pll1)/MHz;
  const g=base("ST · "+sample.file,rate,"path","reference");
  const n=g.nodes;
  const source=n6?"HSI":"HSE";
  n[source]=osc((n6?sample.hsi:sample.hse)/MHz,source);
  const m=n6?4:mp1?sample.pre:1;
  const factor=n6?sample.feedback:mp1?sample.mul+sample.frac/8192:sample.feedback;
  n.PLL_M=div(source,[m],null,"PLL1 ÷ "+m);
  n.PLL_N=mul("PLL_M",[factor],null,"PLL1 × "+factor);
  n.SYSCLK=div("PLL_N",[sample.ic1??1],null,n6?"IC1 · CPU":mp1?"MPU":"PLL1 · FOUT");
  if(n6) {
    g.scope="partial";
    g.defaults.ic1_div=sample.ic1;
    const other=examples.find(e=>e.mcu.startsWith("STM32N6") && e.cpu===800e6 && e.pll1===1600e6 && e.ic1===2);
    if(other) {
      // Couple the two observed input and feedback settings through the VCO constraint.
      g.defaults.pllm=m;
      g.defaults.plln=factor;
      n.PLL_M=div(source,[1,m],"pllm","PLL1 · M");
      n.PLL_N={...mul("PLL_M",[other.pll1/other.hsi,factor],"plln","PLL1 · N"),
        ranges:[sample.pll1,other.pll1].map(v=>[v,v])};
    }
    n.SYSCLK=div("PLL_N",[2,3,4,6,8],"ic1_div","IC1 · CPU",800);
  }
  return g;
}

export function stm32(info,examples,hal) {
  const {family,tree}=info;
  const max=info.mhz || frequencyLimit(tree,family);
  if (family.startsWith("STM32MP") || family==="STM32N6") return application(info,examples);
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
    // RC64MPLL and direct HSI path, common to BLE/sub-GHz variants.
    const wb=family==="STM32WB0";
    high(g,64,wb?32:48,wb?[32,32]:[48,48]);
    n.PLL=mul("HSE",[wb?2:4/3],null,"RC64MPLL");
    d.sysclk_source="HSI";
    system(g,64,["HSE","PLL","HSI"]);
    buses(g,64,0,0,{divisors:[1,2,4,8,16],st:false});
    n.APB1=out("AHB","APB1");
    g.scope="partial";
  } else return;
  return g;
}

function enumNumbers(names, prefix) {
  return (names??[]).filter(s=>s.startsWith(prefix)).map(s=>Number(s.slice(prefix.length).replace("_","."))).filter(Number.isFinite);
}

export function wch(info, registers, sdk) {
  const {tree,family}=info, fields=registers[tree] ?? {};
  const ref="ch32-data · RCC "+tree+" / WCH ";
  if (["v003","v00x","ch641","x0"].includes(tree)) {
    const direct=tree==="x0", ext=/^CH32V/.test(family);
    const source=tree==="v003"?"ch32v003":tree==="v00x"?"ch32v002_004_005_006_007":
      tree==="ch641"?"ch641":family==="CH643"?"ch643":"ch32x035";
    const freq=Math.max(...sdk[source].rates);
    const g=base(ref+source,freq,"small"),n=g.nodes;
    if (direct) g.scope="partial";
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
    const g=base(ref+family,max,"compact",family==="CH32V103"?"partial":"main"),n=g.nodes;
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
  if (["h4","v4x7","x315"].includes(tree)) {
    const highCore=tree==="h4", x=tree==="x315";
    const max=x?480:400;
    const g=base(ref+family,tree==="v4x7"?200:max,"small","partial"),n=g.nodes;
    high(g,highCore?25:20,0);
    if (x) {
      n.PLL_N=mul("HSI",[24],null,"USBHS PLL");
      n.PLL=div("PLL_N",[1,2],"pllp","SYSPLL");
    }else{
      // Only the SDK's non-overclocked integer paths are enabled.
      n.PLL=mul("HSI",highCore?[16]:[6,12,20],highCore?null:"plln","SYSPLL",max);
      if(!highCore)g.defaults.plln=20;
    }
    n.SYSCLK=out("PLL","SYSCLK",max);
    g.defaults.ahb_div=highCore?4:2;
    n.AHB=div("SYSCLK",highCore?[4]:x?[1,2]:[2],"ahb_div",highCore?"HCLK · V3F":"HCLK",highCore?100:x?240:200);
    if (tree==="v4x7") {g.system="AHB";n.AHB.label="HCLK · CPU";n.SYSCLK.label="SYSCLK · SDK";}
    else n.CORE=out("SYSCLK",highCore?"V5F":"CPU");
    return g;
  }
  if (tree==="CH564" || tree==="CH569"){
    const g=base(tree==="CH564"?"CH564DS0 Fig 1-3":"WCH CH56x_clk.c",120,"small","partial");
    const n=g.nodes;
    if(tree==="CH564"){
      high(g,20,0); n.PLL_N=mul("HSI",[24],null,"USB PLL");
    } else n.PLL_N=osc(480,"USB PHY PLL");
    const options=sdk.ch569.rates.filter(f=>f>=30).map(f=>480/f).sort((a,b)=>a-b);
    g.defaults.pllp=4;
    n.PLL=div("PLL_N",options,"pllp","PLL DIV",120);
    n.SYSCLK=out("PLL","SYSCLK",120);
    n.CORE=out("SYSCLK","CPU");
    return g;
  }
}
