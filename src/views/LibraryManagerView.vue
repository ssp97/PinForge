<template>
  <div class="sub-page">
    <header class="sub-header">
      <div class="header-left">
        <button class="btn-ghost" @click="store.page = 'home'">
          <ArrowLeft :size="16" />
          <span>返回首页</span>
        </button>
        <h2>器件库管理</h2>
        <span class="badge badge-info mono">内置库版本 2026.12.1</span>
      </div>
      <div class="header-right">
        <input
          v-model="query"
          type="text"
          placeholder="搜索型号 / 厂商 / 系列..."
          style="width: 240px"
        />
      </div>
    </header>

    <div class="sub-body">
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
              v-for="dev in filtered"
              :key="dev.id"
              :class="{ selected: selected?.id === dev.id }"
              @click="selected = dev"
            >
              <td class="mono fw-600">{{ dev.part_number }}</td>
              <td>{{ catLabel(dev.category) }}</td>
              <td>{{ dev.vendor }} · {{ dev.series }}</td>
              <td>{{ dev.core }} · {{ dev.max_freq_mhz }}MHz</td>
              <td>{{ dev.package_name }}</td>
              <td><span class="badge" :class="'badge-' + dev.coverage.package">{{ COVERAGE_LABEL[dev.coverage.package] }}</span></td>
              <td><span class="badge" :class="'badge-' + dev.coverage.pins">{{ COVERAGE_LABEL[dev.coverage.pins] }}</span></td>
              <td><span class="badge" :class="'badge-' + dev.coverage.conflict_rules">{{ COVERAGE_LABEL[dev.coverage.conflict_rules] }}</span></td>
              <td><span class="badge" :class="'badge-' + dev.coverage.clock_tree">{{ COVERAGE_LABEL[dev.coverage.clock_tree] }}</span></td>
              <td class="muted-cell">{{ dev.data_source }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="selected" class="detail-strip">
        <div class="detail-head">
          <strong class="mono">{{ selected.part_number }}</strong>
          <span>{{ selected.summary }}</span>
        </div>
        <div class="detail-meta">
          <span>可用引脚/焊盘定义：{{ selected.pins.length }}</span>
          <span>外设实例：{{ selected.peripherals.length }}</span>
          <span v-if="selected.internal_mcu">内部 MCU：{{ selected.internal_mcu }}</span>
          <span v-if="selected.variants.length">可选规格：{{ selected.variants.map((v) => v.id).join(" / ") }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowLeft } from "lucide-vue-next";
import { useAppStore } from "@/stores/app";
import type { DeviceCategory, DeviceDefinition } from "@/types/pinforge";
import { COVERAGE_LABEL } from "@/utils/labels";

const store = useAppStore();
const query = ref("");
const selected = ref<DeviceDefinition | null>(store.catalog[0] || null);

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return store.catalog;
  return store.catalog.filter(
    (d) =>
      d.part_number.toLowerCase().includes(q) ||
      d.vendor.toLowerCase().includes(q) ||
      d.series.toLowerCase().includes(q)
  );
});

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
  height: 54px;
  padding: 0 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.header-left h2 {
  margin: 0;
  font-size: 16px;
}

.sub-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 18px 20px;
  gap: 14px;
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
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
  font-weight: 600;
}

.data-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border);
}

.data-table tr:hover td {
  background: var(--bg-subtle);
}

.data-table tr.selected td {
  background: var(--accent-soft);
}

.fw-600 {
  font-weight: 600;
}

.muted-cell {
  color: var(--text-muted);
  max-width: 240px;
}

.detail-strip {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 14px 16px;
}

.detail-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 8px;
}

.detail-meta {
  display: flex;
  gap: 18px;
  font-size: 12px;
  color: var(--text-muted);
}
</style>
