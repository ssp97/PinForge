<template>
  <div class="overview-page" v-if="overview">
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">可用外部 GPIO 余量</div>
        <div class="kpi-val mono">{{ overview.gpio_free }} <span class="kpi-sub">/ {{ overview.gpio_total }}</span></div>
        <div class="kpi-foot">已占用 {{ overview.gpio_used }} 路</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">内部占用 / 未引出</div>
        <div class="kpi-val mono">{{ overview.gpio_internal }} / {{ overview.gpio_unrouted }}</div>
        <div class="kpi-foot">不参与外部分配</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">当前校验错误 / 警告</div>
        <div class="kpi-val mono" :class="{ 'err-txt': store.errorCount > 0 }">
          {{ store.errorCount }} / {{ store.warningCount }}
        </div>
        <div class="kpi-foot">点击下方问题定位（保留视图状态）</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">时钟验证状态</div>
        <div class="kpi-val" style="font-size: 16px">
          <span
            class="badge"
            :class="store.resolvedDevice?.coverage.clock_model === 'wch_ble' && !store.clockEval?.issues.length ? 'badge-ok' : 'badge-warning'"
          >
            {{ store.resolvedDevice ? clockCoverageLabel(store.resolvedDevice.coverage) : "时钟尚未验证" }}
          </span>
        </div>
        <div class="kpi-foot mono">{{ store.fullPartNumber }}</div>
      </div>
    </div>

    <div class="overview-grid">
      <!-- Hardware Instances vs Currently Pin-Assignable Capacity (Section 5.4) -->
      <section class="ov-card">
        <div class="ov-head">
          <h3>硬件实例余量 vs 当前可分配能力</h3>
          <span class="ov-note">硬件剩余但引脚被占时，明确提示「需调整现有引脚」</span>
        </div>

        <table class="ov-table">
          <thead>
            <tr>
              <th>外设类别</th>
              <th>硬件实例 (已用/总数)</th>
              <th>硬件剩余</th>
              <th>当前可直接分配</th>
              <th>状态与操作</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="p in overview.peripheral_summaries" :key="p.peripheral_type">
              <tr>
                <td class="fw-600">{{ p.label }}</td>
                <td class="mono">{{ p.used_instances }} / {{ p.total_instances }}</td>
                <td class="mono">{{ p.free_instances }}</td>
                <td class="mono">{{ p.assignable_now }}</td>
                <td>
                  <span v-if="p.availability_state === 'available'" class="badge badge-ok">
                    可直接分配
                  </span>
                  <span v-else-if="p.availability_state === 'exhausted'" class="badge badge-unverified">
                    硬件实例已用尽
                  </span>
                  <div v-else class="adjust-cell">
                    <span class="badge badge-warning">需调整现有引脚</span>
                    <button
                      class="btn-sm"
                      @click="toggleImpact(p.peripheral_type)"
                    >
                      {{ expandedImpact[p.peripheral_type] ? "收起影响" : "查看影响" }}
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="expandedImpact[p.peripheral_type] && p.blocking_details.length > 0" class="impact-row">
                <td colspan="5">
                  <div class="impact-box">
                    <div v-for="(d, idx) in p.blocking_details" :key="idx">• {{ d }}</div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </section>

      <!-- Issues List (Jumping back preserves zoom & selection!) -->
      <section class="ov-card">
        <div class="ov-head">
          <h3>问题定位列表 ({{ store.issues.length }})</h3>
          <span class="ov-note">点击跳转至对应引脚或时钟节点</span>
        </div>

        <div v-if="store.issues.length === 0" class="ok-empty">
          当前器件与配置无报错或冲突。
        </div>

        <div v-else class="issue-cards">
          <div
            v-for="iss in store.issues"
            :key="iss.id"
            class="issue-item"
            @click="store.jumpToIssue(iss)"
          >
            <span class="badge" :class="'badge-' + iss.severity">
              {{ iss.severity === "error" ? "错误" : iss.severity === "warning" ? "警告" : "提示" }}
            </span>
            <div class="issue-content">
              <strong>{{ iss.title }}</strong>
              <div class="issue-desc">{{ iss.detail }}</div>
              <div v-if="iss.suggestion" class="issue-sug">建议：{{ iss.suggestion }}</div>
            </div>
            <button class="btn-sm">定位</button>
          </div>
        </div>

        <div v-if="overview.requirement_results.length > 0" style="margin-top: 18px">
          <h4 style="margin: 0 0 8px; font-size: 13px">方案需求核对</h4>
          <div v-for="r in overview.requirement_results" :key="r.requirement_id" class="req-status-row">
            <span class="badge" :class="'badge-' + r.status">{{ r.status === "ok" ? "可行" : r.status === "limitation" ? "受限" : "未满足" }}</span>
            <strong>{{ r.purpose }}</strong>
            <span class="req-msg">{{ r.message }}</span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { clockCoverageLabel } from "@/utils/labels";
import { computed, reactive } from "vue";
import { useAppStore } from "@/stores/app";

const store = useAppStore();
const overview = computed(() => store.resourceOverview);
const expandedImpact = reactive<Record<string, boolean>>({});

function toggleImpact(ptype: string) {
  expandedImpact[ptype] = !expandedImpact[ptype];
}
</script>

<style scoped>
.overview-page {
  height: 100%;
  overflow: auto;
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.kpi-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
}

.kpi-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 14px 16px;
}

.kpi-label {
  font-size: 12px;
  color: var(--text-muted);
}

.kpi-val {
  font-size: 24px;
  font-weight: 700;
  margin: 6px 0 4px;
}

.kpi-val.err-txt {
  color: #dc2626;
}

.kpi-sub {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-muted);
}

.kpi-foot {
  font-size: 11.5px;
  color: var(--text-secondary);
}

.overview-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 16px;
  align-items: start;
}

.ov-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 16px;
}

.ov-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 12px;
}

.ov-head h3 {
  margin: 0;
  font-size: 14.5px;
}

.ov-note {
  font-size: 11.5px;
  color: var(--text-muted);
}

.ov-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.ov-table th {
  text-align: left;
  padding: 8px 10px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
}

.ov-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.fw-600 {
  font-weight: 600;
}

.adjust-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.impact-row td {
  background: #fff7ed;
  padding: 8px 12px;
}

.impact-box {
  font-size: 12px;
  color: #9a3412;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ok-empty {
  padding: 20px;
  text-align: center;
  background: #f0fdf4;
  color: #166534;
  border-radius: var(--radius-md);
}

.issue-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.issue-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.issue-item:hover {
  border-color: var(--accent);
  background: var(--bg-subtle);
}

.issue-content {
  flex: 1;
  font-size: 12.5px;
}

.issue-desc {
  color: var(--text-secondary);
  font-size: 12px;
  margin-top: 2px;
}

.issue-sug {
  color: var(--accent);
  font-size: 11.5px;
  margin-top: 2px;
}

.req-status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}

.req-msg {
  color: var(--text-muted);
  margin-left: auto;
}
</style>
