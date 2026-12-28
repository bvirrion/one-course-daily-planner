import { describe, expect, it } from "vitest";
import { parseDocument } from "../parse";
import { parseRanges } from "../hours";
import { isTask, type Line } from "../model";
import { buildPlanRequest, daySignature, parsePlanReply } from "../llmPlan";

const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
const items = (lines: string) => parseDocument(`Week 14/09/26\n\nMonday\n\n${lines}\n`).weeks[0]!.days[0]!.items;
const DAY = "- OPS-1: Write report - 2h\n- APP: Daily @9:15 - 15min\n- Emails  // Done\n- Old thing - 1h  // Cancelled";
const reply = (order: string[], unscheduled: Array<{ ref: string; reason: string }> = [], summary = "") => JSON.stringify({ order, unscheduled, summary });
/** [start, end] in hours of the blocks of the task whose body starts with `prefix`. */
const at = (blocks: Array<{ label: string; start: number; end: number }>, prefix: string) =>
  blocks.filter((b) => b.label.startsWith(prefix)).map((b) => [b.start / 60, b.end / 60]);
const idOf = (day: Line[], prefix: string) => day.filter(isTask).find((t) => t.body.startsWith(prefix))!.id;

describe("LLM plan request", () => {
  it("names the tasks and states the constraints", () => {
    const r = buildPlanRequest(items(DAY), "2026-09-14", 10 * 60 + 5, hours, " deep work early ");
    expect(r.refs.map((x) => x.ref)).toEqual(["T1", "T2", "T3"]);
    const u = JSON.parse(r.user);
    expect(u).toMatchObject({
      date: "2026-09-14",
      weekday: "Monday",
      now: "10:05",
      working_hours: ["09:00-12:00", "13:00-18:00"],
      end_of_working_day: "18:00",
      // 10:05-12:00 and 13:00-18:00 (the daily is before now).
      available_minutes: 115 + 300,
      preferences: "deep work early",
    });
    expect(u.tasks[0]).toMatchObject({ ref: "T1", key: "OPS-1", title: "Write report", duration_min: 120, status: "To Do", fixed_at: null });
    expect(u.tasks[1]).toMatchObject({ ref: "T2", fixed_at: "09:15" });
    expect(u.tasks[2]).toMatchObject({ status: "Done", duration_min: 30, duration_guessed: true });
    expect(r.system).toMatch(/ORDER/);
  });
});

