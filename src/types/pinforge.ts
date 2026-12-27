export type DeviceCategory = "mcu_soc" | "module_core" | "dev_board";
export type CoverageLevel = "full" | "partial" | "missing";
export type Priority = "must" | "prefer" | "optional";
export type PinSide = "left" | "bottom" | "right" | "top" | "unrouted";
export type PinKind = "gpio" | "power" | "ground" | "reset" | "boot" | "clock" | "analog" | "special";
export type MatchStatus =
  | "full_match"
  | "meets_required"
  | "with_limitations"
  | "unsatisfiable"
  | "unverified";

export interface DeviceCoverage {
  clock_model: "generic" | "graph" | "partial_graph" | "reference";
  package: CoverageLevel;
  pins: CoverageLevel;
  conflict_rules: CoverageLevel;
  clock_tree: CoverageLevel;
}

export interface InternalPinReservation {
  pin_id: string;
  reason: string;
}

export interface DeviceVariant {
  id: string;
  name: string;
  flash_kb: number;
  ram_kb: number;
  psram_kb: number;
  internal_occupied_pins: InternalPinReservation[];
  notes: string[];
}

export interface AlternateFunction {
  signal: string;
  peripheral_instance: string;
  peripheral_type: string;
  category: string;
  remap_group: string | null;
  requires_clock: string | null;
  note: string | null;
}

export interface PinDefinition {
  id: string;
  physical_pin: string;
  gpio_name: string;
  internal_mcu_pin: string | null;
  side: PinSide;
  order: number;
  kind: PinKind;
  is_strapping: boolean;
  strapping_note: string | null;
  unrouted: boolean;
  internal_use: string | null;
  supported_directions: string[];
  supported_pulls: string[];
  supported_speeds: string[];
  supported_output_types: string[];
  functions: AlternateFunction[];
}

export interface SignalSpec {
  name: string;
  required: boolean;
  mode_tag: string | null;
}

export interface RemapGroupSpec {
  group_id: string;
  label: string;
  pins: Record<string, string>;
}

export interface PeripheralInstanceSpec {
  instance: string;
  peripheral_type: string;
  capabilities: string[];
  signals: SignalSpec[];
  remap_groups: RemapGroupSpec[];
  requires_hse: boolean;
  required_clock_mhz: number | null;
  clock_tolerance_pct: number | null;
  note: string | null;
}

export interface ClockSpec {
  hsi_mhz: number;
  lsi_khz: number;
  hse_min_mhz: number;
  hse_max_mhz: number;
  hse_default_mhz: number;
  hse_pins: string[];
  lse_pins: string[];
  max_sysclk_mhz: number;
  max_ahb_mhz: number;
  max_apb1_mhz: number;
  max_apb2_mhz: number;
  vco_min_mhz: number;
  vco_max_mhz: number;
  pllm_range: [number, number];
  plln_range: [number, number];
  pllp_options: number[];
  pllq_options: number[];
  usb_requires_48mhz: boolean;
  usb_tolerance_pct: number;
}

export interface PeriphCounts {
  usb_hs: number;
  usb_hs_builtin_phy: boolean;
  usb_fs: number;
  eth_rmii: number;
  sdio: number;
  uart: number;
  i2c: number;
  spi: number;
  pwm: number;
  can: number;
  adc: number;
  dac: number;
}

export interface DeviceSummary {
  id: string;
  part_number: string;
  vendor: string;
  series: string;
  core: string;
  max_freq_mhz: number;
  category: DeviceCategory;
  package_name: string;
  package_type: string;
  pin_count: number;
  gpio_count: number;
  flash_kb: number;
  ram_kb: number;
  voltage_min: number;
  voltage_max: number;
  internal_mcu: string | null;
  variants: DeviceVariant[];
  coverage: DeviceCoverage;
  data_source: string;
  summary: string;
  periph_counts: PeriphCounts;
  shard: string | null;
}

export interface CatalogSourceInfo {
  name: string;
  vendor: string;
  rev: string;
  count: number;
  url?: string;
}

