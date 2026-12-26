pub mod catalog;
pub mod clock;
pub mod database;
pub mod models;
pub mod solver;
pub mod storage;

use catalog::{hand_curated_catalog, resolve_device_with_variant};
use clock::{default_clock_for_device, evaluate_clock, solve_clock};
use database::{get_catalog_index as db_catalog_index, get_devices_batch as db_devices_batch};
use models::*;
use solver::{
    auto_assign_pins, compute_resource_overview, evaluate_catalog_fast, evaluate_device,
    preview_device_migration, suggest_relaxations, validate_project,
};
use storage::*;

#[tauri::command]
fn get_catalog() -> Vec<DeviceDefinition> {
    hand_curated_catalog()
}

#[tauri::command]
fn get_catalog_index() -> CatalogIndexResponse {
    db_catalog_index()
}

#[tauri::command]
fn get_devices_batch(ids: Vec<String>) -> Vec<DeviceDefinition> {
    db_devices_batch(&ids)
}

#[tauri::command]
fn evaluate_single_device(
    device_id: String,
    variant_id: Option<String>,
    requirements: Vec<Requirement>,
) -> Result<DeviceEvaluation, String> {
    evaluate_device(&device_id, variant_id.as_deref(), &requirements)
        .ok_or_else(|| format!("未找到器件: {}", device_id))
}

#[tauri::command]
fn get_resolved_device(
    device_id: String,
    variant_id: Option<String>,
) -> Result<DeviceDefinition, String> {
    resolve_device_with_variant(&device_id, variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", device_id))
}

#[tauri::command]
fn get_templates() -> Vec<RequirementTemplate> {
    load_all_templates()
}

#[tauri::command]
fn save_template(template: RequirementTemplate) -> Result<Vec<RequirementTemplate>, String> {
    save_custom_template(template)
}

#[tauri::command]
fn get_recent_projects() -> Vec<RecentProjectEntry> {
    load_recent_projects()
}

#[tauri::command]
fn remove_recent(path: String) -> Vec<RecentProjectEntry> {
    remove_recent_project(&path)
}

#[tauri::command]
fn relocate_recent(old_path: String, new_path: String) -> Result<Vec<RecentProjectEntry>, String> {
    relocate_recent_project(&old_path, &new_path)
}

#[tauri::command]
fn get_settings() -> AppSettings {
    load_settings()
}

#[tauri::command]
fn update_settings(settings: AppSettings) -> Result<(), String> {
    save_settings(&settings)
}

#[tauri::command]
fn check_save_path(directory: String, project_name: String) -> PathCheckResult {
    check_project_path(&directory, &project_name)
}

#[tauri::command]
fn evaluate_catalog(
    requirements: Vec<Requirement>,
    variant_selections: std::collections::HashMap<String, String>,
) -> Vec<DeviceEvaluation> {
    evaluate_catalog_fast(&requirements, &variant_selections)
}

#[tauri::command]
fn get_relaxation_options(requirements: Vec<Requirement>) -> Vec<RelaxationOption> {
    suggest_relaxations(&requirements)
}

#[tauri::command]
fn create_unsaved_project(
    device_id: String,
    variant_id: Option<String>,
    requirements: Vec<Requirement>,
) -> Result<ProjectFile, String> {
    let device = resolve_device_with_variant(&device_id, variant_id.as_deref())
        .ok_or_else(|| "所选器件不存在".to_string())?;
    if !device.variants.is_empty() && variant_id.is_none() {
        return Err("请先选择模组存储规格后再开始规划。".into());
    }

    let now = chrono::Utc::now().to_rfc3339();
    Ok(ProjectFile {
        schema_version: SCHEMA_VERSION.to_string(),
        catalog_version: CATALOG_VERSION.to_string(),
        name: "Untitled".to_string(),
        description: String::new(),
        device_id,
        variant_id,
        requirements,
        pin_assignments: std::collections::HashMap::new(),
        clock_config: default_clock_for_device(&device),
        assignment_prefs: load_settings().default_prefs,
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
fn create_new_project(
    name: String,
    description: String,
    directory: String,
    device_id: String,
    variant_id: Option<String>,
    requirements: Vec<Requirement>,
) -> Result<(ProjectFile, String), String> {
    let check = check_project_path(&directory, &name);
    if check.exists_duplicate {
        return Err("此位置已有同名方案，请更改名称或保存位置。".into());
    }
    if !check.writable {
        return Err(check
            .message
            .unwrap_or_else(|| "保存路径不可写".into()));
    }

    let device = resolve_device_with_variant(&device_id, variant_id.as_deref())
        .ok_or_else(|| "所选器件不存在".to_string())?;
    if !device.variants.is_empty() && variant_id.is_none() {
        return Err("请先选择模组存储规格后再创建方案。".into());
    }

    let now = chrono::Utc::now().to_rfc3339();
    let project = ProjectFile {
        schema_version: SCHEMA_VERSION.to_string(),
        catalog_version: CATALOG_VERSION.to_string(),
        name: name.trim().to_string(),
        description,
        device_id,
        variant_id,
        requirements,
        pin_assignments: std::collections::HashMap::new(),
        clock_config: default_clock_for_device(&device),
        assignment_prefs: load_settings().default_prefs,
        created_at: now.clone(),
        updated_at: now,
    };

    let saved_path = save_project_file(&project, &check.full_path, false)?;
    Ok((project, saved_path))
}

#[tauri::command]
fn save_project(
    project: ProjectFile,
    file_path: String,
    allow_overwrite: bool,
) -> Result<String, String> {
    save_project_file(&project, &file_path, allow_overwrite)
}

#[tauri::command]
fn open_project(file_path: String) -> Result<OpenProjectResponse, String> {
    open_project_file(&file_path)
}

#[tauri::command]
fn validate_current_project(project: ProjectFile) -> Result<Vec<ValidationIssue>, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    Ok(validate_project(&device, &project))
}

#[tauri::command]
fn run_auto_assign(
    project: ProjectFile,
    prefs: AssignmentPrefs,
) -> Result<Vec<AutoAssignCandidate>, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    Ok(auto_assign_pins(&device, &project, &prefs))
}

#[tauri::command]
fn evaluate_project_clock(project: ProjectFile) -> Result<ClockEvaluation, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    Ok(evaluate_clock(&device, &project))
}

#[tauri::command]
fn edit_clock_node(project: ProjectFile, field: String, value: serde_json::Value) -> Result<ClockConfig,String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    let graph = clock::graph::for_device(&device).ok_or("该器件没有时钟图")?;
    graph.edit(&project.clock_config, &field, value)
}

