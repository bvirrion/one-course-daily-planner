import { describe, expect, it } from "vitest";
import { parseDocument, splitStatus } from "../parse";
import { serializeDocument } from "../serialize";
import { cycleStatus, findDay, lineText, rolloverDay, setStatus } from "../ops";
import { dayTotals } from "../stats";
import { parseRanges } from "../hours";
import { suggestDay } from "../suggest";
import { isTask, type Task } from "../model";

const FILE = [
  "Week 14/09/26",
  "",
  "Monday",
  "",
  "- DOC-8: Do a tool - 1h  // In Progress Today Done",
  "- OPS-1: Report - 30min  // Done",
  "",
  "Tuesday",
  "",
  "Wednesday",
  "",
].join("\n");

const tasksOf = (doc: ReturnType<typeof parseDocument>, date: string) => findDay(doc, date)!.items.filter(isTask) as Task[];

describe("In Progress Today Done", () => {
  it("parses the full name and the short forms", () => {
    for (const s of ["In Progress Today Done", "in progress today done", "IP today done", "iptd", "Today done", "done today", "in-progress-today-done"])
      expect(splitStatus(`Task - 1h  // ${s}`).status, s).toBe("todaydone");
    expect(splitStatus("Task  // In Progress").status).toBe("inprogress");
    expect(splitStatus("Task  // Done").status).toBe("done");
  });

  it("round-trips a typed short form and writes the full name when rewritten", () => {
    const text = FILE.replace("// In Progress Today Done", "// iptd");
    const doc = parseDocument(text);
    expect(serializeDocument(doc)).toBe(text);
    const t = tasksOf(doc, "2026-09-14")[0]!;
    expect(lineText(t)).toBe("DOC-8: Do a tool - 1h  // In Progress Today Done");
  });

  it("counts as done in the day totals", () => {
    const tot = dayTotals(findDay(parseDocument(FILE), "2026-09-14")!);
    expect([tot.done, tot.doneCount, tot.openCount]).toEqual([90, 2, 0]);
  });

  it("rolls over like In Progress, once, and is closed by a later Done", () => {
    const doc = parseDocument(FILE);
    expect(rolloverDay(doc, "2026-09-14", [0, 1, 2, 3, 4])).toBe(1);
    expect(tasksOf(doc, "2026-09-14")[0]!.status).toBe("todaydone");
    const copy = tasksOf(doc, "2026-09-15")[0]!;
    expect([copy.status, copy.duration, copy.key]).toEqual(["todo", null, "DOC-8"]);
    expect(rolloverDay(doc, "2026-09-14", [0, 1, 2, 3, 4])).toBe(0);
    setStatus(doc, copy.id, "done");
    expect(tasksOf(doc, "2026-09-14")[0]!.status).toBe("done");
  });

  it("is laid out before now by Suggest my day", () => {
    const items = parseDocument(FILE.replace("- OPS-1: Report - 30min  // Done", "- OPS-1: Report - 30min")).weeks[0]!.days[0]!.items;
    const s = suggestDay(items, parseRanges("9:00-18:00").ranges, { now: 14 * 60 });
    const td = s.blocks.find((b) => b.label.startsWith("DOC-8"))!;
    const open = s.blocks.find((b) => b.label.startsWith("OPS-1"))!;
    expect([td.start, open.start]).toEqual([540, 840]);
  });

  it("sits between In Progress and Done in the Space cycle", () => {
    const doc = parseDocument("Week 14/09/26\n\nMonday\n\n- A\n");
    const id = () => tasksOf(doc, "2026-09-14")[0]!.id;
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      cycleStatus(doc, id());
      seen.push(tasksOf(doc, "2026-09-14")[0]!.status);
    }
    expect(seen).toEqual(["inprogress", "todaydone", "done", "todo"]);
  });
});
