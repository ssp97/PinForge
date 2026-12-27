use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const SCHEMA_VERSION: &str = "0.1.0";
pub const CATALOG_VERSION: &str = "2026.12.5";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DeviceCategory {
    McuSoc,
    ModuleCore,
    DevBoard,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CoverageLevel {
    Full,
    Partial,
    Missing,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ClockModel {
    #[default]
    Generic,
    #[serde(alias = "wch_ble")]
    Graph,
    PartialGraph,
    Reference,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCoverage {
    #[serde(default)]
    pub clock_model: ClockModel,
    pub package: CoverageLevel,
    pub pins: CoverageLevel,
    pub conflict_rules: CoverageLevel,
    pub clock_tree: CoverageLevel,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InternalPinReservation {
    pub pin_id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceVariant {
    pub id: String,
    pub name: String,
    pub flash_kb: u32,
    pub ram_kb: u32,
    pub psram_kb: u32,
    pub internal_occupied_pins: Vec<InternalPinReservation>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PinSide {
    Left,
    Bottom,
    Right,
    Top,
    Unrouted,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PinKind {
    Gpio,
    Power,
    Ground,
    Reset,
    Boot,
    Clock,
    Analog,
    Special,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlternateFunction {
    pub signal: String,
    pub peripheral_instance: String,
    pub peripheral_type: String,
    /// One of: peripheral, gpio, debug, crystal, power, special
    pub category: String,
    pub remap_group: Option<String>,
    pub requires_clock: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinDefinition {
    pub id: String,
    pub physical_pin: String,
    pub gpio_name: String,
    pub internal_mcu_pin: Option<String>,
    pub side: PinSide,
    pub order: u32,
    pub kind: PinKind,
    pub is_strapping: bool,
    pub strapping_note: Option<String>,
    pub unrouted: bool,
    pub internal_use: Option<String>,
    pub supported_directions: Vec<String>,
    pub supported_pulls: Vec<String>,
    pub supported_speeds: Vec<String>,
    pub supported_output_types: Vec<String>,
    pub functions: Vec<AlternateFunction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignalSpec {
    pub name: String,
    pub required: bool,
    pub mode_tag: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemapGroupSpec {
    pub group_id: String,
    pub label: String,
    pub pins: HashMap<String, String>, // signal -> pin_id
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeripheralInstanceSpec {
    pub instance: String,
    pub peripheral_type: String,
    pub capabilities: Vec<String>,
    pub signals: Vec<SignalSpec>,
    pub remap_groups: Vec<RemapGroupSpec>,
    pub requires_hse: bool,
    pub required_clock_mhz: Option<f64>,
    pub clock_tolerance_pct: Option<f64>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClockSpec {
    pub hsi_mhz: f64,
    pub lsi_khz: f64,
    pub hse_min_mhz: f64,
    pub hse_max_mhz: f64,
    pub hse_default_mhz: f64,
    pub hse_pins: Vec<String>,
    pub lse_pins: Vec<String>,
    pub max_sysclk_mhz: f64,
    pub max_ahb_mhz: f64,
    pub max_apb1_mhz: f64,
    pub max_apb2_mhz: f64,
    pub vco_min_mhz: f64,
    pub vco_max_mhz: f64,
    pub pllm_range: (u32, u32),
    pub plln_range: (u32, u32),
    pub pllp_options: Vec<u32>,
    pub pllq_options: Vec<u32>,
    pub usb_requires_48mhz: bool,
    pub usb_tolerance_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceDefinition {
    pub id: String,
    pub part_number: String,
    pub vendor: String,
    pub series: String,
    pub core: String,
    pub max_freq_mhz: u32,
    pub category: DeviceCategory,
    pub package_name: String,
    /// LQFP, QFN, MODULE_CASTELLATED, DEVBOARD
    pub package_type: String,
    pub pin_count: u32,
    pub flash_kb: u32,
    pub ram_kb: u32,
    pub voltage_min: f32,
    pub voltage_max: f32,
    pub internal_mcu: Option<String>,
    pub variants: Vec<DeviceVariant>,
    pub coverage: DeviceCoverage,
    pub data_source: String,
    pub summary: String,
    pub restrictions: Vec<String>,
    pub peripherals: Vec<PeripheralInstanceSpec>,
    pub pins: Vec<PinDefinition>,
    pub clock_spec: Option<ClockSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Must,
    Prefer,
    Optional,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Requirement {
    pub id: String,
    pub purpose: String,
    pub peripheral_type: String,
    pub count: u32,
    pub mode: String,
    pub params: Vec<String>,
    pub priority: Priority,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequirementTemplate {
    pub id: String,
    pub name: String,
    pub description: String,
    pub builtin: bool,
    pub requirements: Vec<Requirement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinAssignment {
    pub pin_id: String,
    pub signal: Option<String>,
    pub peripheral_instance: Option<String>,
    pub peripheral_type: Option<String>,
    pub requirement_id: Option<String>,
    /// idle | peripheral | gpio | debug | crystal | risk | conflict
    pub category: String,
    pub remap_group: Option<String>,
    pub net_name: String,
    pub direction: String,
    pub pull: String,
    pub speed: String,
    pub output_type: String,
    pub notes: String,
    pub locked: bool,
}

fn default_rtc_source() -> String {
    "LSI".to_string()
}
fn default_usart_source() -> String {
    "PCLK2".to_string()
}
fn default_i2c_source() -> String {
    "PCLK1".to_string()
}
fn default_systick_div() -> u32 {
    1
}
fn default_lse_khz() -> f64 {
    32.768
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClockConfig {
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub targets_hz: HashMap<String, f64>,
    // New clock controls round-trip alongside legacy project fields.
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
    pub hse_enabled: bool,
    pub hse_mhz: f64,
    pub lse_enabled: bool,
    #[serde(default = "default_lse_khz")]
    pub lse_khz: f64,
    pub pll_source: String,    // HSI | HSE
    pub sysclk_source: String, // HSI | HSE | PLL | CK32K (WCH BLE)
    pub pllm: u32,
    pub plln: u32,
    pub pllp: u32, // WCH BLE stores the HCLK divisor here (32 encodes register value 0).
    pub pllq: u32,
    pub ahb_div: u32,
    pub apb1_div: u32,
    pub apb2_div: u32,
    #[serde(default = "default_systick_div")]
    pub systick_div: u32,
    #[serde(default = "default_rtc_source")]
    pub rtc_source: String, // HSE_RTC | LSE | LSI
    #[serde(default = "default_usart_source")]
    pub usart1_source: String, // PCLK2 | SYSCLK | HSI | LSE
    #[serde(default = "default_i2c_source")]
    pub i2c1_source: String, // PCLK1 | SYSCLK | HSI
    pub locked_nodes: Vec<String>,
    pub target_sysclk_mhz: f64,
    pub target_tolerance_pct: f64,
}

impl Default for ClockConfig {
    fn default() -> Self {
        Self {
            targets_hz: HashMap::new(),
            extra: HashMap::new(),
            hse_enabled: false,
            hse_mhz: 8.0,
            lse_enabled: false,
            lse_khz: 32.768,
            pll_source: "HSI".to_string(),
            sysclk_source: "PLL".to_string(),
            pllm: 8,
            plln: 168,
            pllp: 2,
            pllq: 7,
            ahb_div: 1,
            apb1_div: 4,
            apb2_div: 2,
            systick_div: 1,
            rtc_source: "LSI".to_string(),
            usart1_source: "PCLK2".to_string(),
            i2c1_source: "PCLK1".to_string(),
            locked_nodes: Vec::new(),
            target_sysclk_mhz: 168.0,
            target_tolerance_pct: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssignmentPrefs {
    /// fill_empty | adjust_unlocked | replan_all
    pub mode: String,
    pub preserve_debug: bool,
    pub avoid_boot_pins: bool,
    pub minimize_changes: bool,
    pub group_nearby: bool,
    pub prefer_side: Option<String>,
}

impl Default for AssignmentPrefs {
    fn default() -> Self {
        Self {
            mode: "fill_empty".to_string(),
            preserve_debug: true,
            avoid_boot_pins: true,
            minimize_changes: true,
            group_nearby: true,
            prefer_side: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectFile {
    pub schema_version: String,
    pub catalog_version: String,
    pub name: String,
    pub description: String,
    pub device_id: String,
    pub variant_id: Option<String>,
    pub requirements: Vec<Requirement>,
    pub pin_assignments: HashMap<String, PinAssignment>,
    pub clock_config: ClockConfig,
    pub assignment_prefs: AssignmentPrefs,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentProjectEntry {
    pub name: String,
    pub part_number: String,
    pub path: String,
    pub updated_at: String,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub default_project_dir: String,
    pub confirm_on_unsaved: bool,
    pub default_prefs: AssignmentPrefs,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MatchStatus {
    FullMatch,
    MeetsRequired,
    WithLimitations,
    Unsatisfiable,
    Unverified,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequirementCheckResult {
    pub requirement_id: String,
    pub purpose: String,
    pub priority: Priority,
    pub status: String, // ok | partial | limitation | fail | unverified
    pub assigned_instance: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceEvaluation {
    pub device_id: String,
    pub variant_id: Option<String>,
    pub status: MatchStatus,
    pub score: i32,
    pub estimated_remaining_gpio: i32,
    pub total_available_gpio: i32,
    pub summary: String,
    pub item_results: Vec<RequirementCheckResult>,
    pub limitations: Vec<String>,
    pub unverified_items: Vec<String>,
    pub preview_assignments: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelaxationOption {
    pub id: String,
    pub title: String,
    pub description: String,
    pub requirement_id: String,
    pub updated_mode: String,
    pub updated_params: Vec<String>,
    pub matching_devices: Vec<String>,
    pub improved_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ValidationIssue {
    pub id: String,
    /// error | warning | info
    pub severity: String,
    /// pin | clock | requirement | device
    pub source: String,
    pub title: String,
    pub detail: String,
    pub target_pin_id: Option<String>,
    pub target_clock_node: Option<String>,
    pub requirement_id: Option<String>,
    pub suggestion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoAssignCandidate {
    pub id: String,
    pub label: String,
    pub satisfied_count: usize,
    pub total_requirements: usize,
    pub change_count: usize,
    pub remaining_gpio: i32,
    pub score: i32,
    pub penalties: Vec<String>,
    pub assignments: HashMap<String, PinAssignment>,
    pub diff_summary: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClockNodeEval {
    pub id: String,
    pub label: String,
    pub freq_mhz: f64,
    pub min_mhz: Option<f64>,
    pub max_mhz: Option<f64>,
    pub target_mhz: Option<f64>,
    pub deviation_pct: Option<f64>,
    pub status: String, // ok | warning | error | unverified | disabled
    pub reason: Option<String>,
    pub upstream: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClockEvaluation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub graph: Option<serde_json::Value>,
    pub coverage: CoverageLevel,
    pub nodes: Vec<ClockNodeEval>,
    pub issues: Vec<ValidationIssue>,
    pub hse_pin_conflicts: Vec<String>,
    pub affected_if_hse_disabled: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClockSolveResult {
    pub found: bool,
    pub config: ClockConfig,
    pub actual_sysclk_mhz: f64,
    pub actual_usb_mhz: Option<f64>,
    pub changes: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeripheralResourceSummary {
    pub peripheral_type: String,
    pub label: String,
    pub total_instances: usize,
    pub used_instances: usize,
    pub free_instances: usize,
    pub assignable_now: usize,
    /// available | needs_pin_adjustment | exhausted
    pub availability_state: String,
    pub blocking_details: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceOverview {
    pub peripheral_summaries: Vec<PeripheralResourceSummary>,
    pub gpio_total: usize,
    pub gpio_used: usize,
    pub gpio_free: usize,
    pub gpio_internal: usize,
    pub gpio_unrouted: usize,
    pub category_counts: HashMap<String, usize>,
    pub requirement_results: Vec<RequirementCheckResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationItem {
    pub label: String,
    pub purpose: String,
    pub detail: String,
    pub old_pin: Option<String>,
    pub new_pin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationPreview {
    pub target_device_id: String,
    pub target_variant_id: Option<String>,
    pub target_part_number: String,
    pub preserved: Vec<MigrationItem>,
    pub needs_reassign: Vec<MigrationItem>,
    pub unsupported: Vec<MigrationItem>,
    pub unverified: Vec<MigrationItem>,
    pub migrated_project: ProjectFile,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathCheckResult {
    pub writable: bool,
    pub exists_duplicate: bool,
    pub full_path: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenProjectResponse {
    pub project: ProjectFile,
    pub file_path: String,
    pub catalog_version_mismatch: bool,
    pub current_catalog_version: String,
    pub version_diff_notes: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PeriphCounts {
    pub usb_hs: u32,
    pub usb_hs_builtin_phy: bool,
    pub usb_fs: u32,
    pub eth_rmii: u32,
    pub sdio: u32,
    pub uart: u32,
    pub i2c: u32,
    pub spi: u32,
    pub pwm: u32,
    pub can: u32,
    pub adc: u32,
    pub dac: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceSummary {
    pub id: String,
    pub part_number: String,
    pub vendor: String,
    pub series: String,
    pub core: String,
    pub max_freq_mhz: u32,
    pub category: DeviceCategory,
    pub package_name: String,
    pub package_type: String,
    pub pin_count: u32,
    pub gpio_count: u32,
    pub flash_kb: u32,
    pub ram_kb: u32,
    pub voltage_min: f32,
    pub voltage_max: f32,
    #[serde(default)]
    pub internal_mcu: Option<String>,
    #[serde(default)]
    pub variants: Vec<DeviceVariant>,
    pub coverage: DeviceCoverage,
    pub data_source: String,
    pub summary: String,
    #[serde(default)]
    pub periph_counts: PeriphCounts,
    #[serde(default)]
    pub shard: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogSourceInfo {
    pub name: String,
    pub vendor: String,
    pub rev: String,
    pub count: usize,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogMeta {
    pub catalog_version: String,
    pub generated_at: String,
    pub stm32_open_pin_data_rev: String,
    pub ch32_data_rev: String,
    #[serde(default)]
    pub espressif_kicad_rev: String,
    #[serde(default)]
    pub esp_hal_rev: String,
    pub stm32_mcu_count: usize,
    pub stm32_board_count: usize,
    pub ch32_mcu_count: usize,
    #[serde(default)]
    pub espressif_soc_count: usize,
    #[serde(default)]
    pub espressif_module_count: usize,
    #[serde(default)]
    pub espressif_board_count: usize,
    #[serde(default)]
    pub cmsis_radar_packs: usize,
    #[serde(default)]
    pub sources: Vec<CatalogSourceInfo>,
    #[serde(default)]
    pub total_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogIndexResponse {
    pub meta: CatalogMeta,
    pub devices: Vec<DeviceSummary>,
}
