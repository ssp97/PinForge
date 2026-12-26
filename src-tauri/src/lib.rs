pub mod catalog;
pub mod clock;
pub mod models;
pub mod solver;
pub mod storage;

use catalog::{built_in_catalog, resolve_device_with_variant};
use clock::{default_clock_for_device, evaluate_clock, solve_clock};
use models::*;
use solver::{
    auto_assign_pins, compute_resource_overview, evaluate_device, preview_device_migration,
    suggest_relaxations, validate_project,
};
use storage::*;

#[tauri::command]
fn get_catalog() -> Vec<DeviceDefinition> {
    built_in_catalog()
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
    built_in_catalog()
        .iter()
        .filter_map(|dev| {
            let vid = variant_selections
                .get(&dev.id)
                .map(|s| s.as_str())
                .or_else(|| dev.variants.first().map(|v| v.id.as_str()));
            evaluate_device(&dev.id, vid, &requirements)
        })
        .collect()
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
fn auto_solve_clock(
    project: ProjectFile,
    require_usb_48mhz: bool,
) -> Result<ClockSolveResult, String> {
    let device = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .ok_or_else(|| format!("未找到器件: {}", project.device_id))?;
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
        let io35 = dev.pins.iter().find(|p| p.id == "IO35").unwrap();
        assert!(io35.internal_use.is_some(), "IO35 must be internally occupied on N16R8");

        let gpio33 = dev.pins.iter().find(|p| p.id == "GPIO33").unwrap();
        assert!(gpio33.unrouted, "GPIO33 must be marked unrouted");

        // Assigning to IO35 or GPIO33 must produce validation errors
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
            "IO35".into(),
            PinAssignment {
                pin_id: "IO35".into(),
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
        assert!(issues.iter().any(|i| i.severity == "error" && i.target_pin_id.as_deref() == Some("IO35")));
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
}