#[tauri::command]
fn auto_solve_clock(
    project: ProjectFile,
    require_usb_48mhz: bool,
) -> Result<ClockSolveResult, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    if let Some(graph) = clock::graph::for_device(&device) {
        return Ok(graph.solve(&project.clock_config, require_usb_48mhz, Some((&device, &project))));
    }
    Ok(solve_clock(&device, &project.clock_config, require_usb_48mhz))
}

#[tauri::command]
fn get_resource_overview(project: ProjectFile) -> Result<ResourceOverview, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    Ok(compute_resource_overview(&device, &project))
}

#[tauri::command]
fn preview_migration(
    project: ProjectFile,
    target_device_id: String,
    target_variant_id: Option<String>,
    inherit_requirements: bool,
    inherit_assignments: bool,
) -> Result<MigrationPreview, String> {
    let old_device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到原器件: {}", project.device_id))?;
    preview_device_migration(
        &old_device,
        &project,
        &target_device_id,
        target_variant_id.as_deref(),
        inherit_requirements,
        inherit_assignments,
    )
    .ok_or_else(|| format!("未找到目标器件: {}", target_device_id))
}

#[tauri::command]
fn export_csv(project: ProjectFile, file_path: String) -> Result<String, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
    let csv = generate_pinout_csv(&device, &project);
    write_text_export(&file_path, &csv)
}

#[tauri::command]
fn export_svg(svg_content: String, file_path: String) -> Result<String, String> {
    write_text_export(&file_path, &svg_content)
}

