use crate::catalog::hand_curated_catalog;
use crate::models::*;
use flate2::read::GzDecoder;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::sync::{OnceLock, RwLock};

static INDEX_GZ: &[u8] = include_bytes!("../data/catalog_index.json.gz");
static SHARDS_BIN: &[u8] = include_bytes!("../data/catalog_shards.bin");

#[derive(Debug, Deserialize)]
struct RawIndexFile {
    meta: CatalogMeta,
    devices: Vec<DeviceSummary>,
}

#[derive(Debug, Deserialize)]
struct ArchiveHeader {
    shards: HashMap<String, (usize, usize)>,
}

#[derive(Debug, Deserialize)]
struct CompactPin {
    i: String,
    p: String,
    g: String,
    s: String,
    o: u32,
    k: PinKind,
    #[serde(default)]
    m: Option<String>,
    #[serde(default)]
    st: Option<u8>,
    #[serde(default)]
    sn: Option<String>,
    #[serde(default)]
    u: Option<u8>,
    #[serde(default)]
    iu: Option<String>,
    #[serde(default)]
    io: Option<u8>,
    #[serde(default)]
    f: Vec<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct CompactTemplate {
    peripherals: Vec<PeripheralInstanceSpec>,
    pins: Vec<CompactPin>,
}

#[derive(Debug, Deserialize)]
struct CompactDevice {
    id: String,
    part_number: String,
    vendor: String,
    series: String,
    core: String,
    max_freq_mhz: u32,
    category: DeviceCategory,
    package_name: String,
    package_type: String,
    pin_count: u32,
    flash_kb: u32,
    ram_kb: u32,
    voltage_min: f32,
    voltage_max: f32,
    #[serde(default)]
    internal_mcu: Option<String>,
    #[serde(default)]
    variants: Vec<DeviceVariant>,
    coverage: DeviceCoverage,
    data_source: String,
    summary: String,
    #[serde(default)]
    restrictions: Vec<String>,
    tpl_id: usize,
    #[serde(default)]
    clock_spec: Option<ClockSpec>,
}

#[derive(Debug, Deserialize)]
struct ShardPayload {
    templates: Vec<CompactTemplate>,
    devices: Vec<CompactDevice>,
}

struct EmbeddedCatalog {
    meta: CatalogMeta,
    summaries: Vec<DeviceSummary>,
    summary_by_id: HashMap<String, usize>,
    shard_offsets: HashMap<String, (usize, usize)>,
    shard_data_start: usize,
    /// Full DeviceDefinition cache (seeded with hand-curated devices, lazily populated per shard)
    cache: RwLock<HashMap<String, DeviceDefinition>>,
    loaded_shards: RwLock<HashSet<String>>,
}

static CATALOG: OnceLock<EmbeddedCatalog> = OnceLock::new();

fn default_dirs() -> Vec<String> {
    vec![
        "Alternate".into(),
        "Output".into(),
        "Input".into(),
        "Analog".into(),
    ]
}

fn default_pulls() -> Vec<String> {
    vec!["None".into(), "PullUp".into(), "PullDown".into()]
}

fn default_speeds() -> Vec<String> {
    vec![
        "Low".into(),
        "Medium".into(),
        "High".into(),
        "VeryHigh".into(),
    ]
}

fn default_outputs() -> Vec<String> {
    vec!["PushPull".into(), "OpenDrain".into()]
}

fn decode_side(s: &str) -> PinSide {
    match s {
        "l" => PinSide::Left,
        "b" => PinSide::Bottom,
        "r" => PinSide::Right,
        "t" => PinSide::Top,
        _ => PinSide::Unrouted,
    }
}

fn decode_cat(c: &str) -> String {
    match c {
        "g" => "gpio".into(),
        "d" => "debug".into(),
        "c" => "crystal".into(),
        "w" => "power".into(),
        "s" => "special".into(),
        _ => "peripheral".into(),
    }
}

fn decode_compact_pin(cp: &CompactPin) -> PinDefinition {
    let is_gpio = matches!(cp.k, PinKind::Gpio | PinKind::Clock);
    let is_input_only = cp.io == Some(1);
    let functions = cp
        .f
        .iter()
        .filter(|arr| arr.len() >= 4)
        .map(|arr| AlternateFunction {
            signal: arr[0].clone(),
            peripheral_instance: arr[1].clone(),
            peripheral_type: arr[2].clone(),
            category: decode_cat(&arr[3]),
            remap_group: arr.get(4).cloned(),
            requires_clock: None,
            note: None,
        })
        .collect();

    PinDefinition {
        id: cp.i.clone(),
        physical_pin: cp.p.clone(),
        gpio_name: cp.g.clone(),
        internal_mcu_pin: cp.m.clone(),
        side: decode_side(&cp.s),
        order: cp.o,
        kind: cp.k.clone(),
        is_strapping: cp.st == Some(1),
        strapping_note: cp.sn.clone(),
        unrouted: cp.u == Some(1),
        internal_use: cp.iu.clone(),
        supported_directions: if !is_gpio {
            Vec::new()
        } else if is_input_only {
            vec!["Alternate".into(), "Input".into(), "Analog".into()]
        } else {
            default_dirs()
        },
        supported_pulls: if !is_gpio {
            Vec::new()
        } else if is_input_only {
            vec!["None".into()]
        } else {
            default_pulls()
        },
        supported_speeds: if is_gpio && !is_input_only { default_speeds() } else { Vec::new() },
        supported_output_types: if is_gpio && !is_input_only { default_outputs() } else { Vec::new() },
        functions,
    }
}

pub fn summarize_device(dev: &DeviceDefinition, shard: Option<String>) -> DeviceSummary {
    let mut pc = PeriphCounts::default();
    for p in &dev.peripherals {
        match p.peripheral_type.as_str() {
            "USB_HS" => {
                pc.usb_hs += 1;
                if p.capabilities.iter().any(|c| c == "builtin_phy") {
                    pc.usb_hs_builtin_phy = true;
                }
            }
            "USB_FS" => pc.usb_fs += 1,
            "ETH" => {
                if p.capabilities
                    .iter()
                    .any(|c| c == "rmii" || c == "builtin_10m_phy")
                {
                    pc.eth_rmii += 1;
                }
            }
            "SDIO" => pc.sdio += 1,
            "UART" => pc.uart += 1,
            "I2C" => pc.i2c += 1,
            "SPI" => pc.spi += 1,
            "PWM" => pc.pwm += 1,
            "CAN" => pc.can += 1,
            "ADC" => pc.adc += 1,
            "DAC" => pc.dac += 1,
            _ => {}
        }
    }
    let gpio_count = dev
        .pins
        .iter()
        .filter(|p| !p.unrouted && p.internal_use.is_none() && p.kind == PinKind::Gpio)
        .count() as u32;

    DeviceSummary {
        id: dev.id.clone(),
        part_number: dev.part_number.clone(),
        vendor: dev.vendor.clone(),
        series: dev.series.clone(),
        core: dev.core.clone(),
        max_freq_mhz: dev.max_freq_mhz,
        category: dev.category.clone(),
        package_name: dev.package_name.clone(),
        package_type: dev.package_type.clone(),
        pin_count: dev.pin_count,
        gpio_count,
        flash_kb: dev.flash_kb,
        ram_kb: dev.ram_kb,
        voltage_min: dev.voltage_min,
        voltage_max: dev.voltage_max,
        internal_mcu: dev.internal_mcu.clone(),
        variants: dev.variants.clone(),
        coverage: dev.coverage.clone(),
        data_source: dev.data_source.clone(),
        summary: dev.summary.clone(),
        periph_counts: pc,
        shard,
    }
}

fn gunzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut decoder = GzDecoder::new(bytes);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| format!("gzip decompress failed: {}", e))?;
    Ok(out)
}