export interface CatalogMeta {
  catalog_version: string;
  generated_at: string;
  stm32_open_pin_data_rev: string;
  ch32_data_rev: string;
  espressif_kicad_rev?: string;
  esp_hal_rev?: string;
  stm32_mcu_count: number;
  stm32_board_count: number;
  ch32_mcu_count: number;
  espressif_soc_count?: number;
  espressif_module_count?: number;
  espressif_board_count?: number;
  cmsis_radar_packs?: number;
  sources?: CatalogSourceInfo[];
  total_count: number;
}

export interface CatalogIndexResponse {
  meta: CatalogMeta;
  devices: DeviceSummary[];
}

export interface DeviceDefinition {
  id: string;
  part_number: string;
  vendor: string;
  series: string;
  core: string;
  max_freq_mhz: number;
  category: DeviceCategory;
  package_name: string;
  package_type: string;
  pin_count: number;
  flash_kb: number;
  ram_kb: number;
  voltage_min: number;
  voltage_max: number;
  internal_mcu: string | null;
  variants: DeviceVariant[];
  coverage: DeviceCoverage;
  data_source: string;
  summary: string;
  restrictions: string[];
  peripherals: PeripheralInstanceSpec[];
  pins: PinDefinition[];
  clock_spec: ClockSpec | null;
}

export interface Requirement {
  id: string;
  purpose: string;
  peripheral_type: string;
  count: number;
  mode: string;
  params: string[];
  priority: Priority;
}

export interface RequirementTemplate {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  requirements: Requirement[];
}

export interface PinAssignment {
  pin_id: string;
  signal: string | null;
  peripheral_instance: string | null;
  peripheral_type: string | null;
  requirement_id: string | null;
  category: string;
  remap_group: string | null;
  net_name: string;
  direction: string;
  pull: string;
  speed: string;
  output_type: string;
  notes: string;
  locked: boolean;
}

export interface ClockConfig {
  targets_hz?: Record<string, number>;
  profile?: string;
  hse_enabled: boolean;
  hse_mhz: number;
  lse_enabled: boolean;
  lse_khz: number;
  pll_source: "HSI" | "HSE" | string;
  sysclk_source: "HSI" | "HSE" | "PLL" | string;
  pllm: number;
  plln: number;
  pllp: number;
  pllq: number;
  ahb_div: number;
  apb1_div: number;
  apb2_div: number;
  systick_div: number;
  rtc_source: "HSE_RTC" | "LSE" | "LSI" | string;
  usart1_source: "PCLK2" | "SYSCLK" | "HSI" | "LSE" | string;
  i2c1_source: "PCLK1" | "SYSCLK" | "HSI" | string;
  locked_nodes: string[];
  target_sysclk_mhz: number;
  target_tolerance_pct: number;
}

export interface AssignmentPrefs {
  mode: "fill_empty" | "adjust_unlocked" | "replan_all" | string;
  preserve_debug: boolean;
  avoid_boot_pins: boolean;
  minimize_changes: boolean;
  group_nearby: boolean;
  prefer_side: string | null;
}

export interface ProjectFile {
  schema_version: string;
  catalog_version: string;
  name: string;
  description: string;
  device_id: string;
  variant_id: string | null;
  requirements: Requirement[];
  pin_assignments: Record<string, PinAssignment>;
  clock_config: ClockConfig;
  assignment_prefs: AssignmentPrefs;
  created_at: string;
  updated_at: string;
}

export interface RecentProjectEntry {
  name: string;
  part_number: string;
  path: string;
  updated_at: string;
  exists: boolean;
}

export interface AppSettings {
  default_project_dir: string;
  confirm_on_unsaved: boolean;
  default_prefs: AssignmentPrefs;
}

export interface RequirementCheckResult {
  requirement_id: string;
  purpose: string;
  priority: Priority;
  status: "ok" | "partial" | "limitation" | "fail" | "unverified" | string;
  assigned_instance: string | null;
  message: string;
}

export interface DeviceEvaluation {
  device_id: string;
  variant_id: string | null;
  status: MatchStatus;
  score: number;
  estimated_remaining_gpio: number;
  total_available_gpio: number;
  summary: string;
  item_results: RequirementCheckResult[];
  limitations: string[];
  unverified_items: string[];
  preview_assignments: string[];
}

