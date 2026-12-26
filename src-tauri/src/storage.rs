use crate::catalog::{built_in_templates, resolve_device_with_variant};
use crate::models::*;
use crate::solver::validate_project;
use std::fs;
use std::path::{Path, PathBuf};

fn app_state_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("PinForge");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn recent_file_path() -> PathBuf {
    app_state_dir().join("recent.json")
}

fn settings_file_path() -> PathBuf {
    app_state_dir().join("settings.json")
}

fn templates_file_path() -> PathBuf {
    app_state_dir().join("templates.json")
}

pub fn default_projects_dir() -> String {
    dirs::document_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("PinForge")
        .to_string_lossy()
        .to_string()
}

pub fn load_settings() -> AppSettings {
    let path = settings_file_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(settings) = serde_json::from_str::<AppSettings>(&content) {
            return settings;
        }
    }
    AppSettings {
        default_project_dir: default_projects_dir(),
        confirm_on_unsaved: true,
        default_prefs: AssignmentPrefs::default(),
    }
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path();
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn load_recent_projects() -> Vec<RecentProjectEntry> {
    let path = recent_file_path();
    let mut entries: Vec<RecentProjectEntry> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    for e in &mut entries {
        e.exists = Path::new(&e.path).exists();
    }
    entries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    entries
}

pub fn upsert_recent_project(name: &str, part_number: &str, file_path: &str) {
    let path = recent_file_path();
    let mut entries: Vec<RecentProjectEntry> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    entries.retain(|e| !e.path.eq_ignore_ascii_case(file_path));
    entries.insert(
        0,
        RecentProjectEntry {
            name: name.to_string(),
            part_number: part_number.to_string(),
            path: file_path.to_string(),
            updated_at: chrono::Utc::now().to_rfc3339(),
            exists: true,
        },
    );
    entries.truncate(30);
    if let Ok(json) = serde_json::to_string_pretty(&entries) {
        let _ = fs::write(path, json);
    }
}

pub fn remove_recent_project(file_path: &str) -> Vec<RecentProjectEntry> {
    let path = recent_file_path();
    let mut entries: Vec<RecentProjectEntry> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    entries.retain(|e| !e.path.eq_ignore_ascii_case(file_path));
    if let Ok(json) = serde_json::to_string_pretty(&entries) {
        let _ = fs::write(path, json);
    }
    load_recent_projects()
}

pub fn relocate_recent_project(old_path: &str, new_path: &str) -> Result<Vec<RecentProjectEntry>, String> {
    if !Path::new(new_path).exists() {
        return Err("所选文件不存在".into());
    }
    let opened = open_project_file(new_path)?;
    let _ = remove_recent_project(old_path);
    let part = resolve_device_with_variant(&opened.project.device_id, opened.project.variant_id.as_deref())
        .map(|d| match &opened.project.variant_id {
            Some(v) => format!("{}-{}", d.part_number, v),
            None => d.part_number,
        })
        .unwrap_or_else(|| opened.project.device_id.clone());
    upsert_recent_project(&opened.project.name, &part, new_path);
    Ok(load_recent_projects())
}

pub fn load_all_templates() -> Vec<RequirementTemplate> {
    let mut list = built_in_templates();
    let path = templates_file_path();
    if let Ok(content) = fs::read_to_string(path) {
        if let Ok(custom) = serde_json::from_str::<Vec<RequirementTemplate>>(&content) {
            list.extend(custom);
        }
    }
    list
}

pub fn save_custom_template(template: RequirementTemplate) -> Result<Vec<RequirementTemplate>, String> {
    let path = templates_file_path();
    let mut custom: Vec<RequirementTemplate> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    custom.retain(|t| t.id != template.id);
    let mut t = template;
    t.builtin = false;
    custom.push(t);
    let json = serde_json::to_string_pretty(&custom).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())?;
    Ok(load_all_templates())
}

pub fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    if cleaned.is_empty() {
        "untitled".into()
    } else {
        cleaned
    }
}

