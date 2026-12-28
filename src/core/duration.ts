/** Duration and time-anchor parsing/formatting. */

const DUR_RE =
  /^(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?(?:\s*(\d{1,2})\s*(?:min(?:utes?)?|m)?)?|(\d+)\s*(?:min(?:utes?)?|m))$/i;

/** Parse "1h", "1h30", "1h30min", "2h30min", "30min", "45 min", "15m", "1.5h" → minutes. */
export function parseDuration(text: string): number | null {
  const m = DUR_RE.exec(text.trim());
  if (!m) return null;
  if (m[3] !== undefined) return parseInt(m[3], 10);
  const hours = parseFloat((m[1] ?? "0").replace(",", "."));
  const mins = m[2] !== undefined ? parseInt(m[2], 10) : 0;
  return Math.round(hours * 60 + mins);
}

/** Canonical formatting: 120 → "2h", 90 → "1h30", 30 → "30min", 0 → "0min". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}min`;
  if (m === 0) return `${h}h`;
  return `${h}h${m.toString().padStart(2, "0")}`;
}

/**
 * Split a task body into title and duration. The duration is a trailing
 * " - 1h30" (canonical) or, more loosely, a trailing " 1h30" with no dash.
 * A time anchor may also come last ("Daily - 15min @9h30"): it stays in the
 * title ("Daily @9h30") and the duration is found before it.
 */
export function splitDuration(body: string): { title: string; duration: number | null } {
  const tail = /^(.*?)\s+((?:@|at\s+)\d{1,2}(?:[:h]\d{2}|h)?)\s*$/i.exec(body);
  if (tail) {
    const inner = splitTrailingDuration(tail[1]!);
    if (inner.duration !== null) return { title: `${inner.title} ${tail[2]}`, duration: inner.duration };
  }
  return splitTrailingDuration(body);
}

function splitTrailingDuration(body: string): { title: string; duration: number | null } {
  const dash = /^(.*?)\s+-\s+(\S+(?:\s+\S+)?)\s*$/.exec(body);
  if (dash) {
    const d = parseDuration(dash[2]!);
    if (d !== null) return { title: dash[1]!.trimEnd(), duration: d };
  }
  const loose = /^(.*?)\s+(\d+(?:[.,]\d+)?\s*h(?:\d{1,2}(?:min|m)?)?|\d+\s*(?:min|m))\s*$/i.exec(body);
  if (loose) {
    const d = parseDuration(loose[2]!);
    if (d !== null) return { title: loose[1]!.trimEnd(), duration: d };
  }
  return { title: body.trim(), duration: null };
}

const ANCHOR_RE = /(?:^|\s)(?:@|at\s+)(\d{1,2})(?:[:h](\d{2})?)?(?=$|[\s,.;)])/i;

/** Find "@16:00", "@16h", "@16h30", "at 16:00" in a title → "16:00" (null if none). */
export function parseAnchor(title: string): string | null {
  const m = ANCHOR_RE.exec(title);
  if (!m) return null;
  const h = parseInt(m[1]!, 10);
  if (h > 23) return null;
  const mm = m[2] !== undefined ? parseInt(m[2], 10) : 0;
  if (mm > 59) return null;
  return `${h.toString().padStart(2, "0")}:${mm.toString().padStart(2, "0")}`;
}

/** "16:00" → "16:00", "16:30" → "16:30" (display form kept simple). */
export function formatAnchor(anchor: string): string {
  return anchor;
}