fn init_catalog() -> EmbeddedCatalog {
    // 1. Decompress lightweight catalog index
    let idx_bytes = gunzip(INDEX_GZ).expect("embedded catalog_index.json.gz corrupted");
    let raw_index: RawIndexFile =
        serde_json::from_slice(&idx_bytes).expect("embedded catalog_index JSON invalid");

    // 2. Parse archive header (4-byte LE header length + JSON shard offsets)
    let header_len = u32::from_le_bytes([
        SHARDS_BIN[0],
        SHARDS_BIN[1],
        SHARDS_BIN[2],
        SHARDS_BIN[3],
    ]) as usize;
    let shard_data_start = 4 + header_len;
    let header: ArchiveHeader =
        serde_json::from_slice(&SHARDS_BIN[4..shard_data_start]).expect("shard header invalid");

    // 3. Merge hand-curated devices (ESP32, RP2040, nRF52840, i.MX RT, CH32V307VCT6, modules, etc.)
    let curated = hand_curated_catalog();
    let mut curated_ids: HashSet<String> = HashSet::new();
    let mut cache_map: HashMap<String, DeviceDefinition> = HashMap::new();
    let mut summaries: Vec<DeviceSummary> = Vec::with_capacity(curated.len() + raw_index.devices.len());

    for mut dev in curated {
        dev.coverage.clock_model = crate::clock::graph::model(&dev.part_number, dev.internal_mcu.as_deref());
        curated_ids.insert(dev.id.clone());
        summaries.push(summarize_device(&dev, None));
        cache_map.insert(dev.id.clone(), dev);
    }

    for mut s in raw_index.devices {
        s.coverage.clock_model = crate::clock::graph::model(&s.part_number, s.internal_mcu.as_deref());
        if !curated_ids.contains(&s.id) {
            summaries.push(s);
        }
    }

    let mut summary_by_id = HashMap::with_capacity(summaries.len());
    for (i, s) in summaries.iter().enumerate() {
        summary_by_id.insert(s.id.clone(), i);
    }

    let mut meta = raw_index.meta;
    meta.total_count = summaries.len();

    EmbeddedCatalog {
        meta,
        summaries,
        summary_by_id,
        shard_offsets: header.shards,
        shard_data_start,
        cache: RwLock::new(cache_map),
        loaded_shards: RwLock::new(HashSet::new()),
    }
}

