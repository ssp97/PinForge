import { defineStore } from "pinia";
import { backend } from "@/api/backend";
import type {
  AppSettings,
  CatalogMeta,
  ClockConfig,
  ClockEvaluation,
  DeviceCategory,
  DeviceDefinition,
  DeviceEvaluation,
  DeviceSummary,
  OpenProjectResponse,
  PinAssignment,
  ProjectFile,
  RecentProjectEntry,
  Requirement,
  RequirementTemplate,
  ResourceOverview,
  ValidationIssue,
} from "@/types/pinforge";

export type AppPage =
  | "home"
  | "create-step1"
  | "device-selector"
  | "editor"
  | "library"
  | "settings";

export type SelectorMode = "create" | "replace" | "save-as-replace";
export type EditorTab = "pins" | "clock" | "overview";

export interface HardwarePeriphFilter {
  usbHsMin: number;
  usbHsBuiltinPhy: boolean;
  usbFsMin: number;
  ethMin: number;
  sdioMin: number;
  uartMin: number;
  i2cMin: number;
  spiMin: number;
  pwmMin: number;
}

export interface CreateDraft {
  name: string;
  directory: string;
  description: string;
  category: DeviceCategory;
  searchQuery: string;
  requirements: Requirement[];
  selectedDeviceId: string | null;
  selectedVariants: Record<string, string>;
  compareIds: string[];
  filtersExpanded: boolean;
  vendorFilter: string;
  seriesFilter: string;
  coreFilter: string;
  packageFilter: string;
  minPins: number | null;
  minFlashKb: number | null;
  minRamKb: number | null;
  voltageFilter: string;
  periphFilters: HardwarePeriphFilter;
}

export interface ToastMessage {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
}

