<template>
  <div class="editor-shell" @click="openMenu = null">
    <!-- Title Bar + Menu Bar + Exclusive 3-Workspace Switcher (Section 5) -->
    <header class="editor-header">
      <div class="header-top">
        <div class="title-info">
          <span class="app-badge">PinForge</span>
          <span class="proj-name">
            {{ store.project?.name }}
            <span v-if="store.isDirty" class="dirty-dot" title="有未保存修改">*</span>
          </span>
          <span class="part-badge mono">{{ store.fullPartNumber }}</span>
          <span v-if="store.filePath" class="path-crumb mono" :title="store.filePath">
            {{ store.filePath }}
          </span>
          <span v-else class="path-crumb">未保存（按 Ctrl+S 选择路径保存）</span>
        </div>

        <!-- Exclusive 3 Workspace Tabs (NO persistent device selector tab or filter bar!) -->
        <div class="workspace-tabs">
          <button
            class="ws-tab"
            :class="{ active: store.activeEditorTab === 'pins' }"
            @click="store.activeEditorTab = 'pins'"
          >
            <Cpu :size="14" />
            <span>引脚配置</span>
          </button>
          <button
            class="ws-tab"
            :class="{ active: store.activeEditorTab === 'clock' }"
            @click="store.activeEditorTab = 'clock'"
          >
            <Clock :size="14" />
            <span>时钟树</span>
          </button>
          <button
            class="ws-tab"
            :class="{ active: store.activeEditorTab === 'overview' }"
            @click="store.activeEditorTab = 'overview'"
          >
            <BarChart3 :size="14" />
            <span>资源总览</span>
            <span v-if="store.errorCount > 0" class="err-pill">{{ store.errorCount }}</span>
          </button>
        </div>

        <div class="quick-actions">
          <button class="btn-sm" :disabled="!store.canUndo" title="撤销 (Ctrl+Z)" @click="store.undo()">
            <Undo2 :size="14" />
          </button>
          <button class="btn-sm" :disabled="!store.canRedo" title="重做 (Ctrl+Y)" @click="store.redo()">
            <Redo2 :size="14" />
          </button>
          <button class="btn-sm btn-primary" title="保存 (Ctrl+S)" @click="store.saveCurrentProject()">
            <Save :size="14" />
            <span>保存</span>
          </button>
        </div>
      </div>

      <!-- Standard 6 Menus: 文件 编辑 视图 方案 工具 帮助 -->
      <nav class="menu-bar" @click.stop>
        <div v-for="menu in menus" :key="menu.id" class="menu-wrap">
          <button
            class="menu-trigger"
            :class="{ open: openMenu === menu.id }"
            @click="openMenu = openMenu === menu.id ? null : menu.id"
          >
            {{ menu.label }}
          </button>
          <div v-if="openMenu === menu.id" class="menu-dropdown">
            <template v-for="(item, idx) in menu.items" :key="idx">
              <div v-if="item.divider" class="menu-divider" />
              <button
                v-else
                class="menu-item"
                :disabled="item.disabled?.()"
                @click="runMenuAction(item.action)"
              >
                <span>{{ item.label }}</span>
                <span v-if="item.shortcut" class="shortcut mono">{{ item.shortcut }}</span>
              </button>
            </template>
          </div>
        </div>
      </nav>
    </header>

    <!-- Single Active Workspace Area -->
    <main class="editor-main">
      <PinoutWorkspace
        v-if="store.activeEditorTab === 'pins'"
        ref="pinoutRef"
      />
      <ClockTreeWorkspace
        v-else-if="store.activeEditorTab === 'clock'"
        ref="clockRef"
      />
      <ResourceOverviewWorkspace
        v-else-if="store.activeEditorTab === 'overview'"
      />
    </main>

    <!-- Help & Legend Modal -->
    <div v-if="showHelpModal" class="modal-backdrop">
      <div class="modal-card" style="width: 520px">
        <div class="modal-header">
          <h3>快捷键与颜色图例</h3>
          <button class="btn-ghost btn-sm" @click="showHelpModal = false"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <h4 style="margin-top: 0">快捷键</h4>
          <ul class="help-list mono">
            <li>Ctrl + S ：保存方案 (.pforge)</li>
            <li>Ctrl + Shift + S ：另存为独立方案</li>
            <li>Ctrl + O ：打开已有方案（跳过向导直接进入编辑器）</li>
            <li>Ctrl + Z / Ctrl + Y ：撤销 / 重做（批量变更视为一次操作）</li>
          </ul>
          <h4>引脚语义颜色与标识</h4>
          <div class="legend-grid">
            <span><i style="background:#94a3b8" /> 空闲</span>
            <span><i style="background:#16a34a" /> 外设功能</span>
            <span><i style="background:#2563eb" /> 普通 GPIO</span>
            <span><i style="background:#9333ea" /> 调试接口</span>
            <span><i style="background:#d97706" /> 外部晶振</span>
            <span><i style="background:#ea580c" /> 启动/风险脚</span>
            <span><i style="background:#dc2626" /> 引脚冲突</span>
            <span><i style="background:repeating-linear-gradient(45deg,#e2e8f0,#e2e8f0 3px,#64748b 3px,#64748b 5px)" /> 内部占用</span>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-primary" @click="showHelpModal = false">知道了</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { BarChart3, Clock, Cpu, Redo2, Save, Undo2, X } from "lucide-vue-next";
