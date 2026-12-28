import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { curatedWch } from "./catalog-input.mjs";
import { stInputs, wchInputs, svdInputs, sdkInputs, halInputs } from "./clock-input.mjs";
import { stm32, wch } from "./clock-profiles.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const upstream = path.join(root, ".cache/upstream");
const folder = path.join(root, "src-tauri/clock-models");
const read = f => JSON.parse(fs.readFileSync(path.join(folder,f),"utf8"));
const manual = read("models.json");
const layouts = read("layouts.json");

const vendorSpecs = [
  ["microchip", "Microchip"],
  ["ti", "TI"],
  ["infineon", "Infineon (英飞凌)"],
  ["nuvoton", "Nuvoton (新唐)"],
  ["nxp", "NXP"],
  ["renesas", "Renesas (瑞萨)"],
  ["gigadevice", "GigaDevice (兆易创新)"],
  ["puya", "Puya (普冉)"],
  ["espressif", "Espressif"],
  ["hpmicro", "HPMicro (先楫)"],
  ["sifli", "SiFli (思澈)"],
  ["bouffalo", "Bouffalo Lab (博流)"],
  ["nordic", "Nordic"],
  ["raspberrypi", "Raspberry Pi"],
];
const vendorModules = new Map();
for (const [key, vendor] of vendorSpecs) {
  const file = path.join(root, "scripts/clock-vendors", `${key}.mjs`);
  if (!fs.existsSync(file)) continue;
  const mod = await import(pathToFileURL(file).href);
  if (mod.vendor !== vendor) throw Error(`${key}: expected vendor ${vendor}, got ${mod.vendor}`);
  if (typeof mod.resolve !== "function") throw Error(`${key}: missing resolve(row, ctx)`);
  vendorModules.set(vendor, mod);
}

const handCuratedRows = [
  ...curatedWch.map(d => ({ ...d, periph_counts: { usb_fs: d.usb } })),
  {
    id: "mimxrt1062-dvl6a",
    part_number: "MIMXRT1062DVL6A",
    vendor: "NXP",
    series: "i.MX RT1060",
    core: "ARM Cortex-M7",
    max_freq_mhz: 600,
    shard: "NXP_IMXRT",
    internal_mcu: null,
    periph_counts: { usb_hs: 2, usb_fs: 0 },
  },
];

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
}

function checkProfile(id,g) {
  const seen = new Set(), stack = new Set(), fields=new Set();
  function visit(key) {
    const n=g.nodes[key];
    if (!n || stack.has(key)) throw Error(id+": invalid dependency "+key);
    if (seen.has(key)) return;
    stack.add(key);
    for (const p of n.inputs??[]) visit(p);
    if (!layouts[g.layout]?.auto && !layouts[g.layout]?.positions[key]) throw Error(id+": missing position for "+key);
    const numeric = !n.values?.length && n.field && n.kind !== "mux" && n.kind !== "osc" &&
      Number.isFinite(n.value_min) && Number.isFinite(n.value_max) && n.value_max > 0;
    if (n.field) {
      if (fields.has(n.field)) throw Error(id+": duplicate field "+n.field);
      fields.add(n.field);
      if (numeric) {
        const value = g.defaults[n.field];
        const step = n.value_step ?? 1;
        const steps = (value - n.value_min) / step;
        if (!Number.isFinite(value) || value < n.value_min - 1e-9 || value > n.value_max + 1e-9 ||
          !Number.isFinite(step) || step <= 0 || Math.abs(steps - Math.round(steps)) > 1e-6) {
          throw Error(id+": invalid "+n.field+" = "+value);
        }
      } else {
        const options=n.kind==="mux" ? n.keys??n.inputs : (n.kind==="osc"||n.kind==="gate") ? [true,false]:n.values;
        if (!options.includes(g.defaults[n.field])) throw Error(id+": invalid "+n.field+" = "+g.defaults[n.field]);
      }
    }
    if (!numeric && n.values?.some(x=>!Number.isFinite(x)||x<=0)) throw Error(id+": invalid factors "+key);
    stack.delete(key);
    seen.add(key);
  }
  visit(g.system);
  if(g.usb) visit(g.usb);
  for(const k of Object.keys(g.nodes)) visit(k);
}

// Check board observations independently of the generated profiles. Some IOC
// files omit fields or contain cached values for paths that are not selected.
function observations(examples) {
  let comparable=0;
  const review=[];
  for(const e of examples) {
    if(!e.sys || !e.pll || e.source!=="RCC_SYSCLKSOURCE_PLLCLK")continue;
    comparable++;
    if(Math.abs(e.pll-e.sys)>1) review.push({file:e.file,pll:e.pll,sys:e.sys});
  }
  return {files:examples.length,comparable,review};
}

function vendorContext(row) {
  const part = row.internal_mcu || row.part_number;
  return {
    part,
    series: row.series || "",
    maxFreq: Number(row.max_freq_mhz) || 0,
    usb: Boolean(row.periph_counts?.usb_fs || row.periph_counts?.usb_hs),
    usbHs: Boolean(row.periph_counts?.usb_hs),
    root,
    cache: upstream,
    row,
  };
}

