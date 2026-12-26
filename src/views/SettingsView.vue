<template>
  <div class="sub-page">
    <header class="sub-header">
      <div class="header-left">
        <button class="btn-ghost" @click="store.page = 'home'">
          <ArrowLeft :size="16" />
          <span>返回首页</span>
        </button>
        <h2>应用设置</h2>
      </div>
      <button class="btn-primary" @click="save">保存设置</button>
    </header>

    <main class="settings-body">
      <div class="settings-card">
        <h3>方案默认路径</h3>
        <div class="row">
          <input v-model="local.default_project_dir" type="text" class="mono" style="flex: 1" />
          <button @click="pickDir">浏览...</button>
        </div>

        <h3 style="margin-top: 22px">自动分配默认偏好</h3>
        <label class="chk">
          <input v-model="local.default_prefs.preserve_debug" type="checkbox" />
          <span>自动保留调试接口 (SWD / JTAG)</span>
        </label>
        <label class="chk">
          <input v-model="local.default_prefs.avoid_boot_pins" type="checkbox" />
          <span>避开启动/Strapping 受限引脚</span>
        </label>
        <label class="chk">
          <input v-model="local.default_prefs.minimize_changes" type="checkbox" />
          <span>尽量少改已有未锁定引脚</span>
        </label>
        <label class="chk">
          <input v-model="local.default_prefs.group_nearby" type="checkbox" />
          <span>同外设信号尽量集中排布</span>
        </label>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { reactive } from "vue";
import { ArrowLeft } from "lucide-vue-next";
import { backend } from "@/api/backend";
import { useAppStore } from "@/stores/app";

const store = useAppStore();
const local = reactive(JSON.parse(JSON.stringify(store.settings)));

async function pickDir() {
  const d = await backend.pickDirectory(local.default_project_dir || undefined);
  if (d) local.default_project_dir = d;
}

async function save() {
  try {
    await backend.updateSettings(local);
    store.settings = JSON.parse(JSON.stringify(local));
    store.notify("设置已保存", "success");
  } catch (err) {
    store.notify(`保存失败: ${String(err)}`, "error");
  }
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

.settings-body {
  flex: 1;
  padding: 28px;
  overflow: auto;
  display: flex;
  justify-content: center;
}

.settings-card {
  width: 600px;
  height: fit-content;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 24px 28px;
}

.settings-card h3 {
  margin: 0 0 12px;
  font-size: 14px;
}

.row {
  display: flex;
  gap: 8px;
}

.chk {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  cursor: pointer;
}
</style>
