import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cache = path.join(root, ".cache/upstream");
const index = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, "src-tauri/data/catalog_index.json.gz"))));

const manualRows = [
  { id: "mimxrt1062-dvl6a", part_number: "MIMXRT1062DVL6A", vendor: "NXP", series: "i.MX RT1060", max_freq_mhz: 600, shard: "NXP_IMXRT", internal_mcu: null, periph_counts: { usb_hs: 2 } },
];

export function catalogRows() {
  return [...index.devices, ...manualRows];
}

export function contextFor(row) {
  return {
    part: row.internal_mcu || row.part_number,
    series: row.series || "",
    maxFreq: Number(row.max_freq_mhz) || 0,
    usb: Boolean(row.periph_counts?.usb_fs || row.periph_counts?.usb_hs),
    usbHs: Boolean(row.periph_counts?.usb_hs),
    root,
    cache,
  };
}

function fail(msg) { throw new Error(msg); }

export function validateGraph(id, g, row) {
  if (!g || typeof g !== "object") fail(`${id}: no graph`);
  if (!g.nodes || typeof g.nodes !== "object") fail(`${id}: missing nodes`);
  if (!g.defaults || typeof g.defaults !== "object") fail(`${id}: missing defaults`);
  if (g.layout && g.layout !== "auto") fail(`${id}: vendor profiles must use layout "auto"`);
  if (!g.system || !g.nodes[g.system]) fail(`${id}: system node missing`);
  const ids = new Set(Object.keys(g.nodes));
  const visiting = new Set(), seen = new Set();
  const order = [];
  const fields = new Set();
  function visit(key) {
    if (!ids.has(key)) fail(`${id}: unknown input ${key}`);
    if (visiting.has(key)) fail(`${id}: cycle at ${key}`);
    if (seen.has(key)) return;
    visiting.add(key);
    const n = g.nodes[key];
    for (const p of n.inputs || []) visit(p);
    visiting.delete(key);
    seen.add(key);
    order.push(key);
  }
  for (const key of ids) visit(key);

  const evalNode = (key, vals) => {
    const n = g.nodes[key];
    if (n.kind === "osc") {
      if (n.inputs?.length) fail(`${id}: ${key} osc cannot have inputs`);
    } else if (!n.inputs?.length) {
      fail(`${id}: ${key} ${n.kind} missing inputs`);
    }
    if (n.kind === "mux" && n.keys?.length && n.keys.length !== n.inputs.length) {
      fail(`${id}: ${key} mux keys/inputs mismatch`);
    }
    if ((n.values?.length || 0) > 1 && !n.field) fail(`${id}: ${key} multiple values need field`);
    const fieldValue = n.field ? g.defaults[n.field] : undefined;
    const raw = n.field && n.kind !== "mux" && n.kind !== "osc" &&
      Number.isFinite(n.value_min) && Number.isFinite(n.value_max) && n.value_max > 0 ? fieldValue : undefined;
    if (n.field) {
      if (fields.has(n.field)) fail(`${id}: duplicate field ${n.field}`);
      fields.add(n.field);
      if (raw !== undefined) {
        const factorLo = n.value_min * (n.scale || 1) + (n.offset || 0);
        const factorHi = n.value_max * (n.scale || 1) + (n.offset || 0);
        if (factorHi < factorLo || (n.kind === "div" ? factorLo <= 0 : factorLo < 0)) {
          fail(`${id}: ${key} invalid numeric factor bounds`);
        }
        const step = n.value_step ?? 1;
        if (!Number.isFinite(raw) || raw < n.value_min || raw > n.value_max || !Number.isFinite(step) || step <= 0 ||
            Math.abs((raw - n.value_min) / step - Math.round((raw - n.value_min) / step)) > 1e-6) {
          fail(`${id}: ${key} numeric default ${raw} invalid`);
        }
      } else if (n.kind === "mux") {
        const opts = n.keys?.length ? n.keys : n.inputs;
        if (!opts.includes(fieldValue)) fail(`${id}: ${key} mux default ${JSON.stringify(fieldValue)} invalid`);
      } else if (n.kind === "osc" || n.kind === "gate") {
        if (![true, false].includes(fieldValue)) fail(`${id}: ${key} boolean default invalid`);
      } else if (!(n.values || []).includes(fieldValue)) {
        fail(`${id}: ${key} default ${JSON.stringify(fieldValue)} invalid`);
      }
    }
    let out = 0;
    const parentHz = (p) => {
      if (p === undefined) return 0;
      return vals[p] ?? 0;
    };
    if (n.kind === "osc") {
      let hz = n.hz || 0;
      if (n.tune) hz = (g.defaults[n.tune] || 0) * (n.unit || (n.hz < 1e6 ? 1000 : 1e6));
      out = (n.field && fieldValue === false) ? 0 : hz;
    } else if (n.kind === "mux") {
      const opts = n.keys?.length ? n.keys : (n.inputs || []);
      const idx = opts.indexOf(fieldValue);
      if (idx < 0) fail(`${id}: ${key} mux default invalid`);
      out = parentHz(n.inputs[idx]);
    } else if (n.kind === "mul" || n.kind === "div") {
      let factor = 1;
      if (raw !== undefined) factor = raw * (n.scale || 1) + (n.offset || 0);
      else if (n.field && fieldValue !== undefined) factor = fieldValue;
      else if (n.values?.length === 1) factor = n.values[0];
      const inHz = parentHz(n.inputs?.[0]);
      out = n.kind === "mul" ? inHz * factor : inHz / factor;
    } else if (n.kind === "add") {
      out = (n.inputs || []).reduce((s, p) => s + parentHz(p), 0);
    } else if (n.kind === "timer") {
      const p = n.inputs?.[0];
      out = p && (vals[p] || 0) > 0 ? parentHz(p) * 2 : 0;
    } else if (n.kind === "gate") {
      out = fieldValue === false ? 0 : parentHz(n.inputs?.[0]);
    } else if (n.kind === "output") {
      out = parentHz(n.inputs?.[0]);
    } else {
      fail(`${id}: ${key} unknown kind ${n.kind}`);
    }
    if (!Number.isFinite(out) || out < 0) fail(`${id}: ${key} non-finite output`);
    if (out > 0 && n.max && out > n.max + 0.01) fail(`${id}: ${key} default ${out/1e6}MHz exceeds max ${n.max/1e6}MHz`);
    if (out > 0 && n.ranges?.length && !n.ranges.some(([lo, hi]) => out >= lo - 0.01 && out <= hi + 0.01)) {
      fail(`${id}: ${key} default ${out/1e6}MHz outside ranges`);
    }
    vals[key] = out;
    return out;
  };
  const vals = {};
  for (const key of order) evalNode(key, vals);
  const sys = vals[g.system];
  if (g.usb && Math.abs((vals[g.usb] || 0) - 48e6) > 0.01) fail(`${id}: default USB ${((vals[g.usb] || 0)/1e6).toFixed(3)}MHz != 48MHz`);
  const target = Number(g.defaults.target_sysclk_mhz || 0) * 1e6;
  if (!(target > 0)) fail(`${id}: target_sysclk_mhz missing`);
  if (Math.abs(sys - target) > Math.max(1, target * 0.00001)) {
    fail(`${id}: default system ${sys/1e6}MHz != target ${target/1e6}MHz`);
  }
  if (!(g.nodes[g.system].max > 0)) fail(`${id}: system node missing max`);
  if (row.max_freq_mhz && g.nodes[g.system].max / 1e6 < row.max_freq_mhz - 0.01) {
    // A profile may be shared across devices with a lower limit, but it must not cap below the catalog max.
    fail(`${id}: system max ${g.nodes[g.system].max/1e6}MHz < catalog ${row.max_freq_mhz}MHz`);
  }
}

