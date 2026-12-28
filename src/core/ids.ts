/** Stable in-memory ids: FNV-1a over a path string, plus an occurrence counter. */

export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export class IdFactory {
  private seen = new Map<string, number>();

  /** Deterministic id for (path, content): same file → same ids on re-parse. */
  stable(path: string, content: string): string {
    const base = fnv1a(`${path} ${content}`);
    const n = this.seen.get(base) ?? 0;
    this.seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  }
}

let counter = 0;
/** Fresh id for something created in the app. */
export function freshId(prefix = "n"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}`;
}
