import { describe, expect, it } from "vitest";
import { parseDocument } from "../parse";
import { isTask } from "../model";
import { serializeDocument } from "../serialize";
import { findDay } from "../ops";
import { formatRanges, parseRanges, workingDaysOf, DEFAULT_WORKING_HOURS } from "../hours";
import {
  applySchedules,
  eventBody,
  eventsFor,
  parseDaySpec,
  parseScheduleLine,
  parseSchedules,
  schedulePathOf,
} from "../schedule";
import { freeMinutes, layoutEnd, suggestDay } from "../suggest";

describe("working hours", () => {
  it("parses, sorts and merges ranges", () => {
    expect(parseRanges("13:30-18:00, 9:00-12:30")).toEqual({
      ranges: [
        { start: 540, end: 750 },
        { start: 810, end: 1080 },
      ],
      error: null,
    });
    expect(parseRanges("9h-12h; 11h30 to 14").ranges).toEqual([{ start: 540, end: 840 }]);
    expect(parseRanges("")).toEqual({ ranges: [], error: null });
    expect(parseRanges("9-8").error).toMatch(/ends before/);
    expect(parseRanges("morning").error).toMatch(/not a range/);
    expect(formatRanges(parseRanges("9-12:30,13:30-18").ranges)).toBe("9:00-12:30, 13:30-18:00");
  });

  it("derives the working days", () => {
    expect(workingDaysOf(DEFAULT_WORKING_HOURS)).toEqual([0, 1, 2, 3, 4]);
    expect(workingDaysOf(["", "9-17", "", "", "", "10-12", "bad"])).toEqual([1, 5]);
  });
});

describe("schedules", () => {
  it("parses the example line", () => {
    const p = parseScheduleLine("APP: Daily - 15min @9:15 - Monday / Tuesday / Wednesday / Thursday / Friday");
    expect(p).toMatchObject({ ok: true, project: "APP", key: null, title: "Daily", duration: 15, start: 555, anchor: "9:15", days: [0, 1, 2, 3, 4] });
  });

  it("accepts the other day forms", () => {
    expect(parseDaySpec("Mon-Fri")).toEqual([0, 1, 2, 3, 4]);
    expect(parseDaySpec("Fri-Mon")).toEqual([0, 4, 5, 6]);
    expect(parseDaySpec("tue, thu")).toEqual([1, 3]);
    expect(parseDaySpec("Weekdays")).toEqual([0, 1, 2, 3, 4]);
    expect(parseDaySpec("weekend")).toEqual([5, 6]);
    expect(parseDaySpec("Daily")).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(parseDaySpec("Tues and Thurs")).toEqual([1, 3]);
    expect(parseDaySpec("15min")).toBeNull();
    expect(parseScheduleLine("Sport @18h - 1h - Mon - Wed")).toMatchObject({ ok: true, title: "Sport", duration: 60, days: [0, 1, 2] });
    expect(parseScheduleLine("- Lunch @12:30 - 1h")).toMatchObject({ ok: true, title: "Lunch", days: [0, 1, 2, 3, 4, 5, 6] });
  });

  it("reports bad lines and skips comments", () => {
    expect(parseScheduleLine("# comment")).toBeNull();
    expect(parseScheduleLine("   ")).toBeNull();
    expect(parseScheduleLine("Daily standup - 15min")).toMatchObject({ ok: false, reason: expect.stringMatching(/time/) });
    expect(parseScheduleLine("Standup @9:00 - Mondy / Tue")).toMatchObject({ ok: false, reason: expect.stringMatching(/unknown days/) });
    const s = parseSchedules("# x\nA @9 - Mon\nB - 1h\n");
    expect(s.entries.map((e) => [e.line, e.title])).toEqual([[1, "A"]]);
    expect([...s.errors.keys()]).toEqual([2]);
  });

  it("writes the canonical line", () => {
    const e = parseSchedules("APP: Daily - 15min @9:15 - Weekdays").entries[0]!;
    expect(eventBody(e)).toBe("APP: Daily @9:15 - 15min");
    expect(schedulePathOf("/home/x/planning.txt")).toBe("/home/x/planning.schedules.txt");
    expect(schedulePathOf("C:\\p\\plan")).toBe("C:\\p\\plan.schedules.txt");
  });

  const FILE = "Backlog\n\n\n\nWeek 14/09/26\n\nMonday\n\n- OPS-1: Work - 1h\n\nTuesday\n\nWednesday\n";
  const SCHED = "APP: Daily - 15min @9:15 - Weekdays\nLunch @12:30 - 1h - Mon/Tue\nGym @7:00 - Mon";

  it("inserts the day's events at the top, sorted, once", () => {
    const doc = parseDocument(FILE);
    const { entries } = parseSchedules(SCHED);
    expect(eventsFor(entries, "2026-09-14").map((e) => e.title)).toEqual(["Gym", "Daily", "Lunch"]);
    expect(applySchedules(doc, entries, "2026-09-14")).toBe(3);
    expect(serializeDocument(doc)).toContain(
      "Monday\n\n- Gym @7:00\n- APP: Daily @9:15 - 15min\n- Lunch @12:30 - 1h\n\n- OPS-1: Work - 1h\n\nTuesday",
    );
    expect(applySchedules(doc, entries, "2026-09-14")).toBe(0);
    // Empty day.
    expect(applySchedules(doc, entries, "2026-09-15")).toBe(2);
    expect(serializeDocument(doc)).toContain("Tuesday\n\n- APP: Daily @9:15 - 15min\n- Lunch @12:30 - 1h\n\nWednesday");
  });

  it("does not add an event already on the day (time may differ)", () => {
    const doc = parseDocument(FILE.replace("- OPS-1: Work - 1h", "- APP: Daily @9:30 - 15min  // Done"));
    const { entries } = parseSchedules("APP: Daily - 15min @9:15 - Weekdays");
    expect(applySchedules(doc, entries, "2026-09-14")).toBe(0);
  });

  it("adds nothing when the week is missing", () => {
    const doc = parseDocument(FILE);
    const { entries } = parseSchedules(SCHED);
    expect(applySchedules(doc, entries, "2026-09-21")).toBe(0);
    expect(findDay(doc, "2026-09-21")).toBeNull();
  });
});

