//! Copy to src-tauri/examples in an isolated PinForge checkout, then run via Cargo.
use pinforge_lib::{
    database::all_summaries,
    models::{ClockModel, CoverageLevel, DeviceCoverage},
};
use serde_json::json;
use std::collections::BTreeMap;

fn category(c: &DeviceCoverage) -> &'static str {
    match c.clock_model {
        ClockModel::Graph => "main",
        ClockModel::PartialGraph => "partial",
        ClockModel::Reference => "reference",
        ClockModel::Generic => match c.clock_tree {
            CoverageLevel::Full => "generic",
            CoverageLevel::Partial | CoverageLevel::Missing => "unverified",
        },
    }
}

fn main() {
    let mut query = String::new();
    let mut list = false;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--list" => list = true,
            _ if query.is_empty() && !arg.starts_with('-') => query = arg.to_lowercase(),
            _ => {
                eprintln!("Usage: clock_inventory [substring] [--list]");
                std::process::exit(2);
            }
        }
    }

    let mut totals = BTreeMap::new();
    let mut vendors = BTreeMap::new();
    let mut rows = Vec::new();
    let mut count = 0usize;
    for d in all_summaries() {
        let fields = [
            d.vendor.as_str(),
            &d.series,
            &d.part_number,
            d.internal_mcu.as_deref().unwrap_or_default(),
        ];
        if !fields.iter().any(|s| s.to_lowercase().contains(&query)) {
            continue;
        }
        let level = category(&d.coverage);
        count += 1;
        *totals.entry(level).or_insert(0usize) += 1;
        let by_level = vendors.entry(&d.vendor).or_insert_with(BTreeMap::new);
        *by_level.entry(level).or_insert(0usize) += 1;
        if list {
            rows.push(json!({
                "id": d.id, "part": d.part_number, "mcu": d.internal_mcu,
                "vendor": d.vendor, "series": d.series, "level": level,
            }));
        }
    }
    let main = totals.get("main").copied().unwrap_or_default();
    let editable = main + totals.get("partial").copied().unwrap_or_default();
    let mut result = json!({
        "query":query, "entries":count, "levels":totals, "vendors":vendors,
        "without_main":count-main, "without_editable_graph":count-editable,
    });
    if list {
        result["rows"] = rows.into();
    }
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
}