async function main() {
  const key = process.argv[2];
  if (!key) fail("usage: node scripts/clock-vendors/_selftest.mjs <vendor-key> [filter]");
  const filter = (process.argv[3] || "").toLowerCase();
  const mod = await import(pathToFileURL(path.join(root, "scripts/clock-vendors", `${key}.mjs`)).href);
  if (!mod.vendor) fail(`${key}: module must export const vendor`);
  if (typeof mod.resolve !== "function") fail(`${key}: module must export resolve(row, ctx)`);
  const rows = catalogRows().filter(r => r.vendor === mod.vendor && (!filter || `${r.series} ${r.part_number} ${r.internal_mcu||""}`.toLowerCase().includes(filter)));
  if (!rows.length) fail(`${key}: no rows matched vendor ${mod.vendor}`);
  const shapes = new Map(), series = new Map(), errors = [];
  for (const row of rows) {
    const part = row.internal_mcu || row.part_number;
    const id = `${mod.vendor}/${row.series}/${part}`;
    try {
      const g = mod.resolve(row, contextFor(row));
      validateGraph(id, g, row);
      const shape = JSON.stringify(g);
      shapes.set(shape, (shapes.get(shape) || 0) + 1);
      series.set(row.series || "?", (series.get(row.series || "?") || 0) + 1);
    } catch (e) {
      errors.push(String(e.message || e));
    }
  }
  console.log(JSON.stringify({ vendor: mod.vendor, entries: rows.length, series: [...series.entries()].sort(), uniqueGraphs: shapes.size, errors }, null, 2));
  if (errors.length) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
