<template>
  <div class="cmx-sheet-scaler" :style="{ width: 1160 * zoom + 'px', height: 540 * zoom + 'px' }">
    <div class="cmx-sheet" :style="{ transform: 'scale(' + zoom + ')' }">
      <svg class="cmx-svg" width="1160" height="540">
        <defs>
          <marker v-for="color in ['blue', 'gray', 'hi']" :key="color" :id="'wch-' + color"
            viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,1 L9,5 L0,9 z" :fill="colors[color]" />
          </marker>
        </defs>
        <line x1="136" y1="16" x2="136" y2="524" stroke="#94a3b8" />
        <path v-for="w in wires" :key="w.d" :d="w.d" fill="none" :stroke="colors[w.color]"
          :stroke-width="w.color === 'gray' ? 1.2 : 1.8" :marker-end="w.arrow" />
        <polygon v-if="hasLse" points="282,52 318,64 318,136 282,148" />
        <polygon points="562,226 598,240 598,360 562,374" />
      </svg>

      <template v-if="hasLse">
        <div class="n-lbl" style="left:16px;top:42px">LSE (kHz) · {{ spec.lse_pins.join(" / ") }}</div>
        <div class="n-box-row" style="left:16px;top:61px">
          <input class="cmx-input mono" style="width:64px" type="number" step="0.001"
            aria-label="LSE (kHz)" :disabled="!cfg.lse_enabled" :class="{ disabled: !cfg.lse_enabled }"
            :value="cfg.lse_khz" @change="changeLse" />
          <button class="osc-chip" :class="{ on: cfg.lse_enabled }"
            @click="setLow(cfg.lse_enabled ? 'LSI' : 'LSE')">LSE</button>
        </div>
        <div class="n-lbl" style="left:260px;top:29px">CK32K Mux</div>
        <template v-for="(s, i) in ['LSE','LSI']" :key="s">
          <span class="mux-tag" :style="{ left:'246px', top:68 + i * 52 + 'px' }">{{ s }}</span>
          <button class="mux-dot" :class="{ active: cfg.rtc_source === s }" :title="s"
            :style="{ left:'294px', top:68 + i * 52 + 'px' }" @click="setLow(s)" />
        </template>
      </template>
      <div class="n-lbl" style="left:16px;top:94px">LSI RC</div>
      <button class="cmx-fixed-blue mono" style="left:16px;top:113px;width:100px"
        @click="emit('select','LSI')">{{ spec.lsi_khz }} kHz</button>
      <div class="n-lbl" style="left:16px;top:268px">HSE · X32MI / X32MO</div>
      <button class="cmx-fixed-blue mono" style="left:16px;top:287px;width:100px"
        @click="emit('select','HSE')">{{ freq('HSE') }} MHz</button>

      <div class="cmx-prescaler-static mono" style="left:228px;top:408px">× 15</div>
      <div class="n-lbl" style="left:340px;top:388px">PLL (MHz)</div>
      <div v-if="usb" class="cmx-prescaler-static mono" style="left:552px;top:408px">÷ 10</div>
      <div class="n-lbl" style="left:520px;top:204px">System Clock Mux</div>
      <template v-for="(s, i) in ['CK32K','HSE','PLL']" :key="s">
        <span class="mux-tag" :style="{ left:'506px', top:252 + i * 42 + 'px' }">{{ s }}</span>
        <button class="mux-dot" :class="{ active: source === s }" :title="s"
          :style="{ left:'574px', top:252 + i * 42 + 'px' }" @click="setSource(s)" />
      </template>
      <div class="n-lbl" style="left:650px;top:268px">HCLK Divider</div>
      <div class="inline-ctrl" style="left:650px;top:287px">
        <select class="cmx-select mono" aria-label="HCLK 分频" :value="cfg.pllp" :disabled="locked || low"
          @change="setSource(source, Number(($event.target as HTMLSelectElement).value))">
          <option v-if="low" :value="cfg.pllp">停用</option>
          <option v-for="d in divisors(source)" :key="d" :value="d">/ {{ d }}</option>
        </select>
        <button class="mini-lock" :class="{ locked }" :title="locked ? '解锁分频' : '锁定分频'" @click="emit('lock')">
          <Lock :size="11" />
        </button>
      </div>
      <div class="n-lbl" style="left:788px;top:268px">HCLK · Fsys (MHz)</div>
      <input class="cmx-target-input mono" style="left:788px;top:286px;width:96px" type="number" step="any"
        aria-label="HCLK (MHz)" :class="{ hi: highlighted.has('HCLK'), error: error('HCLK') }"
        :value="freq('HCLK') || ''" @click="emit('select','HCLK')" @change="changeTarget"
        @keydown.enter="($event.target as HTMLInputElement).blur()" />
      <div class="n-max" style="left:788px;top:320px">{{ spec.max_sysclk_mhz }} MHz max</div>

      <template v-for="out in outputs" :key="out.id + out.y">
        <button class="cmx-out-box mono" :class="{ hi: highlighted.has(out.id), error: error(out.id) }"
          :style="{ left:out.x+'px', top:out.y-13+'px' }" @click="emit('select',out.id)">
          {{ out.value }}
        </button>
        <span class="out-lbl" :style="{ left:out.x+83+'px', top:out.y-6+'px' }">{{ out.label }}</span>
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { Lock } from "lucide-vue-next";
import type { ClockConfig, ClockNodeEval, ClockSpec } from "@/types/pinforge";
import { useAppStore } from "@/stores/app";

