<template>
  <div class="app-root">
    <HomeView v-if="store.page === 'home'" />
    <CreateStep1View v-else-if="store.page === 'create-step1'" />
    <DeviceSelectorView v-else-if="store.page === 'device-selector'" />
    <EditorView v-else-if="store.page === 'editor'" />
    <LibraryManagerView v-else-if="store.page === 'library'" />
    <SettingsView v-else-if="store.page === 'settings'" />

    <!-- Catalog version mismatch notice on opening an older .pforge file -->
    <div v-if="store.versionMismatchModal" class="modal-backdrop">
      <div class="modal-card" style="width: 520px">
        <div class="modal-header">
          <h3>器件库版本变更提示</h3>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0; color: var(--text-secondary)">
            当前打开的方案记录的器件库版本与内置器件库不一致：
          </p>
          <ul style="padding-left: 18px; margin: 8px 0">
            <li
              v-for="(note, idx) in store.versionMismatchModal.version_diff_notes"
              :key="idx"
              style="margin-bottom: 6px"
            >
              {{ note }}
            </li>
          </ul>
          <p style="color: var(--text-muted); font-size: 12px; margin-bottom: 0">
            您可以保留原版本标识继续查看，或确认更新到当前器件库版本
            <span class="mono">{{ store.versionMismatchModal.current_catalog_version }}</span>。
          </p>
        </div>
        <div class="modal-footer">
          <button @click="store.versionMismatchModal = null">保持原配置继续</button>
          <button class="btn-primary" @click="confirmVersionUpdate">
            确认更新版本标记
          </button>
        </div>
      </div>
    </div>

    <!-- Global Toast Bar -->
    <div class="toast-bar">
      <div
        v-for="t in store.toasts"
        :key="t.id"
        class="toast-item"
        :class="t.kind"
      >
        <span>{{ t.text }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from "vue";
import { useAppStore } from "@/stores/app";
import HomeView from "@/views/HomeView.vue";
import CreateStep1View from "@/views/CreateStep1View.vue";
import DeviceSelectorView from "@/views/DeviceSelectorView.vue";
import EditorView from "@/views/EditorView.vue";
import LibraryManagerView from "@/views/LibraryManagerView.vue";
import SettingsView from "@/views/SettingsView.vue";

const store = useAppStore();

onMounted(() => {
  store.bootstrap();
});

async function confirmVersionUpdate() {
  if (store.project && store.versionMismatchModal) {
    store.project.catalog_version =
      store.versionMismatchModal.current_catalog_version;
    store.isDirty = true;
    await store.refreshValidation();
    store.notify("已更新方案器件库版本标记并重新校验", "success");
  }
  store.versionMismatchModal = null;
}
</script>

<style scoped>
.app-root {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>