describe("duration before the time anchor", () => {
  it("reads both orders", async () => {
    const { parseBody } = await import("../parse");
    expect(parseBody("APP: Daily - 15min @9h30")).toMatchObject({ title: "Daily @9h30", duration: 15, anchor: "09:30" });
    expect(parseBody("APP: Daily @9h30 - 15min")).toMatchObject({ title: "Daily @9h30", duration: 15, anchor: "09:30" });
    expect(parseBody("Call at 16:00")).toMatchObject({ title: "Call at 16:00", duration: null, anchor: "16:00" });
    expect(parseBody("Sync 30min @14:00")).toMatchObject({ title: "Sync @14:00", duration: 30 });
  });
  it("keeps the line unchanged in the file", () => {
    const text = "Week 14/09/26\n\nMonday\n\n- APP: Daily - 15min @9h30\n";
    expect(serializeDocument(parseDocument(text))).toBe(text);
  });
});

describe("suggest my day", () => {
  const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
  const day = (lines: string) => parseDocument(`Week 14/09/26\n\nMonday\n\n${lines}\n`).weeks[0]!.days[0]!.items;

  it("lays tasks out in order around fixed ones and the break", () => {
    const s = suggestDay(day("- A - 1h\n- Meeting @10:00 - 30min\n- B - 2h\n- C"), hours, { now: null });
    const at = (label: string) => s.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start / 60, b.end / 60, b.part, b.parts]);
    expect(at("A")).toEqual([[9, 10, 1, 1]]);
    expect(at("Meeting")).toEqual([[10, 10.5, 1, 1]]);
    // B: 10:30-12:00 then 13:00-13:30 (split over the break).
    expect(at("B")).toEqual([
      [10.5, 12, 1, 2],
      [13, 13.5, 2, 2],
    ]);
    expect(at("C")).toEqual([[13.5, 14, 1, 1]]);
    expect(s.blocks.find((b) => b.label === "C")!.guessed).toBe(true);
    expect(s.overflow).toEqual([]);
  });

  it("puts done tasks before now and open tasks after now", () => {
    const s = suggestDay(day("- Open - 1h\n- Finished - 1h  // Done\n- Cancelled - 1h  // Cancelled"), hours, { now: 11 * 60 + 7 });
    const f = s.blocks.find((b) => b.label.startsWith("Finished"))!;
    const o = s.blocks.find((b) => b.label.startsWith("Open"))!;
    expect([f.start, f.end]).toEqual([540, 600]);
    // Starts at 11:10 (now rounded up to 5 min); 50 min before lunch would leave a
    // 10-min crumb, so 45 + 15.
    expect([o.start, o.end]).toEqual([670, 715]);
    expect(s.blocks.filter((b) => b.label.startsWith("Open")).map((b) => b.end - b.start)).toEqual([45, 15]);
    expect(s.blocks.some((b) => b.label.startsWith("Cancelled"))).toBe(false);
  });

  it("plans nothing after the working hours: the rest, and every task after it, goes to Remaining", () => {
    const s = suggestDay(day("- Long - 3h\n- After - 1h\n- Short - 15min"), hours, { now: 16 * 60 });
    const at = (label: string) => s.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start / 60, b.end / 60]);
    expect(at("Long")).toEqual([[16, 18]]);
    expect(s.blocks.some((b) => b.overtime)).toBe(false);
    expect(s.overflow.map((o) => o.minutes)).toEqual([60, 60, 15]);
  });

  it("follows a given order, leaves out excluded tasks, and splits only where something interrupts", () => {
    const items = day("- A - 1h\n- B - 1h\n- Meeting @11:30 - 30min\n- C - 2h\n- D - 30min");
    const id = (p: string) => items.filter(isTask).find((t) => t.body.startsWith(p))!.id;
    const s = suggestDay(items, hours, { now: null, order: [id("C"), id("A")], exclude: new Set([id("D")]) });
    const at = (label: string) => s.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start / 60, b.end / 60]);
    expect(at("C")).toEqual([[9, 11]]);
    // A: 11:00-11:30, then the meeting and lunch interrupt it: 13:00-13:30.
    expect(at("A")).toEqual([
      [11, 11.5],
      [13, 13.5],
    ]);
    expect(at("B")).toEqual([[13.5, 14.5]]); // not listed: after the listed ones
    expect(s.overflow).toEqual([{ taskId: id("D"), minutes: 30 }]);
  });

  it("never makes a piece under 15 min, on the timeline or in Remaining", () => {
    const two = parseRanges("9:00-10:00, 14:00-15:00").ranges;
    const parts = (s: ReturnType<typeof suggestDay>, label: string) =>
      s.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start / 60, b.end / 60]);
    // 55 min of room for a 1h task: 45 now, 15 later (never 55 + 5).
    const a = suggestDay(day("- Task - 1h"), two, { now: 9 * 60 + 3 });
    expect(parts(a, "Task")).toEqual([
      [9 + 5 / 60, 9 + 50 / 60],
      [14, 14.25],
    ]);
    // End of the day: 45 placed, 15 left for Remaining (never 55 + 5).
    const b = suggestDay(day("- Task - 1h"), parseRanges("9:00-10:00").ranges, { now: 9 * 60 + 3 });
    expect(parts(b, "Task")).toEqual([[9 + 5 / 60, 9 + 50 / 60]]);
    expect(b.overflow.map((o) => o.minutes)).toEqual([15]);
    // A 20-min task cannot be cut in two pieces of 15: it waits for a gap where it fits.
    const c = suggestDay(day("- A - 50min\n- B - 20min"), two, { now: null });
    expect(parts(c, "B")).toEqual([[14, 14 + 20 / 60]]);
  });

  it("does not leave a crumb of a task in a small gap", () => {
    // 10 min free before the 9:40 meeting: the 1h task starts after it.
    const s = suggestDay(day("- Meeting @9:40 - 20min\n- Task - 1h"), hours, { now: 9 * 60 + 30 });
    expect(s.blocks.filter((b) => b.label.startsWith("Task")).map((b) => [b.start, b.end])).toEqual([[600, 660]]);
  });

  it("runs to the end of a working day that ends after 23:00", () => {
    expect(layoutEnd(parseRanges("14:00-23:30").ranges)).toBe(23 * 60 + 30);
    expect(layoutEnd(hours)).toBe(23 * 60);
  });
});

