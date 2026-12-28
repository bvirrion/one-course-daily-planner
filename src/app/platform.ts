/**
 * Small platform shim: native dialogs, external links and file output on
 * desktop (Tauri); browser fallbacks when running under plain `vite`.
 */
import { isTauri, writeBytes } from "@/storage/tauriStore";

export interface Platform {
  isDesktop: boolean;
  pickOpenPath(): Promise<string | null>;
  pickSavePath(defaultPath: string, extensions: string[]): Promise<string | null>;
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  openExternal(url: string): Promise<void>;
  /** Browser-only: trigger a download. */
  download(name: string, bytes: Uint8Array, mime: string): void;
  /** Window buttons of our own title row (the native title bar is off on desktop). */
  win: WindowControls | null;
  /** Grok (xAI) calls, made by the Rust side with the key from the OS keychain. Desktop only. */
  grok: GrokApi | null;
}

export interface GrokApi {
  /** Save the key in the OS keychain; returns its last 4 characters. */
  setKey(key: string): Promise<string>;
  deleteKey(): Promise<void>;
  /** Last 4 characters of the saved key, or null. */
  keyHint(): Promise<string | null>;
  models(): Promise<string[]>;
  /** Tiny structured request to `model`: its duration in ms and the reasoning tokens it used. */
  ping(model: string, reasoningEffort: string): Promise<{ ms: number; reasoning_tokens: number }>;
  /** One chat completion constrained to `schema`. */
  chat(model: string, system: string, user: string, schema: unknown, reasoningEffort: string): Promise<ChatAnswer>;
}

/** A Grok answer and what it cost (token counts as reported by xAI; 0 when not reported). */
export interface ChatAnswer {
  content: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
}

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const tauriGrok: GrokApi = {
  setKey: (key) => invokeCmd<string>("grok_key_set", { key }),
  deleteKey: () => invokeCmd<void>("grok_key_delete"),
  keyHint: () => invokeCmd<string | null>("grok_key_hint"),
  models: () => invokeCmd<string[]>("grok_models"),
  ping: (model, reasoningEffort) =>
    invokeCmd<{ ms: number; reasoning_tokens: number }>("grok_ping", { model, reasoningEffort: reasoningEffort || null }),
  chat: (model, system, user, schema, reasoningEffort) =>
    invokeCmd<ChatAnswer>("grok_chat", { model, system, user, schema, reasoningEffort: reasoningEffort || null }),
};

export interface WindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  /** Calls `cb` after every resize; returns an unsubscribe. */
  onResized(cb: () => void): Promise<() => void>;
}

const tauriWindow: WindowControls = {
  async minimize() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().minimize();
  },
  async toggleMaximize() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().toggleMaximize();
  },
  async close() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
  },
  async isMaximized() {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().isMaximized();
  },
  async onResized(cb) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().onResized(() => cb());
  },
};

function download(name: string, bytes: Uint8Array, mime: string): void {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const desktop: Platform = {
  isDesktop: true,
  async pickOpenPath() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ multiple: false, directory: false, filters: [{ name: "Planning files", extensions: ["txt", "md"] }] });
    return typeof r === "string" ? r : null;
  },
  async pickSavePath(defaultPath, extensions) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const r = await save({ defaultPath, filters: [{ name: extensions.join("/").toUpperCase(), extensions }] });
    return r ?? null;
  },
  writeBytes,
  async openExternal(url) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },
  download,
  win: tauriWindow,
  grok: tauriGrok,
};

const browser: Platform = {
  isDesktop: false,
  async pickOpenPath() {
    return window.prompt("Path of the planning file to open:", "/memory/other.txt");
  },
  async pickSavePath(defaultPath) {
    return window.prompt("Path of the new file:", defaultPath);
  },
  async writeBytes(path, bytes) {
    download(path.split(/[\\/]/).pop() ?? "export", bytes, "application/octet-stream");
  },
  async openExternal(url) {
    window.open(url, "_blank", "noopener");
  },
  download,
  win: null,
  grok: null,
};

export const platform: Platform = isTauri() ? desktop : browser;