pub fn check_project_path(directory: &str, project_name: &str) -> PathCheckResult {
    let dir_trimmed = directory.trim();
    let name_clean = sanitize_filename(project_name);
    let file_name = if name_clean.ends_with(".pforge") {
        name_clean
    } else {
        format!("{}.pforge", name_clean)
    };
    let dir_path = PathBuf::from(dir_trimmed);
    let full_path = dir_path.join(&file_name);
    let full_str = full_path.to_string_lossy().to_string();

    if dir_trimmed.is_empty() {
        return PathCheckResult {
            writable: false,
            exists_duplicate: false,
            full_path: full_str,
            message: Some("请指定保存位置".into()),
        };
    }

    if full_path.exists() {
        return PathCheckResult {
            writable: true,
            exists_duplicate: true,
            full_path: full_str,
            message: Some("此位置已有同名方案，请更改名称或保存位置。".into()),
        };
    }

    // Check directory writability (without leaving empty project files behind!)
    let writable = if dir_path.exists() {
        if !dir_path.is_dir() {
            false
        } else {
            let probe = dir_path.join(format!(".pinforge_write_probe_{}", uuid::Uuid::new_v4()));
            match fs::write(&probe, b"") {
                Ok(_) => {
                    let _ = fs::remove_file(&probe);
                    true
                }
                Err(_) => false,
            }
        }
    } else {
        // Check nearest existing ancestor is writable
        let mut anc = dir_path.as_path();
        let mut ok = false;
        while let Some(parent) = anc.parent() {
            if parent.exists() && parent.is_dir() {
                let probe = parent.join(format!(".pinforge_write_probe_{}", uuid::Uuid::new_v4()));
                if fs::write(&probe, b"").is_ok() {
                    let _ = fs::remove_file(&probe);
                    ok = true;
                }
                break;
            }
            anc = parent;
        }
        ok
    };

    PathCheckResult {
        writable,
        exists_duplicate: false,
        full_path: full_str,
        message: if writable {
            None
        } else {
            Some("保存目录不可写或无访问权限，请重新选择路径。".into())
        },
    }
}

pub fn save_project_file(
    project: &ProjectFile,
    file_path: &str,
    allow_overwrite: bool,
) -> Result<String, String> {
    let path = PathBuf::from(file_path);
    if !allow_overwrite && path.exists() {
        return Err("此位置已有同名方案，请更改名称或保存位置。".into());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建目标目录: {}", e))?;
    }

    let mut to_save = project.clone();
    to_save.updated_at = chrono::Utc::now().to_rfc3339();
    let json = serde_json::to_string_pretty(&to_save).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("写入方案文件失败: {}", e))?;

    let part = resolve_device_with_variant(&to_save.device_id, to_save.variant_id.as_deref())
        .map(|d| match &to_save.variant_id {
            Some(v) => format!("{}-{}", d.part_number, v),
            None => d.part_number,
        })
        .unwrap_or_else(|| to_save.device_id.clone());
    upsert_recent_project(&to_save.name, &part, file_path);

    Ok(file_path.to_string())
}

pub fn open_project_file(file_path: &str) -> Result<OpenProjectResponse, String> {
    let content = fs::read_to_string(file_path)
        .map_err(|e| format!("无法读取方案文件 ({}): {}", file_path, e))?;
    let project: ProjectFile = serde_json::from_str(&content)
        .map_err(|e| format!("方案文件格式无效: {}", e))?;

    let mismatch = project.catalog_version != CATALOG_VERSION;
    let mut version_diff_notes = Vec::new();
    if mismatch {
        version_diff_notes.push(format!(
            "方案记录的器件库版本为 {}，当前内置器件库版本为 {}。",
            project.catalog_version, CATALOG_VERSION
        ));
        version_diff_notes.push("未经确认不会自动修改原有引脚映射与时钟配置。".into());
    }

    let part = resolve_device_with_variant(&project.device_id, project.variant_id.as_deref())
        .map(|d| match &project.variant_id {
            Some(v) => format!("{}-{}", d.part_number, v),
            None => d.part_number,
        })
        .unwrap_or_else(|| project.device_id.clone());
    upsert_recent_project(&project.name, &part, file_path);

    Ok(OpenProjectResponse {
        project,
        file_path: file_path.to_string(),
        catalog_version_mismatch: mismatch,
        current_catalog_version: CATALOG_VERSION.to_string(),
        version_diff_notes,
    })
}