const props = defineProps<{
  cfg: ClockConfig;
  spec: ClockSpec;
  nodes: ClockNodeEval[];
  zoom: number;
  highlighted: Set<string>;
}>();
const emit = defineEmits<{ select: [string]; target: [number]; lock: [] }>();
const store = useAppStore();
const source = computed(() => props.cfg.sysclk_source);
const low = computed(() => source.value === "CK32K");
const locked = computed(() => props.cfg.locked_nodes.includes("PLLP"));
const hasLse = computed(() => props.spec.lse_pins.length > 0);
const usb = computed(() => props.spec.usb_requires_48mhz);
const freq = (id: string) => props.nodes.find(n => n.id === id)?.freq_mhz ?? 0;
const error = (id: string) => props.nodes.some(n => n.id === id && n.status === "error");

const colors: Record<string, string> = { blue: "#0284c7", gray: "#cbd5e1", hi: "#1d4ed8" };
const outputs = computed(() => [
  { id: "RTC", x: 410, y: 100, value: +(freq("RTC") * 1000).toFixed(3), label: "To RTC (kHz)" },
  { id: "PLL", x: 340, y: 420, value: freq("PLL"), label: "" },
  ...(usb.value ? [{ id: "PERIPH_USB", x: 670, y: 420, value: freq("PERIPH_USB"), label: "To USB (MHz)" }] : []),
  ...["CPU · DMA · Flash", "GPIO · RAM", "外设分频输入"].map((label, i) => ({
    id: "HCLK", x: 960, y: 222 + i * 78, value: freq("HCLK") ? +freq("HCLK").toFixed(6) : "—", label,
  })),
]);

const wires = computed(() => {
  function wire(d: string, id: string, active = true, arrow = true) {
    const color = !active ? "gray" : props.highlighted.has(id) ? "hi" : "blue";
    return { d, color, arrow: arrow ? "url(#wch-" + color + ")" : undefined };
  }
  const pll = source.value === "PLL" || usb.value;
  return [
    ...(hasLse.value ? [
      wire("M120 74 H280", "LSE", !!props.cfg.lse_enabled),
      wire("M120 126 H280", "LSI", !props.cfg.lse_enabled),
      wire("M318 100 H408", "CK32K"),
    ] : [wire("M120 126 H216 V100 H408", "CK32K")]),
    wire("M366 100 V258 H560", "CK32K", low.value),
    wire("M120 300 H186", "HSE", pll || !low.value, false),
    wire("M186 300 H560", "HSE", source.value === "HSE"),
    wire("M186 300 V420 H226", "HSE", pll),
    wire("M276 420 H338", "PLL", pll),
    wire("M416 420 H464", "PLL", pll, false),
    wire("M464 420 V342 H560", "PLL", source.value === "PLL"),
    ...(usb.value ? [wire("M464 420 H550", "PLL"), wire("M600 420 H668", "PERIPH_USB")] : []),
    wire("M598 258 H622 V228 H836 V284", "HCLK", low.value),
    wire("M598 300 H648", "HCLK", !low.value),
    wire("M734 300 H786", "HCLK", !low.value),
    wire("M884 300 H924 V222 H958", "HCLK"),
    wire("M924 300 H958", "HCLK"),
    wire("M924 300 V378 H958", "HCLK"),
  ];
});

function changeLse(event: Event) {
  const input = event.target as HTMLInputElement;
  const khz = input.valueAsNumber;
  input.value = String(props.cfg.lse_khz);
  if (!(khz > 0)) return;
  return store.commitProjectMutation("修改 LSE 频率", p => {
    p.clock_config.lse_khz = khz;
    if (low.value) p.clock_config.target_sysclk_mhz = khz / 1000;
  });
}

function divisors(src: string) {
  return props.spec.pllp_options.filter(d => {
    const f = freq(src) / d;
    return (f >= 2 && f <= 10) || (f >= 15 && f <= props.spec.max_sysclk_mhz);
  });
}

function setSource(src: string, div = props.cfg.pllp) {
  if (error("HCLK")) return store.notify("请重置或自动求解旧时钟配置。", "error");
  const options = divisors(src);
  if (src !== "CK32K" && !options.includes(div)) {
    if (locked.value) return store.notify("当前分频不适用于该时钟源，请先解锁分频。", "error");
    div = options[0];
  }
  return store.commitProjectMutation("修改 HCLK 时钟源和分频", p => {
    p.clock_config.sysclk_source = src;
    p.clock_config.pllp = div;
    p.clock_config.target_sysclk_mhz = src === "CK32K" ? freq(src) : freq(src) / div;
  });
}

function setLow(src: string) {
  return store.commitProjectMutation("切换 CK32K 时钟源", p => {
    const c = p.clock_config;
    c.rtc_source = src;
    c.lse_enabled = src === "LSE";
    if (low.value) c.target_sysclk_mhz = (c.lse_enabled ? c.lse_khz : props.spec.lsi_khz) / 1000;
  });
}

function changeTarget(event: Event) {
  const input = event.target as HTMLInputElement;
  const target = input.valueAsNumber;
  input.value = String(freq("HCLK"));
  emit("target", target);
}
</script>

<style scoped src="./clock-schematic.css"></style>
<style scoped>
.cmx-sheet { width: 1160px; height: 540px; transform-origin: top left; }
polygon { fill: #e2e8f0; stroke: #64748b; stroke-width: 1.3; }
.mux-tag { background: #fff; }
.cmx-select { width: 62px; }
input[type="number"] { appearance: textfield; }
input::-webkit-inner-spin-button { appearance: none; }
</style>
