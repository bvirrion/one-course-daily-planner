/**
 * Storage abstraction. A planning file is one string; the store knows how to
 * load it, save it and tell us when it changed underneath us. The desktop
 * implementation talks to Tauri; a future web version would talk to an API.
 */

export interface FileChange {
  path: string;
  /** Content hash on disk after the change ("" when the file is gone). */
  hash: string;
  exists: boolean;
}

export interface PlanningStore {
  readonly path: string;
  /** Short display name (file stem). */
  readonly title: string;
  exists(): Promise<boolean>;
  load(): Promise<string>;
  /** Write and return the content hash. */
  save(text: string): Promise<string>;
  /** Create with `initial` if missing. Returns true when created. */
  createIfMissing(initial: string): Promise<boolean>;
  /** Start watching; the callback fires on external changes. Returns an unsubscribe. */
  watch(cb: (change: FileChange) => void): Promise<() => void>;
}

/** Content hash used for self-write suppression. Must match the Rust side (SHA-256 hex). */
export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Node (tests): use the built-in module.
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(data).digest("hex");
}

export function titleOfPath(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.[^.]+$/, "");
}

export interface StoreFactory {
  open(path: string): PlanningStore;
  defaultPath(): Promise<string>;
}
