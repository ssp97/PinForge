// Reproducible extraction only. Clock topology is reviewed in clock-profiles.mjs.
import fs from "node:fs";
import path from "node:path";
import { parseAttrMap, expandRefName, parseSimpleYaml, STM32_CANONICAL_ID_MAP } from "./catalog-input.mjs";
import { wchExtraClockDevices } from "./wch-extra-data.mjs";

const files = (dir, ext) => fs.readdirSync(dir).filter(f => f.endsWith(ext) && !f.startsWith("_")).sort();
const read = file => fs.readFileSync(file, "utf8");
const unique = values => [...new Set(values)].sort((a,b) => a-b);

export function stInputs(root) {
  const devices = new Map(), examples = [];
  const dir = path.join(root, "STM32_open_pin_data");
  for (const file of files(path.join(dir,"mcu"),".xml")) {
    const xml = read(path.join(dir,"mcu",file));
    const match = xml.match(/<Mcu\s+([^>]+)>/);
    if (!match) continue;
    const { RefName, ClockTree, Family } = parseAttrMap(match[1]);
    if (!ClockTree) throw Error("Missing ClockTree in " + file);
    const mhz = Number(xml.match(/<Frequency>([\d.]+)<\/Frequency>/)?.[1]) || null;
    const usb = /<IP [^>]*InstanceName="USB(?:_OTG_FS|_DRD_FS|_FS)?"/.test(xml);
    for (const raw of expandRefName(RefName)) {
      const part = STM32_CANONICAL_ID_MAP.get(raw)?.partNumber ?? raw;
      devices.set(part, { family:Family, tree:ClockTree, mhz, usb });
    }
  }
  for (const file of files(path.join(dir,"boards"),".ioc")) {
    const source = read(path.join(dir,"boards",file));
    const mcu = source.match(/^Mcu.Name=(\S+)/m)?.[1];
    const rcc = Object.fromEntries([...source.matchAll(/^RCC\.([\w.]+)=([^\r\n]+)/gm)]
      .filter(m=>m[1]!=="IPParameters").map(m=>[m[1].toLowerCase(),m[2].trim()]));
    if (!mcu || !Object.keys(rcc).length) continue;
    const hz = key => Number(rcc[key]) || undefined;
    examples.push({ file, mcu, sys:hz("sysclkfreq_value"), hsi:hz("hsi_value"), hse:hz("hse_value"),
      pll:(/^STM32H7/.test(mcu)?hz("divp1freq_value"): /^STM32(L4|L5|G|U|W)/.test(mcu)?hz("pllrclkfreq_value"):undefined) ?? hz("pllclkfreq_value"), hclk:hz("hclkfreq_value"), pclk1:hz("apb1freq_value"), pclk2:hz("apb2freq_value"),
      cpu: hz("cpuclockfreq_value") || hz("mpuclkfreq_value"), pll1:hz("foutpostdiv1freq_value") || hz("divp1freq_value"),
      feedback:hz("fbdiv1"), pre:hz("divm1"), mul:hz("divn1"), frac:hz("pll1fracv"), ic1:hz("ic1div"),
      source:rcc.sysclksource, m:hz("pllm"), n:hz("plln"), q:hz("pllq"),
      p:Number(rcc.pllp?.match(/(\d+)$/)?.[1]) || undefined });
  }
  return {devices, examples};
}

export function wchInputs(root) {
  const dir = path.join(root,"ch32-data","data");
  const devices = new Map(), registers = {};
  const cache = new Map();
  function yaml(file) {
    if (!cache.has(file)) cache.set(file, parseSimpleYaml(read(file)));
    return cache.get(file);
  }
  for (const file of files(path.join(dir,"registers"),".yaml").filter(f=>f.startsWith("rcc_"))) {
    const fields = yaml(path.join(dir,"registers",file));
    const enums = {};
    for (const [key,field] of Object.entries(fields)) {
      if (key.startsWith("enum/") && field?.variants?.length) enums[key.slice(5)] = field.variants.map(v=>v.name);
    }
    registers[file.slice(4,-5)] = enums;
  }
  for (const file of files(path.join(dir,"chips"),".yaml")) {
    const chip = yaml(path.join(dir,"chips",file));
    if (!chip?.name) continue;
    const families = chip.cores?.flatMap(c=>c.include_peripherals ?? []) ?? [];
    let version = chip.cores?.flatMap(c=>c.peripherals ?? []).find(p=>p.name==="RCC")?.registers?.version;
    for (const include of families) {
      if (version) break;
      if (typeof include !== "string" || !include.startsWith("../family/")) continue;
      const family = yaml(path.join(dir,"chips",include));
      version = family?.find?.(p=>p.name==="RCC")?.registers?.version;
      if (version) break;
    }
    const fields = registers[version] ?? {};
    const divs = unique((fields.HPRE ?? []).map(v=>Number(v.match(/^DIV(\d+)$/)?.[1])).filter(Boolean));
    for (const pkg of chip.packages ?? []) {
      devices.set(pkg.name,{family:chip.name.startsWith("CH32") ? chip.name.slice(0,8):chip.name.slice(0,5),
        tree:version ?? chip.name, divs, usb:!!chip._raw?.USB && chip._raw.USB !== "-"});
    }
  }
  for (const [part, info] of wchExtraClockDevices()) {
    if (devices.has(part)) throw new Error("Duplicate WCH clock device " + part);
    devices.set(part, info);
  }
  return {devices, registers};
}

