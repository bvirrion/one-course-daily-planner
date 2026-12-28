import { createApp } from "vue";
import App from "./app/App.vue";
import "./app/styles/theme.css";
import { activeTab, initWorkspace, workspace } from "./app/workspace";
import { restore } from "./app/state";
import { isTauri, tauriStoreFactory } from "./storage/tauriStore";
import { memoryStoreFactory } from "./storage/memoryStore";
import { localStorageSettings, tauriSettingsBackend } from "./storage/settings";

async function boot(): Promise<void> {
  const app = createApp(App);
  app.mount("#app");
  if (isTauri()) {
    await initWorkspace(tauriStoreFactory, await tauriSettingsBackend());
  } else {
    // Plain browser (pnpm dev): everything lives in memory + localStorage.
    await initWorkspace(memoryStoreFactory, localStorageSettings);
  }
}

// Debug hook (used by the Playwright smoke test and handy in devtools).
if (import.meta.env.DEV) (window as unknown as { __planner: unknown }).__planner = { workspace, activeTab, restore };

void boot();
