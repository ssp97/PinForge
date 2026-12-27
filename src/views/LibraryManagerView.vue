<template>
  <div class="sub-page">
    <header class="sub-header">
      <div class="header-left">
        <button class="btn-ghost" @click="store.page = 'home'">
          <ArrowLeft :size="16" />
          <span>返回首页</span>
        </button>
        <h2>器件库管理</h2>
        <span class="badge badge-info mono">
          内置库版本 {{ store.catalogMeta?.catalog_version || "2026.12.2" }}
        </span>
        <span class="meta-pill">
          共 <strong>{{ store.catalog.length }}</strong> 颗器件
        </span>
      </div>
      <div class="header-right">
        <select v-model="vendorFilter" class="filter-sel">
          <option value="">全部厂商</option>
          <option v-for="v in vendors" :key="v" :value="v">{{ v }}</option>
        </select>
        <select v-model="catFilter" class="filter-sel">
          <option value="">全部分类</option>
          <option value="mcu_soc">MCU / SoC</option>
          <option value="module_core">模组 / 核心板</option>
          <option value="dev_board">开发板</option>
        </select>
        <select v-model="clockFilter" class="filter-sel" aria-label="时钟模型">
          <option value="">全部时钟模型</option>
          <option v-for="[label, count] in clockCounts" :key="label" :value="label">{{ label }} ({{ count }})</option>
        </select>
        <input
          v-model="query"
          type="text"
          placeholder="搜索型号 / 厂商 / 系列 / 封装..."
          style="width: 240px"
        />
      </div>
    </header>

    <div class="sub-body">
      <div v-if="store.catalogMeta" class="source-bar">
        <template v-if="store.catalogMeta.sources && store.catalogMeta.sources.length">
          <span v-for="src in store.catalogMeta.sources" :key="src.name">
            <strong>{{ src.name }}</strong>
            <code class="mono">{{ src.rev }}</code>
            ({{ src.count }})
          </span>
        </template>
        <template v-else>
          <span>
            <strong>STM32_open_pin_data</strong>
            <code class="mono">{{ store.catalogMeta.stm32_open_pin_data_rev }}</code>
            ({{ store.catalogMeta.stm32_mcu_count }} MCU + {{ store.catalogMeta.stm32_board_count }} 开发板)
          </span>
          <span>
            <strong>ch32-data</strong>
            <code class="mono">{{ store.catalogMeta.ch32_data_rev }}</code>
            ({{ store.catalogMeta.ch32_mcu_count }} WCH 芯片)
          </span>
          <span v-if="store.catalogMeta.espressif_kicad_rev">
            <strong>Espressif</strong>
            <code class="mono">{{ store.catalogMeta.espressif_kicad_rev }}</code>
            ({{ store.catalogMeta.espressif_soc_count || 0 }} SoC + {{ store.catalogMeta.espressif_module_count || 0 }} 官方模组 + {{ store.catalogMeta.espressif_board_count || 0 }} 开发板)
          </span>
        </template>
        <span v-if="store.catalogMeta.cmsis_radar_packs" class="muted">
          CMSIS-Pack 新品雷达监控 {{ store.catalogMeta.cmsis_radar_packs }} 个官方 DFP
        </span>
        <span class="muted">
          更新库：<code class="mono">npm run db:update</code> · 检测新品：<code class="mono">npm run db:check-updates</code>
        </span>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>型号</th>
              <th>分类</th>
              <th>厂商 / 系列</th>
              <th>内核 / 主频</th>
              <th>封装 / 规格</th>
              <th>封装覆盖</th>
              <th>引脚覆盖</th>
              <th>冲突规则</th>
              <th>时钟树</th>
              <th>数据来源</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="dev in paged"
              :key="dev.id"
              :class="{ selected: selected?.id === dev.id }"
              @click="pickDevice(dev)"
            >
              <td class="mono fw-600">{{ dev.part_number }}</td>
              <td>{{ catLabel(dev.category) }}</td>
              <td>{{ dev.vendor }} · {{ dev.series }}</td>
              <td>{{ dev.core }} · {{ dev.max_freq_mhz }}MHz</td>
              <td>{{ dev.package_name }}</td>
              <td><span class="badge" :class="'badge-' + dev.coverage.package">{{ COVERAGE_LABEL[dev.coverage.package] }}</span></td>
              <td><span class="badge" :class="'badge-' + dev.coverage.pins">{{ COVERAGE_LABEL[dev.coverage.pins] }}</span></td>
              <td><span class="badge" :class="'badge-' + dev.coverage.conflict_rules">{{ COVERAGE_LABEL[dev.coverage.conflict_rules] }}</span></td>
              <td><span class="badge" :class="'badge-' + (dev.coverage.clock_model !== 'graph' && dev.coverage.clock_tree === 'full' ? 'partial' : dev.coverage.clock_tree)">{{ clockCoverageLabel(dev.coverage) }}</span></td>
              <td class="muted-cell">{{ dev.data_source }}</td>
            </tr>
          </tbody>
        </table>

        <div v-if="filtered.length > paged.length" class="pager-bar">
          <span>已展示 {{ paged.length }} / {{ filtered.length }} 条</span>
          <button class="btn-sm" @click="visibleLimit += 200">加载更多 (+200)</button>
        </div>
      </div>

      <div v-if="selected" class="detail-strip">
        <div class="detail-head">
          <strong class="mono">{{ selected.part_number }}</strong>
          <span>{{ selected.summary }}</span>
        </div>
        <div class="detail-meta">
          <span>可用 GPIO：{{ selected.gpio_count }}</span>
          <span v-if="selectedDetail">物理引脚/焊盘定义：{{ selectedDetail.pins.length }}</span>
          <span v-if="selectedDetail">外设实例：{{ selectedDetail.peripherals.length }}</span>
          <span v-if="selected.internal_mcu">内部 MCU：{{ selected.internal_mcu }}</span>
          <span v-if="selected.variants.length">可选规格：{{ selected.variants.map((v) => v.id).join(" / ") }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ArrowLeft } from "lucide-vue-next";
