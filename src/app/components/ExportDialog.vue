<script setup lang="ts">
import { computed, ref } from "vue";
import { toCsv, toRows, toSummary, toXlsx, type ExportRow, type SummaryRow } from "@/core/export";
import { todayISO } from "@/core/dates";
import { activeTab, workspace } from "../workspace";
import { platform } from "../platform";
import { ui } from "../ui";

const scope = ref<"active" | "all">("active");
const format = ref<"csv" | "xlsx">("csv");
const busy = ref(false);
const error = ref<string | null>(null);
const done = ref<string | null>(null);

const tabs = computed(() => (scope.value === "active" ? (activeTab.value ? [activeTab.value] : []) : workspace.tabs.filter((t) => t.loaded && !t.missing)));
const rowCount = computed(() => tabs.value.reduce((n, t) => n + toRows(t.doc).length, 0));

function defaultName(): string {
  const stem = scope.value === "active" && activeTab.value ? activeTab.value.title : "planning-all";
  return `${stem}-${todayISO()}.${format.value}`;
}

function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i === -1 ? "" : path.slice(0, i + 1);
}

async function run(): Promise<void> {
  busy.value = true;
  error.value = null;
  done.value = null;
  try {
    const rows: ExportRow[] = [];
    const summary: SummaryRow[] = [];
    for (const t of tabs.value) {
      rows.push(...toRows(t.doc, t.title));
      summary.push(...toSummary(t.doc, t.title));
    }
    const bytes = format.value === "csv" ? new TextEncoder().encode(toCsv(rows)) : await toXlsx(rows, summary);
    const name = defaultName();
    if (platform.isDesktop) {
      const suggested = dirOf(activeTab.value?.path ?? "") + name;
      const path = await platform.pickSavePath(suggested, [format.value]);
      if (!path) return;
      await platform.writeBytes(path, bytes);
      done.value = `Saved ${path}`;
    } else {
      platform.download(name, bytes, format.value === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      done.value = `Downloaded ${name}`;
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="overlay" @click="ui.exportOpen = false">
    <div class="dialog" @click.stop>
      <h2>Export</h2>
      <div class="row">
        <label>Scope</label>
        <label><input v-model="scope" type="radio" value="active" /> Active file ({{ activeTab?.title ?? "none" }})</label>
        <label><input v-model="scope" type="radio" value="all" /> All open files ({{ workspace.tabs.length }})</label>
      </div>
      <div class="row">
        <label>Format</label>
        <label><input v-model="format" type="radio" value="csv" /> CSV</label>
        <label><input v-model="format" type="radio" value="xlsx" /> Excel (.xlsx, tasks + summary sheets)</label>
      </div>
      <p class="muted">
        One row per task: file, week_start, date, weekday, project, key, title, duration_minutes, anchor, status, group_index, order.
        <b>{{ rowCount }}</b> rows.
      </p>
      <p v-if="error" class="err">{{ error }}</p>
      <p v-if="done" class="ok">{{ done }}</p>
      <div class="actions">
        <button class="btn" @click="ui.exportOpen = false">Close</button>
        <button class="btn primary" :disabled="busy || !tabs.length" @click="run">{{ busy ? "Exporting…" : "Export" }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.row {
  flex-wrap: wrap;
}
.row > label:first-child {
  width: 60px;
  color: var(--muted);
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--sage);
}
</style>
