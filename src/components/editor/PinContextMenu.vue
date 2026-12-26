<template>
  <Teleport to="body">
    <div
      v-if="visible && pin"
      ref="menuRef"
      class="pin-ctx-menu"
      :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
      @mousedown.stop
      @contextmenu.prevent.stop
      @keydown="onKeyDown"
    >
      <!-- Header bar (CubeMX-inspired) -->
      <div class="ctx-header">
        <div class="ctx-title-row">
          <span class="ctx-pin-name mono">{{ headerTitle }}</span>
          <span v-if="assignment?.locked" class="ctx-tag tag-lock">
            <Lock :size="10" /> 已锁定
          </span>
          <span v-else-if="pin.is_strapping" class="ctx-tag tag-warn">启动脚</span>
        </div>
        <div v-if="assignment?.net_name && !editingNet" class="ctx-sub mono">
          网络: {{ assignment.net_name }}
        </div>
      </div>

      <!-- Non-editable pin explanation -->
      <div v-if="!editable" class="ctx-readonly">
        <div v-if="pin.internal_use" class="ctx-ro-msg error">
          <strong>内部占用 · 不可分配</strong>
          <span>{{ pin.internal_use }}</span>
        </div>
        <div v-else-if="pin.unrouted" class="ctx-ro-msg">
          <strong>未引出焊盘</strong>
          <span>该引脚未引出至模组外部焊盘。</span>
        </div>
        <div v-else class="ctx-ro-msg">
          <strong>系统固定引脚 ({{ pin.kind.toUpperCase() }})</strong>
          <span>电源、地、复位或专用引脚不支持功能复用。</span>
        </div>
      </div>

      <!-- Editable pin function list -->
      <template v-else>
        <!-- Quick filter when pin has many alternate functions -->
        <div v-if="showFilter" class="ctx-search">
          <input
            ref="searchInputRef"
            v-model="filterQuery"
            type="text"
            class="ctx-search-input"
            placeholder="筛选复用功能..."
            @keydown.stop="onSearchKeyDown"
          />
        </div>

        <div v-if="assignment?.locked" class="ctx-lock-banner">
          <span>引脚已锁定，切换功能需先解锁</span>
          <button class="ctx-unlock-btn" @click="emit('toggle-lock', pin.id)">解锁</button>
        </div>

        <div ref="listRef" class="ctx-list">
          <!-- Reset_State (clear / idle) -->
          <button
            v-if="showResetOption"
            type="button"
            class="ctx-item"
            :class="{
              active: activeKey === '',
              focused: focusedIndex === 0,
              disabled: Boolean(assignment?.locked),
            }"
            :disabled="Boolean(assignment?.locked)"
            @mouseenter="focusedIndex = 0"
            @click="onSelectReset"
          >
            <span class="ctx-check">
              <Check v-if="activeKey === ''" :size="12" />
            </span>
            <span class="ctx-dot" style="background: #94a3b8" />
            <span class="ctx-label mono">Reset_State</span>
            <span class="ctx-meta">空闲</span>
          </button>

          <!-- Peripheral / Alternate functions -->
          <button
            v-for="(item, idx) in filteredPeripheralOptions"
            :key="item.key"
            type="button"
            class="ctx-item"
            :class="{
              active: activeKey === item.key,
              focused: focusedIndex === idx + resetOffset,
              disabled: Boolean(assignment?.locked),
            }"
            :disabled="Boolean(assignment?.locked)"
            @mouseenter="focusedIndex = idx + resetOffset"
            @click="onSelectOption(item)"
          >
            <span class="ctx-check">
              <Check v-if="activeKey === item.key" :size="12" />
            </span>
            <span class="ctx-dot" :style="{ background: dotColor(item.category) }" />
            <span class="ctx-label mono">{{ item.label }}</span>
            <span v-if="occupiedElsewhere(item)" class="ctx-occ mono" :title="occupiedTooltip(item)">
              已在 {{ occupiedElsewhere(item)?.pinId }}{{ occupiedElsewhere(item)?.locked ? "🔒" : "" }}
            </span>
            <span v-else-if="item.hint" class="ctx-meta">{{ item.hint }}</span>
          </button>

          <!-- Divider before GPIO modes -->
          <div
            v-if="filteredGpioOptions.length > 0 && (showResetOption || filteredPeripheralOptions.length > 0)"
            class="ctx-divider"
          />

          <!-- GPIO Modes (GPIO_Input / GPIO_Output / GPIO_Analog / GPIO_EXTI*) -->
          <button
            v-for="(item, idx) in filteredGpioOptions"
            :key="item.key"
            type="button"
            class="ctx-item"
            :class="{
              active: activeKey === item.key,
              focused: focusedIndex === idx + resetOffset + filteredPeripheralOptions.length,
              disabled: Boolean(assignment?.locked),
            }"
            :disabled="Boolean(assignment?.locked)"
            @mouseenter="focusedIndex = idx + resetOffset + filteredPeripheralOptions.length"
            @click="onSelectOption(item)"
          >
            <span class="ctx-check">
              <Check v-if="activeKey === item.key" :size="12" />
            </span>
            <span class="ctx-dot" style="background: #2563eb" />
            <span class="ctx-label mono">{{ item.label }}</span>
            <span v-if="item.hint" class="ctx-meta">{{ item.hint }}</span>
          </button>

          <div
            v-if="!showResetOption && filteredPeripheralOptions.length === 0 && filteredGpioOptions.length === 0"
            class="ctx-empty"
          >
            无匹配功能
          </div>
        </div>

        <!-- Quick Footer Actions (only when pin is assigned) -->
        <div v-if="assignment?.signal" class="ctx-footer">
          <div v-if="editingNet" class="ctx-net-editor">
            <input
              ref="netInputRef"
              v-model="netDraft"
              type="text"
              class="ctx-net-input mono"
              placeholder="输入网络名 (User Label)"
              @keydown.enter.prevent="commitNetEdit"
              @keydown.esc.prevent.stop="editingNet = false"
            />
            <button type="button" class="ctx-net-save" @click="commitNetEdit">确定</button>
          </div>
          <div v-else class="ctx-footer-btns">
            <button type="button" class="ctx-foot-btn" @click="startNetEdit">
              <Tag :size="12" />
              <span>{{ assignment.net_name ? "修改网络名" : "设置网络名" }}</span>
            </button>
            <button type="button" class="ctx-foot-btn" @click="emit('toggle-lock', pin.id)">
              <component :is="assignment.locked ? Unlock : Lock" :size="12" />
              <span>{{ assignment.locked ? "解锁引脚" : "锁定引脚" }}</span>
            </button>
          </div>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { Check, Lock, Tag, Unlock } from "lucide-vue-next";