export function buildClocks({check=false,sdkDir,halDir,svdDir,draft}={}) {
  const st=stInputs(upstream), ch=wchInputs(upstream);
  const hal=halDir?halInputs(halDir):read("st-hal.json");
  const sdk=sdkDir?sdkInputs(sdkDir):read("wch-sdk.json");
  const index=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root,"src-tauri/data/catalog_index.json.gz"))));
  const isStWch = d => /^STM32|^(ST_BOARDS|WCH_CH32)$/.test(d.shard);
  const stWchRows = index.devices.filter(isStWch);
  const otherRows = index.devices.filter(d => !isStWch(d));
  const rows = [...stWchRows, ...handCuratedRows, ...otherRows];
  const generated={}, matched={}, groups={}, vendors={}, missing=[], byShape=new Map(), resolved=new Map();
  const manualRules=Object.entries(manual).flatMap(([id,g])=>(g.prefixes??[]).map(p=>[p,id])).sort((a,b)=>b[0].length-a[0].length);
  for(const row of rows) {
    const part=row.internal_mcu||row.part_number;
    const stInfo=st.devices.get(part), wchInfo=ch.devices.get(part);
    const info=stInfo??wchInfo;
    const family=info?.family??`${row.vendor||"Unknown"} / ${row.series||row.shard||"Other"}`;
    const stats=groups[family]??={main:0,partial:0,reference:0,generic:0};
    const vendorName=row.vendor||"Unknown";
    const vendorStats=vendors[vendorName]??={entries:0,main:0,partial:0,reference:0,generic:0};
    vendorStats.entries++;
    let id=manualRules.find(([prefix])=>part.startsWith(prefix))?.[1]??matched[part];
    if(!id) {
      let graph=null;
      if(info) {
        graph=stInfo?stm32(stInfo,st.examples,hal,part):wch({...info,
          part,
          usb: info.extra ? info.usb : (info.usb||!!(row.periph_counts?.usb_fs||row.periph_counts?.usb_hs))},
          ch.registers,sdk);
      } else {
        const builder=vendorModules.get(vendorName);
        if(builder) graph=builder.resolve(row,vendorContext(row));
      }
      if(graph) {
        const shape=JSON.stringify(graph);
        id=byShape.get(shape);
        if(!id) {
          const stem=slug(stInfo?info.tree:wchInfo?family:family);
          const cap=(graph.nodes[graph.system]?.max??0)/1e6;
          const base=stem+"-"+graph.defaults.target_sysclk_mhz+(graph.usb?"-usb":"");
          id=cap && Math.abs(cap-graph.defaults.target_sysclk_mhz)>1e-6?base+"-max"+cap:base;
          if(manual[id]||generated[id]) {
            const suffix=createHash("sha1").update(shape).digest("hex").slice(0,8);
            id=base+"-"+suffix;
          }
          if(manual[id]||generated[id]) throw Error("conflicting profiles "+id);
          checkProfile(id,graph);
          generated[id]=graph;
          byShape.set(shape,id);
        }
        matched[part]=id;
      }
    }
    if (!id) missing.push(row.part_number);
    const scope=generated[id]?.scope??manual[id]?.scope??(id?"main":"generic");
    stats[scope]++;
    vendorStats[scope]++;
    if(id)resolved.set(part,id);
  }
  const totals = {main:0,partial:0,reference:0,generic:0};
  for(const counts of Object.values(vendors)) for(const key of Object.keys(totals)) totals[key]+=counts[key];
  const summary={totals,entries:rows.length, profiles:Object.keys(generated).length,matched:rows.length-missing.length,
    vendors,stTrees:new Set([...st.devices.values()].map(x=>x.tree)).size,wchRegisters:Object.keys(ch.registers).length,
    halFiles:Object.keys(hal).length,sdkFiles:Object.keys(sdk).length,boards:observations(st.examples),groups,missing};
  if(draft) {
    const devices=Object.fromEntries([...st.devices,...ch.devices].map(([part,d])=>[part,{...d,profile:resolved.get(part)}]));
    for(const row of rows) {
      const part=row.internal_mcu||row.part_number;
      if(!devices[part]) devices[part]={vendor:row.vendor,series:row.series,maxFreq:row.max_freq_mhz,profile:resolved.get(part)};
    }
    const data={examples:st.examples,registers:ch.registers,svd:svdDir?svdInputs(svdDir):{},sdk,hal,devices};
    fs.writeFileSync(draft,JSON.stringify(data,null,2)+"\n",{flag:"wx"});
  }
  const compact=obj=>"{\n"+Object.entries(obj).map(([k,v])=>"  "+JSON.stringify(k)+":"+JSON.stringify(v)).join(",\n")+"\n}";
  const outputs = {
    "generated.json":'{\n"profiles":'+compact(generated)+',\n"parts":'+compact(matched)+'\n}\n',
    "coverage.json":JSON.stringify(summary,null,2)+"\n",
  };
  if(halDir)outputs["st-hal.json"]=JSON.stringify(hal,null,2)+"\n";
  if(sdkDir)outputs["wch-sdk.json"]=JSON.stringify(sdk,null,2)+"\n";
  for(const [file,data] of Object.entries(outputs)) {
    const target=path.join(folder,file);
    if(check) {
      if(fs.readFileSync(target,"utf8").replaceAll("\r\n","\n")!==data)throw Error("Stale clock data: "+file);
    }else fs.writeFileSync(target,data);
  }
  console.log("[clocks]",summary.matched+"/"+summary.entries,"entries,",summary.profiles,"generated profiles,",summary.stTrees,"ST trees,",summary.wchRegisters,"WCH RCC variants. Unmatched:",missing.join(", "));
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const arg=k=>process.argv.find(s=>s.startsWith("--"+k+"="))?.slice(k.length+3);
  if(arg("svd")&&!arg("draft"))throw Error("Specify --draft=path for SVD candidates");
  buildClocks({check:process.argv.includes("--check"),sdkDir:arg("sdk"),halDir:arg("hal"),svdDir:arg("svd"),draft:arg("draft")});
}
