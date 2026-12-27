<template>
  <div class="cmx-sheet-scaler" :style="{ width: width * zoom + 'px', height: height * zoom + 'px' }">
    <div class="cmx-sheet" :style="{ width: width + 'px', height: height + 'px', transform: 'scale(' + zoom + ')' }">
      <svg class="cmx-svg" :width="width" :height="height">
        <defs>
          <marker v-for="(color, key) in colors" :key="key" :id="'edge-' + key"
            viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L9,5 L0,9 z" :fill="color" />
          </marker>
        </defs>
        <line x1="141" y1="16" x2="141" :y2="height-16" stroke="#94a3b8" />
        <path v-for="edge in edges" :key="edge.key" :d="edge.d" :stroke="colors[edge.state]"
          :stroke-width="edge.state === 'selected' ? 2.5 : edge.state === 'off' ? 1.2 : 1.7"
          :marker-end="'url(#edge-' + edge.state + ')'" fill="none" />
      </svg>
      <ClockGraphNode v-for="n in graph.controls" :key="n.id" :control="n"
        :style="position(n.id)" :result="results[n.id]" :cfg="cfg"
        :highlighted="highlighted.has(n.id)" :system="graph.scope !== 'reference' && graph.system === n.id"
        :system-divider="n.kind === 'div' && n.inputs[0] === graph.system"
        @select="emit('select', n.id)" @target="emit('target', $event)"
        @edit="(field, value) => emit('edit', field, value)" @lock="emit('lock', n.lock)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { ClockConfig, ClockGraph, ClockNodeEval, ClockValue } from "@/types/pinforge";
import ClockGraphNode from "./ClockGraphNode.vue";

const props = defineProps<{
  graph: ClockGraph;
  cfg: ClockConfig;
  nodes: ClockNodeEval[];
  zoom: number;
  highlighted: Set<string>;
}>();
const emit = defineEmits<{
  select: [string]; target: [number]; edit: [string, ClockValue]; lock: [string];
}>();
const width = computed(() => props.graph.layout.size[0]);
const height = computed(() => props.graph.layout.size[1]);
const results = computed(() => Object.fromEntries(props.nodes.map(n => [n.id, n])));
const colors = { off: "#cbd5e1", active: "#0284c7", selected: "#1d4ed8", error: "#dc2626" };
function position(id: string) {
  const [x,y] = props.graph.layout.positions[id];
  return { left: x + "px", top: y + "px" };
}

const edges = computed(() => {
  const { layout, controls } = props.graph;
  const byId = Object.fromEntries(controls.map(n => [n.id, n]));
  const active = new Set<string>();
  for (const n of controls) {
    if (n.id === props.graph.system || n.id === props.graph.usb || !controls.some(p => p.inputs.includes(n.id))) {
      for (const id of [n.id, ...results.value[n.id].upstream]) active.add(id);
    }
  }
  return controls.flatMap(n => n.inputs.map((input, i) => {
    const key = input + ">" + n.id;
    const from = byId[input];
    const [sx,sy] = layout.positions[input];
    const [tx,ty] = layout.positions[n.id];
    const x = sx + (from.kind === "mux" || from.kind === "add" ? 18 : from.kind === "osc" ? 56 : 40);
    const end = tx - (n.kind === "mux" || n.kind === "add" ? 21 : 43);
    const y = ty + (i - (n.inputs.length-1)/2) * 42;
    const mid = Math.round((x+end)/2);
    const via = layout.routes?.[key]?.map(p => [...p]) ?? (sy === y ? [] : [[mid,sy],[mid,y]]);
    // Inherited layouts can have a different number of mux inputs.
    if (via.length >= 2) {
      via[0][1] = sy;
      via[via.length - 1][1] = y;
    }
    const d = "M" + [[x,sy], ...via, [end,y]].map(point => point.join(" ")).join(" L");
    const used = active.has(n.id) && (n.kind === "add" || results.value[n.id].upstream[0] === input);
    const state: keyof typeof colors = !used ? "off" : results.value[n.id].status === "error" ? "error"
      : results.value[n.id].status === "disabled" ? "off"
      : props.highlighted.has(n.id) && props.highlighted.has(input) ? "selected" : "active";
    return { key, d, state };
  })).sort((a,b) => Number(a.state !== "off") - Number(b.state !== "off"));
});
</script>

<style scoped src="./clock-schematic.css"></style>
<style scoped>
.cmx-sheet { transform-origin: top left; }
</style>
