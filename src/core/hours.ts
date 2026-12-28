/** Working hours: a day's ranges written as text, e.g. "9:00-12:30, 13:30-18:00". */

export interface Range {
  /** Minutes since midnight. */
  start: number;
  end: number;
}

/** Default: Monday–Friday 9:00-12:30 and 13:30-18:00, weekend off. */
export const DEFAULT_HOURS = "9:00-12:30, 13:30-18:00";
export const DEFAULT_WORKING_HOURS: string[] = [DEFAULT_HOURS, DEFAULT_HOURS, DEFAULT_HOURS, DEFAULT_HOURS, DEFAULT_HOURS, "", ""];

const TIME_RE = /^(\d{1,2})(?:[:h.](\d{2})?)?$/i;

/** "9", "9:00", "9h", "9h30", "18.30" → minutes since midnight (24:00 allowed as an end). */
export function parseTime(text: string): number | null {
  const m = TIME_RE.exec(text.trim());
  if (!m) return null;
  const h = parseInt(m[1]!, 10);
  const mm = m[2] !== undefined ? parseInt(m[2], 10) : 0;
  if (h > 24 || mm > 59 || (h === 24 && mm > 0)) return null;
  return h * 60 + mm;
}

/** 570 → "9:30". */
export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}:${m.toString().padStart(2, "0")}`;
}

/**
 * Parse a day's working hours. Ranges are separated by "," or ";", each
 * "start-end" (also "–" or "to"). The result is sorted and overlapping ranges
 * are merged. An empty text is a day off (no ranges, no error).
 */
export function parseRanges(text: string): { ranges: Range[]; error: string | null } {
  const parts = text
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const ranges: Range[] = [];
  for (const p of parts) {
    const m = /^(.+?)\s*(?:-|–|—|\bto\b)\s*(.+)$/i.exec(p);
    const start = m ? parseTime(m[1]!) : null;
    const end = m ? parseTime(m[2]!) : null;
    if (start === null || end === null) return { ranges: [], error: `"${p}" is not a range like 9:00-12:30` };
    if (end <= start) return { ranges: [], error: `"${p}" ends before it starts` };
    ranges.push({ start, end });
  }
  ranges.sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return { ranges: merged, error: null };
}

/** Ranges → canonical text ("9:00-12:30, 13:30-18:00"). */
export function formatRanges(ranges: Range[]): string {
  return ranges.map((r) => `${formatTime(r.start)}-${formatTime(r.end)}`).join(", ");
}

/** Ranges of a weekday (0 = Monday); invalid text counts as a day off. */
export function rangesOf(workingHours: string[], weekday: number): Range[] {
  return parseRanges(workingHours[weekday] ?? "").ranges;
}

/** Weekdays that have at least one working range (used by rollover). */
export function workingDaysOf(workingHours: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 7; i++) if (rangesOf(workingHours, i).length) out.push(i);
  return out;
}