export interface RelaxationOption {
  id: string;
  title: string;
  description: string;
  requirement_id: string;
  updated_mode: string;
  updated_params: string[];
  matching_devices: string[];
  improved_count: number;
}

export interface ValidationIssue {
  id: string;
  severity: "error" | "warning" | "info" | string;
  source: "pin" | "clock" | "requirement" | "device" | string;
  title: string;
  detail: string;
  target_pin_id: string | null;
  target_clock_node: string | null;
  requirement_id: string | null;
  suggestion: string | null;
}

export interface AutoAssignCandidate {
  id: string;
  label: string;
  satisfied_count: number;
  total_requirements: number;
  change_count: number;
  remaining_gpio: number;
  score: number;
  penalties: string[];
  assignments: Record<string, PinAssignment>;
  diff_summary: string[];
}

export interface ClockNodeEval {
  id: string;
  label: string;
  freq_mhz: number;
  min_mhz: number | null;
  max_mhz: number | null;
  target_mhz: number | null;
  deviation_pct: number | null;
  status: "ok" | "warning" | "error" | "unverified" | "disabled" | string;
  reason: string | null;
  upstream: string[];
}

export type ClockValue = number | boolean | string;

export interface ClockControl {
  id: string;
  kind: "osc" | "mux" | "mul" | "div" | "add" | "timer" | "output" | "gate";
  inputs: string[];
  label: string;
  field: string;
  tune: string;
  unit: number;
  hz: number;
  max: number;
  value_min: number;
  value_max: number;
  value_step: number;
  scale: number;
  offset: number;
  fit: boolean;
  fit_fine: boolean;
  lock: string;
  pins: string;
  pin_ids: string[];
  solve: boolean;
  bypassed: boolean;
  value: ClockValue | null;
  values: ClockValue[];
  allowed: ClockValue[];
}

export interface ClockGraph {
  scope: "main" | "partial" | "reference";
  id: string;
  system: string;
  usb: string | null;
  reference: string;
  reset: ClockConfig;
  controls: ClockControl[];
  layout: {
    size: [number, number];
    positions: Record<string, [number, number]>;
    routes?: Record<string, [number, number][]>;
  };
}

export interface ClockEvaluation {
  graph?: ClockGraph;
  coverage: CoverageLevel;
  nodes: ClockNodeEval[];
  issues: ValidationIssue[];
  hse_pin_conflicts: string[];
  affected_if_hse_disabled: string[];
}

export interface ClockSolveResult {
  found: boolean;
  config: ClockConfig;
  actual_sysclk_mhz: number;
  actual_usb_mhz: number | null;
  changes: string[];
  message: string;
}

export interface PeripheralResourceSummary {
  peripheral_type: string;
  label: string;
  total_instances: number;
  used_instances: number;
  free_instances: number;
  assignable_now: number;
  availability_state: "available" | "needs_pin_adjustment" | "exhausted" | string;
  blocking_details: string[];
}

export interface ResourceOverview {
  peripheral_summaries: PeripheralResourceSummary[];
  gpio_total: number;
  gpio_used: number;
  gpio_free: number;
  gpio_internal: number;
  gpio_unrouted: number;
  category_counts: Record<string, number>;
  requirement_results: RequirementCheckResult[];
}

export interface MigrationItem {
  label: string;
  purpose: string;
  detail: string;
  old_pin: string | null;
  new_pin: string | null;
}

export interface MigrationPreview {
  target_device_id: string;
  target_variant_id: string | null;
  target_part_number: string;
  preserved: MigrationItem[];
  needs_reassign: MigrationItem[];
  unsupported: MigrationItem[];
  unverified: MigrationItem[];
  migrated_project: ProjectFile;
}

export interface PathCheckResult {
  writable: boolean;
  exists_duplicate: boolean;
  full_path: string;
  message: string | null;
}

export interface OpenProjectResponse {
  project: ProjectFile;
  file_path: string;
  catalog_version_mismatch: boolean;
  current_catalog_version: string;
  version_diff_notes: string[];
}
