<template>
  <div class="pinout-layout">
    <div class="main-split">
      <!-- Left Collapsible Peripheral Tree -->
      <aside v-if="store.showLeftPanel" class="left-panel">
        <div class="panel-header">
          <span>外设与信号树</span>
          <button class="btn-sm btn-primary" @click="openAutoAssign">
            <Wand2 :size="13" />
            <span>自动分配</span>
          </button>
        </div>

        <div class="tree-search">
          <input
            v-model="treeQuery"
            type="text"
            placeholder="搜索实例、信号、网络名..."
            style="width: 100%"
          />
        </div>

        <div v-if="activeSignal" class="active-sig-banner">
          <div>
            正在放置：<strong class="mono">{{ activeSignal.instance }}.{{ activeSignal.signal }}</strong>
            <div style="font-size: 11px; color: var(--text-secondary)">
              绿框=直接可用 · 橙框=需调整 · 红框=不可用
            </div>
          </div>
          <button class="btn-sm btn-ghost" @click="activeSignal = null">取消</button>
        </div>

        <div class="tree-scroll">
          <!-- Requirements Quick Status -->
          <div v-if="project.requirements.length > 0" class="tree-section">
            <div class="tree-sec-title">方案需求 ({{ project.requirements.length }})</div>
            <div v-for="req in project.requirements" :key="req.id" class="req-mini">
              <span>{{ req.purpose }}</span>
              <span class="mono" style="font-size: 11px; color: var(--text-muted)">
                {{ req.peripheral_type }} ×{{ req.count }}
              </span>
            </div>
          </div>

          <!-- Hardware Peripherals -->
          <div class="tree-section">
            <div class="tree-sec-title">器件外设实例</div>
            <div v-if="device.coverage.pins === 'missing'" class="missing-pins-notice">
              <AlertTriangle :size="15" />
              <div>
                <strong>上游暂未收录外设引脚复用表</strong>
                <p>
                  当前型号（{{ device.part_number }}）在 {{ device.data_source }} 中暂无引脚复用映射，仅可进行通用 GPIO 占位与规格参考。
                </p>
                <p>
                  如需完整外设引脚分配，请更换为已收录复用表的型号（如 CH32V003 / V203 / V307 / X035 / L103 / M030 / H4 或 STM32 系列）。
                </p>
              </div>
            </div>
            <div v-for="spec in filteredPeripherals" :key="spec.instance" class="periph-block">
              <div class="periph-head" @click="toggleExpand(spec.instance)">
                <span class="mono fw-600">{{ spec.instance }}</span>
                <span class="sig-count mono">
                  {{ assignedSignalCount(spec.instance) }}/{{ spec.signals.filter((s) => s.required).length }}
                </span>
              </div>
              <div v-if="expandedPeriphs[spec.instance] !== false" class="sig-list">
                <div
                  v-for="s in spec.signals"
                  :key="s.name"
                  class="sig-row"
                  :class="{
                    active: activeSignal?.instance === spec.instance && activeSignal?.signal === s.name,
                    assigned: Boolean(findAssignedPin(spec.instance, s.name)),
                  }"
                  draggable="true"
                  @dragstart="onSignalDragStart($event, spec.instance, s.name, spec.peripheral_type)"
                  @dragend="activeSignal = null"
                  @click="toggleActiveSignal(spec.instance, s.name, spec.peripheral_type)"
                >
                  <span class="sig-dot" :class="{ ok: Boolean(findAssignedPin(spec.instance, s.name)) }" />
                  <span class="mono">{{ s.name }}</span>
                  <span class="sig-pin mono">
                    {{ findAssignedPin(spec.instance, s.name) || "未分配" }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <!-- Center SVG Package Diagram -->
      <section class="center-canvas">
        <PackageSvgCanvas
          ref="svgCanvasRef"
          :device="device"
          :assignments="project.pin_assignments"
          :preview-assignments="previewCandidate ? previewCandidate.assignments : null"
          :active-signal-filter="activeSignal"
          :conflict-pin-ids="conflictPinIds"
          @select-pin="store.selectedPinId = $event"
          @pin-click="handlePinClick"
          @pin-context-menu="openPinContextMenu"
          @close-context-menu="closeContextMenu"
          @drop-signal="handleSignalDrop"
        />
      </section>

      <!-- CubeMX-style Right-Click Pin Function Context Menu -->
      <PinContextMenu
        :visible="ctxMenu.visible"
        :x="ctxMenu.x"
        :y="ctxMenu.y"
        :pin="ctxMenuPin"
        :assignments="project.pin_assignments"
        @close="closeContextMenu"
        @select-reset="handleContextReset"
        @select-function="handleContextSelectFunction"
        @toggle-lock="toggleLockByPinId"
        @update-net-name="updateNetNameByPinId"
      />

      <!-- Right Collapsible Pin Inspector -->
      <aside v-if="store.showRightPanel" class="right-panel">
        <div class="panel-header">
          <span>引脚属性</span>
          <span v-if="selectedPin" class="mono" style="font-size: 12px; color: var(--accent)">
            Pin {{ selectedPin.physical_pin }} · {{ selectedPin.gpio_name }}
          </span>
        </div>

        <div v-if="!selectedPin" class="inspector-empty">
          左键点击封装图中的引脚查看属性，右键引脚可快速选择复用功能与 GPIO 模式。
        </div>

        <div v-else class="inspector-body">
          <!-- Restricted / Internal / Unrouted Warning Banner (Section 4) -->
          <div v-if="selectedPin.internal_use" class="restrict-alert error">
            <Lock :size="15" />
            <div>
              <strong>内部占用 · 禁止外部分配</strong>
              <div>{{ selectedPin.internal_use }}</div>
            </div>
          </div>
          <div v-else-if="selectedPin.unrouted" class="restrict-alert">
            <AlertTriangle :size="15" />
            <div>
              <strong>未引出引脚</strong>
              <div>该引脚未引出至模组外部焊盘，不可参与外部分配。</div>
            </div>
          </div>
          <div v-else-if="selectedPin.kind !== 'gpio' && selectedPin.kind !== 'clock'" class="restrict-alert">
            <strong>系统固定功能引脚 ({{ selectedPin.kind.toUpperCase() }})</strong>
          </div>

          <div v-if="selectedPin.is_strapping" class="restrict-alert warn">
            <AlertTriangle :size="15" />
            <div>
              <strong>启动 / 特殊受限脚</strong>
              <div>{{ selectedPin.strapping_note }}</div>
            </div>
          </div>

          <div class="meta-kv">
            <div><span>物理脚/焊盘</span><strong class="mono">{{ selectedPin.physical_pin }}</strong></div>
            <div><span>GPIO 名称</span><strong class="mono">{{ selectedPin.gpio_name }}</strong></div>
            <div v-if="selectedPin.internal_mcu_pin">
              <span>内部 MCU 引脚</span><strong class="mono">{{ selectedPin.internal_mcu_pin }}</strong>
            </div>
          </div>

          <!-- Editable controls (strictly disabled for internal/unrouted/fixed pins) -->
          <template v-if="canEditSelectedPin">
            <div class="insp-field">
              <div class="lock-row">
                <label>复用功能 / 信号</label>
                <label class="lock-toggle">
                  <input
                    type="checkbox"
                    :checked="Boolean(currentAssignment?.locked)"
                    :disabled="!currentAssignment?.signal"
                    @change="toggleLockPin"
                  />
                  <Lock :size="13" />
                  <span>锁定引脚</span>
                </label>
              </div>
              <select
                :value="currentFunctionKey"
                :disabled="Boolean(currentAssignment?.locked)"
                @change="onSelectPinFunction(($event.target as HTMLSelectElement).value)"
              >
                <option value="">Reset_State（空闲未分配）</option>
                <optgroup v-if="selectedPeripheralOptions.length > 0" label="外设复用功能">
                  <option
                    v-for="opt in selectedPeripheralOptions"
                    :key="opt.key"
                    :value="opt.key"
                  >
                    {{ opt.label }}{{ opt.hint ? ` [${opt.hint}]` : "" }}
                  </option>
                </optgroup>
                <optgroup v-if="selectedGpioOptions.length > 0" label="GPIO 模式">
                  <option
                    v-for="opt in selectedGpioOptions"
                    :key="opt.key"
                    :value="opt.key"
                  >
                    {{ opt.label }} ({{ opt.hint }})
                  </option>
                </optgroup>
              </select>
              <div v-if="currentAssignment?.locked" class="field-hint">
                引脚已锁定，自动分配和其他外设均不会改动此脚；如需修改请先取消锁定。
              </div>
            </div>

            <template v-if="currentAssignment?.signal">
              <div class="insp-field">
                <label>网络名 (Net Name)</label>
                <input
                  type="text"
                  class="mono"
                  :value="currentAssignment.net_name"
                  placeholder="例如：UART1_DBG_TX"
                  @change="updatePinField('net_name', ($event.target as HTMLInputElement).value)"
                />
              </div>

              <div class="insp-grid">
                <div class="insp-field">
                  <label>方向</label>
                  <select
                    :value="currentAssignment.direction"
                    @change="updatePinField('direction', ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="d in selectedPin.supported_directions" :key="d" :value="d">{{ d }}</option>
                  </select>
                </div>
                <div class="insp-field">
                  <label>上下拉</label>
                  <select
                    :value="currentAssignment.pull"
                    @change="updatePinField('pull', ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="p in selectedPin.supported_pulls" :key="p" :value="p">{{ p }}</option>
                  </select>
                </div>
                <div class="insp-field">
                  <label>驱动速度</label>
                  <select
                    :value="currentAssignment.speed"
                    @change="updatePinField('speed', ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="s in selectedPin.supported_speeds" :key="s" :value="s">{{ s }}</option>
                  </select>
                </div>
                <div class="insp-field">
                  <label>输出类型</label>
                  <select
                    :value="currentAssignment.output_type"
                    @change="updatePinField('output_type', ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="o in selectedPin.supported_output_types" :key="o" :value="o">{{ o }}</option>
                  </select>
                </div>
              </div>

              <div class="insp-field">
                <label>备注</label>
                <textarea
                  rows="2"
                  :value="currentAssignment.notes"
                  placeholder="用途说明、外接电路备注..."
                  @change="updatePinField('notes', ($event.target as HTMLTextAreaElement).value)"
                />
              </div>
            </template>
          </template>
        </div>
      </aside>
    </div>

    <!-- Bottom Collapsible Problems Panel -->
    <section v-if="store.showBottomPanel" class="bottom-problems">
      <div class="prob-tabs">
        <span class="prob-title">问题面板</span>
        <button
          class="btn-sm"
          :class="{ 'btn-primary': probFilter === 'all' }"
          @click="probFilter = 'all'"
        >
          全部 ({{ store.issues.length }})
        </button>
        <button
          class="btn-sm"
          :class="{ 'btn-danger': probFilter === 'error' }"
          @click="probFilter = 'error'"
        >
          错误 ({{ countSeverity('error') }})
        </button>
        <button
          class="btn-sm"
          :class="{ 'btn-primary': probFilter === 'warning' }"
          @click="probFilter = 'warning'"
        >
          警告 ({{ countSeverity('warning') }})
        </button>
        <button
          class="btn-sm"
          :class="{ 'btn-primary': probFilter === 'info' }"
          @click="probFilter = 'info'"
        >
          提示 ({{ countSeverity('info') }})
        </button>
      </div>

      <div class="prob-list">
        <div v-if="filteredIssues.length === 0" class="prob-empty">
          当前无{{ probFilter === "all" ? "" : "此类" }}校验问题。
        </div>
        <div
          v-for="iss in filteredIssues"
          :key="iss.id"
          class="prob-row"
          @click="store.jumpToIssue(iss)"
        >
          <span class="badge" :class="'badge-' + iss.severity">
            {{ iss.severity === "error" ? "错误" : iss.severity === "warning" ? "警告" : "提示" }}
          </span>
          <strong class="prob-head">{{ iss.title }}</strong>
          <span class="prob-detail">{{ iss.detail }}</span>
          <span v-if="iss.target_pin_id" class="mono target-chip">Pin: {{ iss.target_pin_id }}</span>
          <span v-else-if="iss.target_clock_node" class="mono target-chip">Clock: {{ iss.target_clock_node }}</span>
        </div>
      </div>
    </section>

    <!-- Auto-Assign Modal with Live Preview (Section 5.2) -->
    <div v-if="showAutoModal" class="modal-backdrop" style="background: rgba(15, 23, 42, 0.25); justify-content: flex-end; padding: 12px">
      <div class="modal-card" style="width: 480px; height: 92vh">
        <div class="modal-header">
          <h3>自动分配引脚</h3>
          <button class="btn-ghost btn-sm" @click="closeAutoAssign"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <div class="auto-box">
            <label class="field-lbl">分配策略</label>
            <select v-model="autoPrefs.mode" style="width: 100%" @change="computeAutoCandidates">
              <option value="fill_empty">仅填补空缺（默认，不改动现有分配）</option>
              <option value="adjust_unlocked">允许调整未锁定信号</option>
              <option value="replan_all">重新规划全部未锁定资源</option>
            </select>

            <div class="pref-grid">
              <label><input v-model="autoPrefs.preserve_debug" type="checkbox" @change="computeAutoCandidates" /> 保留调试接口</label>
              <label><input v-model="autoPrefs.avoid_boot_pins" type="checkbox" @change="computeAutoCandidates" /> 避开启动脚</label>
              <label><input v-model="autoPrefs.minimize_changes" type="checkbox" @change="computeAutoCandidates" /> 少改现有引脚</label>
              <label><input v-model="autoPrefs.group_nearby" type="checkbox" @change="computeAutoCandidates" /> 同组尽量集中</label>
            </div>

            <div style="display: flex; align-items: center; gap: 8px; margin-top: 8px">
              <span style="font-size: 12px">优先封装侧边：</span>
              <select v-model="preferSideModel" @change="computeAutoCandidates">
                <option value="">不限</option>
                <option value="left">左侧</option>
                <option value="right">右侧</option>
                <option value="top">顶部</option>
                <option value="bottom">底部</option>
              </select>
            </div>
            <div class="lock-note">所有已锁定引脚始终保持原位，不会被自动移动或释放。</div>
          </div>

          <div class="cand-header">
            <strong>已找到 {{ autoCandidates.length }} 套方案</strong>
            <span style="font-size: 11.5px; color: var(--text-muted)">点击方案可实时预览封装图变更</span>
          </div>

          <div class="cand-list">
            <div
              v-for="cand in autoCandidates"
              :key="cand.id"
              class="cand-card"
              :class="{ active: previewCandidate?.id === cand.id }"
              @click="previewCandidate = cand"
            >
              <div class="cand-top">
                <strong>{{ cand.label }}</strong>
                <span class="badge badge-ok">评分 {{ cand.score }}</span>
              </div>
              <div class="cand-metrics mono">
                <span>满足 {{ cand.satisfied_count }}/{{ cand.total_requirements }}</span>
                <span>变更 {{ cand.change_count }} 脚</span>
                <span>剩余 GPIO {{ cand.remaining_gpio }}</span>
              </div>
              <div v-if="cand.penalties.length" class="penalties">
                <div v-for="(p, i) in cand.penalties" :key="i">• {{ p }}</div>
              </div>
              <div v-if="cand.diff_summary.length" class="diff-box mono">
                <div v-for="(d, i) in cand.diff_summary.slice(0, 8)" :key="i">{{ d }}</div>
                <div v-if="cand.diff_summary.length > 8" style="color: var(--text-muted)">
                  ... 其余 {{ cand.diff_summary.length - 8 }} 项变更
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="closeAutoAssign">取消</button>
          <button class="btn-primary" :disabled="!previewCandidate" @click="applyAutoCandidate">
            应用此方案
          </button>
        </div>
      </div>
    </div>

    <!-- Conflict Resolution Modal (Section 5.2) -->
    <div v-if="conflictDialog" class="modal-backdrop">
      <div class="modal-card" style="width: 520px">
        <div class="modal-header">
          <h3>引脚冲突处理</h3>
          <button class="btn-ghost btn-sm" @click="conflictDialog = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <div class="conflict-summary">
            <div><strong>冲突引脚：</strong><span class="mono">{{ conflictDialog.pinId }}</span></div>
            <div><strong>已有用途：</strong>{{ conflictDialog.existingDesc }}</div>
            <div><strong>请求用途：</strong>{{ conflictDialog.requestedDesc }}</div>
            <div><strong>限制原因：</strong>{{ conflictDialog.reason }}</div>
          </div>

          <div v-if="conflictDialog.alternatives.length > 0" class="alt-box">
            <div style="font-weight: 600; margin-bottom: 6px">可用的其他引脚 / 通道：</div>
            <div class="alt-chips">
              <button
                v-for="alt in conflictDialog.alternatives"
                :key="alt.pinId + alt.signal"
                class="btn-sm"
                @click="applyConflictAlternative(alt)"
              >
                改用 {{ alt.pinId }} ({{ alt.instance }}.{{ alt.signal }})
              </button>
            </div>
          </div>
          <div v-else class="restrict-alert warn" style="margin-top: 10px">
            当前没有其他无冲突的合法引脚组合；系统不会擅自解除已有锁定。请先手动调整阻碍分配的约束。
          </div>
        </div>
        <div class="modal-footer">
          <button @click="conflictDialog = null">取消</button>
          <button
            v-if="conflictDialog.canOverwriteUnlocked"
            class="btn-primary"
            @click="confirmOverwriteUnlocked"
          >
            替换未锁定用途
          </button>
        </div>
      </div>
    </div>

    <!-- Group Remap Confirmation Modal (Section 5.1) -->
    <div v-if="remapConfirm" class="modal-backdrop">
      <div class="modal-card" style="width: 520px">
        <div class="modal-header">
          <h3>整组重映射变更确认</h3>
          <button class="btn-ghost btn-sm" @click="remapConfirm = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0">
            将 <strong class="mono">{{ remapConfirm.instance }}</strong> 切换至
            <strong>{{ remapConfirm.groupLabel }}</strong> 将联动变更以下全部引脚（确认后作为一次操作应用，可一次撤销）：
          </p>
          <ul class="remap-list mono">
            <li v-for="(c, i) in remapConfirm.changes" :key="i">{{ c }}</li>
          </ul>
        </div>
        <div class="modal-footer">
          <button @click="remapConfirm = null">取消</button>
          <button class="btn-primary" @click="applyGroupRemap">确认应用整组重映射</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { AlertTriangle, Lock, Wand2, X } from "lucide-vue-next";
import { backend } from "@/api/backend";
import PackageSvgCanvas from "@/components/editor/PackageSvgCanvas.vue";
import PinContextMenu from "@/components/editor/PinContextMenu.vue";
import { useAppStore } from "@/stores/app";
import {
  buildGpioModeOptions,
  buildPeripheralFunctionOptions,
  canEditPin,
  resolveEffectiveAssignmentKey,
  type PinMenuFunctionOption,
} from "@/utils/pinFunctions";
import type {
  AlternateFunction,
  AssignmentPrefs,
  AutoAssignCandidate,
  DeviceDefinition,
  PinAssignment,
  PinDefinition,
  ProjectFile,
} from "@/types/pinforge";

const store = useAppStore();
const svgCanvasRef = ref<InstanceType<typeof PackageSvgCanvas> | null>(null);

const device = computed(() => store.resolvedDevice as DeviceDefinition);
const project = computed(() => store.project as ProjectFile);

const treeQuery = ref("");
const expandedPeriphs = reactive<Record<string, boolean>>({});
const activeSignal = ref<{ instance: string; signal: string; peripheralType: string } | null>(null);
const probFilter = ref<"all" | "error" | "warning" | "info">("all");

// Right-click Pin Context Menu state
const ctxMenu = reactive<{
  visible: boolean;
  pinId: string | null;
  x: number;
  y: number;
}>({
  visible: false,
  pinId: null,
  x: 0,
  y: 0,
});

const ctxMenuPin = computed<PinDefinition | null>(() => {
  if (!ctxMenu.pinId) return null;
  return device.value.pins.find((p) => p.id === ctxMenu.pinId) || null;
});

function openPinContextMenu(payload: { pinId: string; clientX: number; clientY: number }) {
  store.selectedPinId = payload.pinId;
  activeSignal.value = null;
  ctxMenu.pinId = payload.pinId;
  ctxMenu.x = payload.clientX;
  ctxMenu.y = payload.clientY;
  ctxMenu.visible = true;
}

function closeContextMenu() {
  ctxMenu.visible = false;
}

watch(
  () => [device.value?.id, store.activeEditorTab],
  () => {
    closeContextMenu();
  }
);

// Auto-assign modal state
const showAutoModal = ref(false);
const autoPrefs = reactive<AssignmentPrefs>({
  mode: "fill_empty",
  preserve_debug: true,
  avoid_boot_pins: true,
  minimize_changes: true,
  group_nearby: true,
  prefer_side: null,
});
const preferSideModel = ref("");
const autoCandidates = ref<AutoAssignCandidate[]>([]);
const previewCandidate = ref<AutoAssignCandidate | null>(null);

// Conflict modal state
const conflictDialog = ref<{
  pinId: string;
  existingDesc: string;
  requestedDesc: string;
  reason: string;
  canOverwriteUnlocked: boolean;
  requestedFn: AlternateFunction;
  alternatives: { pinId: string; instance: string; signal: string; fn: AlternateFunction }[];
} | null>(null);

// Group remap confirmation modal
const remapConfirm = ref<{
  instance: string;
  peripheralType: string;
  groupId: string;
  groupLabel: string;
  pinsMap: Record<string, string>;
  changes: string[];
} | null>(null);

const conflictPinIds = computed(() => {
  const s = new Set<string>();
  for (const iss of store.issues) {
    if (iss.severity === "error" && iss.target_pin_id) {
      s.add(iss.target_pin_id);
    }
  }
  return s;
});

const filteredPeripherals = computed(() => {
  const q = treeQuery.value.trim().toLowerCase();
  if (!q) return device.value.peripherals;
  return device.value.peripherals.filter((p) => {
    if (p.instance.toLowerCase().includes(q) || p.peripheral_type.toLowerCase().includes(q)) return true;
    if (p.signals.some((s) => s.name.toLowerCase().includes(q))) return true;
    return Object.values(project.value.pin_assignments).some(
      (a) => a.peripheral_instance === p.instance && a.net_name.toLowerCase().includes(q)
    );
  });
});

function toggleExpand(inst: string) {
  expandedPeriphs[inst] = expandedPeriphs[inst] === false ? true : false;
}

function assignedSignalCount(instance: string): number {
  return Object.values(project.value.pin_assignments).filter(
    (a) => a.peripheral_instance === instance && a.signal
  ).length;
}

function findAssignedPin(instance: string, signal: string): string | null {
  for (const [pid, a] of Object.entries(project.value.pin_assignments)) {
    if (a.peripheral_instance === instance && a.signal === signal) return pid;
  }
  return null;
}

function toggleActiveSignal(instance: string, signal: string, peripheralType: string) {
  if (activeSignal.value?.instance === instance && activeSignal.value?.signal === signal) {
    activeSignal.value = null;
  } else {
    activeSignal.value = { instance, signal, peripheralType };
  }
}

function onSignalDragStart(e: DragEvent, instance: string, signal: string, peripheralType: string) {
  activeSignal.value = { instance, signal, peripheralType };
  e.dataTransfer?.setData(
    "application/pinforge-signal",
    JSON.stringify({ instance, signal, peripheralType })
  );
}

const selectedPin = computed<PinDefinition | null>(() => {
  if (!store.selectedPinId) return null;
  return device.value.pins.find((p) => p.id === store.selectedPinId) || null;
});

const currentAssignment = computed<PinAssignment | null>(() => {
  if (!store.selectedPinId) return null;
  return project.value.pin_assignments[store.selectedPinId] || null;
});

const canEditSelectedPin = computed(() => {
  const p = selectedPin.value;
  return p ? canEditPin(p) : false;
});

const selectedPeripheralOptions = computed(() =>
  selectedPin.value ? buildPeripheralFunctionOptions(selectedPin.value) : []
);

const selectedGpioOptions = computed(() =>
  selectedPin.value ? buildGpioModeOptions(selectedPin.value) : []
);

const currentFunctionKey = computed(() => {
  if (!selectedPin.value) return "";
  return resolveEffectiveAssignmentKey(selectedPin.value, currentAssignment.value);
});

function handlePinClick(pinId: string) {
  closeContextMenu();
  store.selectedPinId = pinId;
  if (!activeSignal.value) return;

  const pin = device.value.pins.find((p) => p.id === pinId);
  if (!pin) return;
  const fn = pin.functions.find(
    (f) =>
      f.peripheral_instance === activeSignal.value!.instance &&
      f.signal === activeSignal.value!.signal
  );
  if (!fn) {
    store.notify(`引脚 ${pinId} 不支持 ${activeSignal.value.instance}.${activeSignal.value.signal}`, "error");
    return;
  }
  attemptAssignPin(pin, fn);
  activeSignal.value = null;
}

function handleSignalDrop(payload: { pinId: string; instance: string; signal: string; peripheralType: string }) {
  const pin = device.value.pins.find((p) => p.id === payload.pinId);
  if (!pin) return;
  const fn = pin.functions.find(
    (f) => f.peripheral_instance === payload.instance && f.signal === payload.signal
  );
  if (!fn) {
    store.notify(`引脚 ${payload.pinId} 不支持 ${payload.instance}.${payload.signal}`, "error");
    return;
  }
  store.selectedPinId = payload.pinId;
  attemptAssignPin(pin, fn);
  activeSignal.value = null;
}

function findAlternativesForFunction(fn: AlternateFunction, excludePinId: string) {
  const list: { pinId: string; instance: string; signal: string; fn: AlternateFunction }[] = [];
  for (const p of device.value.pins) {
    if (p.id === excludePinId || p.internal_use || p.unrouted) continue;
    if (project.value.pin_assignments[p.id]?.signal) continue;
    for (const candidateFn of p.functions) {
      if (
        (candidateFn.peripheral_instance === fn.peripheral_instance && candidateFn.signal === fn.signal) ||
        (candidateFn.peripheral_type === fn.peripheral_type && fn.peripheral_type === "PWM")
      ) {
        list.push({
          pinId: p.id,
          instance: candidateFn.peripheral_instance,
          signal: candidateFn.signal,
          fn: candidateFn,
        });
      }
    }
  }
  return list.slice(0, 6);
}

async function attemptAssignPin(
  pin: PinDefinition,
  fn: AlternateFunction,
  opts?: { allowReplaceUnlocked?: boolean; defaultDirection?: string }
) {
  if (pin.internal_use) {
    store.notify(pin.internal_use, "error");
    return;
  }
  if (pin.unrouted) {
    store.notify(`引脚 ${pin.id} 未引出至模组焊盘，不可分配`, "error");
    return;
  }

  const existing = project.value.pin_assignments[pin.id];
  const samePinDifferentFunc =
    existing?.signal &&
    (existing.peripheral_instance !== fn.peripheral_instance || existing.signal !== fn.signal);

  if (samePinDifferentFunc && (existing.locked || !opts?.allowReplaceUnlocked)) {
    const existingLabel = `${existing.peripheral_instance || "GPIO"}.${existing.signal}${
      existing.net_name ? ` (${existing.net_name})` : ""
    }${existing.locked ? " [已锁定]" : ""}`;
    const reqLabel = `${fn.peripheral_instance}.${fn.signal}`;
    conflictDialog.value = {
      pinId: pin.id,
      existingDesc: existingLabel,
      requestedDesc: reqLabel,
      reason: existing.locked
        ? `${existingLabel} 已锁定，${reqLabel} 无法使用此引脚。`
        : `引脚 ${pin.id} 已被 ${existingLabel} 占用。`,
      canOverwriteUnlocked: !existing.locked,
      requestedFn: fn,
      alternatives: findAlternativesForFunction(fn, pin.id),
    };
    return;
  }

  // Check if peripheral uses whole-group remap and needs confirmation!
  const spec = device.value.peripherals.find((p) => p.instance === fn.peripheral_instance);
  if (spec && spec.remap_groups.length > 0 && fn.remap_group) {
    const group = spec.remap_groups.find((g) => g.group_id === fn.remap_group);
    if (group) {
      // Check if any signal of this instance is currently in another group or if group affects >1 pins
      const otherPins = Object.values(project.value.pin_assignments).filter(
        (a) => a.peripheral_instance === spec.instance && a.remap_group !== group.group_id
      );
      if (otherPins.length > 0 || Object.keys(group.pins).length > 1) {
        // Check locked conflicts in target group
        for (const [sigName, targetPid] of Object.entries(group.pins)) {
          const occ = project.value.pin_assignments[targetPid];
          if (occ?.locked && occ.peripheral_instance !== spec.instance) {
            conflictDialog.value = {
              pinId: targetPid,
              existingDesc: `${occ.peripheral_instance}.${occ.signal} [已锁定]`,
              requestedDesc: `${spec.instance}.${sigName} (整组重映射)`,
              reason: `整组重映射 ${group.label} 需要使用已锁定的引脚 ${targetPid}。`,
              canOverwriteUnlocked: false,
              requestedFn: fn,
              alternatives: [],
            };
            return;
          }
        }
        const changes: string[] = [];
        for (const oldA of otherPins) {
          changes.push(`释放原引脚 ${oldA.pin_id} (${oldA.peripheral_instance}.${oldA.signal})`);
        }
        for (const [sigName, targetPid] of Object.entries(group.pins)) {
          changes.push(`分配 ${targetPid} ← ${spec.instance}.${sigName}`);
        }
        remapConfirm.value = {
          instance: spec.instance,
          peripheralType: spec.peripheral_type,
          groupId: group.group_id,
          groupLabel: group.label,
          pinsMap: group.pins,
          changes,
        };
        return;
      }
    }
  }

  // Check if the same non-GPIO signal is already assigned to another pin
  let moveFromPinId: string | null = null;
  if (fn.peripheral_instance !== "GPIO") {
    for (const [otherPid, otherAssign] of Object.entries(project.value.pin_assignments)) {
      if (otherPid === pin.id) continue;
      if (
        otherAssign.peripheral_instance === fn.peripheral_instance &&
        otherAssign.signal === fn.signal
      ) {
        if (otherAssign.locked) {
          conflictDialog.value = {
            pinId: otherPid,
            existingDesc: `${otherAssign.peripheral_instance}.${otherAssign.signal} [已锁定]`,
            requestedDesc: `${pin.id} ← ${fn.peripheral_instance}.${fn.signal}`,
            reason: `信号 ${fn.peripheral_instance}.${fn.signal} 已锁定在引脚 ${otherPid}，无法迁移至 ${pin.id}。`,
            canOverwriteUnlocked: false,
            requestedFn: fn,
            alternatives: [],
          };
          return;
        }
        moveFromPinId = otherPid;
        break;
      }
    }
  }

  await commitSinglePinAssign(pin, fn, {
    defaultDirection: opts?.defaultDirection,
    moveFromPinId,
  });
}

async function commitSinglePinAssign(
  pin: PinDefinition,
  fn: AlternateFunction,
  opts?: { defaultDirection?: string; moveFromPinId?: string | null }
) {
  const isGpio = fn.peripheral_instance === "GPIO";
  const resolvedDirection =
    opts?.defaultDirection ||
    (isGpio
      ? fn.signal === "GPIO_Input" || fn.signal.startsWith("GPIO_EXTI")
        ? "Input"
        : fn.signal === "GPIO_Analog"
          ? "Analog"
          : "Output"
      : "Alternate");

  const defaultNetName = isGpio
    ? `GPIO_${pin.id}`
    : `${fn.peripheral_instance}_${fn.signal}`;

  const label = opts?.moveFromPinId
    ? `将 ${fn.peripheral_instance}.${fn.signal} 从 ${opts.moveFromPinId} 切换至 ${pin.id}`
    : isGpio
      ? `配置 ${pin.id} 为 ${fn.signal}`
      : `分配 ${pin.id} 为 ${fn.peripheral_instance}.${fn.signal}`;

  await store.commitProjectMutation(label, (proj) => {
    const prevOnPin = proj.pin_assignments[pin.id];
    let inheritedNet = prevOnPin?.net_name || "";
    let inheritedNotes = prevOnPin?.notes || "";

    // If switching from an auto-generated net name of a previous function, refresh to the new default
    if (prevOnPin?.signal) {
      const prevAutoNet =
        prevOnPin.peripheral_instance === "GPIO"
          ? `GPIO_${pin.id}`
          : `${prevOnPin.peripheral_instance}_${prevOnPin.signal}`;
      if (inheritedNet === prevAutoNet) {
        inheritedNet = "";
      }
    }

    if (opts?.moveFromPinId && proj.pin_assignments[opts.moveFromPinId]) {
      const moved = proj.pin_assignments[opts.moveFromPinId];
      if (!inheritedNet && moved.net_name) inheritedNet = moved.net_name;
      if (!inheritedNotes && moved.notes) inheritedNotes = moved.notes;
      delete proj.pin_assignments[opts.moveFromPinId];
    }

    proj.pin_assignments[pin.id] = {
      pin_id: pin.id,
      signal: fn.signal,
      peripheral_instance: fn.peripheral_instance,
      peripheral_type: fn.peripheral_type,
      requirement_id:
        proj.requirements.find((r) => r.peripheral_type === fn.peripheral_type)?.id || null,
      category: pin.is_strapping ? "risk" : fn.category,
      remap_group: fn.remap_group,
      net_name: inheritedNet || defaultNetName,
      direction: resolvedDirection,
      pull: fn.peripheral_type === "I2C" ? "PullUp" : "None",
      speed: isGpio ? "Low" : "High",
      output_type: fn.peripheral_type === "I2C" ? "OpenDrain" : "PushPull",
      notes: inheritedNotes,
      locked: false,
    };
  });

  if (opts?.moveFromPinId) {
    store.notify(
      `已将 ${fn.peripheral_instance}.${fn.signal} 从 ${opts.moveFromPinId} 切换至 ${pin.id}（可 Ctrl+Z 撤销）`,
      "info"
    );
  }
}

async function applyGroupRemap() {
  const rc = remapConfirm.value;
  if (!rc) return;
  await store.commitProjectMutation(`整组重映射 ${rc.instance} (${rc.groupLabel})`, (proj) => {
    // Release old pins of this peripheral
    for (const [pid, a] of Object.entries(proj.pin_assignments)) {
      if (a.peripheral_instance === rc.instance) {
        delete proj.pin_assignments[pid];
      }
    }
    for (const [sigName, pid] of Object.entries(rc.pinsMap)) {
      const pdef = device.value.pins.find((p) => p.id === pid);
      proj.pin_assignments[pid] = {
        pin_id: pid,
        signal: sigName,
        peripheral_instance: rc.instance,
        peripheral_type: rc.peripheralType,
        requirement_id:
          proj.requirements.find((r) => r.peripheral_type === rc.peripheralType)?.id || null,
        category: pdef?.is_strapping ? "risk" : "peripheral",
        remap_group: rc.groupId,
        net_name: `${rc.instance}_${sigName}`,
        direction: "Alternate",
        pull: rc.peripheralType === "I2C" ? "PullUp" : "None",
        speed: "High",
        output_type: rc.peripheralType === "I2C" ? "OpenDrain" : "PushPull",
        notes: `整组重映射：${rc.groupLabel}`,
        locked: false,
      };
    }
  });
  remapConfirm.value = null;
  store.notify(`已应用 ${rc.instance} 整组重映射（可 Ctrl+Z 一次撤销）`, "success");
}

async function confirmOverwriteUnlocked() {
  if (!conflictDialog.value) return;
  const pin = device.value.pins.find((p) => p.id === conflictDialog.value!.pinId);
  const fn = conflictDialog.value.requestedFn;
  conflictDialog.value = null;
  if (pin) await commitSinglePinAssign(pin, fn);
}

async function applyConflictAlternative(alt: { pinId: string; fn: AlternateFunction }) {
  const pin = device.value.pins.find((p) => p.id === alt.pinId);
  conflictDialog.value = null;
  if (pin) {
    store.selectedPinId = pin.id;
    await commitSinglePinAssign(pin, alt.fn);
  }
}

async function handleContextReset(pinId: string) {
  const existing = project.value.pin_assignments[pinId];
  if (!existing || !existing.signal) return;
  if (existing.locked) {
    store.notify(`引脚 ${pinId} 已锁定，请先解锁再释放`, "error");
    return;
  }
  await store.commitProjectMutation(`释放引脚 ${pinId}`, (proj) => {
    delete proj.pin_assignments[pinId];
  });
}

async function handleContextSelectFunction(payload: {
  pinId: string;
  option: PinMenuFunctionOption;
}) {
  const pin = device.value.pins.find((p) => p.id === payload.pinId);
  if (!pin) return;
  await attemptAssignPin(pin, payload.option.fn, {
    allowReplaceUnlocked: true,
    defaultDirection: payload.option.defaultDirection,
  });
}

async function onSelectPinFunction(key: string) {
  if (!selectedPin.value) return;
  const pin = selectedPin.value;
  if (!key) {
    await handleContextReset(pin.id);
    return;
  }
  const allOptions = [...selectedPeripheralOptions.value, ...selectedGpioOptions.value];
  const opt = allOptions.find((o) => o.key === key);
  if (opt) {
    await attemptAssignPin(pin, opt.fn, {
      allowReplaceUnlocked: true,
      defaultDirection: opt.defaultDirection,
    });
  }
}

async function toggleLockByPinId(pid: string) {
  const existing = project.value.pin_assignments[pid];
  if (!existing) return;
  const nextLocked = !existing.locked;
  await store.commitProjectMutation(
    nextLocked ? `锁定引脚 ${pid}` : `解锁引脚 ${pid}`,
    (proj) => {
      if (proj.pin_assignments[pid]) {
        proj.pin_assignments[pid].locked = nextLocked;
      }
    }
  );
}

async function toggleLockPin() {
  if (!selectedPin.value) return;
  await toggleLockByPinId(selectedPin.value.id);
}

async function updateNetNameByPinId(payload: { pinId: string; netName: string }) {
  if (!project.value.pin_assignments[payload.pinId]) return;
  await store.commitProjectMutation(`更新引脚 ${payload.pinId} 网络名`, (proj) => {
    if (proj.pin_assignments[payload.pinId]) {
      proj.pin_assignments[payload.pinId].net_name = payload.netName;
    }
  });
}

async function updatePinField(
  field: "net_name" | "direction" | "pull" | "speed" | "output_type" | "notes",
  value: string
) {
  if (!selectedPin.value) return;
  const pid = selectedPin.value.id;
  await store.commitProjectMutation(`更新引脚 ${pid} 属性`, (proj) => {
    const a = proj.pin_assignments[pid];
    if (a) {
      a[field] = value;
      // Keep GPIO_Input / GPIO_Output / GPIO_Analog signal in sync when direction changes
      if (
        field === "direction" &&
        a.peripheral_instance === "GPIO" &&
        a.signal &&
        !a.signal.startsWith("GPIO_EXTI")
      ) {
        if (value === "Input") a.signal = "GPIO_Input";
        else if (value === "Output") a.signal = "GPIO_Output";
        else if (value === "Analog") a.signal = "GPIO_Analog";
      }
    }
  });
}

// Auto-Assign Flow
async function openAutoAssign() {
  Object.assign(autoPrefs, project.value.assignment_prefs);
  preferSideModel.value = autoPrefs.prefer_side || "";
  showAutoModal.value = true;
  await computeAutoCandidates();
}

async function computeAutoCandidates() {
  autoPrefs.prefer_side = preferSideModel.value || null;
  try {
    const list = await backend.runAutoAssign(project.value, { ...autoPrefs });
    autoCandidates.value = list;
    previewCandidate.value = list[0] || null;
  } catch (err) {
    store.notify(`自动分配求解失败: ${String(err)}`, "error");
  }
}

function closeAutoAssign() {
  showAutoModal.value = false;
  previewCandidate.value = null;
}

async function applyAutoCandidate() {
  if (!previewCandidate.value) return;
  const chosen = previewCandidate.value;
  const prefsSnapshot = { ...autoPrefs };
  await store.commitProjectMutation(`应用自动分配（${chosen.label}）`, (proj) => {
    proj.pin_assignments = JSON.parse(JSON.stringify(chosen.assignments));
    proj.assignment_prefs = prefsSnapshot;
  });
  showAutoModal.value = false;
  previewCandidate.value = null;
  store.notify(`已应用「${chosen.label}」（变更 ${chosen.change_count} 脚，可 Ctrl+Z 撤销）`, "success");
}

function countSeverity(sev: string): number {
  return store.issues.filter((i) => i.severity === sev).length;
}

const filteredIssues = computed(() => {
  if (probFilter.value === "all") return store.issues;
  return store.issues.filter((i) => i.severity === probFilter.value);
});

function getSvgMarkup(): string | null {
  return svgCanvasRef.value?.getSvgMarkup() || null;
}

defineExpose({ openAutoAssign, getSvgMarkup });
</script>

<style scoped>
.pinout-layout {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.main-split {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.left-panel {
  width: 270px;
  background: var(--bg-surface);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.right-panel {
  width: 300px;
  background: var(--bg-surface);
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.center-canvas {
  flex: 1;
  min-width: 0;
  position: relative;
}

.panel-header {
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
  font-size: 12.5px;
}

.tree-search {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.active-sig-banner {
  padding: 8px 10px;
  background: #eff6ff;
  border-bottom: 1px solid #bfdbfe;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.tree-scroll {
  flex: 1;
  overflow: auto;
  padding: 8px 10px;
}

.tree-section {
  margin-bottom: 14px;
}

.tree-sec-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  margin-bottom: 6px;
}

.req-mini {
  display: flex;
  justify-content: space-between;
  padding: 4px 6px;
  font-size: 12px;
  border-radius: 4px;
  background: var(--bg-subtle);
  margin-bottom: 4px;
}

.periph-block {
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  margin-bottom: 6px;
  overflow: hidden;
}

.missing-pins-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px;
  border-radius: var(--radius-md);
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  font-size: 12px;
  line-height: 1.5;
}

.missing-pins-notice p {
  margin: 4px 0 0;
}

.periph-head {
  padding: 6px 8px;
  background: var(--bg-subtle);
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
  font-size: 12px;
}

.sig-count {
  font-size: 11px;
  color: var(--text-muted);
}

.sig-list {
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sig-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: grab;
  font-size: 12px;
}

.sig-row:hover {
  background: var(--bg-muted);
}

.sig-row.active {
  background: var(--accent-soft);
  outline: 1px solid var(--accent);
}

.sig-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #cbd5e1;
}

.sig-dot.ok {
  background: #16a34a;
}

.sig-pin {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
}

.inspector-empty {
  padding: 24px 16px;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.6;
}

.inspector-body {
  flex: 1;
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.restrict-alert {
  display: flex;
  gap: 8px;
  padding: 9px 10px;
  border-radius: var(--radius-md);
  background: var(--bg-muted);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  line-height: 1.45;
}

.restrict-alert.error {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}

.restrict-alert.warn {
  background: #fff7ed;
  border-color: #fed7aa;
  color: #9a3412;
}

.meta-kv {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding: 8px 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  font-size: 12px;
}

.meta-kv > div {
  display: flex;
  flex-direction: column;
}

.meta-kv span {
  font-size: 11px;
  color: var(--text-muted);
}

.insp-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.insp-field label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.lock-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.lock-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  font-weight: 500 !important;
  color: var(--text-primary) !important;
}

.field-hint {
  font-size: 11.5px;
  color: var(--text-muted);
}

.insp-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.bottom-problems {
  height: 165px;
  background: var(--bg-surface);
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.prob-tabs {
  height: 36px;
  padding: 0 12px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 8px;
}

.prob-title {
  font-weight: 600;
  font-size: 12.5px;
  margin-right: 6px;
}

.prob-list {
  flex: 1;
  overflow: auto;
  padding: 6px 12px;
}

.prob-empty {
  padding: 18px 0;
  color: var(--text-muted);
  font-size: 12px;
}

.prob-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12.5px;
}

.prob-row:hover {
  background: var(--bg-subtle);
}

.prob-head {
  white-space: nowrap;
}

.prob-detail {
  color: var(--text-secondary);
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.target-chip {
  font-size: 11px;
  background: var(--bg-muted);
  padding: 1px 6px;
  border-radius: 4px;
}

.auto-box {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  margin-bottom: 12px;
}

.field-lbl {
  display: block;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
}

.pref-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 10px;
  font-size: 12px;
}

.pref-grid label {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.lock-note {
  margin-top: 8px;
  font-size: 11.5px;
  color: #1e40af;
}

.cand-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 8px;
}

.cand-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cand-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  cursor: pointer;
  background: var(--bg-surface);
}

.cand-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.cand-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.cand-metrics {
  display: flex;
  gap: 12px;
  font-size: 11.5px;
  color: var(--text-secondary);
  margin-top: 5px;
}

.penalties {
  margin-top: 6px;
  font-size: 11.5px;
  color: #9a3412;
}

.diff-box {
  margin-top: 6px;
  padding: 6px 8px;
  background: rgba(255, 255, 255, 0.75);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.conflict-summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: var(--radius-md);
  font-size: 12.5px;
}

.alt-box {
  margin-top: 12px;
}

.alt-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.remap-list {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 14px 10px 26px;
  font-size: 12px;
}

.fw-600 {
  font-weight: 600;
}
</style>
