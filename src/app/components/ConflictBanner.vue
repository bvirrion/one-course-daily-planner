<script setup lang="ts">
import { createTabFile, keepMine, reloadFromDisk, type TabState } from "../state";
import { closeTab } from "../workspace";

defineProps<{ tab: TabState }>();
</script>

<template>
  <div v-if="tab.conflict" class="banner warn">
    <span><b>{{ tab.title }}</b> changed on disk while you had unsaved changes.</span>
    <span class="spacer"></span>
    <button class="btn small" @click="reloadFromDisk(tab)">Reload from disk (discard mine)</button>
    <button class="btn small primary" @click="keepMine(tab)">Keep mine (disk copy → .bak)</button>
  </div>
  <div v-else-if="tab.missing" class="banner">
    <span>File not found: <code>{{ tab.path }}</code></span>
    <span class="spacer"></span>
    <button class="btn small primary" @click="createTabFile(tab)">Create it</button>
    <button class="btn small" @click="closeTab(tab.id)">Remove tab</button>
  </div>
  <div v-else-if="tab.error" class="banner err">
    <span>{{ tab.error }}</span>
    <span class="spacer"></span>
    <button class="btn small" @click="reloadFromDisk(tab)">Retry</button>
  </div>
</template>

<style scoped>
.banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  background: var(--surface-2);
  border-bottom: 1px solid var(--line);
  font-size: 12.5px;
}
.banner.warn {
  background: var(--gold-bg);
}
.banner.err {
  background: var(--accent-bg);
  color: var(--danger);
}
.spacer {
  flex: 1;
}
code {
  font-family: var(--mono);
  font-size: 12px;
}
</style>