import type { PinAssignment, PinDefinition } from "@/types/pinforge";
import { pinCategoryColor } from "@/utils/labels";
import {
  buildGpioModeOptions,
  buildPeripheralFunctionOptions,
  canEditPin,
  resolveEffectiveAssignmentKey,
  type PinMenuFunctionOption,
} from "@/utils/pinFunctions";

const props = defineProps<{
  visible: boolean;
  x: number;
  y: number;
  pin: PinDefinition | null;
  assignments: Record<string, PinAssignment>;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "select-reset", pinId: string): void;
  (e: "select-function", payload: { pinId: string; option: PinMenuFunctionOption }): void;
  (e: "toggle-lock", pinId: string): void;
  (e: "update-net-name", payload: { pinId: string; netName: string }): void;
}>();

const menuRef = ref<HTMLDivElement | null>(null);
const listRef = ref<HTMLDivElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);
const netInputRef = ref<HTMLInputElement | null>(null);

const filterQuery = ref("");
const focusedIndex = ref(-1);
const editingNet = ref(false);
const netDraft = ref("");
const pos = reactive({ x: 0, y: 0 });

const assignment = computed<PinAssignment | null>(() => {
  if (!props.pin) return null;
  return props.assignments[props.pin.id] || null;
});

const editable = computed(() => (props.pin ? canEditPin(props.pin) : false));