import { backend } from "@/api/backend";
import ClockTreeWorkspace from "@/components/editor/ClockTreeWorkspace.vue";
import PinoutWorkspace from "@/components/editor/PinoutWorkspace.vue";
import ResourceOverviewWorkspace from "@/components/editor/ResourceOverviewWorkspace.vue";
import { useAppStore } from "@/stores/app";

const store = useAppStore();
const openMenu = ref<string | null>(null);
const showHelpModal = ref(false);
const pinoutRef = ref<InstanceType<typeof PinoutWorkspace> | null>(null);
const clockRef = ref<InstanceType<typeof ClockTreeWorkspace> | null>(null);

interface MenuItem {
  label?: string;
  shortcut?: string;
  divider?: boolean;
  disabled?: () => boolean;
  action?: () => void | Promise<void>;
}

const menus: { id: string; label: string; items: MenuItem[] }[] = [
  {
    id: "file",
    label: "文件",
    items: [
      { label: "新建方案...", action: () => store.startCreateWizard() },
      { label: "打开方案...", shortcut: "Ctrl+O", action: () => store.openProjectViaDialog() },
      { divider: true },
      { label: "保存", shortcut: "Ctrl+S", action: () => store.saveCurrentProject() },
      { label: "另存为...", shortcut: "Ctrl+Shift+S", action: () => store.saveProjectAs() },
      { divider: true },
      { label: "导出 CSV 引脚表...", action: () => exportCsv() },
      { label: "导出 SVG 封装图...", action: () => exportSvg() },
      { label: "导出 PNG 封装图...", action: () => exportPng() },
      { divider: true },
      { label: "返回启动首页", action: () => returnHome() },
    ],
  },
  {
    id: "edit",
    label: "编辑",
    items: [
      { label: "撤销", shortcut: "Ctrl+Z", disabled: () => !store.canUndo, action: () => store.undo() },
      { label: "重做", shortcut: "Ctrl+Y", disabled: () => !store.canRedo, action: () => store.redo() },
      { divider: true },
      { label: "清除全部未锁定引脚", action: () => clearUnlockedPins() },
    ],
  },
  {
    id: "view",
    label: "视图",
    items: [
      { label: "切换左侧外设树", action: () => { store.showLeftPanel = !store.showLeftPanel; } },
      { label: "切换右侧引脚属性栏", action: () => { store.showRightPanel = !store.showRightPanel; } },
      { label: "切换底部问题面板", action: () => { store.showBottomPanel = !store.showBottomPanel; } },
      { divider: true },
      { label: "顺时针旋转封装 90°", action: () => { store.canvasRotation = (store.canvasRotation + 90) % 360; } },
      { label: "重置封装缩放与平移", action: () => { store.canvasZoom = 1; store.canvasPanX = 0; store.canvasPanY = 0; store.canvasRotation = 0; } },
    ],
  },
  {
    id: "plan",
    label: "方案",
    items: [
      { label: "更换器件...", action: () => store.enterDeviceSelector("replace") },
      { label: "另存为并更换器件...", action: () => store.enterDeviceSelector("save-as-replace") },
    ],
  },
  {
    id: "tools",
    label: "工具",
    items: [
      { label: "自动分配引脚...", action: () => triggerAutoAssign() },
      { label: "时钟树自动计算...", action: () => triggerClockSolve() },
      { divider: true },
      { label: "立即重新验证全部约束", action: () => store.refreshValidation() },
    ],
  },
  {
    id: "help",
    label: "帮助",
    items: [
      { label: "快捷键与颜色图例", action: () => { showHelpModal.value = true; } },
      { label: "关于 PinForge v0.1", action: () => store.notify("PinForge v0.1 · 跨厂商 MCU 选型、引脚规划与时钟验证工具") },
    ],
  },
];

async function runMenuAction(fn?: () => void | Promise<void>) {
  openMenu.value = null;
  if (fn) await fn();
}

function returnHome() {
  if (store.isDirty && !window.confirm("当前方案有未保存的修改，确定返回启动首页吗？")) {
    return;
  }
  store.page = "home";
  store.refreshRecent();
}

async function clearUnlockedPins() {
  await store.commitProjectMutation("清除全部未锁定引脚", (proj) => {
    for (const [pid, a] of Object.entries(proj.pin_assignments)) {
      if (!a.locked) delete proj.pin_assignments[pid];
    }
  });
  store.notify("已清除所有未锁定引脚（已锁定引脚保留不变）");
}

function triggerAutoAssign() {
  store.activeEditorTab = "pins";
  setTimeout(() => pinoutRef.value?.openAutoAssign(), 40);
}

