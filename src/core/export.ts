import type { Document, Line } from "./model";
import { STATUS_LABEL, isTask, priorityOf } from "./model";
import { formatDayLabel } from "./dates";
import { weekByProject } from "./stats";

export interface ExportRow {
  file: string;
  week_start: string;
  date: string;
  weekday: string;
  project: string;
  key: string;
  title: string;
  duration_minutes: number | "";
  anchor: string;
  /** 1–5 (5 when none is written). */
  priority: number;
  status: string;
  group_index: number;
  order: number;
}

export const EXPORT_COLUMNS: Array<keyof ExportRow> = [
  "file",
  "week_start",
  "date",
  "weekday",
  "project",
  "key",
  "title",
  "duration_minutes",
  "anchor",
  "priority",
  "status",
  "group_index",
  "order",
];

function rowsOf(items: Line[], base: Pick<ExportRow, "file" | "week_start" | "date" | "weekday">): ExportRow[] {
  const rows: ExportRow[] = [];
  let group = 0;
  let order = 0;
  let sawTaskInGroup = false;
  for (const l of items) {
    if (l.kind === "blank") {
      if (sawTaskInGroup) group++;
      sawTaskInGroup = false;
      continue;
    }
    if (!isTask(l)) continue;
    sawTaskInGroup = true;
    rows.push({
      ...base,
      project: l.project ?? "",
      key: l.key ?? "",
      title: l.title,
      duration_minutes: l.duration ?? "",
      anchor: l.anchor ?? "",
      priority: priorityOf(l),
      status: STATUS_LABEL[l.status],
      group_index: group,
      order: order++,
    });
  }
  return rows;
}

/** One flat row per task: backlog first, then weeks in file order (newest first). */
export function toRows(doc: Document, file = ""): ExportRow[] {
  const rows: ExportRow[] = [];
  if (doc.backlog) rows.push(...rowsOf(doc.backlog.items, { file, week_start: "", date: "", weekday: "Backlog" }));
  for (const w of doc.weeks)
    for (const d of w.days)
      rows.push(...rowsOf(d.items, { file, week_start: w.monday, date: d.date, weekday: formatDayLabel(d.date).slice(0, 3) }));
  return rows;
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with CRLF line endings and a UTF-8 BOM (Excel-friendly). */
export function toCsv(rows: ExportRow[], columns: Array<keyof ExportRow> = EXPORT_COLUMNS): string {
  const lines = [columns.join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export interface SummaryRow {
  file: string;
  week_start: string;
  project: string;
  planned_minutes: number;
  done_minutes: number;
  left_minutes: number;
  tasks: number;
}

export function toSummary(doc: Document, file = ""): SummaryRow[] {
  const out: SummaryRow[] = [];
  for (const w of doc.weeks)
    for (const { project, totals } of weekByProject(w))
      out.push({
        file,
        week_start: w.monday,
        project,
        planned_minutes: totals.planned,
        done_minutes: totals.done,
        left_minutes: totals.left,
        tasks: totals.count,
      });
  return out;
}

/** Build an .xlsx workbook (two sheets) and return its bytes. Loads exceljs lazily. */
export async function toXlsx(rows: ExportRow[], summary: SummaryRow[]): Promise<Uint8Array> {
  const ExcelJS = (await import("exceljs")).default ?? (await import("exceljs"));
  const wb = new ExcelJS.Workbook();
  wb.creator = "Daily Planner";
  const tasks = wb.addWorksheet("tasks");
  tasks.columns = EXPORT_COLUMNS.map((c) => ({ header: c, key: c, width: c === "title" ? 48 : 14 }));
  tasks.addRows(rows);
  tasks.getRow(1).font = { bold: true };
  tasks.views = [{ state: "frozen", ySplit: 1 }];
  const sum = wb.addWorksheet("summary");
  const sumCols: Array<keyof SummaryRow> = ["file", "week_start", "project", "planned_minutes", "done_minutes", "left_minutes", "tasks"];
  sum.columns = sumCols.map((c) => ({ header: c, key: c, width: 16 }));
  sum.addRows(summary);
  sum.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
