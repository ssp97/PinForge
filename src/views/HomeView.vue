<template>
  <div class="home-shell">
    <!-- Left minimal entry rail (no logo, no slogan) -->
    <aside class="home-rail">
      <nav class="rail-nav">
        <button class="rail-btn primary" @click="store.startCreateWizard()">
          <FilePlus2 :size="16" />
          <span>新建方案</span>
        </button>
        <button class="rail-btn" @click="store.openProjectViaDialog()">
          <FolderOpen :size="16" />
          <span>打开方案</span>
        </button>
        <div class="rail-divider" />
        <button class="rail-btn" @click="store.page = 'library'">
          <Database :size="16" />
          <span>器件库管理</span>
        </button>
        <button class="rail-btn" @click="store.page = 'settings'">
          <Settings :size="16" />
          <span>设置</span>
        </button>
      </nav>

      <div class="rail-footer">
        <span class="mono">{{ store.catalog.length }} 款内置器件</span>
      </div>
    </aside>

    <!-- Right recent projects list -->
    <main class="home-main">
      <header class="home-header">
        <h1>最近方案</h1>
        <button class="btn-ghost btn-sm" @click="store.refreshRecent()">
          <RefreshCw :size="14" />
          <span>刷新</span>
        </button>
      </header>

      <div v-if="store.recentProjects.length === 0" class="empty-state">
        <div class="empty-title">还没有方案。选择器件开始新建，或打开已有文件。</div>
        <div class="empty-actions">
          <button class="btn-primary" @click="store.startCreateWizard()">
            <FilePlus2 :size="15" />
            <span>选择器件新建</span>
          </button>
          <button @click="store.openProjectViaDialog()">
            <FolderOpen :size="15" />
            <span>打开已有文件</span>
          </button>
        </div>
      </div>

      <div v-else class="recent-list">
        <div
          v-for="item in store.recentProjects"
          :key="item.path"
          class="recent-card"
          :class="{ missing: !item.exists }"
          @dblclick="handleDoubleClick(item)"
        >
          <div class="recent-icon">
            <FileCode2 v-if="item.exists" :size="18" />
            <AlertTriangle v-else :size="18" />
          </div>
          <div class="recent-info">
            <div class="recent-top">
              <span class="recent-name">{{ item.name }}</span>
              <span class="part-pill mono">{{ item.part_number }}</span>
              <span v-if="!item.exists" class="badge badge-error">文件已失效</span>
            </div>
            <div class="recent-path mono" :title="item.path">{{ item.path }}</div>
          </div>
          <div class="recent-meta">
            <span class="time-text">{{ formatDateTime(item.updated_at) }}</span>
            <div class="recent-ops">
              <template v-if="item.exists">
                <button class="btn-sm" @click.stop="store.openProjectFromPath(item.path)">
                  打开
                </button>
              </template>
              <template v-else>
                <button class="btn-sm btn-primary" @click.stop="handleRelocate(item.path)">
                  重新定位
                </button>
                <button class="btn-sm btn-danger" @click.stop="handleRemove(item.path)">
                  移除
                </button>
              </template>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import {
  AlertTriangle,
  Database,
  FileCode2,
  FilePlus2,
  FolderOpen,
  RefreshCw,
  Settings,
} from "lucide-vue-next";
import { backend } from "@/api/backend";
import { useAppStore } from "@/stores/app";
import type { RecentProjectEntry } from "@/types/pinforge";
import { formatDateTime } from "@/utils/labels";

const store = useAppStore();

function handleDoubleClick(item: RecentProjectEntry) {
  if (!item.exists) {
    store.notify("文件已不存在，请使用「重新定位」或「移除」。", "error");
    return;
  }
  store.openProjectFromPath(item.path);
}

async function handleRelocate(oldPath: string) {
  const newPath = await backend.pickOpenProjectFile();
  if (!newPath) return;
  try {
    store.recentProjects = await backend.relocateRecent(oldPath, newPath);
    store.notify("已重新定位方案文件", "success");
  } catch (err) {
    store.notify(String(err), "error");
  }
}

async function handleRemove(path: string) {
  store.recentProjects = await backend.removeRecent(path);
  store.notify("已从最近列表移除");
}
</script>

<style scoped>
.home-shell {
  display: grid;
  grid-template-columns: 220px 1fr;
  height: 100%;
  background: var(--bg-app);
}

.home-rail {
  background: var(--bg-surface);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  padding: 18px 14px;
}

.rail-nav {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}

.rail-btn {
  justify-content: flex-start;
  padding: 9px 12px;
  font-size: 13px;
  border-radius: 6px;
  border-color: transparent;
  background: transparent;
  color: var(--text-primary);
}

.rail-btn:hover {
  background: var(--bg-muted);
  border-color: transparent;
}

.rail-btn.primary {
  background: var(--accent);
  color: #fff;
  font-weight: 600;
}

.rail-btn.primary:hover {
  background: var(--accent-hover);
}

.rail-divider {
  height: 1px;
  background: var(--border);
  margin: 6px 0;
}

.rail-footer {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  font-size: 11.5px;
  color: var(--text-muted);
}

.home-main {
  padding: 24px 32px;
  overflow: auto;
  display: flex;
  flex-direction: column;
}

.home-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18px;
}

.home-header h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--bg-surface);
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg);
  padding: 40px 24px;
  text-align: center;
}

.empty-title {
  font-size: 14px;
  color: var(--text-secondary);
  margin-bottom: 16px;
}

.empty-actions {
  display: flex;
  gap: 10px;
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.recent-card {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 12px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.recent-card:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-sm);
}

.recent-card.missing {
  background: #fffafa;
  border-color: #fecaca;
}

.recent-icon {
  width: 34px;
  height: 34px;
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.recent-card.missing .recent-icon {
  background: #fee2e2;
  color: #dc2626;
}

.recent-info {
  flex: 1;
  min-width: 0;
}

.recent-top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 3px;
}

.recent-name {
  font-size: 14px;
  font-weight: 600;
}

.part-pill {
  background: var(--bg-muted);
  border: 1px solid var(--border);
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.recent-path {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}

.time-text {
  font-size: 11.5px;
  color: var(--text-muted);
}

.recent-ops {
  display: flex;
  gap: 6px;
}
</style>