const headerTitle = computed(() => {
  if (!props.pin) return "";
  const p = props.pin;
  if (p.unrouted) return `${p.gpio_name} (未引出)`;
  return `${p.gpio_name} (Pin ${p.physical_pin})`;
});

const activeKey = computed(() => {
  if (!props.pin) return "";
  return resolveEffectiveAssignmentKey(props.pin, assignment.value);
});

const peripheralOptions = computed(() =>
  props.pin ? buildPeripheralFunctionOptions(props.pin) : []
);
const gpioOptions = computed(() => (props.pin ? buildGpioModeOptions(props.pin) : []));

const totalOptionCount = computed(
  () => peripheralOptions.value.length + gpioOptions.value.length + 1
);
const showFilter = computed(() => totalOptionCount.value > 11);

const normalizedQuery = computed(() => filterQuery.value.trim().toLowerCase());

const showResetOption = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return true;
  return "reset_state 空闲 清除 释放".includes(q);
});
const resetOffset = computed(() => (showResetOption.value ? 1 : 0));

const filteredPeripheralOptions = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return peripheralOptions.value;
  return peripheralOptions.value.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.fn.peripheral_instance.toLowerCase().includes(q) ||
      item.fn.signal.toLowerCase().includes(q) ||
      (item.hint && item.hint.toLowerCase().includes(q))
  );
});

const filteredGpioOptions = computed(() => {
  const q = normalizedQuery.value;
  if (!q) return gpioOptions.value;
  return gpioOptions.value.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      (item.hint && item.hint.toLowerCase().includes(q))
  );
});

// Map "(instance|signal)" -> { pinId, locked } for pins OTHER than current pin
const signalOccupancyMap = computed(() => {
  const map = new Map<string, { pinId: string; locked: boolean }>();
  const curId = props.pin?.id;
  for (const [pid, a] of Object.entries(props.assignments)) {
    if (pid === curId) continue;
    if (!a.signal || !a.peripheral_instance || a.peripheral_instance === "GPIO") continue;
    map.set(`${a.peripheral_instance}|${a.signal}`, { pinId: pid, locked: a.locked });
  }
  return map;
});

function occupiedElsewhere(item: PinMenuFunctionOption) {
  if (item.isGpioMode) return null;
  return signalOccupancyMap.value.get(`${item.fn.peripheral_instance}|${item.fn.signal}`) || null;
}

function occupiedTooltip(item: PinMenuFunctionOption): string {
  const occ = occupiedElsewhere(item);
  if (!occ) return "";
  return occ.locked
    ? `该信号已锁定在 ${occ.pinId}`
    : `该信号当前分配在 ${occ.pinId}，选择后将切换至此引脚`;
}

function dotColor(category: string): string {
  return pinCategoryColor(category);
}

function clampPosition() {
  const margin = 8;
  const el = menuRef.value;
  const w = el ? el.offsetWidth : 230;
  const h = el ? el.offsetHeight : 320;
  let nx = props.x + 2;
  let ny = props.y + 2;

  if (nx + w > window.innerWidth - margin) {
    nx = Math.max(margin, props.x - w - 2);
  }
  if (ny + h > window.innerHeight - margin) {
    ny = Math.max(margin, window.innerHeight - h - margin);
  }
  pos.x = Math.max(margin, nx);
  pos.y = Math.max(margin, ny);
}

watch(
  () => [props.visible, props.pin?.id, props.x, props.y],
  async ([vis]) => {
    filterQuery.value = "";
    editingNet.value = false;
    focusedIndex.value = -1;
    if (!vis) return;
    pos.x = props.x;
    pos.y = props.y;
    await nextTick();
    clampPosition();
    if (showFilter.value && editable.value) {
      searchInputRef.value?.focus();
    }
  }
);