interface UndoEntry {
  label: string;
  pin_assignments: Record<string, PinAssignment>;
  clock_config: ClockConfig;
  requirements: Requirement[];
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

export const useAppStore = defineStore("app", {
  state: () => ({
    page: "home" as AppPage,
    selectorMode: "create" as SelectorMode,

    // Global data
    catalog: [] as DeviceSummary[],
    catalogMeta: null as CatalogMeta | null,
    deviceDetailCache: {} as Record<string, DeviceDefinition>,
    templates: [] as RequirementTemplate[],
    recentProjects: [] as RecentProjectEntry[],
    settings: {
      default_project_dir: "",
      confirm_on_unsaved: true,
      default_prefs: {
        mode: "fill_empty",
        preserve_debug: true,
        avoid_boot_pins: true,
        minimize_changes: true,
        group_nearby: true,
        prefer_side: null,
      },
    } as AppSettings,

    // Create wizard & device selector persistent draft
    draft: {
      name: "",
      directory: "",
      description: "",
      category: "mcu_soc" as DeviceCategory,
      searchQuery: "",
      requirements: [] as Requirement[],
      selectedDeviceId: null as string | null,
      selectedVariants: {} as Record<string, string>,
      compareIds: [] as string[],
      filtersExpanded: false,
      vendorFilter: "",
      seriesFilter: "",
      coreFilter: "",
      packageFilter: "",
      minPins: null as number | null,
      minFlashKb: null as number | null,
      minRamKb: null as number | null,
      voltageFilter: "",
      periphFilters: {
        usbHsMin: 0,
        usbHsBuiltinPhy: false,
        usbFsMin: 0,
        ethMin: 0,
        sdioMin: 0,
        uartMin: 0,
        i2cMin: 0,
        spiMin: 0,
        pwmMin: 0,
      } as HardwarePeriphFilter,
    } as CreateDraft,

    evaluations: {} as Record<string, DeviceEvaluation>,

    // Active editor project
    project: null as ProjectFile | null,
    filePath: null as string | null,
    resolvedDevice: null as DeviceDefinition | null,
    isDirty: false,
    activeEditorTab: "pins" as EditorTab,

    // Live analysis
    issues: [] as ValidationIssue[],
    clockEval: null as ClockEvaluation | null,
    resourceOverview: null as ResourceOverview | null,

    // Editor view state (preserved across tab switches!)
    selectedPinId: null as string | null,
    highlightedClockNode: null as string | null,
    canvasZoom: 1,
    canvasPanX: 0,
    canvasPanY: 0,
    canvasRotation: 0,
    showLeftPanel: true,
    showRightPanel: true,
    showBottomPanel: true,

    // Undo / Redo history
    history: [] as UndoEntry[],
    historyIndex: -1,

    // Catalog version mismatch warning on open
    versionMismatchModal: null as OpenProjectResponse | null,

    // Notifications
    toasts: [] as ToastMessage[],
    toastCounter: 1,
  }),

  getters: {
    canUndo(state): boolean {
      return state.historyIndex > 0;
    },
    canRedo(state): boolean {
      return state.historyIndex >= 0 && state.historyIndex < state.history.length - 1;
    },
    fullPartNumber(state): string {
      if (!state.resolvedDevice) return state.project?.device_id || "";
      if (state.project?.variant_id) {
        return `${state.resolvedDevice.part_number}-${state.project.variant_id}`;
      }
      return state.resolvedDevice.part_number;
    },
    errorCount(state): number {
      return state.issues.filter((i) => i.severity === "error").length;
    },
    warningCount(state): number {
      return state.issues.filter((i) => i.severity === "warning").length;
    },
  },

  actions: {
    notify(text: string, kind: "info" | "success" | "error" = "info") {
      const id = this.toastCounter++;
      this.toasts.push({ id, text, kind });
      setTimeout(() => {
        this.toasts = this.toasts.filter((t) => t.id !== id);
      }, 3600);
    },

    async bootstrap() {
      try {
        const [catalogIdx, templates, recent, settings] = await Promise.all([
          backend.getCatalogIndex(),
          backend.getTemplates(),
          backend.getRecentProjects(),
          backend.getSettings(),
        ]);
        this.catalog = catalogIdx.devices;
        this.catalogMeta = catalogIdx.meta;
        this.templates = templates;
        this.recentProjects = recent;
        this.settings = settings;
        if (!this.draft.directory) {
          this.draft.directory = settings.default_project_dir;
        }
      } catch (err) {
        this.notify(`初始化失败: ${String(err)}`, "error");
      }
    },

    async ensureDeviceDetail(
      deviceId: string,
      variantId: string | null = null
    ): Promise<DeviceDefinition | null> {
      const key = variantId ? `${deviceId}::${variantId}` : deviceId;
      if (this.deviceDetailCache[key]) {
        return this.deviceDetailCache[key];
      }
      try {
        const dev = await backend.getResolvedDevice(deviceId, variantId);
        this.deviceDetailCache[key] = dev;
        return dev;
      } catch {
        return null;
      }
    },

    async refreshRecent() {
      this.recentProjects = await backend.getRecentProjects();
    },

    async startCreateWizard() {
      this.selectorMode = "create";
      this.draft = {
        name: "Untitled",
        directory: this.settings.default_project_dir,
        description: "",
        category: "mcu_soc",
        searchQuery: "",
        requirements: [],
        selectedDeviceId: null,
        selectedVariants: {},
        compareIds: [],
        filtersExpanded: true,
        vendorFilter: "",
        seriesFilter: "",
        coreFilter: "",
        packageFilter: "",
        minPins: null,
        minFlashKb: null,
        minRamKb: null,
        voltageFilter: "",
        periphFilters: {
          usbHsMin: 0,
          usbHsBuiltinPhy: false,
          usbFsMin: 0,
          ethMin: 0,
          sdioMin: 0,
          uartMin: 0,
          i2cMin: 0,
          spiMin: 0,
          pwmMin: 0,
        },
      };
      this.page = "device-selector";
      await this.evaluateSelectorCatalog();
    },

    cancelWizard() {
      // Discards draft cleanly without touching disk
      if (this.selectorMode === "create") {
        this.page = "home";
      } else {
        this.page = "editor";
      }
    },

    async enterDeviceSelector(mode: SelectorMode) {
      this.selectorMode = mode;
      if (mode !== "create" && this.project) {
        this.draft.requirements = deepClone(this.project.requirements);
        this.draft.selectedDeviceId = null;
        this.draft.compareIds = [];
        this.draft.searchQuery = "";
      }
      this.page = "device-selector";
      await this.evaluateSelectorCatalog();
    },

    async evaluateSelectorCatalog() {
      try {
        const list = await backend.evaluateCatalog(
          this.draft.requirements,
          this.draft.selectedVariants
        );
        const map: Record<string, DeviceEvaluation> = {};
        for (const ev of list) {
          map[ev.device_id] = ev;
        }
        this.evaluations = map;
      } catch (err) {
        this.notify(`器件匹配计算失败: ${String(err)}`, "error");
      }
    },

    async loadIntoEditor(project: ProjectFile, filePath: string | null, dirty = false) {
      const device = await backend.getResolvedDevice(
        project.device_id,
        project.variant_id
      );
      this.project = deepClone(project);
      this.filePath = filePath;
      this.resolvedDevice = device;
      this.isDirty = dirty;
      this.activeEditorTab = "pins";
      this.selectedPinId = null;
      this.highlightedClockNode = null;
      this.canvasZoom = 1;
      this.canvasPanX = 0;
      this.canvasPanY = 0;
      this.canvasRotation = 0;

      // Reset undo stack with initial committed state
      this.history = [
        {
          label: "初始状态",
          pin_assignments: deepClone(project.pin_assignments),
          clock_config: deepClone(project.clock_config),
          requirements: deepClone(project.requirements),
        },
      ];
      this.historyIndex = 0;
      this.page = "editor";
      await this.refreshValidation();
      await this.refreshRecent();
    },

    async openProjectFromPath(filePath: string) {
      try {
        const res = await backend.openProject(filePath);
        if (res.catalog_version_mismatch) {
          this.versionMismatchModal = res;
        }
        await this.loadIntoEditor(res.project, res.file_path, false);
        this.notify(`已打开方案「${res.project.name}」`, "success");
      } catch (err) {
        this.notify(String(err), "error");
      }
    },

    async openProjectViaDialog() {
      const path = await backend.pickOpenProjectFile();
      if (path) {
        await this.openProjectFromPath(path);
      }
    },

    /** Commit a project mutation as ONE atomic Undo step */
    async commitProjectMutation(
      label: string,
      mutator: (proj: ProjectFile) => void
    ) {
      if (!this.project) return;
      mutator(this.project);
      this.project.updated_at = new Date().toISOString();
      this.isDirty = true;

      // Truncate redo tail & push snapshot
      this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push({
        label,
        pin_assignments: deepClone(this.project.pin_assignments),
        clock_config: deepClone(this.project.clock_config),
        requirements: deepClone(this.project.requirements),
      });
      if (this.history.length > 80) {
        this.history.shift();
      }
      this.historyIndex = this.history.length - 1;

      await this.refreshValidation();
    },

    async undo() {
      if (!this.canUndo || !this.project) return;
      this.historyIndex--;
      const snap = this.history[this.historyIndex];
      this.project.pin_assignments = deepClone(snap.pin_assignments);
      this.project.clock_config = deepClone(snap.clock_config);
      this.project.requirements = deepClone(snap.requirements);
      this.isDirty = true;
      await this.refreshValidation();
      this.notify(`已撤销：${this.history[this.historyIndex + 1]?.label || ""}`);
    },

    async redo() {
      if (!this.canRedo || !this.project) return;
      this.historyIndex++;
      const snap = this.history[this.historyIndex];
      this.project.pin_assignments = deepClone(snap.pin_assignments);
      this.project.clock_config = deepClone(snap.clock_config);
      this.project.requirements = deepClone(snap.requirements);
      this.isDirty = true;
      await this.refreshValidation();
      this.notify(`已重做：${snap.label}`);
    },

    async refreshValidation() {
      if (!this.project) return;
      try {
        const [issues, clockEval, overview] = await Promise.all([
          backend.validateCurrentProject(this.project),
          backend.evaluateProjectClock(this.project),
          backend.getResourceOverview(this.project),
        ]);
        this.issues = issues;
        this.clockEval = clockEval;
        this.resourceOverview = overview;
      } catch (err) {
        this.notify(`约束检查失败: ${String(err)}`, "error");
      }
    },

    async saveCurrentProject() {
      if (!this.project) return;
      if (!this.filePath) {
        await this.saveProjectAs();
        return;
      }
      try {
        await backend.saveProject(this.project, this.filePath, true);
        this.isDirty = false;
        await this.refreshRecent();
        this.notify("方案已保存", "success");
      } catch (err) {
        this.notify(`保存失败: ${String(err)}`, "error");
      }
    },

    async saveProjectAs() {
      if (!this.project) return;
      const defaultStem =
        this.project.name && this.project.name !== "Untitled"
          ? this.project.name
          : this.fullPartNumber || "project";
      const target = await backend.pickSaveProjectFile(defaultStem);
      if (!target) return;
      try {
        const newName = target
          .replace(/^.*[\\/]/, "")
          .replace(/\.pforge$/i, "");
        const copy = deepClone(this.project);
        if (newName) copy.name = newName;
        await backend.saveProject(copy, target, true);
        this.project = copy;
        this.filePath = target;
        this.isDirty = false;
        await this.refreshRecent();
        this.notify(`已保存至 ${target}`, "success");
      } catch (err) {
        this.notify(`保存失败: ${String(err)}`, "error");
      }
    },

    jumpToIssue(issue: ValidationIssue) {
      if (issue.target_clock_node && !issue.target_pin_id) {
        this.activeEditorTab = "clock";
        this.highlightedClockNode = issue.target_clock_node;
      } else if (issue.target_pin_id) {
        this.activeEditorTab = "pins";
        this.selectedPinId = issue.target_pin_id;
      } else if (issue.source === "clock") {
        this.activeEditorTab = "clock";
      } else {
        this.activeEditorTab = "pins";
      }
    },
  },
});
