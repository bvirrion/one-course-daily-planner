/** Date helpers. All dates are ISO "YYYY-MM-DD" strings; no timezone games. */

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = (d.getMonth() + 1).toString().padStart(2, "0");
  const day = d.getDate().toString().padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map((s) => parseInt(s, 10));
  return new Date(y!, m! - 1, d!);
}

export function addDays(iso: string, n: number): string {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(iso: string): number {
  return (fromISO(iso).getDay() + 6) % 7;
}

export function mondayOf(iso: string): string {
  return addDays(iso, -weekdayOf(iso));
}

export function todayISO(now: Date = new Date()): string {
  return toISO(now);
}

const WEEK_HEADER_RE = /^\s*week\s+(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s*$/i;

/** Parse "Week 14/09/26" (or "Week 14/09/2026") → ISO date of that day, else null. */
export function parseWeekHeader(line: string): string | null {
  const m = WEEK_HEADER_RE.exec(line);
  if (!m) return null;
  const d = parseInt(m[1]!, 10);
  const mo = parseInt(m[2]!, 10);
  let y = parseInt(m[3]!, 10);
  if (m[3]!.length === 2) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, mo - 1, d);
  if (date.getMonth() !== mo - 1) return null;
  return toISO(date);
}

/** "2026-09-14" → "Week 14/09/26". */
export function formatWeekHeader(mondayISO: string): string {
  const [y, m, d] = mondayISO.split("-");
  return `Week ${d}/${m}/${y!.slice(2)}`;
}

const DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** "Monday" → 0 … "Sunday" → 6, else null. Tolerates trailing " 14/09/26". */
export function parseDayHeader(line: string): number | null {
  const m = /^\s*([A-Za-z]+)(?:\s+\d{1,2}\/\d{1,2}\/\d{2,4})?\s*$/.exec(line);
  if (!m) return null;
  const i = DAY_NAMES.indexOf(m[1]!.toLowerCase());
  return i === -1 ? null : i;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "2026-09-14" → "Mon 14 Sep". */
export function formatDayLabel(iso: string): string {
  const d = fromISO(iso);
  return `${DAYS_SHORT[weekdayOf(iso)]} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

/** "2026-09-14" → "14 Sep 2026". */
export function formatLongDate(iso: string): string {
  const d = fromISO(iso);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/** Working-day set as weekday indexes; default Mon–Fri. */
export const DEFAULT_WORKING_DAYS = [0, 1, 2, 3, 4];

/** Next working day strictly after `iso`. */
export function nextWorkingDay(iso: string, workingDays: number[] = DEFAULT_WORKING_DAYS): string {
  const set = workingDays.length ? workingDays : DEFAULT_WORKING_DAYS;
  let d = addDays(iso, 1);
  for (let i = 0; i < 8; i++) {
    if (set.includes(weekdayOf(d))) return d;
    d = addDays(d, 1);
  }
  return d;
}