watch(
  () => [filterQuery.value, editingNet.value],
  async () => {
    focusedIndex.value = -1;
    await nextTick();
    clampPosition();
  }
);

function onSelectReset() {
  if (!props.pin || assignment.value?.locked) return;
  emit("select-reset", props.pin.id);
  emit("close");
}

function onSelectOption(option: PinMenuFunctionOption) {
  if (!props.pin || assignment.value?.locked) return;
  if (activeKey.value === option.key) {
    emit("close");
    return;
  }
  emit("select-function", { pinId: props.pin.id, option });
  emit("close");
}

async function startNetEdit() {
  if (!props.pin) return;
  netDraft.value = assignment.value?.net_name || "";
  editingNet.value = true;
  await nextTick();
  clampPosition();
  netInputRef.value?.focus();
  netInputRef.value?.select();
}

function commitNetEdit() {
  if (!props.pin) return;
  emit("update-net-name", { pinId: props.pin.id, netName: netDraft.value.trim() });
  editingNet.value = false;
  emit("close");
}

function totalVisibleRows(): number {
  return (
    resetOffset.value +
    filteredPeripheralOptions.value.length +
    filteredGpioOptions.value.length
  );
}

function activateIndex(index: number) {
  if (index < 0 || assignment.value?.locked) return;
  if (showResetOption.value && index === 0) {
    onSelectReset();
    return;
  }
  const pIdx = index - resetOffset.value;
  if (pIdx >= 0 && pIdx < filteredPeripheralOptions.value.length) {
    onSelectOption(filteredPeripheralOptions.value[pIdx]);
    return;
  }
  const gIdx = pIdx - filteredPeripheralOptions.value.length;
  if (gIdx >= 0 && gIdx < filteredGpioOptions.value.length) {
    onSelectOption(filteredGpioOptions.value[gIdx]);
  }
}

function onSearchKeyDown(e: KeyboardEvent) {
  const total = totalVisibleRows();
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  } else if (e.key === "ArrowDown" && total > 0) {
    e.preventDefault();
    focusedIndex.value = (focusedIndex.value + 1) % total;
  } else if (e.key === "ArrowUp" && total > 0) {
    e.preventDefault();
    focusedIndex.value = focusedIndex.value <= 0 ? total - 1 : focusedIndex.value - 1;
  } else if (e.key === "Enter" && total > 0) {
    e.preventDefault();
    activateIndex(focusedIndex.value >= 0 ? focusedIndex.value : 0);
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  }
}

function onWindowMouseDown(e: MouseEvent) {
  if (!props.visible) return;
  if (menuRef.value && menuRef.value.contains(e.target as Node)) return;
  emit("close");
}

function onWindowKeyDown(e: KeyboardEvent) {
  if (!props.visible) return;
  if (editingNet.value) return;
  const total = totalVisibleRows();
  if (e.key === "Escape") {
    e.preventDefault();
    emit("close");
  } else if (e.key === "ArrowDown" && total > 0 && document.activeElement !== searchInputRef.value) {
    e.preventDefault();
    focusedIndex.value = (focusedIndex.value + 1) % total;
  } else if (e.key === "ArrowUp" && total > 0 && document.activeElement !== searchInputRef.value) {
    e.preventDefault();
    focusedIndex.value = focusedIndex.value <= 0 ? total - 1 : focusedIndex.value - 1;
  } else if (e.key === "Enter" && focusedIndex.value >= 0 && document.activeElement !== searchInputRef.value) {
    e.preventDefault();
    activateIndex(focusedIndex.value);
  }
}

function onWindowResize() {
  if (props.visible) emit("close");
}

onMounted(() => {
  window.addEventListener("mousedown", onWindowMouseDown, true);
  window.addEventListener("keydown", onWindowKeyDown);
  window.addEventListener("resize", onWindowResize);
});

