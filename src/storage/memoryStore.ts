import type { FileChange, PlanningStore, StoreFactory } from "./store";
import { sha256Hex, titleOfPath } from "./store";

/** In-memory store for tests and for running the UI in a plain browser (pnpm dev). */
export class MemoryPlanningStore implements PlanningStore {
  readonly title: string;
  private listeners = new Set<(c: FileChange) => void>();
  constructor(
    readonly path: string,
    private content: string | null = null,
  ) {
    this.title = titleOfPath(path);
  }
  async exists(): Promise<boolean> {
    return this.content !== null;
  }
  async load(): Promise<string> {
    if (this.content === null) throw new Error(`${this.path}: not found`);
    return this.content;
  }
  async save(text: string): Promise<string> {
    this.content = text;
    return sha256Hex(text);
  }
  async createIfMissing(initial: string): Promise<boolean> {
    if (this.content !== null) return false;
    this.content = initial;
    return true;
  }
  async watch(cb: (change: FileChange) => void): Promise<() => void> {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  /** Simulate an external edit. */
  async externalWrite(text: string): Promise<void> {
    this.content = text;
    const hash = await sha256Hex(text);
    for (const l of this.listeners) l({ path: this.path, hash, exists: true });
  }
}

const files = new Map<string, MemoryPlanningStore>();

export const memoryStoreFactory: StoreFactory = {
  open(path) {
    let s = files.get(path);
    if (!s) files.set(path, (s = new MemoryPlanningStore(path)));
    return s;
  },
  async defaultPath() {
    return "/memory/planning.txt";
  },
};
