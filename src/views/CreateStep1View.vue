<template>
  <div class="wizard-page">
    <header class="wizard-topbar">
      <div class="step-indicator">
        <span class="step-pill active">1 · 方案信息</span>
        <ChevronRight :size="15" class="sep" />
        <span class="step-pill">2 · 选择器件</span>
      </div>
      <div class="topbar-note">此时仅保留草稿，确认具体器件后才会创建 .pforge 文件</div>
    </header>

    <main class="wizard-content">
      <div class="form-card">
        <h2>创建新方案</h2>
        <p class="form-desc">
          先填写方案基本信息，不要求预先知道目标 MCU 型号。下一步可通过型号搜索或外设需求筛选确定器件。
        </p>

        <div class="field-group">
          <label>
            方案名称 <span class="req">*</span>
          </label>
          <input
            v-model="store.draft.name"
            type="text"
            placeholder="例如：NanoKVM"
            @input="scheduleCheck"
          />
          <div class="field-hint">必填，将作为默认文件名（自动附加 .pforge 扩展名）</div>
        </div>

        <div class="field-group">
          <label>
            保存位置 <span class="req">*</span>
          </label>
          <div class="path-row">
            <input
              v-model="store.draft.directory"
              type="text"
              class="mono"
              placeholder="例如：D:\Hardware\NanoKVM"
              @input="scheduleCheck"
            />
            <button @click="browseDir">
              <FolderOpen :size="15" />
              <span>浏览...</span>
            </button>
          </div>
          <div v-if="pathCheck" class="path-status" :class="pathStatusClass">
            <AlertCircle v-if="pathCheck.exists_duplicate || !pathCheck.writable" :size="14" />
            <CheckCircle2 v-else :size="14" />
            <span v-if="pathCheck.message">{{ pathCheck.message }}</span>
            <span v-else class="mono">将保存至：{{ pathCheck.full_path }}</span>
          </div>
        </div>

        <div class="field-group">
          <label>方案描述 <span class="opt">（可选）</span></label>
          <textarea
            v-model="store.draft.description"
            rows="3"
            placeholder="例如：双 USB HS 的 IP-KVM"
          />
        </div>
      </div>
    </main>

    <footer class="wizard-footer">
      <button @click="store.cancelWizard()">取消</button>
      <button
        class="btn-primary"
        :disabled="!canProceed"
        @click="goNext"
      >
        <span>下一步 · 选择器件</span>
        <ArrowRight :size="15" />
      </button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FolderOpen,
} from "lucide-vue-next";
import { backend } from "@/api/backend";
import { useAppStore } from "@/stores/app";
import type { PathCheckResult } from "@/types/pinforge";

const store = useAppStore();
const pathCheck = ref<PathCheckResult | null>(null);
let checkTimer: ReturnType<typeof setTimeout> | null = null;

async function runPathCheck() {
  if (!store.draft.name.trim() || !store.draft.directory.trim()) {
    pathCheck.value = null;
    return;
  }
  try {
    pathCheck.value = await backend.checkSavePath(
      store.draft.directory,
      store.draft.name
    );
  } catch (err) {
    pathCheck.value = {
      writable: false,
      exists_duplicate: false,
      full_path: "",
      message: String(err),
    };
  }
}

function scheduleCheck() {
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = setTimeout(runPathCheck, 180);
}

onMounted(() => {
  if (store.draft.name.trim() && store.draft.directory.trim()) {
    runPathCheck();
  }
});

async function browseDir() {
  const dir = await backend.pickDirectory(store.draft.directory || undefined);
  if (dir) {
    store.draft.directory = dir;
    await runPathCheck();
  }
}

const pathStatusClass = computed(() => {
  if (!pathCheck.value) return "";
  if (pathCheck.value.exists_duplicate || !pathCheck.value.writable) return "error";
  return "ok";
});

const canProceed = computed(() => {
  if (!store.draft.name.trim() || !store.draft.directory.trim()) return false;
  if (!pathCheck.value) return false;
  return pathCheck.value.writable && !pathCheck.value.exists_duplicate;
});

async function goNext() {
  await runPathCheck();
  if (!canProceed.value) return;
  await store.enterDeviceSelector("create");
}
</script>

<style scoped>
.wizard-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-app);
}

.wizard-topbar {
  height: 52px;
  padding: 0 24px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.step-indicator {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-pill {
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-muted);
  background: var(--bg-muted);
}

.step-pill.active {
  background: var(--accent);
  color: #fff;
}

.sep {
  color: var(--text-muted);
}

.topbar-note {
  font-size: 12px;
  color: var(--text-muted);
}

.wizard-content {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
  overflow: auto;
}

.form-card {
  width: 600px;
  max-width: 100%;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  padding: 28px 32px;
}

.form-card h2 {
  margin: 0 0 6px;
  font-size: 18px;
}

.form-desc {
  margin: 0 0 24px;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.field-group {
  margin-bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-group label {
  font-weight: 600;
  font-size: 13px;
}

.req {
  color: #dc2626;
}

.opt {
  font-weight: 400;
  color: var(--text-muted);
}

.field-hint {
  font-size: 11.5px;
  color: var(--text-muted);
}

.path-row {
  display: flex;
  gap: 8px;
}

.path-row input {
  flex: 1;
}

.path-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  padding: 6px 10px;
  border-radius: var(--radius-md);
}

.path-status.ok {
  background: #f0fdf4;
  color: #166534;
  border: 1px solid #bbf7d0;
}

.path-status.error {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
}

.wizard-footer {
  height: 58px;
  padding: 0 24px;
  background: var(--bg-surface);
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