onBeforeUnmount(() => {
  window.removeEventListener("mousedown", onWindowMouseDown, true);
  window.removeEventListener("keydown", onWindowKeyDown);
  window.removeEventListener("resize", onWindowResize);
});
</script>

<style scoped>
.pin-ctx-menu {
  position: fixed;
  z-index: 1200;
  min-width: 215px;
  max-width: 310px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08);
  overflow: hidden;
  user-select: none;
  font-size: 12px;
  color: #0f172a;
}

.ctx-header {
  padding: 6px 10px;
  background: #eef2f6;
  border-bottom: 1px solid #cbd5e1;
}

.ctx-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ctx-pin-name {
  font-size: 12px;
  font-weight: 700;
  color: #1e293b;
}

.ctx-sub {
  margin-top: 2px;
  font-size: 10.5px;
  color: #475569;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctx-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.tag-lock {
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}

.tag-warn {
  background: #ffedd5;
  color: #9a3412;
  border: 1px solid #fdba74;
}

.ctx-readonly {
  padding: 10px;
}

.ctx-ro-msg {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 9px;
  border-radius: 5px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 11.5px;
  color: #475569;
  line-height: 1.45;
}

.ctx-ro-msg.error {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}

.ctx-search {
  padding: 6px 8px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}

.ctx-search-input {
  width: 100%;
  height: 26px;
  padding: 2px 8px;
  font-size: 11.5px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  background: #ffffff;
}

.ctx-lock-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  font-size: 11px;
  color: #92400e;
}

.ctx-unlock-btn {
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 4px;
  border: 1px solid #f59e0b;
  background: #ffffff;
  color: #b45309;
  cursor: pointer;
}

.ctx-unlock-btn:hover {
  background: #fef3c7;
}

.ctx-list {
  max-height: 330px;
  overflow-y: auto;
  padding: 4px 0;
}

.ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: #1e293b;
  font-size: 12px;
  line-height: 1.3;
  transition: background 0.08s ease;
}

.ctx-item:hover:not(:disabled),
.ctx-item.focused:not(:disabled) {
  background: #eff6ff;
  color: #1d4ed8;
}

.ctx-item.active {
  background: #e0f2fe;
  font-weight: 600;
  color: #0369a1;
}

.ctx-item.disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.ctx-check {
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #0284c7;
  flex-shrink: 0;
}

.ctx-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ctx-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctx-meta {
  font-size: 10.5px;
  color: #64748b;
  flex-shrink: 0;
  margin-left: 6px;
}

.ctx-occ {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 3px;
  background: #fff7ed;
  color: #c2410c;
  border: 1px solid #fed7aa;
  flex-shrink: 0;
  margin-left: 4px;
}

.ctx-divider {
  height: 1px;
  background: #e2e8f0;
  margin: 4px 8px;
}

.ctx-empty {
  padding: 12px 10px;
  text-align: center;
  color: #94a3b8;
  font-size: 11.5px;
}

.ctx-footer {
  border-top: 1px solid #e2e8f0;
  background: #f8fafc;
  padding: 4px 6px;
}

.ctx-footer-btns {
  display: flex;
  gap: 4px;
}

.ctx-foot-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: #334155;
  font-size: 11px;
  cursor: pointer;
}

.ctx-foot-btn:hover {
  background: #e2e8f0;
  color: #0f172a;
}

.ctx-net-editor {
  display: flex;
  gap: 4px;
  padding: 2px;
}

.ctx-net-input {
  flex: 1;
  min-width: 0;
  height: 25px;
  padding: 2px 6px;
  font-size: 11.5px;
  border: 1px solid #94a3b8;
  border-radius: 4px;
  background: #ffffff;
}

.ctx-net-save {
  padding: 0 8px;
  height: 25px;
  font-size: 11px;
  font-weight: 600;
  border: none;
  border-radius: 4px;
  background: #2563eb;
  color: #ffffff;
  cursor: pointer;
}

.ctx-net-save:hover {
  background: #1d4ed8;
}
</style>
