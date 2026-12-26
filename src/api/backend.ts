import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  AssignmentPrefs,
  AutoAssignCandidate,
  CatalogIndexResponse,
  ClockEvaluation,
  ClockConfig,
  ClockSolveResult,
  DeviceDefinition,
  DeviceEvaluation,
  MigrationPreview,
  OpenProjectResponse,
  PathCheckResult,
  ProjectFile,
  RecentProjectEntry,
  RelaxationOption,
  Requirement,
  RequirementTemplate,
  ResourceOverview,
  ValidationIssue,
} from "@/types/pinforge";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const backend = {
  getCatalog: () => invoke<DeviceDefinition[]>("get_catalog"),

  getCatalogIndex: () => invoke<CatalogIndexResponse>("get_catalog_index"),

  getDevicesBatch: (ids: string[]) =>
    invoke<DeviceDefinition[]>("get_devices_batch", { ids }),

  evaluateSingleDevice: (
    deviceId: string,
    variantId: string | null,
    requirements: Requirement[]
  ) =>
    invoke<DeviceEvaluation>("evaluate_single_device", {
      deviceId,
      variantId,
      requirements,
    }),

  getResolvedDevice: (deviceId: string, variantId: string | null) =>
    invoke<DeviceDefinition>("get_resolved_device", {
      deviceId,
      variantId,
    }),

  getTemplates: () => invoke<RequirementTemplate[]>("get_templates"),

  saveTemplate: (template: RequirementTemplate) =>
    invoke<RequirementTemplate[]>("save_template", { template }),

  getRecentProjects: () => invoke<RecentProjectEntry[]>("get_recent_projects"),

  removeRecent: (path: string) =>
    invoke<RecentProjectEntry[]>("remove_recent", { path }),

  relocateRecent: (oldPath: string, newPath: string) =>
    invoke<RecentProjectEntry[]>("relocate_recent", { oldPath, newPath }),

  getSettings: () => invoke<AppSettings>("get_settings"),

  updateSettings: (settings: AppSettings) =>
    invoke<void>("update_settings", { settings }),

  checkSavePath: (directory: string, projectName: string) =>
    invoke<PathCheckResult>("check_save_path", { directory, projectName }),

  evaluateCatalog: (
    requirements: Requirement[],
    variantSelections: Record<string, string>
  ) =>
    invoke<DeviceEvaluation[]>("evaluate_catalog", {
      requirements,
      variantSelections,
    }),

  getRelaxationOptions: (requirements: Requirement[]) =>
    invoke<RelaxationOption[]>("get_relaxation_options", { requirements }),

  createUnsavedProject: (params: {
    deviceId: string;
    variantId: string | null;
    requirements: Requirement[];
  }) => invoke<ProjectFile>("create_unsaved_project", params),

  createNewProject: (params: {
    name: string;
    description: string;
    directory: string;
    deviceId: string;
    variantId: string | null;
    requirements: Requirement[];
  }) => invoke<[ProjectFile, string]>("create_new_project", params),

  saveProject: (project: ProjectFile, filePath: string, allowOverwrite = true) =>
    invoke<string>("save_project", { project, filePath, allowOverwrite }),

  openProject: (filePath: string) =>
    invoke<OpenProjectResponse>("open_project", { filePath }),

  validateCurrentProject: (project: ProjectFile) =>
    invoke<ValidationIssue[]>("validate_current_project", { project }),

  runAutoAssign: (project: ProjectFile, prefs: AssignmentPrefs) =>
    invoke<AutoAssignCandidate[]>("run_auto_assign", { project, prefs }),

  evaluateProjectClock: (project: ProjectFile) =>
    invoke<ClockEvaluation>("evaluate_project_clock", { project }),

  editClockNode: (project: ProjectFile, field: string, value: string | number | boolean) =>
    invoke<ClockConfig>("edit_clock_node", { project, field, value }),

  autoSolveClock: (project: ProjectFile, requireUsb48mhz: boolean) =>
    invoke<ClockSolveResult>("auto_solve_clock", { project, requireUsb48mhz }),

  getResourceOverview: (project: ProjectFile) =>
    invoke<ResourceOverview>("get_resource_overview", { project }),

  previewMigration: (params: {
    project: ProjectFile;
    targetDeviceId: string;
    targetVariantId: string | null;
    inheritRequirements: boolean;
    inheritAssignments: boolean;
  }) => invoke<MigrationPreview>("preview_migration", params),

  exportCsv: (project: ProjectFile, filePath: string) =>
    invoke<string>("export_csv", { project, filePath }),

  exportSvg: (svgContent: string, filePath: string) =>
    invoke<string>("export_svg", { svgContent, filePath }),

  exportPng: (pngBytes: number[], filePath: string) =>
    invoke<string>("export_png", { pngBytes, filePath }),

  pickDirectory: async (defaultPath?: string): Promise<string | null> => {
    const selected = await dialogOpen({
      directory: true,
      multiple: false,
      defaultPath,
      title: "选择方案保存位置",
    });
    return typeof selected === "string" ? selected : null;
  },

  pickOpenProjectFile: async (): Promise<string | null> => {
    const selected = await dialogOpen({
      multiple: false,
      title: "打开 PinForge 方案文件",
      filters: [{ name: "PinForge 方案", extensions: ["pforge"] }],
    });
    return typeof selected === "string" ? selected : null;
  },

  pickSaveProjectFile: async (defaultName?: string): Promise<string | null> => {
    const selected = await dialogSave({
      title: "另存为 PinForge 方案",
      defaultPath: defaultName ? `${defaultName}.pforge` : "project.pforge",
      filters: [{ name: "PinForge 方案", extensions: ["pforge"] }],
    });
    return selected;
  },

  pickExportFile: async (
    title: string,
    defaultName: string,
    ext: string
  ): Promise<string | null> => {
    return dialogSave({
      title,
      defaultPath: `${defaultName}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
  },
};
