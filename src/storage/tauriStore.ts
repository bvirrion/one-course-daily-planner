import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FileChange, PlanningStore, StoreFactory } from "./store";
import { titleOfPath } from "./store";

class TauriPlanningStore implements PlanningStore {
  readonly title: string;
  constructor(readonly path: string) {
    this.title = titleOfPath(path);
  }
  exists(): Promise<boolean> {
    return invoke<boolean>("file_exists", { path: this.path });
  }
  load(): Promise<string> {
    return invoke<string>("read_file", { path: this.path });
  }
  save(text: string): Promise<string> {
    return invoke<string>("write_file_atomic", { path: this.path, content: text });
  }
  createIfMissing(initial: string): Promise<boolean> {
    return invoke<boolean>("create_if_missing", { path: this.path, content: initial });
  }
  async watch(cb: (change: FileChange) => void): Promise<() => void> {
    const unlisten = await listen<FileChange>("file-changed", (e) => {
      if (e.payload.path === this.path) cb(e.payload);
    });
    await invoke("start_watch", { path: this.path });
    return () => {
      unlisten();
      void invoke("stop_watch", { path: this.path });
    };
  }
}

export const tauriStoreFactory: StoreFactory = {
  open: (path) => new TauriPlanningStore(path),
  defaultPath: () => invoke<string>("default_file_path"),
};

/** Write arbitrary bytes (exports). */
export function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  return invoke("write_bytes", { path, bytes: Array.from(bytes) });
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
