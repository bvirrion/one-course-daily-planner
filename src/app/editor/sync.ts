/** Helpers to keep a CodeMirror document in line with text held elsewhere (the tab state). */

export const norm = (s: string) => s.replace(/\r\n?/g, "\n");

/** Smallest single change turning `a` into `b` (common prefix / suffix kept). */
export function diff(a: string, b: string): { from: number; to: number; insert: string } {
  const max = Math.min(a.length, b.length);
  let s = 0;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  let e = 0;
  while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}