// Optional CMSIS-SVD files supply candidate fields for review, never inferred connections.
export function svdInputs(dir) {
  const result = {};
  for (const file of files(dir,".svd")) {
    const xml = read(path.join(dir,file)).replace(/<!--[\s\S]*?-->/g,"");
    const tags = (s,k) => [...s.matchAll(new RegExp("<"+k+"(?:\\s[^>]*)?>([\\s\\S]*?)</"+k+">","g"))].map(m=>m[1].trim());
    const fields = {};
    for (const block of tags(xml,"peripheral")) {
      const peripheral = tags(block,"name")[0];
      if (!/^(RCC|CLK|CLOCK|SYSCTRL|CRU|RCU)$/.test(peripheral)) continue;
      for (const reg of tags(block,"register")) for (const f of tags(reg,"field")) {
        const key = [peripheral,tags(reg,"name")[0],tags(f,"name")[0]].join(".");
        fields[key] = { offset:tags(f,"bitOffset")[0], width:tags(f,"bitWidth")[0],
          choices: tags(f,"enumeratedValue").map(v=>[tags(v,"name")[0],tags(v,"value")[0]]) };
      }
    }
    result[file] = fields;
  }
  return result;
}

// Keep only frequency facts and immutable source URLs. The upstream code is not distributed.
export function sdkInputs(dir) {
  const rows = {};
  for (const file of files(dir,".c")) {
    const s = read(path.join(dir,file)), id=file.slice(0,-2);
    const url=path.join(dir,id+".url");
    const rates = unique([...s.matchAll(/(?:SYSCLK_(?:FREQ_)?|CLK_SOURCE_PLL_)(\d+(?:_\d+)?)M(?:HZ)?(?:_|:)/gi)]
      .map(m=>Number(m[1].replace("_","."))));
    const factors = unique([...s.matchAll(/PLLCLK\s*=\s*HSI\s*\*\s*(\d+)/g)].map(m=>Number(m[1])));
    const hpre = unique([...s.matchAll(/RCC_HPRE_DIV(\d+)\b/g)].map(m=>Number(m[1])));
    rows[id] = { source:fs.existsSync(url)?read(url).trim():file, rates, factors, hpre };
  }
  return rows;
}

// HAL guards may have different bounds under #if. Keep every variant and let
// the reviewed family rule pick one instead of taking the union.
export function halInputs(dir) {
  const result={};
  for(const file of files(dir,".h")) {
    const match=file.match(/^(?:stm32)?([a-z]\d(?:rs)?|wba?l?|wl)(?:xx_hal_rcc)?\.h$/i);
    if(!match)continue;
    const family=match[1].toLowerCase();
    const header=read(path.join(dir,file)).replace(/\\\r?\n/g," ");
    const limits={};
    for(const [,key,lo,hi] of header.matchAll(/#define\s+IS_RCC_PLL(?:1)?(?:_MUL|_DIV)?([MNPRQ])_VALUE\(\w+\)\s+\(\((\d+)U?\s*<=\s*\(\w+\)\)\s*&&\s*\(\(\w+\)\s*<=\s*(\d+)U?\)\)/g)){
      (limits[key]??=[]).push([Number(lo),Number(hi)]);
    }
    const r=unique([...header.matchAll(/#define\s+RCC_PLLR_DIV(\d+)\b/g)].map(m=>Number(m[1])));
    result[family]={source:"https://github.com/STMicroelectronics/stm32"+family+"xx-hal-driver/blob/master/Inc/stm32"+family+"xx_hal_rcc.h",limits,r};
  }
  return result;
}
