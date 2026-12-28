/**
 * Project colours: the first five projects seen get the book's semantic
 * statement colours (definition blue, method green, proposition orange,
 * theorem red, exercise gray); later ones get a stable hashed hue at the same
 * muted saturation. Settings overrides win.
 */
const BOOK_PALETTE = ["#005493", "#146e3c", "#be5a14", "#96141e", "#505050"];

const assigned = new Map<string, string>();

function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return (h * 137.508) % 360;
}

/** Colour for a project, remembered for the session so chips stay stable. */
export function projectColor(project: string, overrides: Record<string, string>): string {
  const custom = overrides[project];
  if (custom) return custom;
  let c = assigned.get(project);
  if (!c) {
    c = assigned.size < BOOK_PALETTE.length ? BOOK_PALETTE[assigned.size]! : `hsl(${hueOf(project).toFixed(0)} 45% 34%)`;
    assigned.set(project, c);
  }
  return c;
}

/** Pre-assign colours in first-seen order so the palette is deterministic for a document. */
export function seedProjectColors(projects: string[]): void {
  for (const p of projects) if (!assigned.has(p)) projectColor(p, {});
}

export function projectStyle(project: string, overrides: Record<string, string>): Record<string, string> {
  return { "--c": projectColor(project, overrides) };
}

export function isCustom(project: string, overrides: Record<string, string>): boolean {
  return Boolean(overrides[project]);
}
