import { describe, expect, it } from "vitest";
import { FIXTURE } from "./fixture";
import { parseBody, parseDocument } from "../parse";
import { serializeDocument } from "../serialize";
import { findDay, rolloverDay, setDuration, setLine, setPriority, setPriorityMany } from "../ops";
import { parseRanges } from "../hours";
import { suggestDay } from "../suggest";
import { buildPlanRequest, parsePlanReply } from "../llmPlan";
import { parseScheduleLine, eventBody } from "../schedule";
import { toRows } from "../export";
import { isTask, priorityOf, type Line, type Task } from "../model";

const doc1 = (lines: string) => parseDocument(`Week 14/09/26\n\nMonday\n\n${lines}\n\nTuesday\n`);
const tasksOf = (doc: ReturnType<typeof parseDocument>, date: string) => findDay(doc, date)!.items.filter(isTask) as Task[];
const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
const items = (lines: string): Line[] => doc1(lines).weeks[0]!.days[0]!.items;
const labels = (blocks: Array<{ label: string }>) => [...new Set(blocks.map((b) => b.label.split(" ")[0]))];

describe("priority: parsing", () => {
  it("reads ' - P1' after the title, before or after the duration", () => {
    expect(parseBody("OPS-42: Renew certificates - P1 - 30min")).toMatchObject({ key: "OPS-42", title: "Renew certificates", priority: 1, duration: 30 });
    expect(parseBody("WEB: Review notes - 1h - p2")).toMatchObject({ project: "WEB", title: "Review notes", priority: 2, duration: 60 });
    expect(parseBody("Plan the week - P3")).toMatchObject({ title: "Plan the week", priority: 3, duration: null });
  });

  it("works with a time anchor", () => {
    expect(parseBody("Daily - P1 - 15min @9h30")).toMatchObject({ title: "Daily @9h30", priority: 1, duration: 15, anchor: "09:30" });
    expect(parseBody("APP: Daily @9:15 - P3 - 15min")).toMatchObject({ title: "Daily @9:15", priority: 3, duration: 15, anchor: "09:15" });
  });

  it("only counts a standalone P1…P5 dash segment", () => {
    expect(parseBody("Fix P1 bug - 1h")).toMatchObject({ title: "Fix P1 bug", priority: null, duration: 60 });
    expect(parseBody("Plan - P6")).toMatchObject({ title: "Plan - P6", priority: null });
    expect(parseBody("Plan - P12 - 1h")).toMatchObject({ priority: null });
    expect(parseBody("No priority - 1h")).toMatchObject({ priority: null });
    expect(priorityOf({ priority: null })).toBe(5);
  });

  it("keeps lines with a priority byte-for-byte", () => {
    const text = `${FIXTURE}\nWeek 21/09/26\n\nMonday\n\n- OPS-42: Renew certificates - p1 -  30min  // done\n- Review - 1h - P2\n`;
    expect(serializeDocument(parseDocument(text))).toBe(text);
  });
});

describe("priority: ops", () => {
  it("setPriority writes the canonical form and removes it with null", () => {
    const doc = doc1("- OPS-28: Dark mode - 2h  // In Progress");
    const t = tasksOf(doc, "2026-09-14")[0]!;
    expect(setPriority(doc, t.id, 2)).toBe(true);
    expect(serializeDocument(doc)).toContain("- OPS-28: Dark mode - P2 - 2h  // In Progress\n");
    expect(setPriority(doc, t.id, 2)).toBe(false);
    setDuration(doc, t.id, 90);
    expect(serializeDocument(doc)).toContain("- OPS-28: Dark mode - P2 - 1h30  // In Progress\n");
    setPriority(doc, t.id, null);
    expect(serializeDocument(doc)).toContain("- OPS-28: Dark mode - 1h30  // In Progress\n");
  });

  it("setPriorityMany and typed lines", () => {
    const doc = doc1("- A - 1h\n- B");
    const [a, b] = tasksOf(doc, "2026-09-14");
    expect(setPriorityMany(doc, [a!.id, b!.id], 4)).toBe(2);
    expect(serializeDocument(doc)).toContain("- A - P4 - 1h\n- B - P4\n");
    setLine(doc, a!.id, "A - 1h - P1  // done");
    expect(tasksOf(doc, "2026-09-14")[0]).toMatchObject({ priority: 1, duration: 60, status: "done" });
  });

  it("the rollover copy keeps the priority", () => {
    const doc = doc1("- WEB-8: Dark mode - P1 - 2h  // In Progress\n- Todo - P2 - 1h");
    rolloverDay(doc, "2026-09-14", [0, 1, 2, 3, 4], "2026-09-15");
    const tue = tasksOf(doc, "2026-09-15");
    expect(tue.map((t) => [t.title, t.priority, t.duration])).toEqual(
      expect.arrayContaining([
        ["Dark mode", 1, null],
        ["Todo", 2, 60],
      ]),
    );
  });

  it("schedule events carry it into the day", () => {
    const e = parseScheduleLine("APP: Daily - P2 - 15min @9:15 - Weekdays");
    expect(e).toMatchObject({ ok: true, title: "Daily", priority: 2, duration: 15 });
    if (e && e.ok) expect(eventBody({ ...e, line: 0 })).toBe("APP: Daily @9:15 - P2 - 15min");
  });

  it("exports the effective priority", () => {
    const rows = toRows(doc1("- A - P2 - 1h\n- B"));
    expect(rows.map((r) => r.priority)).toEqual([2, 5]);
  });
});

describe("priority: suggest my day", () => {
  it("lays open tasks out by priority, file order within a priority", () => {
    const s = suggestDay(items("- A - 1h\n- B - P1 - 1h\n- C - P3 - 1h\n- D - P1 - 1h"), hours, { now: null });
    expect(labels(s.blocks)).toEqual(["B", "D", "C", "A"]);
  });

  it("leaves done tasks in file order and sends the lowest priority to Remaining", () => {
    const s = suggestDay(items("- Late - 2h\n- Done1 - 1h  // Done\n- Urgent - P1 - 2h\n- Done2 - 30min  // Done"), hours, { now: 16 * 60 });
    expect(labels(s.blocks)).toEqual(["Done1", "Done2", "Urgent"]);
    expect(s.overflow.map((o) => o.minutes)).toEqual([120]);
  });

  it("keeps Grok's order; the tasks it did not list follow by priority", () => {
    const day = items("- A - 1h\n- B - P1 - 1h\n- C - P2 - 1h\n- D - P4 - 1h");
    const id = (p: string) => day.filter(isTask).find((t) => t.body.startsWith(p))!.id;
    const s = suggestDay(day, hours, { now: null, order: [id("A"), id("C")] });
    expect(labels(s.blocks)).toEqual(["A", "C", "B", "D"]);
  });

  it("sends the priorities to Grok", () => {
    const day = items("- OPS-1: Report - P1 - 2h\n- Emails");
    const r = buildPlanRequest(day, "2026-09-14", null, hours, "");
    const u = JSON.parse(r.user);
    expect(u.tasks.map((t: { priority: string }) => t.priority)).toEqual(["P1", "P5"]);
    expect(r.system).toMatch(/P1/);
    // Grok's order still wins over the priorities.
    const p = parsePlanReply(JSON.stringify({ order: ["T2", "T1"], unscheduled: [], summary: "" }), r.refs, day, hours, null);
    expect(labels(p.suggestion.blocks)).toEqual(["Emails", "OPS-1:"]);
  });
});