describe("LLM plan reply", () => {
  const day = items(DAY);
  const req = buildPlanRequest(day, "2026-09-14", null, hours, "");

  it("lays Grok's order out with exact durations, around the fixed tasks", () => {
    const p = parsePlanReply(reply(["T3", "T1"], [], "Report after the daily."), req.refs, day, hours, null);
    expect(p.summary).toBe("Report after the daily.");
    // The daily (9:15-9:30) splits the 30-min emails; the report follows them.
    expect(at(p.suggestion.blocks, "Emails")).toEqual([
      [9, 9.25],
      [9.5, 9.75],
    ]);
    expect(at(p.suggestion.blocks, "OPS-1")).toEqual([[9.75, 11.75]]);
    expect(at(p.suggestion.blocks, "APP")).toEqual([[9.25, 9.5]]);
    expect(p.suggestion.overflow).toEqual([]);
    expect(p.warnings).toEqual([]);
  });

  it("starts open tasks at now, and sends what does not fit to Remaining", () => {
    const p = parsePlanReply(reply(["T1"]), req.refs, day, hours, 17 * 60);
    expect(at(p.suggestion.blocks, "OPS-1")).toEqual([[17, 18]]);
    expect(p.suggestion.overflow).toEqual([{ taskId: idOf(day, "OPS-1"), minutes: 60 }]);
    expect(p.suggestion.blocks.some((b) => b.overtime)).toBe(false);
  });

  it("keeps the reasons of left-out tasks and puts them in Remaining; unknown refs are reported", () => {
    const fenced = "```json\n" + reply(["T9", "T3", "T3"], [{ ref: "T1", reason: "too long today" }]) + "\n```";
    const p = parsePlanReply(fenced, req.refs, day, hours, null);
    expect(p.warnings).toEqual(["unknown task T9 ignored", "T3 listed twice"]);
    expect(p.suggestion.blocks.some((b) => b.label.startsWith("OPS-1"))).toBe(false);
    expect(p.suggestion.overflow).toEqual([{ taskId: idOf(day, "OPS-1"), minutes: 120 }]);
    expect([...p.reasons.values()]).toEqual(["too long today"]);
  });

  it("still reads a reply with timed blocks, as an order", () => {
    const old = JSON.stringify({
      plan: [
        { ref: "T1", start: "10:00", end: "11:00" },
        { ref: "T3", start: "09:00", end: "09:15" },
        { ref: "T1", start: "21:00", end: "22:30" },
      ],
      unscheduled: [],
      summary: "",
    });
    const p = parsePlanReply(old, req.refs, day, hours, null);
    expect(at(p.suggestion.blocks, "Emails")).toEqual([
      [9, 9.25],
      [9.5, 9.75],
    ]);
    expect(at(p.suggestion.blocks, "OPS-1")).toEqual([[9.75, 11.75]]);
  });

  it("finds an edited task again by its body, and rejects non-JSON or a reply without order", () => {
    const edited = items(DAY.replace("- Emails  // Done", "- Emails"));
    const p = parsePlanReply(reply(["T3", "T1"]), req.refs, edited, hours, null);
    expect(at(p.suggestion.blocks, "Emails")).toEqual([
      [9, 9.25],
      [9.5, 9.75],
    ]);
    expect(daySignature(edited)).not.toBe(daySignature(day));
    expect(() => parsePlanReply("sorry, I cannot", req.refs, day, hours, null)).toThrow(/not valid JSON/);
    expect(() => parsePlanReply('{"summary": "hi"}', req.refs, day, hours, null)).toThrow(/no "order"/);
  });

  it("gives a consistent day whatever the order (Tuesday at 14:21)", () => {
    const tue = items(
      [
        "- APP: Daily @9:30 - 30min  // Done",
        "- APP-36: Make importer work for prod - 1h  // Done",
        "- APP: Send email to Carol - 30min  // Done",
        "- DOC-43: Improve release checklist - 1h",
        "- DOC-45: Correct broken links - 1h  // Done",
        "- DOC-55: Split long pages - 1h",
        "- DOC-53: Do translations of chapters 3 and 4 - 1h",
        "- LAB-11: Implement two columns layout - 1h",
        "- ADM: Have call with Dave - 45min  // Done",
      ].join("\n"),
    );
    const now = 14 * 60 + 21;
    const r = buildPlanRequest(tue, "2026-10-06", now, hours, "");
    const start = 14 * 60 + 25; // now rounded up to 5 min
    expect(JSON.parse(r.user).available_minutes).toBe(18 * 60 - start);
    // Grok's order, the daily listed by mistake.
    const p = parsePlanReply(reply(["T1", "T2", "T3", "T5", "T9", "T4", "T6", "T7", "T8"]), r.refs, tue, hours, now);
    const blocks = p.suggestion.blocks;
    // Each open task once, from 14:25 on, back to back; the last one is cut at 18:00.
    expect(blocks.filter((b) => b.status === "todo").map((b) => [b.label.slice(0, 6), b.start, b.end])).toEqual([
      ["DOC-43", start, start + 60],
      ["DOC-55", start + 60, start + 120],
      ["DOC-53", start + 120, start + 180],
      ["LAB-11", start + 180, 18 * 60],
    ]);
    expect(p.suggestion.overflow).toEqual([{ taskId: idOf(tue, "LAB-11"), minutes: 25 }]);
    // Nothing overlaps the daily, and every task gets exactly its duration.
    const daily = blocks.find((b) => b.fixed)!;
    expect(blocks.filter((b) => !b.fixed && b.start < daily.end && b.end > daily.start)).toEqual([]);
    const placed = new Map<string, number>();
    for (const b of blocks) placed.set(b.taskId, (placed.get(b.taskId) ?? 0) + b.end - b.start);
    expect(placed.get(idOf(tue, "APP-36"))).toBe(60);
    expect(placed.get(idOf(tue, "ADM"))).toBe(45);
    expect(blocks.some((b) => b.overtime)).toBe(false);
  });

  it("never makes a piece under 15 min, and accounts for every minute (Tuesday at 15:03, evening hours)", () => {
    const tue = items(
      [
        "- APP: Daily @9:30 - 30min  // Done",
        "- APP-36: Make importer work for prod - 1h  // Done",
        "- APP: Send email to Carol - 30min  // Done",
        "- DOC-43: Improve release checklist - 1h",
        "- DOC-45: Correct broken links - 1h  // Done",
        "- DOC-55: Split long pages - 1h",
        "- DOC-53: Do translations of chapters 3 and 4 - 1h",
        "- LAB-11: Implement two columns layout - 1h",
        "- ADM: Have call with Dave - 45min  // Done",
      ].join("\n"),
    );
    const evening = parseRanges("9:00-12:00, 13:00-18:00, 21:00-22:00").ranges;
    const r = buildPlanRequest(tue, "2026-10-06", 15 * 60 + 3, evening, "");
    const p = parsePlanReply(reply(["T2", "T3", "T5", "T9", "T4", "T6", "T7", "T8"]), r.refs, tue, evening, 15 * 60 + 3);
    const open = (label: string) => p.suggestion.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start, b.end]);
    expect(open("DOC-43")).toEqual([[905, 965]]);
    expect(open("DOC-55")).toEqual([[965, 1025]]);
    // 55 min left before 18:00: 45 + 15 at 21:00, never 57 + 3.
    expect(open("DOC-53")).toEqual([
      [1025, 1070],
      [1260, 1275],
    ]);
    expect(open("LAB-11")).toEqual([[1275, 1320]]);
    expect(p.suggestion.overflow).toEqual([{ taskId: idOf(tue, "LAB-11"), minutes: 15 }]);
    for (const b of p.suggestion.blocks) expect(b.end - b.start).toBeGreaterThanOrEqual(15);
    // Placed + remaining = duration, for every task.
    const left = new Map(p.suggestion.overflow.map((o) => [o.taskId, o.minutes]));
    for (const t of tue.filter(isTask)) {
      const placed = p.suggestion.blocks.filter((b) => b.taskId === t.id).reduce((n, b) => n + b.end - b.start, 0);
      expect(placed + (left.get(t.id) ?? 0)).toBe(t.duration);
    }
  });
});
