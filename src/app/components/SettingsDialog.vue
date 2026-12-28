<script setup lang="ts">
import { computed, ref } from "vue";
import { WEEKDAY_NAMES } from "@/core/model";
import { projectsOf, fmtMinutes } from "@/core/stats";
import { parseRanges, workingDaysOf } from "@/core/hours";
import { activeTab, workspace } from "../workspace";
import { projectStyle, isCustom } from "../colors";
import { ui } from "../ui";
import { platform } from "../platform";

const s = computed(() => workspace.settings);
const projects = computed(() => {
  const set = new Set<string>();
  for (const t of workspace.tabs) for (const p of projectsOf(t.doc)) set.add(p);
  for (const p of Object.keys(s.value.projectColors)) set.add(p);
  return [...set].sort();
});

// ----- Grok -----
const grokApi = platform.grok;
const keyInput = ref("");
const busy = ref(false);
const grokMsg = ref<{ ok: boolean; text: string } | null>(null);
const pingMsg = ref<{ ok: boolean; text: string } | null>(null);
const models = ref<string[]>([]);
/** "Change key" opened: the password field is shown even though a key is saved. */
const changing = ref(false);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

async function run(fn: () => Promise<void>): Promise<void> {
  busy.value = true;
  grokMsg.value = null;
  pingMsg.value = null;
  try {
    await fn();
  } catch (e) {
    grokMsg.value = { ok: false, text: e instanceof Error ? e.message : String(e) };
  } finally {
    busy.value = false;
  }
}
function saveKey(): Promise<void> {
  return run(async () => {
    s.value.grokKeyHint = await grokApi!.setKey(keyInput.value);
    keyInput.value = "";
    changing.value = false;
    models.value = [];
    grokMsg.value = { ok: true, text: "Key saved in the system keychain. Press Test to check it and list the models." };
  });
}
function removeKey(): Promise<void> {
  return run(async () => {
    await grokApi!.deleteKey();
    s.value.grokKeyHint = null;
    s.value.grokEnabled = false;
    models.value = [];
    changing.value = false;
    grokMsg.value = { ok: true, text: "Key removed from the system keychain." };
  });
}
function testKey(): Promise<void> {
  return run(async () => {
    const t0 = performance.now();
    const list = await grokApi!.models();
    models.value = list;
    if (!s.value.grokModel || !list.includes(s.value.grokModel)) s.value.grokModel = list.find((m) => /grok/i.test(m)) ?? list[0] ?? "";
    grokMsg.value = { ok: true, text: `Key ✓ (${secs(performance.now() - t0)}) · ${list.length} model${list.length === 1 ? "" : "s"} available.` };
    if (!s.value.grokModel) return;
    // Second step: does the chosen model answer, in the JSON format, and how fast?
    const model = s.value.grokModel;
    const effort = s.value.grokReasoningEffort;
    const how = effort ? ` with reasoning effort "${effort}"` : "";
    pingMsg.value = { ok: true, text: `Asking ${model}${how}…` };
    try {
      const r = await grokApi!.ping(model, effort);
      const thought = r.reasoning_tokens ? ` · ${r.reasoning_tokens} reasoning tokens` : " · no reasoning";
      pingMsg.value = { ok: true, text: `Model ${model}${how} ✓ answered in ${secs(r.ms)}${thought}.` };
    } catch (e) {
      pingMsg.value = { ok: false, text: `Model ${model}: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}
const modelOptions = computed(() => {
  const list = [...models.value];
  if (s.value.grokModel && !list.includes(s.value.grokModel)) list.unshift(s.value.grokModel);
  return list;
});
const grokReady = computed(() => !!s.value.grokKeyHint && !!s.value.grokModel);

const hourInfo = computed(() =>
  s.value.workingHours.map((text) => {
    const { ranges, error } = parseRanges(text);
    return { error, minutes: ranges.reduce((n, r) => n + r.end - r.start, 0) };
  }),
);
function setHours(i: number, e: Event): void {
  s.value.workingHours[i] = (e.target as HTMLInputElement).value;
  // Rollover works on the days that have hours (keep at least one).
  const wd = workingDaysOf(s.value.workingHours);
  if (wd.length) s.value.workingDays = wd;
}
function copyToWeekdays(i: number): void {
  for (let d = 0; d < 5; d++) s.value.workingHours[d] = s.value.workingHours[i]!;
  const wd = workingDaysOf(s.value.workingHours);
  if (wd.length) s.value.workingDays = wd;
}
function setColor(p: string, e: Event): void {
  s.value.projectColors[p] = (e.target as HTMLInputElement).value;
}
function resetColor(p: string): void {
  delete s.value.projectColors[p];
}
</script>

<template>
  <div class="overlay" @click="ui.settingsOpen = false">
    <div class="dialog" @click.stop>
      <h2>Settings</h2>

      <div class="row">
        <label class="k">Active file</label>
        <code class="path">{{ activeTab?.path ?? "—" }}</code>
      </div>

      <div class="row">
        <label class="k" for="jira">Jira base URL</label>
        <input id="jira" v-model="s.jiraBaseUrl" class="input" placeholder="https://your-org.atlassian.net" />
      </div>
      <p class="muted small">Keys like <code>OPS-42</code> become links to <code>{base}/browse/OPS-42</code>. Leave empty for no links.</p>

      <div class="row top">
        <label class="k">Working hours</label>
        <div class="hours">
          <div v-for="(name, i) in WEEKDAY_NAMES" :key="name" class="hrow">
            <span class="dn">{{ name.slice(0, 3) }}</span>
            <input
              class="input hin"
              :class="{ bad: hourInfo[i]?.error }"
              :value="s.workingHours[i]"
              placeholder="day off"
              spellcheck="false"
              @input="setHours(i, $event)"
            />
            <span v-if="hourInfo[i]?.error" class="herr">{{ hourInfo[i]?.error }}</span>
            <span v-else class="htot">{{ hourInfo[i]?.minutes ? fmtMinutes(hourInfo[i]!.minutes) : "off" }}</span>
            <button v-if="i === 0" class="btn small ghost" title="Use Monday's hours for Monday–Friday" @click="copyToWeekdays(0)">→ Mon–Fri</button>
          </div>
        </div>
      </div>
      <p class="muted small">
        Ranges like <code>9:00-12:30, 13:30-18:00</code>; empty = day off. Suggest my day lays tasks out on these hours. “Roll over”
        goes to the next day with hours (To Do tasks move, In Progress ones stay and are copied); on Friday, Saturday is offered too.
      </p>

      <h3 class="sect">Suggest my day · Grok</h3>
      <template v-if="grokApi">
        <div class="row">
          <label class="k">Use Grok</label>
          <label class="sw" :class="{ off: !grokReady }">
            <input v-model="s.grokEnabled" type="checkbox" :disabled="!grokReady" />
            <span>{{ s.grokEnabled && grokReady ? "On — Suggest my day asks Grok" : grokReady ? "Off — local layout" : "Save a key and pick a model first" }}</span>
          </label>
        </div>
        <div class="row keyrow">
          <label class="k" for="gkey">API key</label>
          <template v-if="s.grokKeyHint && !changing">
            <span class="keyok">Key saved ••••{{ s.grokKeyHint }}</span>
            <button class="btn small" :disabled="busy" @click="testKey">Test</button>
            <button class="btn small" :disabled="busy" title="Replace the saved key with another one" @click="changing = true">Change key</button>
            <button class="btn small danger" :disabled="busy" title="Delete the key from the system keychain" @click="removeKey">Remove key</button>
          </template>
          <template v-else>
            <input
              id="gkey"
              v-model="keyInput"
              class="input"
              type="password"
              :placeholder="changing ? 'new key: xai-…' : 'xai-…'"
              autocomplete="off"
              spellcheck="false"
              @keydown.enter="saveKey"
            />
            <button class="btn small primary" :disabled="busy || !keyInput.trim()" @click="saveKey">Save</button>
            <button v-if="changing" class="btn small" :disabled="busy" @click="(changing = false), (keyInput = '')">Cancel</button>
          </template>
        </div>
        <div class="row">
          <label class="k" for="gmodel">Model</label>
          <select id="gmodel" v-model="s.grokModel" class="input" :disabled="!modelOptions.length">
            <option v-if="!modelOptions.length" value="">Press Test to list the models</option>
            <option v-for="m in modelOptions" :key="m" :value="m">{{ m }}</option>
          </select>
        </div>
        <div class="row">
          <label class="k" for="geffort">Reasoning effort</label>
          <select id="geffort" v-model="s.grokReasoningEffort" class="input">
            <option value="">Model default (not sent)</option>
            <option value="none">None</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </div>
        <p class="muted small">
          Sent as <code>reasoning_effort</code>. Not every model accepts it or every value: press Test — it answers, with the reasoning
          tokens used, or shows the API's error.
        </p>
        <p v-if="grokMsg" class="small gmsg" :class="{ bad: !grokMsg.ok }">{{ grokMsg.text }}</p>
        <p v-if="pingMsg" class="small gmsg" :class="{ bad: !pingMsg.ok }">{{ pingMsg.text }}</p>
        <div class="row top">
          <label class="k" for="gpref">Preferences</label>
          <textarea
            id="gpref"
            v-model="s.grokPreferences"
            class="input pref"
            rows="3"
            placeholder="e.g. deep work in the morning, meetings after 14:00, a 10 min break every 2h"
          ></textarea>
        </div>
        <p class="muted small">
          The key stays in the system keychain (Windows Credential Manager), never in the settings file. Each click on Suggest my day sends
          that day's tasks, your working hours and these preferences to api.x.ai — nothing else — and shows Grok's timetable (nothing is
          written to the file).
        </p>
      </template>
      <p v-else class="muted small">Grok is available in the desktop app only.</p>

      <div class="row top">
        <label class="k">Project colours</label>
        <div class="colors">
          <div v-for="p in projects" :key="p" class="color">
            <span class="chip project" :class="{ custom: isCustom(p, s.projectColors) }" :style="projectStyle(p, s.projectColors)">{{ p }}</span>
            <input type="color" :value="s.projectColors[p] ?? '#888888'" @input="setColor(p, $event)" />
            <button v-if="s.projectColors[p]" class="btn small ghost" @click="resetColor(p)">reset</button>
          </div>
          <p v-if="!projects.length" class="muted small">Projects appear here once you have tasks with a prefix (e.g. <code>OPS-42:</code>).</p>
        </div>
      </div>

      <div class="actions">
        <button class="btn primary" @click="ui.settingsOpen = false">Done</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.k {
  width: 120px;
  flex: none;
  color: var(--muted);
}
.row.top {
  align-items: flex-start;
}
.path {
  font-family: var(--mono);
  font-size: 12px;
  word-break: break-all;
}
.small {
  font-size: 12px;
  margin: -2px 0 8px 130px;
}
.sect {
  margin: 14px 0 8px;
  font-size: 14px;
  color: var(--ink);
}
.sw {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.sw.off {
  color: var(--ink-3);
}
.keyok {
  font: 12.5px var(--mono);
  color: var(--mint-d);
  margin-right: 4px;
}
#gkey {
  width: 260px;
  font-family: var(--mono);
}
#gmodel,
#geffort {
  width: 260px;
}
.pref {
  flex: 1;
  resize: vertical;
  font-size: 12.5px;
}
.keyrow {
  flex-wrap: wrap;
}
.btn.danger {
  color: var(--red-d);
  border-color: rgba(239, 71, 111, 0.55);
}
.btn.danger:hover:not(:disabled) {
  background: rgba(239, 71, 111, 0.08);
  color: var(--red-d);
}
.gmsg {
  user-select: text;
  word-break: break-word;
  color: var(--mint-d);
}
.gmsg.bad {
  color: var(--red-d);
}
.hours {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.hrow {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dn {
  width: 32px;
  font-weight: 700;
  font-size: 12.5px;
}
.hin {
  width: 200px;
  flex: none;
  font-family: var(--mono);
  font-size: 12.5px;
  padding: 3px 8px;
}
.hin.bad {
  border-color: var(--oc-red);
}
.htot {
  font-size: 12px;
  color: var(--ink-3);
  width: 44px;
}
.herr {
  font-size: 11.5px;
  color: var(--red-d);
}
.colors {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.color {
  display: flex;
  align-items: center;
  gap: 8px;
}
input[type="color"] {
  width: 28px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--line-2);
  border-radius: 4px;
  background: none;
}
</style>
