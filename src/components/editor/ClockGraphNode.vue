<template>
  <div class="anchor" :class="{ selected: highlighted, invalid: result.status === 'error' }" :title="result.reason || undefined">
    <div class="caption" :style="{ top: (isMux || isAdd ? -half - 24 : -36) + 'px' }">
      <button class="name" @click="emit('select')">{{ n.label }}{{ showUnit ? ' (' + unit + ')' : '' }}</button>
      <button v-if="n.solve" class="mini-lock" :class="{ locked }" :title="(locked ? '解锁 ' : '锁定 ') + n.label" @click="emit('lock')">
        <Lock :size="10" />
      </button>
    </div>

    <template v-if="isMux">
      <svg class="mux" width="38" :height="2 * half + 2" :style="{ top: -half-1 + 'px' }">
        <polygon :points="'1,1 37,13 37,' + (2*half-11) + ' 1,' + (2*half+1)" />
      </svg>
      <template v-for="(v,i) in n.values" :key="String(v)">
        <span class="mux-tag" :style="{ top: offset(i)-7+'px' }">{{ v }}</span>
        <button class="mux-dot" :title="n.label + ' · ' + v" :style="{ top: offset(i)-6+'px' }"
          :class="{ active: n.value === v }" :disabled="locked || !n.allowed.includes(v)"
          @click="emit('edit', n.field, v)" />
      </template>
    </template>

    <template v-else-if="isAdd">
      <svg class="add" width="38" :height="2 * half + 2" :style="{ top: -half-1 + 'px' }">
        <rect x="1" y="1" width="36" :height="2*half" rx="8" />
        <text x="19" :y="half+1" text-anchor="middle" dominant-baseline="middle">Σ</text>
      </svg>
    </template>

    <template v-else-if="n.kind === 'osc'">
      <div v-if="n.field" class="n-box-row">
        <input v-if="n.tune" class="cmx-input mono" type="number" step="any" :aria-label="n.label + ' ' + unit"
          :value="tuned" :disabled="locked || !n.value" :class="{ disabled: !n.value }" @change="tune" />
        <button class="osc-chip" :disabled="locked" :class="{ on: n.value, err: invalid }"
          @click="emit('edit', n.field, !n.value)">{{ n.id }}</button>
      </div>
      <button v-else class="cmx-fixed-blue mono" @click="emit('select')">{{ display }} {{ unit }}</button>
      <span v-if="n.pin_ids.length" class="n-range">{{ n.pin_ids.join(" / ") }}</span>
    </template>

    <template v-else>
      <input v-if="numeric" class="cmx-select mono" type="number" :min="n.value_min" :max="n.value_max"
        :step="n.value_step || 1" :value="numericValue" :aria-label="n.label"
        :disabled="locked || n.bypassed" @change="changeNumber" />
      <select v-else-if="adjustable" class="cmx-select mono" :value="n.value" :aria-label="n.label"
        :disabled="locked || n.bypassed" @change="changeSelector">
        <option v-if="n.bypassed" :value="n.value">直通</option>
        <option v-else v-for="(v,i) in n.values" :key="i" :value="v" :disabled="!n.allowed.includes(v)">
          {{ prefix }} {{ v }}
        </option>
      </select>
      <input v-if="system || systemDivider" class="cmx-target-input mono" type="number" step="any" :aria-label="n.id + ' MHz'"
        :class="{ error: invalid, hi: highlighted, below: adjustable }" :value="display"
        @click="emit('select')" @change="target" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      <button v-else class="cmx-out-box mono" :class="{ below: adjustable, error: invalid, hi: highlighted, warn: result.status === 'warning' }"
        @click="emit('select')">{{ display }}</button>
      <span v-if="n.max" class="n-max" :class="{ err: invalid, lower: adjustable }">{{ n.max/1e6 }} MHz max</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Lock } from "lucide-vue-next";
import type { ClockConfig, ClockControl, ClockNodeEval, ClockValue } from "@/types/pinforge";

