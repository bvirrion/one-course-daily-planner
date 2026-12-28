<script setup lang="ts">
/**
 * Minimize / maximize / close, drawn like Windows 11 (the native title bar is
 * turned off so the file tabs share the row with them, as in Notepad).
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
import { platform } from "../platform";
import { saveAll } from "../workspace";

const win = platform.win;
const maximized = ref(false);
let unlisten: (() => void) | null = null;

async function refresh(): Promise<void> {
  if (win) maximized.value = await win.isMaximized();
}
async function close(): Promise<void> {
  try {
    await saveAll();
  } finally {
    await win?.close();
  }
}
onMounted(async () => {
  if (!win) return;
  await refresh();
  unlisten = await win.onResized(() => void refresh());
});
onBeforeUnmount(() => unlisten?.());
</script>

<template>
  <div v-if="win" class="wc">
    <button title="Minimize" @click="win.minimize()">
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" /></svg>
    </button>
    <button :title="maximized ? 'Restore' : 'Maximize'" @click="win.toggleMaximize()">
      <svg v-if="maximized" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2.5 2.5V1a.5.5 0 0 1 .5-.5h6a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-.5.5H7.5" />
        <rect x="0.5" y="2.5" width="7" height="7" rx="0.5" />
      </svg>
      <svg v-else viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" rx="0.5" /></svg>
    </button>
    <button class="x" title="Close" @click="close">
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" /></svg>
    </button>
  </div>
</template>

<style scoped>
.wc {
  display: flex;
  align-self: stretch;
  flex: none;
  margin-left: 6px;
}
.wc button {
  width: 46px;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--ink);
  border-radius: 0;
}
.wc button:hover {
  background: rgba(31, 36, 48, 0.07);
}
.wc button.x:hover {
  background: #c42b1c;
  color: #fff;
}
.wc svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1;
  shape-rendering: crispEdges;
}
</style>