#[tauri::command]
fn export_png(png_bytes: Vec<u8>, file_path: String) -> Result<String, String> {
    write_binary_export(&file_path, &png_bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_catalog,
            get_catalog_index,
            get_devices_batch,
            evaluate_single_device,
            get_resolved_device,
            get_templates,
            save_template,
            get_recent_projects,
            remove_recent,
            relocate_recent,
            get_settings,
            update_settings,
            check_save_path,
            evaluate_catalog,
            get_relaxation_options,
            create_unsaved_project,
            create_new_project,
            save_project,
            open_project,
            validate_current_project,
            run_auto_assign,
            evaluate_project_clock,
            edit_clock_node,
            auto_solve_clock,
            get_resource_overview,
            preview_migration,
            export_csv,
            export_svg,
            export_png,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PinForge Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn test_nanokvm_requirement_evaluation() {
        let tpl = catalog::built_in_templates()
            .into_iter()
            .find(|t| t.id == "tpl-nanokvm")
            .unwrap();

        // MIMXRT1062 should FullMatch NanoKVM
        let rt_eval = evaluate_device("mimxrt1062-dvl6a", None, &tpl.requirements).unwrap();
        assert_eq!(rt_eval.status, MatchStatus::FullMatch, "MIMXRT1062 should satisfy NanoKVM: {:?}", rt_eval);

        // CH32V307 should be Unsatisfiable (only 1 USB HS builtin PHY)
        let ch_eval = evaluate_device("ch32v307vct6", None, &tpl.requirements).unwrap();
        assert_eq!(ch_eval.status, MatchStatus::Unsatisfiable);

        // Relaxation preview should unlock CH32V307 when relaxing 2nd USB HS -> USB FS
        let relax = suggest_relaxations(&tpl.requirements);
        assert!(
            relax.iter().any(|o| o.matching_devices.contains(&"CH32V307VCT6".to_string())),
            "Relaxation should unlock CH32V307VCT6: {:?}",
            relax
        );
    }

    #[test]
    fn test_esp32_module_internal_and_unrouted_pins_protected() {
        let dev = resolve_device_with_variant("esp32-s3-wroom-1", Some("N16R8")).unwrap();
        let gpio35 = dev.pins.iter().find(|p| p.id == "GPIO35").unwrap();
        assert!(gpio35.internal_use.is_some(), "GPIO35 must be internally occupied on N16R8");

        let gpio33 = dev.pins.iter().find(|p| p.id == "GPIO33").unwrap();
        assert!(gpio33.unrouted, "GPIO33 must be marked unrouted");

        // Assigning to GPIO35 or GPIO33 must produce validation errors
        let mut proj = ProjectFile {
            schema_version: SCHEMA_VERSION.into(),
            catalog_version: CATALOG_VERSION.into(),
            name: "ESPTest".into(),
            description: "".into(),
            device_id: "esp32-s3-wroom-1".into(),
            variant_id: Some("N16R8".into()),
            requirements: vec![],
            pin_assignments: HashMap::new(),
            clock_config: default_clock_for_device(&dev),
            assignment_prefs: AssignmentPrefs::default(),
            created_at: "".into(),
            updated_at: "".into(),
        };
        proj.pin_assignments.insert(
            "GPIO35".into(),
            PinAssignment {
                pin_id: "GPIO35".into(),
                signal: Some("GPIO".into()),
                peripheral_instance: Some("GPIO".into()),
                peripheral_type: Some("GPIO".into()),
                requirement_id: None,
                category: "gpio".into(),
                remap_group: None,
                net_name: "BAD_NET".into(),
                direction: "Output".into(),
                pull: "None".into(),
                speed: "Low".into(),
                output_type: "PushPull".into(),
                notes: "".into(),
                locked: false,
            },
        );
        let issues = validate_project(&dev, &proj);
        assert!(issues.iter().any(|i| i.severity == "error" && i.target_pin_id.as_deref() == Some("GPIO35")));
    }

    #[test]
    fn test_locked_debug_uart_preserved_during_auto_assign() {
        let dev = resolve_device_with_variant("stm32f103c8t6", None).unwrap();
        let tpl = catalog::built_in_templates()
            .into_iter()
            .find(|t| t.id == "tpl-iot-node")
            .unwrap();

        let mut assignments = HashMap::new();
        assignments.insert(
            "PA9".into(),
            PinAssignment {
                pin_id: "PA9".into(),
                signal: Some("TX".into()),
                peripheral_instance: Some("USART1".into()),
                peripheral_type: Some("UART".into()),
                requirement_id: Some("req-uart".into()),
                category: "peripheral".into(),
                remap_group: Some("USART1_DEFAULT".into()),
                net_name: "DBG_TX".into(),
                direction: "Alternate".into(),
                pull: "None".into(),
                speed: "High".into(),
                output_type: "PushPull".into(),
                notes: "调试串口".into(),
                locked: true,
            },
        );
        assignments.insert(
            "PA10".into(),
            PinAssignment {
                pin_id: "PA10".into(),
                signal: Some("RX".into()),
                peripheral_instance: Some("USART1".into()),
                peripheral_type: Some("UART".into()),
                requirement_id: Some("req-uart".into()),
                category: "peripheral".into(),
                remap_group: Some("USART1_DEFAULT".into()),
                net_name: "DBG_RX".into(),
                direction: "Alternate".into(),
                pull: "None".into(),
                speed: "High".into(),
                output_type: "PushPull".into(),
                notes: "调试串口".into(),
                locked: true,
            },
        );

        let proj = ProjectFile {
            schema_version: SCHEMA_VERSION.into(),
            catalog_version: CATALOG_VERSION.into(),
            name: "LockTest".into(),
            description: "".into(),
            device_id: "stm32f103c8t6".into(),
            variant_id: None,
            requirements: tpl.requirements,
            pin_assignments: assignments,
            clock_config: default_clock_for_device(&dev),
            assignment_prefs: AssignmentPrefs::default(),
            created_at: "".into(),
            updated_at: "".into(),
        };

        let mut prefs = AssignmentPrefs::default();
        prefs.mode = "replan_all".into();
        let cands = auto_assign_pins(&dev, &proj, &prefs);
        assert!(!cands.is_empty());
        for cand in &cands {
            let pa9 = cand.assignments.get("PA9").expect("Locked PA9 must remain");
            assert!(pa9.locked);
            assert_eq!(pa9.net_name, "DBG_TX");
            assert_eq!(pa9.signal.as_deref(), Some("TX"));
        }
    }

    #[test]
    fn test_clock_hse_pin_conflict_detection() {
        let dev = resolve_device_with_variant("stm32f103c8t6", None).unwrap();
        let mut proj = ProjectFile {
            schema_version: SCHEMA_VERSION.into(),
            catalog_version: CATALOG_VERSION.into(),
            name: "ClockTest".into(),
            description: "".into(),
            device_id: "stm32f103c8t6".into(),
            variant_id: None,
            requirements: vec![],
            pin_assignments: HashMap::new(),
            clock_config: default_clock_for_device(&dev),
            assignment_prefs: AssignmentPrefs::default(),
            created_at: "".into(),
            updated_at: "".into(),
        };
        // Occupy PD0 (HSE OSC_IN) with a GPIO
        proj.pin_assignments.insert(
            "PD0".into(),
            PinAssignment {
                pin_id: "PD0".into(),
                signal: Some("GPIO".into()),
                peripheral_instance: Some("GPIO".into()),
                peripheral_type: Some("GPIO".into()),
                requirement_id: None,
                category: "gpio".into(),
                remap_group: None,
                net_name: "LED_STATUS".into(),
                direction: "Output".into(),
                pull: "None".into(),
                speed: "Low".into(),
                output_type: "PushPull".into(),
                notes: "".into(),
                locked: true,
            },
        );
        proj.clock_config.hse_enabled = true;
        let ce = evaluate_clock(&dev, &proj);
        assert!(!ce.hse_pin_conflicts.is_empty());
        assert!(ce.issues.iter().any(|i| i.target_pin_id.as_deref() == Some("PD0")));
        let blocked = auto_solve_clock(proj.clone(), true).unwrap();
        assert!(!blocked.found && blocked.message.contains("PD0"));
        proj.clock_config.target_sysclk_mhz = 64.0;
        let fallback = auto_solve_clock(proj, false).unwrap();
        assert!(fallback.found && !fallback.config.hse_enabled);
    }

    #[test]
    fn test_save_reopen_with_conflict_and_save_as_migration_preserves_original() {
        let temp_dir = std::env::temp_dir().join(format!("pinforge_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let orig_path = temp_dir.join("orig.pforge").to_string_lossy().to_string();
        let new_path = temp_dir.join("migrated.pforge").to_string_lossy().to_string();

        let dev = resolve_device_with_variant("mimxrt1062-dvl6a", None).unwrap();
        let tpl = catalog::built_in_templates()
            .into_iter()
            .find(|t| t.id == "tpl-nanokvm")
            .unwrap();

        let mut proj = ProjectFile {
            schema_version: SCHEMA_VERSION.into(),
            catalog_version: CATALOG_VERSION.into(),
            name: "NanoKVM".into(),
            description: "双 USB HS".into(),
            device_id: "mimxrt1062-dvl6a".into(),
            variant_id: None,
            requirements: tpl.requirements,
            pin_assignments: HashMap::new(),
            clock_config: default_clock_for_device(&dev),
            assignment_prefs: AssignmentPrefs::default(),
            created_at: "".into(),
            updated_at: "".into(),
        };
        // Add a locked net with an intentional duplicate conflict
        proj.pin_assignments.insert(
            "GPIO_AD_B0_12".into(),
            PinAssignment {
                pin_id: "GPIO_AD_B0_12".into(),
                signal: Some("TX".into()),
                peripheral_instance: Some("LPUART1".into()),
                peripheral_type: Some("UART".into()),
                requirement_id: Some("req-uart".into()),
                category: "peripheral".into(),
                remap_group: None,
                net_name: "CONSOLE_TX".into(),
                direction: "Alternate".into(),
                pull: "None".into(),
                speed: "High".into(),
                output_type: "PushPull".into(),
                notes: "保留网络名".into(),
                locked: true,
            },
        );

        // Save with unmet/conflict issues allowed
        save_project_file(&proj, &orig_path, false).unwrap();
        let orig_raw_before = std::fs::read_to_string(&orig_path).unwrap();

        // Reopen and verify net_name, lock, and re-evaluated issues
        let reopened = open_project_file(&orig_path).unwrap();
        let p_re = reopened.project.pin_assignments.get("GPIO_AD_B0_12").unwrap();
        assert_eq!(p_re.net_name, "CONSOLE_TX");
        assert!(p_re.locked);
        let issues = validate_project(&dev, &reopened.project);
        assert!(!issues.is_empty());

        // Save As & Replace Device to CH32X035 (which does not support dual USB HS or ETH)
        let preview = preview_device_migration(&dev, &reopened.project, "ch32x035g8u6", None, true, true).unwrap();
        assert!(!preview.unsupported.is_empty(), "Unsupported NanoKVM items must be listed");
        assert!(!preview.unverified.is_empty(), "CH32X035 unverified clock must be listed");

        save_project_file(&preview.migrated_project, &new_path, false).unwrap();
        let orig_raw_after = std::fs::read_to_string(&orig_path).unwrap();
        assert_eq!(orig_raw_before, orig_raw_after, "Original .pforge file must remain untouched!");

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_full_embedded_database_coverage() {
        let idx = db_catalog_index();
        assert!(
            idx.devices.len() > 3000,
            "Expected >3000 embedded devices, got {}",
            idx.devices.len()
        );
        assert!(idx.meta.stm32_mcu_count > 2500);
        assert!(idx.meta.stm32_board_count > 100);
        assert!(idx.meta.ch32_mcu_count > 100);

        // Verify STM32 full 100-pin LQFP loaded from shard via canonical ID
        let f407 = resolve_device_with_variant("stm32f407vgt6", None).unwrap();
        assert_eq!(f407.pins.len(), 100);
        assert!(f407.clock_spec.is_some());
        assert!(f407.peripherals.iter().any(|p| p.instance == "USART1"));

        // Verify BGA / WLCSP package chip from shard
        let c0_bga = resolve_device_with_variant("STM32C011D6Yx", None).unwrap();
        assert_eq!(c0_bga.package_type, "BGA");
        assert!(c0_bga.pins.iter().any(|p| p.physical_pin == "A2"));

        // Verify DUAL package chip from CH32 shard
        let ch003 = resolve_device_with_variant("CH32V003F4P6", None).unwrap();
        assert_eq!(ch003.package_type, "DUAL");
        assert!(ch003.clock_spec.is_some());

        // Verify ST official dev board entry
        assert!(idx
            .devices
            .iter()
            .any(|d| d.category == DeviceCategory::DevBoard && d.vendor == "STMicroelectronics"));
    }

    #[test]
    fn test_fast_catalog_evaluation_scales_over_3000_devices() {
        let tpl = catalog::built_in_templates()
            .into_iter()
            .find(|t| t.id == "tpl-nanokvm")
            .unwrap();
        let evals = evaluate_catalog_fast(&tpl.requirements, &HashMap::new());
        assert!(evals.len() > 3000);

        let rt = evals.iter().find(|e| e.device_id == "mimxrt1062-dvl6a").unwrap();
        assert_eq!(rt.status, MatchStatus::FullMatch);

        let f407 = evals.iter().find(|e| e.device_id == "stm32f407vgt6").unwrap();
        assert_eq!(f407.status, MatchStatus::Unsatisfiable);
    }

    #[test]
    fn test_wch_pin_allocation_integrity() {
        let idx = db_catalog_index();
        let wch_summaries: Vec<_> = idx
            .devices
            .iter()
            .filter(|d| d.vendor.contains("WCH"))
            .collect();
        assert!(wch_summaries.len() > 130);

        for sum in &wch_summaries {
            let dev = resolve_device_with_variant(&sum.id, None).unwrap();
            assert!(
                dev.pins.len() as u32 <= dev.pin_count,
                "WCH device {} has {} rendered pins > package pin_count {}",
                dev.part_number,
                dev.pins.len(),
                dev.pin_count
            );

            // Every signal in dev.peripherals must map to at least one pin
            let valid_remaps: std::collections::HashSet<&str> = dev
                .peripherals
                .iter()
                .flat_map(|p| p.remap_groups.iter().map(|g| g.group_id.as_str()))
                .collect();

            for per in &dev.peripherals {
                for sig in &per.signals {
                    let exists_on_pin = dev.pins.iter().any(|pin| {
                        pin.functions.iter().any(|f| {
                            f.peripheral_instance == per.instance && f.signal == sig.name
                        })
                    });
                    assert!(
                        exists_on_pin,
                        "WCH device {} has orphan peripheral signal {}.{}",
                        dev.part_number, per.instance, sig.name
                    );
                }
            }

            // Every pin remap_group must match an actual peripheral remap_group
            for pin in &dev.pins {
                for f in &pin.functions {
                    if let Some(rg) = &f.remap_group {
                        assert!(
                            valid_remaps.contains(rg.as_str()),
                            "WCH device {} pin {} has unmatched remap_group {}",
                            dev.part_number,
                            pin.id,
                            rg
                        );
                    }
                }
            }
        }

        // CH32V003F4P6: Port C/D intact (SPI1 on PC5/6/7), SWIO on PD1, HSE on PA1/PA2
        let v003 = resolve_device_with_variant("CH32V003F4P6", None).unwrap();
        assert!(v003.peripherals.iter().any(|p| p.instance == "SPI1"));
        assert!(v003
            .pins
            .iter()
            .any(|p| p.id == "PD1" && p.functions.iter().any(|f| f.signal == "SWIO")));
        assert_eq!(
            v003.clock_spec.as_ref().unwrap().hse_pins,
            vec!["PA1".to_string(), "PA2".to_string()]
        );

        // CH32M030C8T7 & CH32V205CCT6: recovered from zero-indent YAML sequences
        let m030 = resolve_device_with_variant("CH32M030C8T7", None).unwrap();
        assert!(!m030.peripherals.is_empty());
        assert_eq!(m030.coverage.pins, CoverageLevel::Full);

        let v205 = resolve_device_with_variant("CH32V205CCT6", None).unwrap();
        assert!(v205.peripherals.len() >= 10);
        assert_eq!(v205.coverage.pins, CoverageLevel::Full);

        for (part, max) in [("CH573F", 60.0), ("CH581F", 80.0), ("CH582M", 80.0),
                            ("CH583M", 80.0), ("CH591R", 80.0), ("CH592X", 80.0)] {
            let chip = resolve_device_with_variant(part, None).unwrap();
            assert_eq!(chip.coverage.clock_model, ClockModel::Graph);
            let mut cfg = default_clock_for_device(&chip);
            cfg.target_sysclk_mhz = max;
            let solution = solve_clock(&chip, &cfg, true);
            assert_eq!(solution.actual_sysclk_mhz, max);
            assert_eq!(solution.actual_usb_mhz, Some(48.0));
        }

        // CH571D: fused from official openwch/schpcb_lib with exact 20 physical pins & full peripherals!
        let ch571d = resolve_device_with_variant("CH571D", None).unwrap();
        let mut project = create_unsaved_project(ch571d.id.clone(), None, vec![]).unwrap();
        for (target, source, div) in [(6.4, "HSE", 5), (60.0, "PLL", 8), (15.0, "PLL", 32), (0.032, "CK32K", 32)] {
            if target != 6.4 {
                project.clock_config.target_sysclk_mhz = target;
                let solved = solve_clock(&ch571d, &project.clock_config, true);
                assert!(solved.found);
                project.clock_config = solved.config;
            }
            assert_eq!(project.clock_config.sysclk_source, source);
            assert_eq!(project.clock_config.pllp, div);
            let tree = evaluate_clock(&ch571d, &project);
            assert!(tree.issues.is_empty());
            assert!(tree.nodes.iter().any(|n| n.id == "HCLK" && n.freq_mhz == target));
            assert!(tree.nodes.iter().any(|n| n.id == "PERIPH_USB" && n.freq_mhz == 48.0));
        }
        project.clock_config.target_sysclk_mhz = 12.0;
        assert!(!solve_clock(&ch571d, &project.clock_config, true).found);
        let ch571k = resolve_device_with_variant("CH571K", None).unwrap();
        let small = create_unsaved_project(ch571k.id.clone(), None, vec![]).unwrap();
        let tree = evaluate_clock(&ch571k, &small);
        assert!(!tree.nodes.iter().any(|n| n.id == "LSE" || n.id == "PERIPH_USB"));
        assert!(!solve_clock(&ch571k, &small.clock_config, true).found);
        assert_eq!(ch571d.coverage.package, CoverageLevel::Full);
        assert_eq!(ch571d.coverage.pins, CoverageLevel::Full);
        assert_eq!(ch571d.pins.len(), 20);
        assert!(ch571d.peripherals.iter().any(|p| p.instance == "UART0" && p.remap_groups.len() == 2));
        assert!(ch571d.peripherals.iter().any(|p| p.instance == "UART1"));
        assert!(ch571d.peripherals.iter().any(|p| p.instance == "SPI0"));
        assert!(ch571d.peripherals.iter().any(|p| p.instance == "USBFS"));
        assert!(ch571d
            .pins
            .iter()
            .any(|p| p.id == "PA10" && p.functions.iter().any(|f| f.signal == "OSC32_IN")));
        assert!(ch571d
            .pins
            .iter()
            .any(|p| p.id == "PA11" && p.functions.iter().any(|f| f.signal == "OSC32_OUT")));

        // CH582M: full 48-pin physical QFN48 with dual USBFS, 4x UART, SPI0, I2C0, DEBUG
        let ch582m = resolve_device_with_variant("CH582M", None).unwrap();
        assert_eq!(ch582m.coverage.package, CoverageLevel::Full);
        assert_eq!(ch582m.coverage.pins, CoverageLevel::Full);
        assert_eq!(ch582m.pins.len(), 48);
        assert!(ch582m.peripherals.iter().any(|p| p.instance == "I2C0"));
        assert!(ch582m.peripherals.iter().any(|p| p.instance == "USBFS2"));
    }

    #[test]
    fn test_esp32_full_series_and_modules_integrity() {
        let idx = db_catalog_index();
        let esp_summaries: Vec<_> = idx
            .devices
            .iter()
            .filter(|d| d.vendor == "Espressif")
            .collect();
        assert!(esp_summaries.len() >= 70, "Expected full ESP32 catalog (>=70), got {}", esp_summaries.len());

        // All 11 official ESP32 series must be present
        for expected_series in [
            "ESP32", "ESP32-S2", "ESP32-S3", "ESP32-S31",
            "ESP32-C2", "ESP32-C3", "ESP32-C5", "ESP32-C6",
            "ESP32-C61", "ESP32-H2", "ESP32-P4",
        ] {
            assert!(
                esp_summaries.iter().any(|d| d.series == expected_series),
                "Missing Espressif series {}",
                expected_series
            );
        }

        // Verify zero orphan signals and clean default clock tree across ALL Espressif devices
        for sum in &esp_summaries {
            let dev = resolve_device_with_variant(&sum.id, None).unwrap();
            assert_eq!(dev.coverage.package, CoverageLevel::Full, "{} package coverage", dev.part_number);
            assert_eq!(dev.coverage.pins, CoverageLevel::Full, "{} pins coverage", dev.part_number);
            assert!(dev.clock_spec.is_some(), "{} missing clock_spec", dev.part_number);

            for per in &dev.peripherals {
                for sig in &per.signals {
                    let exists = dev.pins.iter().any(|pin| {
                        !pin.unrouted
                            && pin.internal_use.is_none()
                            && pin.functions.iter().any(|f| {
                                f.peripheral_instance == per.instance && f.signal == sig.name
                            })
                    });
                    assert!(
                        exists,
                        "Espressif {} has orphan peripheral signal {}.{}",
                        dev.part_number, per.instance, sig.name
                    );
                }
            }

            // Default clock config must evaluate with 0 errors
            let clk_cfg = default_clock_for_device(&dev);
            let proj = ProjectFile {
                schema_version: SCHEMA_VERSION.into(),
                catalog_version: CATALOG_VERSION.into(),
                name: "ClkCheck".into(),
                description: "".into(),
                device_id: dev.id.clone(),
                variant_id: None,
                requirements: vec![],
                pin_assignments: HashMap::new(),
                clock_config: clk_cfg,
                assignment_prefs: AssignmentPrefs::default(),
                created_at: "".into(),
                updated_at: "".into(),
            };
            let ce = evaluate_clock(&dev, &proj);
            let errs: Vec<_> = ce.issues.iter().filter(|i| i.severity == "error").collect();
            assert!(
                errs.is_empty(),
                "Espressif {} default clock had errors: {:?}",
                dev.part_number,
                errs
            );
        }

        // Classic ESP32 GPIO34 must be input-only (no Output direction, no UART TX / I2C SDA / PWM)
        let esp32_wroom = resolve_device_with_variant("esp32-wroom-32e", Some("N4")).unwrap();
        let gpio34 = esp32_wroom.pins.iter().find(|p| p.id == "GPIO34").unwrap();
        assert!(!gpio34.supported_directions.contains(&"Output".to_string()));
        assert!(!gpio34.functions.iter().any(|f| f.signal == "TX" || f.signal == "SDA" || f.peripheral_type == "PWM"));
        assert!(gpio34.functions.iter().any(|f| f.peripheral_instance == "ADC1" && f.signal == "IN6"));
        assert!(gpio34.functions.iter().any(|f| f.peripheral_instance == "UART1" && f.signal == "RX"));
        assert!(esp32_wroom.peripherals.iter().any(|p| p.peripheral_type == "ETH"));

        // ESP32-P4: USB 2.0 HS + USB FS + 100M RMII ETH + SDIO + 5x UART + 3x CAN
        let p4 = resolve_device_with_variant("esp32-p4", None).unwrap();
        assert!(p4.peripherals.iter().any(|p| p.peripheral_type == "USB_HS" && p.capabilities.contains(&"builtin_phy".to_string())));
        assert!(p4.peripherals.iter().any(|p| p.peripheral_type == "ETH"));
        assert!(p4.peripherals.iter().any(|p| p.peripheral_type == "SDIO"));
        assert!(p4.peripherals.iter().any(|p| p.instance == "MIPI_DSI"));

        // Official modules across key families exist and resolve cleanly
        for mod_id in [
            "esp32-wroom-32e",
            "esp32-wroom-32ue",
            "esp32-wrover-e",
            "esp32-s3-wroom-1",
            "esp32-s3-wroom-1u",
            "esp32-s3-wroom-2",
            "esp32-s3-mini-1",
            "esp32-c3-mini-1",
            "esp32-c3-wroom-02",
            "esp8684-wroom-02c",
            "esp32-c5-wroom-1",
            "esp32-c6-wroom-1",
            "esp32-c6-mini-1",
            "esp32-c61-wroom-1",
            "esp32-h2-mini-1",
            "esp32-s31-wroom-1",
        ] {
            let m = resolve_device_with_variant(mod_id, None)
                .unwrap_or_else(|| panic!("Expected official module {} to exist", mod_id));
            assert_eq!(m.category, DeviceCategory::ModuleCore);
        }
    }

    #[test]
    fn test_multi_vendor_expanded_catalog_integrity() {
        let idx = db_catalog_index();
        assert!(idx.devices.len() >= 6500, "Expected >=6500 total devices, got {}", idx.devices.len());
        assert!(idx.meta.sources.len() >= 16, "Expected >=16 upstream sources in meta");
        assert!(idx.meta.cmsis_radar_packs >= 500, "Expected >=500 CMSIS DFP radar entries");

        let new_vendors = [
            ("TI", 500usize),
            ("Raspberry Pi", 9),
            ("Nordic", 10),
            ("Microchip", 500),
            ("SiFli (思澈)", 30),
            ("HPMicro (先楫)", 40),
            ("Puya (普冉)", 90),
            ("Renesas (瑞萨)", 180),
            ("Infineon (英飞凌)", 500),
            ("Nuvoton (新唐)", 500),
            ("NXP", 400),
            ("GigaDevice (兆易创新)", 150),
            ("Bouffalo Lab (博流)", 10),
        ];

        for (vendor, min_count) in new_vendors {
            let v_devs: Vec<_> = idx.devices.iter().filter(|d| d.vendor == vendor).collect();
            assert!(
                v_devs.len() >= min_count,
                "Vendor {} expected >={} devices, got {}",
                vendor,
                min_count,
                v_devs.len()
            );

            for sum in &v_devs {
                let dev = resolve_device_with_variant(&sum.id, None)
                    .unwrap_or_else(|| panic!("Failed to resolve {} ({})", sum.id, vendor));
                assert!(!dev.pins.is_empty(), "{} has 0 pins", dev.part_number);
                assert!(dev.clock_spec.is_some(), "{} missing clock_spec", dev.part_number);

                // Every peripheral signal must map to at least one pin
                for per in &dev.peripherals {
                    for sig in &per.signals {
                        let exists = dev.pins.iter().any(|pin| {
                            pin.functions.iter().any(|f| {
                                f.peripheral_instance == per.instance && f.signal == sig.name
                            })
                        });
                        assert!(
                            exists,
                            "{} {} has orphan peripheral signal {}.{}",
                            vendor, dev.part_number, per.instance, sig.name
                        );
                    }
                }

                // Default clock tree must evaluate with 0 errors
                let clk_cfg = default_clock_for_device(&dev);
                let proj = ProjectFile {
                    schema_version: SCHEMA_VERSION.into(),
                    catalog_version: CATALOG_VERSION.into(),
                    name: "MultiVendorClk".into(),
                    description: "".into(),
                    device_id: dev.id.clone(),
                    variant_id: None,
                    requirements: vec![],
                    pin_assignments: HashMap::new(),
                    clock_config: clk_cfg,
                    assignment_prefs: AssignmentPrefs::default(),
                    created_at: "".into(),
                    updated_at: "".into(),
                };
                let ce = evaluate_clock(&dev, &proj);
                let errs: Vec<_> = ce.issues.iter().filter(|i| i.severity == "error").collect();
                assert!(
                    errs.is_empty(),
                    "{} {} default clock had errors: {:?}",
                    vendor,
                    dev.part_number,
                    errs
                );
            }
        }

        // Iconic real-world spot checks across all 9 newly added vendors
        let mspm0 = resolve_device_with_variant("mspm0g3507rhb", None).unwrap();
        assert_eq!(mspm0.pins.len(), 32);
        assert!(mspm0.peripherals.iter().any(|p| p.peripheral_type == "CAN"));

        let rp2040 = resolve_device_with_variant("rp2040", None).unwrap();
        assert_eq!(rp2040.pins.len(), 56);
        assert!(rp2040.peripherals.iter().any(|p| p.peripheral_type == "PIO"));
        let rp2350b = resolve_device_with_variant("rp2350b", None).unwrap();
        assert_eq!(rp2350b.pins.len(), 80);
        let pico2 = resolve_device_with_variant("raspberry-pi-pico-2", None).unwrap();
        assert_eq!(pico2.category, DeviceCategory::DevBoard);

        let nrf52840 = resolve_device_with_variant("nrf52840", None).unwrap();
        assert_eq!(nrf52840.pins.len(), 73);
        assert!(nrf52840.peripherals.iter().any(|p| p.peripheral_type == "USB_FS"));
        let nrf5340 = resolve_device_with_variant("nrf5340-qkaa", None).unwrap();
        assert_eq!(nrf5340.pins.len(), 94);

        let atm328 = resolve_device_with_variant("atmega328p-a", None).unwrap();
        assert_eq!(atm328.pins.len(), 32);
        let samd21 = resolve_device_with_variant("atsamd21g18a-a", None).unwrap();
        assert_eq!(samd21.pins.len(), 48);

        let sf52 = resolve_device_with_variant("sf32lb52bu36", None).unwrap();
        assert_eq!(sf52.vendor, "SiFli (思澈)");
        let hpm6750 = resolve_device_with_variant("hpm6750", None).unwrap();
        assert!(hpm6750.peripherals.iter().any(|p| p.peripheral_type == "ETH"));
        assert!(hpm6750.peripherals.iter().any(|p| p.peripheral_type == "USB_HS"));

        let py030 = resolve_device_with_variant("py32f030f16", None).unwrap();
        assert!(py030.peripherals.iter().any(|p| p.instance == "USART1"));

        assert!(idx.devices.iter().any(|d| d.vendor == "Renesas (瑞萨)" && d.series == "RA8"));
        assert!(idx.devices.iter().any(|d| d.vendor == "Renesas (瑞萨)" && d.series == "RA0"));
        assert!(idx.devices.iter().any(|d| d.vendor == "Infineon (英飞凌)" && d.series.starts_with("PSoC6")));
        assert!(idx.devices.iter().any(|d| d.vendor == "Infineon (英飞凌)" && d.series.starts_with("XMC")));

        // Spot checks for Wave 2 newly added vendors & modules
        let cyble = resolve_device_with_variant("cyble-416045-02", None).unwrap();
        assert_eq!(cyble.category, DeviceCategory::ModuleCore);
        assert_eq!(cyble.pins.len(), 43);

        let msp430 = resolve_device_with_variant("msp430g2553in20", None).unwrap();
        assert_eq!(msp430.vendor, "TI");
        assert_eq!(msp430.package_name, "DIP20");
        assert_eq!(msp430.pins.len(), 20);

        assert!(idx.devices.iter().any(|d| d.vendor == "Nuvoton (新唐)" && d.part_number.starts_with("M487")));
        assert!(idx.devices.iter().any(|d| d.vendor == "Nuvoton (新唐)" && d.part_number.starts_with("M55")));

        let gd407 = resolve_device_with_variant("gd32f407vg", None).unwrap();
        assert_eq!(gd407.vendor, "GigaDevice (兆易创新)");
        assert!(gd407.peripherals.iter().any(|p| p.peripheral_type == "ETH"));

        let bl618 = resolve_device_with_variant("bl618", None).unwrap();
        assert_eq!(bl618.vendor, "Bouffalo Lab (博流)");
        assert!(bl618.peripherals.iter().any(|p| p.peripheral_type == "UART"));

        assert!(idx.devices.iter().any(|d| d.vendor == "NXP" && d.series == "MCXN"));
        assert!(idx.devices.iter().any(|d| d.vendor == "NXP" && d.series == "i.MX RT1170"));
        assert!(idx.devices.iter().any(|d| d.vendor == "NXP" && d.series == "LPC55XXX"));
        assert!(idx.devices.iter().any(|d| d.vendor == "NXP" && d.series == "S32K3"));
        assert!(idx.devices.iter().any(|d| d.vendor == "NXP" && d.part_number == "RW612"));
    }
}