describe("suggest my day: In Progress tasks are half done at now", () => {
  const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
  const day = (lines: string) => parseDocument(`Week 14/09/26\n\nMonday\n\n${lines}\n`).weeks[0]!.days[0]!.items;
  const at = (s: ReturnType<typeof suggestDay>, label: string) =>
    s.blocks.filter((b) => b.label.startsWith(label)).map((b) => [b.start, b.end]);

  it("sits around now, half done; to do tasks start once it ends", () => {
    const s = suggestDay(day("- Todo - 30min\n- Started - 1h  // In Progress\n- Finished - 1h  // Done"), hours, { now: 11 * 60 + 7 });
    expect(at(s, "Finished")).toEqual([[540, 600]]);
    // Now 11:07 → 11:00 on the 15-min grid; half of 1h done: 10:30-11:30.
    expect(at(s, "Started")).toEqual([[630, 690]]);
    expect(at(s, "Todo")).toEqual([[690, 720]]);
  });

  it("puts the edges on the 15-min grid and keeps the whole duration", () => {
    const s = suggestDay(day("- A - 45min  // In Progress\n- B - 1h30  // In Progress\n- C  // In Progress"), hours, { now: 11 * 60 + 7 });
    expect(at(s, "A")).toEqual([[630, 675]]);
    expect(at(s, "B")).toEqual([[615, 705]]);
    // No duration: 30 min, half of it done.
    expect(at(s, "C")).toEqual([[645, 675]]);
  });

  it("runs several in parallel, whatever their priority or Grok's order", () => {
    const items = day("- A - P3 - 1h  // In Progress\n- B - P1 - 2h  // In Progress\n- T - P1 - 30min");
    const s = suggestDay(items, hours, { now: 10 * 60 });
    expect(at(s, "A")).toEqual([[570, 630]]);
    expect(at(s, "B")).toEqual([[540, 660]]);
    expect(at(s, "T")).toEqual([[660, 690]]);
    const id = (p: string) => items.filter(isTask).find((t) => t.body.startsWith(p))!.id;
    const g = suggestDay(items, hours, { now: 10 * 60, order: [id("T"), id("B"), id("A")] });
    expect(at(g, "A")).toEqual([[570, 630]]);
    expect(at(g, "T")).toEqual([[660, 690]]);
  });

  it("keeps now within the working day", () => {
    const s = suggestDay(day("- Started - 1h  // In Progress"), hours, { now: 7 * 60 });
    expect(at(s, "Started")).toEqual([[510, 570]]);
  });

  it("is laid out with the to do tasks, by priority, on another day", () => {
    const s = suggestDay(day("- A - P3 - 1h  // In Progress\n- T - P1 - 30min"), hours, { now: null });
    expect(at(s, "T")).toEqual([[540, 570]]);
    expect(at(s, "A")).toEqual([[570, 630]]);
  });

  it("counts the rest of the in-progress work as busy in the free minutes", () => {
    // 10:00-12:00 around 11:00: the morning is taken, 13:00-18:00 is left.
    expect(freeMinutes(day("- Started - 2h  // In Progress"), hours, 11 * 60)).toBe(300);
  });

  it("what does not fit on another day goes to Remaining, and the to do tasks after it", () => {
    const short = parseRanges("9:00-10:00").ranges;
    const s = suggestDay(day("- Started - 2h  // In Progress\n- Todo - 30min"), short, { now: null });
    expect(at(s, "Started")).toEqual([[540, 600]]);
    expect(s.overflow.map((o) => o.minutes)).toEqual([60, 30]);
  });
});
