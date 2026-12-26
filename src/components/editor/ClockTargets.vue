<template>
  <button class="btn-sm" @click="open">频率目标{{ count ? ' (' + count + ')' : '' }}</button>
  <Teleport to="body">
    <div v-if="visible" class="modal-backdrop" @click.self="visible = false">
      <form class="modal-card" @submit.prevent="save">
        <div class="modal-header"><h3>自动求解目标</h3></div>
        <div class="modal-body">
          <label>{{ graph.system }} (MHz)
            <input v-model.number="main" type="number" min="0.000001" step="any" required />
          </label>
          <label>主频容差 (%)<input v-model.number="tolerance" type="number" min="0" max="100" step="any" required /></label>
          <label v-for="node in targets" :key="node.id">{{ node.label }} (MHz)
            <input v-model="values[node.id]" type="number" min="0.000001" step="any" placeholder="不限制" />
          </label>
        </div>
        <div class="modal-footer">
          <button type="button" @click="visible = false">取消</button>
          <button class="btn-primary" type="submit">保存目标</button>
        </div>
      </form>
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import type { ClockConfig, ClockGraph } from "@/types/pinforge";
import { useAppStore } from "@/stores/app";

const props = defineProps<{ graph: ClockGraph; cfg: ClockConfig }>();
const store = useAppStore();
const visible = ref(false);
const main = ref(0);
const tolerance = ref(0);
const values = ref<Record<string, number | string>>({});
const count = computed(() => Object.keys(props.cfg.targets_hz ?? {}).length);
const targets = computed(() => props.graph.controls.filter(n =>
  n.id !== props.graph.system && n.id !== props.graph.usb &&
  (n.kind === "output" || n.kind === "timer" || (n.solve && ["mul","div"].includes(n.kind)))
));
function open() {
  main.value = props.cfg.target_sysclk_mhz;
  tolerance.value = props.cfg.target_tolerance_pct;
  values.value = Object.fromEntries(Object.entries(props.cfg.targets_hz ?? {}).map(([k,v]) => [k,v/1e6]));
  visible.value = true;
}
async function save() {
  const hz = Object.fromEntries(Object.entries(values.value).filter(([,v]) => Number(v)>0).map(([k,v]) => [k,Number(v)*1e6]));
  await store.commitProjectMutation("修改时钟求解目标", p => {
    p.clock_config.target_sysclk_mhz = main.value;
    p.clock_config.target_tolerance_pct = tolerance.value;
    p.clock_config.targets_hz = hz;
  });
  visible.value = false;
}
</script>
<style scoped>
.modal-card { width: 400px; }
.modal-body { max-height: 62vh; overflow: auto; }
label { display:flex; justify-content:space-between; align-items:center; margin:6px 0; }
input { width:130px; }
</style>