import { useAppStore } from "@/stores/app";
import type { DeviceCategory, DeviceDefinition, DeviceSummary } from "@/types/pinforge";
import { clockCoverageLabel, COVERAGE_LABEL } from "@/utils/labels";

const store = useAppStore();
const query = ref("");
const vendorFilter = ref("");
const catFilter = ref("");
const clockFilter = ref("");
const visibleLimit = ref(100);
const selected = ref<DeviceSummary | null>(store.catalog[0] || null);
const selectedDetail = ref<DeviceDefinition | null>(null);

const vendors = computed(() =>
  [...new Set(store.catalog.map((d) => d.vendor))].sort()
);

const candidates = computed<DeviceSummary[]>(() => {
  const q = query.value.trim().toLowerCase();
  return store.catalog.filter((d) => {
    if (vendorFilter.value && d.vendor !== vendorFilter.value) return false;
    if (catFilter.value && d.category !== catFilter.value) return false;
    if (!q) return true;
    return (
      d.part_number.toLowerCase().includes(q) ||
      d.vendor.toLowerCase().includes(q) ||
      d.series.toLowerCase().includes(q) ||
      d.package_name.toLowerCase().includes(q)
    );
  });
});

const clockCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const d of candidates.value) {
    const label = clockCoverageLabel(d.coverage);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts];
});
const filtered = computed(() => clockFilter.value
  ? candidates.value.filter(d => clockCoverageLabel(d.coverage) === clockFilter.value)
  : candidates.value);

const paged = computed(() => filtered.value.slice(0, visibleLimit.value));

watch([query, vendorFilter, catFilter, clockFilter], () => {
  if (!clockCounts.value.some(([label]) => label === clockFilter.value)) clockFilter.value = "";
  visibleLimit.value = 100;
});

async function pickDevice(dev: DeviceSummary) {
  selected.value = dev;
  selectedDetail.value = await store.ensureDeviceDetail(dev.id, null);
}

if (selected.value) {
  store.ensureDeviceDetail(selected.value.id, null).then((d) => {
    selectedDetail.value = d;
  });
}

function catLabel(c: DeviceCategory): string {
  if (c === "mcu_soc") return "MCU / SoC";
  if (c === "module_core") return "模组 / 核心板";
  return "开发板";
}
</script>

<style scoped>
.sub-page {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.sub-header {
  min-height: 54px;
  flex-wrap: wrap;
  padding: 0 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.header-left,
.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.header-left h2 {
  margin: 0;
  font-size: 16px;
}

.meta-pill {
  font-size: 12px;
  color: var(--text-secondary);
}

.filter-sel {
  height: 30px;
  font-size: 12.5px;
}

.sub-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 14px 20px;
  gap: 12px;
}

.source-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 18px;
  padding: 8px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  font-size: 12px;
  color: var(--text-secondary);
}

.source-bar code {
  margin: 0 4px;
  padding: 1px 5px;
  background: var(--bg-subtle);
  border-radius: 3px;
  color: var(--text-primary);
}

.source-bar .muted {
  margin-left: auto;
}

.table-wrap {
  flex: 1;
  overflow: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.data-table th {
  position: sticky;
  top: 0;
  background: var(--bg-subtle);
  text-align: left;
  padding: 9px 10px;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
  font-weight: 600;
}

.data-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.data-table tbody tr {
  cursor: pointer;
}

.data-table tbody tr:hover {
  background: var(--bg-subtle);
}

.data-table tbody tr.selected {
  background: #eff6ff;
}

.fw-600 {
  font-weight: 600;
}

.muted-cell {
  color: var(--text-secondary);
  font-size: 11.5px;
}

.pager-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  border-top: 1px solid var(--border);
}

.detail-strip {
  padding: 12px 16px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.detail-head {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}

.detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  font-size: 12px;
  color: var(--text-secondary);
}
</style>