fn catalog() -> &'static EmbeddedCatalog {
    CATALOG.get_or_init(init_catalog)
}

fn ensure_shard_loaded(cat: &EmbeddedCatalog, shard_name: &str) {
    {
        let loaded = cat.loaded_shards.read().unwrap();
        if loaded.contains(shard_name) {
            return;
        }
    }

    let Some(&(offset, len)) = cat.shard_offsets.get(shard_name) else {
        return;
    };
    let start = cat.shard_data_start + offset;
    let end = start + len;
    if end > SHARDS_BIN.len() {
        return;
    }

    let Ok(raw_json) = gunzip(&SHARDS_BIN[start..end]) else {
        return;
    };
    let Ok(payload): Result<ShardPayload, _> = serde_json::from_slice(&raw_json) else {
        return;
    };

    // Decode each template once per shard
    let decoded_templates: Vec<(Vec<PeripheralInstanceSpec>, Vec<PinDefinition>)> = payload
        .templates
        .into_iter()
        .map(|tpl| {
            let pins = tpl.pins.iter().map(decode_compact_pin).collect();
            (tpl.peripherals, pins)
        })
        .collect();

    let mut cache = cat.cache.write().unwrap();
    for mut cd in payload.devices {
        cd.coverage.clock_model = crate::clock::graph::model(&cd.part_number, cd.internal_mcu.as_deref());
        if cache.contains_key(&cd.id) {
            continue;
        }
        let (peripherals, pins) = decoded_templates
            .get(cd.tpl_id)
            .cloned()
            .unwrap_or_default();
        let dev = DeviceDefinition {
            id: cd.id.clone(),
            part_number: cd.part_number,
            vendor: cd.vendor,
            series: cd.series,
            core: cd.core,
            max_freq_mhz: cd.max_freq_mhz,
            category: cd.category,
            package_name: cd.package_name,
            package_type: cd.package_type,
            pin_count: cd.pin_count,
            flash_kb: cd.flash_kb,
            ram_kb: cd.ram_kb,
            voltage_min: cd.voltage_min,
            voltage_max: cd.voltage_max,
            internal_mcu: cd.internal_mcu,
            variants: cd.variants,
            coverage: cd.coverage,
            data_source: cd.data_source,
            summary: cd.summary,
            restrictions: cd.restrictions,
            peripherals,
            pins,
            clock_spec: cd.clock_spec,
        };
        cache.insert(cd.id, dev);
    }

    let mut loaded = cat.loaded_shards.write().unwrap();
    loaded.insert(shard_name.to_string());
}

pub fn get_catalog_index() -> CatalogIndexResponse {
    let cat = catalog();
    CatalogIndexResponse {
        meta: cat.meta.clone(),
        devices: cat.summaries.clone(),
    }
}

pub fn all_summaries() -> &'static [DeviceSummary] {
    &catalog().summaries
}

pub fn get_summary_by_id(id: &str) -> Option<&'static DeviceSummary> {
    let cat = catalog();
    cat.summary_by_id.get(id).map(|&idx| &cat.summaries[idx])
}

pub fn get_device_by_id(id: &str) -> Option<DeviceDefinition> {
    let cat = catalog();
    // Fast path: already cached (or hand-curated)
    {
        let cache = cat.cache.read().unwrap();
        if let Some(d) = cache.get(id) {
            return Some(d.clone());
        }
    }

    // Lookup shard from summary index
    let idx = *cat.summary_by_id.get(id)?;
    let shard_name = cat.summaries[idx].shard.as_deref()?;
    ensure_shard_loaded(cat, shard_name);

    let cache = cat.cache.read().unwrap();
    cache.get(id).cloned()
}

pub fn get_devices_batch(ids: &[String]) -> Vec<DeviceDefinition> {
    ids.iter().filter_map(|id| get_device_by_id(id)).collect()
}