const props = defineProps<{
  control: ClockControl; cfg: ClockConfig; result: ClockNodeEval; highlighted: boolean; system: boolean; systemDivider: boolean;
}>();
const emit = defineEmits<{ select: []; lock: []; edit: [string, ClockValue]; target: [number] }>();
const n = computed(() => props.control);
const locked = computed(() => props.cfg.locked_nodes.includes(n.value.lock));
const invalid = computed(() => props.result.status === "error");
const isMux = computed(() => n.value.kind === "mux");
const isAdd = computed(() => n.value.kind === "add");
const half = computed(() => 24 + (n.value.inputs.length-1)*21);
const offset = (i: number) => (i - (n.value.inputs.length-1)/2)*42;
const showUnit = computed(() => !isMux.value && !isAdd.value && (n.value.kind !== "osc" || !!n.value.field));
const unit = computed(() => n.value.unit === 1000 ? "kHz" : "MHz");
const display = computed(() => +(props.result.freq_mhz * 1e6 / n.value.unit).toFixed(6));
const tuned = computed(() => props.cfg[n.value.tune as keyof ClockConfig] ?? n.value.hz/n.value.unit);
const numeric = computed(() => !!n.value.field && (n.value.values?.length ?? 0) === 0 &&
  !isMux.value && !isAdd.value && n.value.kind !== "osc" && Number(n.value.value_max) > 0);
const numericValue = computed(() => typeof n.value.value === "number" ? n.value.value : Number(n.value.value) || n.value.value_min || 0);
const adjustable = computed(() => !!n.value.field && !isMux.value && !isAdd.value && n.value.kind !== "osc");
const prefix = computed(() => n.value.kind === "mul" ? "×" : n.value.kind === "div" ? "/" : "");
function changeSelector(e: Event) {
  const input = e.target as HTMLSelectElement;
  const value = n.value.values[input.selectedIndex];
  input.value = String(n.value.value);
  emit("edit", n.value.field, value);
}
function changeNumber(e: Event) {
  const input = e.target as HTMLInputElement;
  const value = input.valueAsNumber;
  input.value = String(numericValue.value);
  if (Number.isFinite(value)) emit("edit", n.value.field, value);
}
function tune(e: Event) {
  const input = e.target as HTMLInputElement;
  const value = input.valueAsNumber;
  input.value = String(tuned.value);
  if (value > 0) emit("edit", n.value.tune, value);
}
function target(e: Event) {
  const input = e.target as HTMLInputElement;
  const value = input.valueAsNumber;
  input.value = String(display.value);
  if (value > 0) emit("target", value * (props.systemDivider ? Number(n.value.value) : 1));
}
</script>

<style scoped src="./clock-schematic.css"></style>
<style scoped>
.anchor { position:absolute; width:0; height:0; }
.caption, .n-range, .n-max { position:absolute; left:0; transform:translateX(-50%); white-space:nowrap; }
.caption { display:flex; align-items:center; gap:3px; height:18px; background:white; }
.name { padding:0; border:none; background:none; color:#475569; font-size:10.5px; font-weight:600; }
.selected .name { color:#1d4ed8; }
.invalid .name { color:#dc2626; }
.mini-lock { height:17px; width:16px; display:grid; place-items:center; }
.mux, .add { position:absolute; left:-19px; }
polygon, rect { fill:#e2e8f0; stroke:#64748b; stroke-width:1.3; }
.selected polygon, .selected rect { stroke:#1d4ed8; }
.add text { fill:#475569; font-size:13px; font-weight:700; }
.mux-dot { left:-6px; }
.mux-tag { right:31px; background:white; }
.n-box-row, .cmx-fixed-blue { left:-56px; top:-13px; width:112px; }
.cmx-input { width:68px; }
.cmx-select, .cmx-out-box, .cmx-target-input { position:absolute; left:-40px; top:-13px; width:80px; }
.below { top:18px; }
.n-range, .n-max { top:18px; }
.lower { top:49px; }
input[type=number] { appearance:textfield; }
input::-webkit-inner-spin-button { appearance:none; }
</style>
