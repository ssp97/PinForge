#!/usr/bin/env node
/**
 * PinForge Upstream New-IC Radar (`npm run db:check-updates`)
 *
 * Tracks fixed authoritative upstream repositories & official Open-CMSIS-Pack indexes
 * (Microchip.pidx + Arm/Keil global index.pidx covering NXP, GigaDevice, Geehy, MindMotion,
 * SiliconLabs, Nuvoton, Nordic, Renesas, Infineon, TI, Puya, ST, etc.) so you can immediately
 * see which new IC families, packages, or DFP packs were released upstream.
 *
 * Usage:
 *   node scripts/check-upstreams.mjs            # compare local cache + catalog vs saved radar baseline
 *   node scripts/check-upstreams.mjs --remote   # also query remote git HEADs & refresh CMSIS .pidx files
 *   node scripts/check-upstreams.mjs --save     # update src-tauri/data/upstream_radar.json baseline
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(ROOT, ".cache", "upstream");
const RADAR_PATH = path.join(ROOT, "src-tauri", "data", "upstream_radar.json");
const INDEX_PATH = path.join(ROOT, "src-tauri", "data", "catalog_index.json.gz");

const DO_REMOTE = process.argv.includes("--remote");
const DO_SAVE = process.argv.includes("--save");

export const TRACKED_REPOS = [
  { key: "stm32_open_pin_data", vendor: "ST (STM32)", url: "https://github.com/STMicroelectronics/STM32_open_pin_data.git", dir: "STM32_open_pin_data" },
  { key: "ch32_data", vendor: "WCH (沁恒)", url: "https://github.com/ch32-rs/ch32-data.git", dir: "ch32-data" },
  { key: "wch_schpcb_lib", vendor: "WCH (官方封装)", url: "https://github.com/openwch/schpcb_lib.git", dir: "schpcb_lib" },
  { key: "espressif_kicad", vendor: "Espressif (乐鑫)", url: "https://github.com/espressif/kicad-libraries.git", dir: "espressif-kicad-libraries" },
  { key: "esp_hal", vendor: "Espressif (esp-metadata)", url: "https://github.com/esp-rs/esp-hal.git", dir: "esp-hal" },
  { key: "mspm0_data", vendor: "TI (MSPM0)", url: "https://github.com/mspm0-rs/mspm0-data-generated.git", dir: "mspm0-data-generated" },
  { key: "hpm_data", vendor: "HPMicro (先楫)", url: "https://github.com/hpmicro/hpm-data.git", dir: "hpm-data" },
  { key: "sifli_schema", vendor: "SiFli (思澈)", url: "https://github.com/OpenSiFli/SiliconSchema.git", dir: "SiliconSchema" },
  { key: "py32_data", vendor: "Puya (普冉)", url: "https://github.com/py32-rs/py32-data.git", dir: "py32-data" },
  { key: "renesas_pinmapping", vendor: "Renesas (瑞萨 RA)", url: "https://github.com/Ac6Embedded/pinmapping-renesas.git", dir: "pinmapping-renesas" },
  { key: "infineon_device_db", vendor: "Infineon (英飞凌)", url: "https://github.com/Infineon/device-db.git", dir: "infineon-device-db" },
  { key: "modm_devices", vendor: "RP / Nordic / Microchip", url: "https://github.com/modm-io/modm-devices.git", dir: "modm-devices" },
  { key: "kicad_symbols", vendor: "KiCad Official Symbols", url: "https://gitlab.com/kicad/libraries/kicad-symbols.git", dir: "kicad-symbols" },
  { key: "nuvoton_pinconfigure", vendor: "Nuvoton (新唐)", url: "https://github.com/OpenNuvoton/NuTool-PinConfigure.git", dir: "NuTool-PinConfigure" },
  { key: "hal_gigadevice", vendor: "GigaDevice (兆易创新)", url: "https://github.com/zephyrproject-rtos/hal_gigadevice.git", dir: "hal_gigadevice" },
  { key: "hal_bouffalolab", vendor: "Bouffalo Lab (博流)", url: "https://github.com/zephyrproject-rtos/hal_bouffalolab.git", dir: "hal_bouffalolab" },
  { key: "hal_nxp", vendor: "NXP (MCX/i.MX RT/LPC/Kinetis)", url: "https://github.com/zephyrproject-rtos/hal_nxp.git", dir: "hal_nxp" },
];

const RADAR_CMSIS_VENDORS = new Set([
  "GigaDevice",
  "MindMotion",
  "Geehy",
  "NXP",
  "SiliconLabs",
  "Nuvoton",
  "NordicSemiconductor",
  "Microchip",
  "Infineon",
  "TexasInstruments",
  "Puya",
  "HDSC",
  "NSING",
  "Renesas",
  "STMicroelectronics",
]);

function getLocalGitRev(dirPath) {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: dirPath, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "missing";
  }
}

function getRemoteGitRev(url) {
  try {
    const out = execSync(`git ls-remote ${url} HEAD`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out.split(/\s+/)[0]?.slice(0, 7) || "unreachable";
  } catch {
    return "unreachable";
  }
}

export function parseCmsisPidx(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const xml = fs.readFileSync(filePath, "utf8");
  const packs = {};
  for (const m of xml.matchAll(/<pdsc\s+([^>]+?)\/>/g)) {
    const attrs = {};
    for (const am of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[am[1]] = am[2];
    if (!attrs.vendor || !attrs.name) continue;
    if (!RADAR_CMSIS_VENDORS.has(attrs.vendor)) continue;
    // Focus on Device Family Packs (*_DFP) or main chip packs
    if (!attrs.name.includes("DFP") && !attrs.name.includes("Device") && !attrs.name.includes("Family")) continue;
    packs[`${attrs.vendor}.${attrs.name}`] = attrs.version || "0.0.0";
  }
  return packs;
}

export function collectCmsisRadarSnapshot() {
  const mchp = parseCmsisPidx(path.join(CACHE_DIR, "Microchip.pidx"));
  const keil = parseCmsisPidx(path.join(CACHE_DIR, "keil-cmsis-index.pidx"));
  return { ...keil, ...mchp };
}

function refreshPidxFiles() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const urls = [
    ["https://packs.download.microchip.com/Microchip.pidx", path.join(CACHE_DIR, "Microchip.pidx")],
    ["https://www.keil.com/pack/index.pidx", path.join(CACHE_DIR, "keil-cmsis-index.pidx")],
  ];
  for (const [url, dest] of urls) {
    try {
      execSync(`curl.exe -sSL "${url}" -o "${dest}"`, { stdio: "ignore" });
    } catch {
      console.warn(`[radar] Failed to refresh ${url}`);
    }
  }
}

function loadCurrentCatalogIds() {
  if (!fs.existsSync(INDEX_PATH)) return { total: 0, byVendor: {}, ids: [] };
  const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(INDEX_PATH)).toString("utf8"));
  const byVendor = {};
  const ids = [];
  for (const d of raw.devices || []) {
    byVendor[d.vendor] = (byVendor[d.vendor] || 0) + 1;
    ids.push(d.id);
  }
  return { total: ids.length, byVendor, ids: ids.sort() };
}

export function buildRadarSnapshot() {
  const repos = {};
  for (const r of TRACKED_REPOS) {
    repos[r.key] = {
      vendor: r.vendor,
      url: r.url,
      local_rev: getLocalGitRev(path.join(CACHE_DIR, r.dir)),
    };
  }
  const cmsisPacks = collectCmsisRadarSnapshot();
  const cat = loadCurrentCatalogIds();
  return {
    generated_at: new Date().toISOString(),
    catalog_total: cat.total,
    by_vendor: cat.byVendor,
    repos,
    cmsis_dfp_count: Object.keys(cmsisPacks).length,
    cmsis_dfps: cmsisPacks,
  };
}

function main() {
  if (DO_REMOTE) {
    console.log("[radar] Refreshing official Microchip & Arm Open-CMSIS-Pack indexes...");
    refreshPidxFiles();
  }

  const prev = fs.existsSync(RADAR_PATH) ? JSON.parse(fs.readFileSync(RADAR_PATH, "utf8")) : null;
  const curr = buildRadarSnapshot();

  console.log("=== PinForge Upstream New-IC Radar ===");
  console.log(`Built-in Catalog Total: ${curr.catalog_total} devices`);
  for (const [v, cnt] of Object.entries(curr.by_vendor).sort((a, b) => b[1] - a[1])) {
    const oldCnt = prev?.by_vendor?.[v] ?? 0;
    const diff = cnt - oldCnt;
    const tag = prev && diff !== 0 ? ` (${diff > 0 ? "+" : ""}${diff})` : "";
    console.log(`  - ${v.padEnd(22)} : ${String(cnt).padStart(5)}${tag}`);
  }

  console.log("\n=== Tracked Git Upstreams ===");
  for (const r of TRACKED_REPOS) {
    const localRev = curr.repos[r.key].local_rev;
    const prevRev = prev?.repos?.[r.key]?.local_rev || "-";
    let remoteTag = "";
    if (DO_REMOTE) {
      const remoteRev = getRemoteGitRev(r.url);
      remoteTag = remoteRev !== localRev ? ` -> REMOTE NEW: ${remoteRev}` : " (up-to-date)";
    }
    const localChanged = prev && prevRev !== localRev ? ` [was ${prevRev}]` : "";
    console.log(`  - ${r.key.padEnd(22)} : ${localRev}${localChanged}${remoteTag}`);
  }

  console.log(`\n=== Open-CMSIS-Pack DFP Radar (${curr.cmsis_dfp_count} official vendor DFPs tracked) ===`);
  if (prev?.cmsis_dfps) {
    const added = [];
    const bumped = [];
    for (const [pack, ver] of Object.entries(curr.cmsis_dfps)) {
      if (!prev.cmsis_dfps[pack]) added.push(`${pack} v${ver}`);
      else if (prev.cmsis_dfps[pack] !== ver) bumped.push(`${pack}: ${prev.cmsis_dfps[pack]} -> ${ver}`);
    }
    if (added.length === 0 && bumped.length === 0) {
      console.log("  No new DFP packs or version bumps since last saved radar baseline.");
    } else {
      if (added.length) console.log(`  [NEW DFPs] (${added.length}):\n    ` + added.slice(0, 30).join("\n    "));
      if (bumped.length) console.log(`  [UPDATED DFPs] (${bumped.length}):\n    ` + bumped.slice(0, 30).join("\n    "));
    }
  } else {
    const byVendor = {};
    for (const key of Object.keys(curr.cmsis_dfps)) {
      const v = key.split(".")[0];
      byVendor[v] = (byVendor[v] || 0) + 1;
    }
    console.log("  Tracked DFP packs by vendor:", byVendor);
  }

  if (DO_SAVE || !prev) {
    fs.writeFileSync(RADAR_PATH, JSON.stringify(curr, null, 2) + "\n", "utf8");
    console.log(`\n[radar] Saved baseline snapshot to ${path.relative(ROOT, RADAR_PATH)}`);
  }
}

if (path.resolve(process.argv[1] || "") === __filename) {
  main();
}