/// Export CSV Pinout Table (Section 6: physical pin, GPIO, function, net name, direction, pull, notes, validation status)
pub fn generate_pinout_csv(device: &DeviceDefinition, project: &ProjectFile) -> String {
    let issues = validate_project(device, project);
    let mut lines = vec![
        "物理脚号,GPIO名称,内部MCU引脚,复用功能/信号,外设实例,网络名,方向,上下拉,锁定,备注,验证状态".to_string(),
    ];

    let esc = |s: &str| -> String {
        if s.contains(',') || s.contains('"') || s.contains('\n') {
            format!("\"{}\"", s.replace('"', "\"\""))
        } else {
            s.to_string()
        }
    };

    for pin in &device.pins {
        let assign = project.pin_assignments.get(&pin.id);
        let pin_issues: Vec<&ValidationIssue> = issues
            .iter()
            .filter(|i| i.target_pin_id.as_deref() == Some(pin.id.as_str()))
            .collect();

        let status = if let Some(internal) = &pin.internal_use {
            format!("内部占用: {}", internal)
        } else if pin.unrouted {
            "未引出".into()
        } else if pin_issues.iter().any(|i| i.severity == "error") {
            format!(
                "错误: {}",
                pin_issues
                    .iter()
                    .filter(|i| i.severity == "error")
                    .map(|i| i.title.as_str())
                    .collect::<Vec<_>>()
                    .join("; ")
            )
        } else if pin_issues.iter().any(|i| i.severity == "warning") {
            format!(
                "警告: {}",
                pin_issues
                    .iter()
                    .filter(|i| i.severity == "warning")
                    .map(|i| i.title.as_str())
                    .collect::<Vec<_>>()
                    .join("; ")
            )
        } else if assign.and_then(|a| a.signal.as_ref()).is_some() {
            "正常".into()
        } else if matches!(pin.kind, PinKind::Power | PinKind::Ground | PinKind::Reset | PinKind::Boot) {
            "固定系统脚".into()
        } else {
            "空闲".into()
        };

        let row = vec![
            esc(&pin.physical_pin),
            esc(&pin.gpio_name),
            esc(pin.internal_mcu_pin.as_deref().unwrap_or("")),
            esc(assign.and_then(|a| a.signal.as_deref()).unwrap_or("")),
            esc(assign.and_then(|a| a.peripheral_instance.as_deref()).unwrap_or("")),
            esc(assign.map(|a| a.net_name.as_str()).unwrap_or("")),
            esc(assign.map(|a| a.direction.as_str()).unwrap_or("")),
            esc(assign.map(|a| a.pull.as_str()).unwrap_or("")),
            esc(if assign.map(|a| a.locked).unwrap_or(false) { "是" } else { "否" }),
            esc(assign.map(|a| a.notes.as_str()).unwrap_or("")),
            esc(&status),
        ];
        lines.push(row.join(","));
    }

    // Add UTF-8 BOM so Excel opens Chinese CSV cleanly!
    format!("\u{FEFF}{}", lines.join("\r\n"))
}

pub fn write_text_export(file_path: &str, content: &str) -> Result<String, String> {
    if let Some(parent) = Path::new(file_path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(file_path, content).map_err(|e| format!("导出写入失败: {}", e))?;
    Ok(file_path.to_string())
}

pub fn write_binary_export(file_path: &str, bytes: &[u8]) -> Result<String, String> {
    if let Some(parent) = Path::new(file_path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(file_path, bytes).map_err(|e| format!("导出二进制文件失败: {}", e))?;
    Ok(file_path.to_string())
}