function triggerClockSolve() {
  store.activeEditorTab = "clock";
  setTimeout(() => clockRef.value?.runClockAutoSolve(), 40);
}

async function exportCsv() {
  if (!store.project) return;
  const path = await backend.pickExportFile("导出 CSV 引脚表", `${store.project.name}_pinout`, "csv");
  if (!path) return;
  try {
    await backend.exportCsv(store.project, path);
    store.notify(`已导出 CSV 引脚表至 ${path}`, "success");
  } catch (err) {
    store.notify(String(err), "error");
  }
}

async function ensurePinSvgMarkup(): Promise<string | null> {
  if (store.activeEditorTab !== "pins") {
    store.activeEditorTab = "pins";
    await new Promise((r) => setTimeout(r, 80));
  }
  return pinoutRef.value?.getSvgMarkup() || null;
}

async function exportSvg() {
  if (!store.project) return;
  const markup = await ensurePinSvgMarkup();
  if (!markup) {
    store.notify("请先切换到封装视图（非映射表）后再导出 SVG", "error");
    return;
  }
  const path = await backend.pickExportFile("导出 SVG 封装图", `${store.project.name}_package`, "svg");
  if (!path) return;
  try {
    await backend.exportSvg(markup, path);
    store.notify(`已导出 SVG 封装图至 ${path}`, "success");
  } catch (err) {
    store.notify(String(err), "error");
  }
}

async function exportPng() {
  if (!store.project) return;
  const markup = await ensurePinSvgMarkup();
  if (!markup) {
    store.notify("请先切换到封装视图（非映射表）后再导出 PNG", "error");
    return;
  }
  const path = await backend.pickExportFile("导出 PNG 封装图", `${store.project.name}_package`, "png");
  if (!path) return;

  try {
    const svgBlob = new Blob([markup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 2200;
    canvas.height = 1680;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png")
    );
    if (!pngBlob) throw new Error("PNG 渲染失败");
    const buf = new Uint8Array(await pngBlob.arrayBuffer());
    await backend.exportPng(Array.from(buf), path);
    store.notify(`已导出高清 PNG 封装图至 ${path}`, "success");
  } catch (err) {
    store.notify(`PNG 导出失败: ${String(err)}`, "error");
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  if (key === "s" && e.shiftKey) {
    e.preventDefault();
    store.saveProjectAs();
  } else if (key === "s") {
    e.preventDefault();
    store.saveCurrentProject();
  } else if (key === "o") {
    e.preventDefault();
    store.openProjectViaDialog();
  } else if (key === "z" && e.shiftKey) {
    e.preventDefault();
    store.redo();
  } else if (key === "z") {
    e.preventDefault();
    store.undo();
  } else if (key === "y") {
    e.preventDefault();
    store.redo();
  }
}

onMounted(() => window.addEventListener("keydown", onKeyDown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeyDown));
</script>

<style scoped>
.editor-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-app);
}

.editor-header {
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.header-top {
  height: 46px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border);
}

.title-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.app-badge {
  background: #0f172a;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
}

.proj-name {
  font-weight: 700;
  font-size: 14px;
  white-space: nowrap;
}

.dirty-dot {
  color: #dc2626;
  margin-left: 2px;
}

.part-badge {
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid #bfdbfe;
  padding: 1px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.path-crumb {
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-tabs {
  display: flex;
  background: var(--bg-muted);
  padding: 3px;
  border-radius: 7px;
  gap: 3px;
}

.ws-tab {
  border: none;
  background: transparent;
  padding: 5px 14px;
  border-radius: 5px;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.ws-tab.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: var(--shadow-sm);
}

.err-pill {
  background: #dc2626;
  color: #fff;
  border-radius: 999px;
  font-size: 10.5px;
  padding: 0 5px;
  font-weight: 700;
}

.quick-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.menu-bar {
  height: 30px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 2px;
  background: var(--bg-subtle);
}

.menu-wrap {
  position: relative;
}

.menu-trigger {
  border: none;
  background: transparent;
  padding: 3px 10px;
  font-size: 12px;
  border-radius: 4px;
  color: var(--text-primary);
}

.menu-trigger:hover,
.menu-trigger.open {
  background: var(--bg-muted);
}

.menu-dropdown {
  position: absolute;
  top: 28px;
  left: 0;
  min-width: 220px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  padding: 4px;
  z-index: 200;
  display: flex;
  flex-direction: column;
}

.menu-item {
  border: none;
  background: transparent;
  justify-content: space-between;
  padding: 6px 10px;
  border-radius: 4px;
  font-size: 12.5px;
  text-align: left;
  width: 100%;
}

.menu-item:hover:not(:disabled) {
  background: var(--accent-soft);
  color: var(--accent);
}

.menu-divider {
  height: 1px;
  background: var(--border);
  margin: 4px 2px;
}

.shortcut {
  font-size: 11px;
  color: var(--text-muted);
}

.editor-main {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.help-list {
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.9;
}

.legend-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  font-size: 12.5px;
}

.legend-grid span {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.legend-grid i {
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  border: 1px solid rgba(15, 23, 42, 0.2);
}
</style>
