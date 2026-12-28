import { describe, expect, it } from "vitest";
import { FIXTURE } from "./fixture";
import { parseBody, parseDocument, splitStatus } from "../parse";
import { lineMap, serializeDocument } from "../serialize";
import { formatDuration, parseAnchor, parseDuration, splitDuration } from "../duration";
import { formatWeekHeader, nextWorkingDay, parseWeekHeader, parseDayHeader, mondayOf, weekdayOf } from "../dates";
import {
  addTask,
  deleteTask,
  ensureDay,
  findDay,
  findTask,
  moveTask,
  moveTaskToIndex,
  newWeek,
  reorderTask,
  rollableTasksOf,
  rolloverDay,
  rolloverTargets,
  setBody,
  setLine,
  lineText,
  setDuration,
  setStatus,
  cycleStatus,
  deleteTasks,
  moveTasks,
  rollTasks,
  setStatusMany,
} from "../ops";
import { dayTotals, weekByProject, anchorsOf, groupsOf, timelineOf } from "../stats";
import { toCsv, toRows, toSummary, toXlsx } from "../export";
import { isTask } from "../model";

const tasksOf = (items: ReturnType<typeof parseDocument>["weeks"][0]["days"][0]["items"]) => items.filter(isTask);

describe("duration", () => {
  it("parses the usual spellings", () => {
    expect(parseDuration("1h")).toBe(60);
    expect(parseDuration("1h30")).toBe(90);
    expect(parseDuration("1h30min")).toBe(90);
    expect(parseDuration("2h30min")).toBe(150);
    expect(parseDuration("30min")).toBe(30);
    expect(parseDuration("45 min")).toBe(45);
    expect(parseDuration("15m")).toBe(15);
    expect(parseDuration("1.5h")).toBe(90);
    expect(parseDuration("hello")).toBeNull();
  });
  it("formats canonically", () => {
    expect(formatDuration(120)).toBe("2h");
    expect(formatDuration(90)).toBe("1h30");
    expect(formatDuration(30)).toBe("30min");
    expect(formatDuration(65)).toBe("1h05");
  });
  it("splits a body", () => {
    expect(splitDuration("Renew certificates - 30min")).toEqual({ title: "Renew certificates", duration: 30 });
    expect(splitDuration("Do meeting 1h30")).toEqual({ title: "Do meeting", duration: 90 });
    expect(splitDuration("Daily + Sprint plan  - 1h")).toEqual({ title: "Daily + Sprint plan", duration: 60 });
    expect(splitDuration("Make file import work for spreadsheets")).toEqual({
      title: "Make file import work for spreadsheets",
      duration: null,
    });
  });
  it("parses anchors", () => {
    expect(parseAnchor("Meeting with Alice @16:00")).toBe("16:00");
    expect(parseAnchor("Meeting @16h")).toBe("16:00");
    expect(parseAnchor("Meeting @16h30")).toBe("16:30");
    expect(parseAnchor("Meeting at 9:15 with X")).toBe("09:15");
    expect(parseAnchor("email@example.com")).toBeNull();
    expect(parseAnchor("no anchor")).toBeNull();
  });
});

describe("dates", () => {
  it("parses and formats week headers", () => {
    expect(parseWeekHeader("Week 14/09/26")).toBe("2026-09-14");
    expect(parseWeekHeader("week 14/09/2026")).toBe("2026-09-14");
    expect(parseWeekHeader("Weekly")).toBeNull();
    expect(formatWeekHeader("2026-09-14")).toBe("Week 14/09/26");
  });
  it("parses day headers", () => {
    expect(parseDayHeader("Monday")).toBe(0);
    expect(parseDayHeader("sunday")).toBe(6);
    expect(parseDayHeader("Monday 14/09/26")).toBe(0);
    expect(parseDayHeader("- Monday")).toBeNull();
  });
  it("computes working days", () => {
    expect(weekdayOf("2026-09-14")).toBe(0);
    expect(mondayOf("2026-09-17")).toBe("2026-09-14");
    expect(nextWorkingDay("2026-09-14")).toBe("2026-09-15");
    expect(nextWorkingDay("2026-09-18")).toBe("2026-09-21");
    expect(nextWorkingDay("2026-09-19")).toBe("2026-09-21");
    expect(nextWorkingDay("2026-09-18", [0, 1, 2, 3, 4, 5, 6])).toBe("2026-09-19");
  });
});

describe("parse", () => {
  it("splits status", () => {
    expect(splitStatus("Renew certificates - 30min  // Done")).toEqual({ body: "Renew certificates - 30min", status: "done" });
    expect(splitStatus("X // In Progress")).toEqual({ body: "X", status: "inprogress" });
    expect(splitStatus("X // cancelled")).toEqual({ body: "X", status: "cancelled" });
    expect(splitStatus("X // done")).toEqual({ body: "X", status: "done" });
    expect(splitStatus("X")).toEqual({ body: "X", status: "todo" });
  });
  it("parses bodies", () => {
    expect(parseBody("OPS-42: Renew certificates - 30min")).toMatchObject({
      project: "OPS",
      key: "OPS-42",
      title: "Renew certificates",
      duration: 30,
    });
    expect(parseBody("APP: Daily")).toMatchObject({ project: "APP", key: null, title: "Daily" });
    expect(parseBody("APP, make it robust - 1h")).toMatchObject({ project: "APP", title: "make it robust", duration: 60 });
    expect(parseBody("DOC-Write user guide chapter 3 - 1h")).toMatchObject({ project: "DOC", title: "Write user guide chapter 3" });
    expect(parseBody("Order chairs ?")).toMatchObject({ project: null, key: null, title: "Order chairs ?" });
  });
  it("parses the fixture structure", () => {
    const doc = parseDocument(FIXTURE);
    expect(doc.backlog).not.toBeNull();
    expect(tasksOf(doc.backlog!.items)).toHaveLength(3);
    expect(doc.weeks.map((w) => w.monday)).toEqual(["2026-09-14", "2026-09-07"]);
    const mon = doc.weeks[0]!.days[0]!;
    expect(mon.date).toBe("2026-09-14");
    expect(tasksOf(mon.items)).toHaveLength(8);
    expect(doc.weeks[0]!.days.map((d) => d.weekday)).toEqual([0, 1, 2, 6]);
    const sun = findDay(doc, "2026-09-20")!;
    expect(tasksOf(sun.items)[0]!.key).toBe("OPS-42");
  });
  it("gives stable ids across re-parses", () => {
    const a = parseDocument(FIXTURE);
    const b = parseDocument(FIXTURE);
    expect(tasksOf(a.weeks[0]!.days[0]!.items).map((t) => t.id)).toEqual(tasksOf(b.weeks[0]!.days[0]!.items).map((t) => t.id));
    // Two identical lines in different days get different ids.
    const x = tasksOf(a.weeks[0]!.days[0]!.items).find((t) => t.key === "OPS-42")!;
    const y = tasksOf(findDay(a, "2026-09-20")!.items)[0]!;
    expect(x.id).not.toBe(y.id);
  });
});

describe("round trip", () => {
  it("is byte-identical for an untouched file", () => {
    expect(serializeDocument(parseDocument(FIXTURE))).toBe(FIXTURE);
  });
  it("handles CRLF input and no trailing newline", () => {
    const crlf = FIXTURE.replace(/\n/g, "\r\n").trimEnd();
    expect(serializeDocument(parseDocument(crlf))).toBe(FIXTURE);
  });
  it("keeps free text and preamble", () => {
    const text = "notes at the top\n\nWeek 14/09/26\n\nMonday\n\nsome free line\n- task\n";
    expect(serializeDocument(parseDocument(text))).toBe(text);
  });
  it("empty in, empty out", () => {
    expect(serializeDocument(parseDocument(""))).toBe("");
  });
});

describe("ops", () => {
  const load = () => parseDocument(FIXTURE);
  const monTask = (doc: ReturnType<typeof load>, key: string) =>
    tasksOf(doc.weeks[0]!.days[0]!.items).find((t) => t.key === key || t.title.includes(key))!;

  it("setStatus rewrites only that line", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    setStatus(doc, t.id, "done");
    const out = serializeDocument(doc);
    expect(out).toContain("- OPS-17: Cleanup old test servers - 1h  // Done\n");
    expect(out.replace("- OPS-17: Cleanup old test servers - 1h  // Done\n", "- OPS-17: Cleanup old test servers - 1h\n")).toBe(FIXTURE);
  });
  it("setStatus keeps irregular bodies verbatim", () => {
    const doc = load();
    const t = tasksOf(doc.weeks[1]!.days[0]!.items).find((x) => x.body.startsWith("APP, make"))!;
    setStatus(doc, t.id, "todo");
    expect(serializeDocument(doc)).toContain("- APP, make the app more robust to network connection losses - 1h\n");
  });
  it("cycles status", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    cycleStatus(doc, t.id);
    expect(t.status).toBe("inprogress");
    cycleStatus(doc, t.id);
    expect(t.status).toBe("todaydone");
    cycleStatus(doc, t.id);
    expect(t.status).toBe("done");
    cycleStatus(doc, t.id);
    expect(t.status).toBe("todo");
  });
  it("splitStatus strict drops unknown suffixes, lenient keeps them", () => {
    expect(splitStatus("Fix it // Done", true)).toEqual({ body: "Fix it", status: "done" });
    expect(splitStatus("Fix it // doing", true)).toEqual({ body: "Fix it", status: "inprogress" });
    expect(splitStatus("Fix it // some note", true)).toEqual({ body: "Fix it", status: null });
    expect(splitStatus("Fix it // some note")).toEqual({ body: "Fix it // some note", status: "todo" });
    expect(splitStatus("Fix it", true)).toEqual({ body: "Fix it", status: "todo" });
  });
  it("setLine edits prefix, text, duration and status in one go", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    expect(lineText(t)).toBe("OPS-17: Cleanup old test servers - 1h");
    setLine(doc, t.id, "OPS-18: Cleanup all the servers @14:00 - 45min  // done");
    expect(t).toMatchObject({ key: "OPS-18", title: "Cleanup all the servers @14:00", duration: 45, anchor: "14:00", status: "done" });
    expect(lineText(t)).toBe("OPS-18: Cleanup all the servers @14:00 - 45min  // Done");
    expect(serializeDocument(doc)).toContain("- OPS-18: Cleanup all the servers @14:00 - 45min  // Done\n");
    setLine(doc, t.id, "OPS-18: Renamed // whatever note");
    expect(t).toMatchObject({ title: "Renamed", body: "OPS-18: Renamed", status: "done", duration: null });
    setLine(doc, t.id, "OPS-18: Renamed // to do");
    expect(t.status).toBe("todo");
    expect(serializeDocument(doc)).toContain("- OPS-18: Renamed\n");
  });
  it("round-trips a file line with an unknown // note", () => {
    const text = "Week 14/09/26\n\nMonday\n\n- A: thing // ask Bob\n";
    const doc = parseDocument(text);
    expect(tasksOf(doc.weeks[0]!.days[0]!.items)[0]!.body).toBe("A: thing // ask Bob");
    expect(serializeDocument(doc)).toBe(text);
  });
  it("setBody reparses fields; setDuration canonicalises", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    setBody(doc, t.id, "OPS-18: New title @14:00 - 45min");
    expect(t).toMatchObject({ key: "OPS-18", title: "New title @14:00", duration: 45, anchor: "14:00" });
    setDuration(doc, t.id, 90);
    expect(t.body).toBe("OPS-18: New title @14:00 - 1h30");
    expect(serializeDocument(doc)).toContain("- OPS-18: New title @14:00 - 1h30\n");
  });
  it("addTask appends before trailing blanks and after a given task", () => {
    const doc = load();
    const tue = { type: "day" as const, date: "2026-09-15" };
    addTask(doc, tue, "DOC-20: Something - 1h");
    expect(serializeDocument(doc)).toContain("Tuesday\n\n- DOC-19: Translate user guide chapter 5 - 1h\n- DOC-20: Something - 1h\n\nWednesday");
    const first = tasksOf(findDay(doc, tue.date)!.items)[0]!;
    addTask(doc, tue, "DOC-21: Between", { afterId: first.id });
    expect(serializeDocument(doc)).toContain("- DOC-19: Translate user guide chapter 5 - 1h\n- DOC-21: Between\n- DOC-20: Something - 1h\n");
  });
  it("addTask into an empty existing day and into a missing day", () => {
    const doc = parseDocument("Week 14/09/26\n\nMonday\n\nTuesday\n\n- x\n");
    addTask(doc, { type: "day", date: "2026-09-14" }, "A: first");
    expect(serializeDocument(doc)).toBe("Week 14/09/26\n\nMonday\n\n- A: first\n\nTuesday\n\n- x\n");
    addTask(doc, { type: "day", date: "2026-09-17" }, "B: thursday");
    expect(serializeDocument(doc)).toBe("Week 14/09/26\n\nMonday\n\n- A: first\n\nTuesday\n\n- x\n\nThursday\n\n- B: thursday\n");
  });
  it("addTask to backlog creates it when missing", () => {
    const doc = parseDocument("Week 14/09/26\n\nMonday\n\n- x\n");
    addTask(doc, { type: "backlog" }, "OPS-1: later");
    expect(serializeDocument(doc)).toBe("Backlog\n\n- OPS-1: later\n\n\n\nWeek 14/09/26\n\nMonday\n\n- x\n");
  });
  it("deleteTask removes the line and collapses double blanks", () => {
    const doc = load();
    const t = monTask(doc, "Do team weekly");
    deleteTask(doc, t.id);
    expect(serializeDocument(doc)).toContain("- WEB: Meeting with Alice @16:00 - 1h\n\n- DOC-14: publish first help pages - 2h\n\nTuesday");
    const lone = tasksOf(findDay(doc, "2026-09-15")!.items)[0]!;
    deleteTask(doc, lone.id);
    expect(serializeDocument(doc)).toContain("Tuesday\n\nWednesday");
  });
  it("moveTask joins the group of its project", () => {
    const doc = load();
    const t = tasksOf(doc.backlog!.items).find((x) => x.key === "WEB-5")!;
    moveTask(doc, t.id, { type: "day", date: "2026-09-14" });
    const out = serializeDocument(doc);
    expect(out).toContain("- WEB: Meeting with Alice @16:00 - 1h\n- WEB-5: Implement search from menu - 1h\n\n- Do team weekly");
    expect(out).toContain("Backlog\n\n- OPS-17: cleanup old test servers - 1h\n- Order chairs ?\n\n\n\nWeek");
  });
  it("moveTask starts a new group when the project is absent", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    moveTask(doc, t.id, { type: "day", date: "2026-09-15" });
    expect(serializeDocument(doc)).toContain("Tuesday\n\n- DOC-19: Translate user guide chapter 5 - 1h\n\n- OPS-17: Cleanup old test servers - 1h\n\nWednesday");
  });
  it("moveTaskToIndex places a task at an explicit line index", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    const tue = findDay(doc, "2026-09-15")!;
    moveTaskToIndex(doc, t.id, { type: "day", date: tue.date }, 1);
    expect(serializeDocument(doc)).toContain("Tuesday\n\n- OPS-17: Cleanup old test servers - 1h\n- DOC-19: Translate user guide chapter 5 - 1h\n\nWednesday");
  });
  it("reorderTask swaps with neighbours across blanks", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    reorderTask(doc, t.id, -1);
    expect(serializeDocument(doc)).toContain("- OPS-17: Cleanup old test servers - 1h\n- OPS-42: Renew certificates - 30min  // Done\n");
    reorderTask(doc, t.id, -1);
    expect(serializeDocument(doc)).toContain("- OPS-17: Cleanup old test servers - 1h\n\n- APP: Daily + Sprint plan  - 1h\n");
    expect(reorderTask(doc, t.id, -1)).toBe(false);
  });
  it("rolloverDay moves to-do tasks and carries in-progress ones to the next working day", () => {
    const doc = load();
    const n = rolloverDay(doc, "2026-09-14");
    expect(n).toBe(6);
    const mon = doc.weeks[0]!.days[0]!;
    // Done stays; In Progress stays too, keeping its duration as the time worked on Monday.
    expect(tasksOf(mon.items).map((t) => t.body)).toEqual([
      "OPS-42: Renew certificates - 30min",
      "WEB-8: Implement dark mode - 2h",
      "Do team weekly - 15min",
    ]);
    const tue = findDay(doc, "2026-09-15")!;
    expect(tasksOf(tue.items).map((t) => t.body)).toEqual([
      "DOC-19: Translate user guide chapter 5 - 1h",
      "DOC-14: publish first help pages - 2h",
      "APP: Daily + Sprint plan  - 1h",
      "OPS-17: Cleanup old test servers - 1h",
      "WEB: Implement search from menu - 2h",
      "WEB-8: Implement dark mode",
      "WEB: Meeting with Alice @16:00 - 1h",
    ]);
    const out = serializeDocument(doc);
    // The Monday line is untouched; the copy has no duration and is To Do (not started yet on Tuesday).
    expect(out).toContain("- WEB-8: Implement dark mode - 2h  // In Progress\n");
    expect(out).toContain("- WEB-8: Implement dark mode\n- WEB: Meeting with Alice @16:00 - 1h\n");
    expect(tasksOf(tue.items).find((t) => t.key === "WEB-8")!.status).toBe("todo");
  });
  it("rolling over twice does not carry an in-progress task twice", () => {
    const doc = load();
    rolloverDay(doc, "2026-09-14");
    expect(rollableTasksOf(doc, findDay(doc, "2026-09-14")!)).toEqual([]);
    expect(rolloverDay(doc, "2026-09-14")).toBe(0);
    const copies = tasksOf(findDay(doc, "2026-09-15")!.items).filter((t) => t.key === "WEB-8");
    expect(copies).toHaveLength(1);
  });
  it("marking a carried task done marks its earlier in-progress copies done", () => {
    const text =
      "Week 14/09/26\n\nMonday\n\n- WEB: Search - 2h  // In Progress\n- WEB: Other - 1h  // In Progress\n\n" +
      "Tuesday\n\n- WEB: Search - 3h  // In Progress\n\nWednesday\n\n- WEB: Search\n";
    const doc = parseDocument(text);
    const wed = tasksOf(findDay(doc, "2026-09-16")!.items)[0]!;
    setLine(doc, wed.id, "WEB: Search - 1h  // done");
    const out = serializeDocument(doc);
    expect(out).toContain("Monday\n\n- WEB: Search - 2h  // Done\n- WEB: Other - 1h  // In Progress\n");
    expect(out).toContain("Tuesday\n\n- WEB: Search - 3h  // Done\n");
    expect(out).toContain("Wednesday\n\n- WEB: Search - 1h  // Done\n");
  });
  it("marking done by key reaches earlier copies whose title changed", () => {
    const doc = parseDocument(
      "Week 14/09/26\n\nMonday\n\n- WEB-8: Dark mode - 2h  // In Progress\n- WEB-9: Dark mode - 1h  // In Progress\n\nTuesday\n\n- WEB-8: Dark mode toggle\n",
    );
    setStatus(doc, tasksOf(findDay(doc, "2026-09-15")!.items)[0]!.id, "done");
    expect(tasksOf(findDay(doc, "2026-09-14")!.items).map((t) => t.status)).toEqual(["done", "inprogress"]);
  });
  it("on Friday the rollover can go to Monday or Saturday", () => {
    expect(rolloverTargets("2026-09-18")).toEqual(["2026-09-21", "2026-09-19"]);
    expect(rolloverTargets("2026-09-15")).toEqual(["2026-09-16"]);
    const doc = parseDocument("Week 14/09/26\n\nFriday\n\n- A: open\n- B: going  // In Progress\n");
    expect(rolloverDay(doc, "2026-09-18", undefined, "2026-09-19")).toBe(2);
    expect(serializeDocument(doc)).toBe(
      "Week 14/09/26\n\nFriday\n\n- B: going  // In Progress\n\nSaturday\n\n- A: open\n\n- B: going\n",
    );
  });
  it("rollover from Friday creates next week's Monday", () => {
    const doc = parseDocument("Week 14/09/26\n\nFriday\n\n- A: open\n- B: closed  // Done\n");
    expect(rolloverDay(doc, "2026-09-18")).toBe(1);
    expect(doc.weeks[0]!.monday).toBe("2026-09-21");
    expect(serializeDocument(doc)).toBe(
      "Week 21/09/26\n\nMonday\n\n- A: open\n\nTuesday\n\nWednesday\n\nThursday\n\nFriday\n\nSaturday\n\nSunday\n\n\n\nWeek 14/09/26\n\nFriday\n\n- B: closed  // Done\n",
    );
  });
  it("bulk ops act on several tasks in file order", () => {
    const doc = load();
    const mon = tasksOf(findDay(doc, "2026-09-14")!.items);
    const ids = [mon.find((t) => t.key === "DOC-14")!.id, mon.find((t) => t.key === "OPS-17")!.id];
    expect(setStatusMany(doc, ids, "inprogress")).toBe(2);
    expect(moveTasks(doc, ids, { type: "backlog" })).toBe(2);
    expect(tasksOf(doc.backlog!.items).map((t) => t.key)).toEqual(["OPS-17", "OPS-17", "WEB-5", null, "DOC-14"]);
    expect(deleteTasks(doc, ids)).toBe(2);
    expect(tasksOf(doc.backlog!.items)).toHaveLength(3);
  });
  it("rollTasks moves to-do tasks and carries in-progress ones once", () => {
    const doc = parseDocument("Week 14/09/26\n\nMonday\n\n- A: todo - 1h\n- B: going - 2h  // In Progress\n- C: over  // Done\n");
    const ids = tasksOf(findDay(doc, "2026-09-14")!.items).map((t) => t.id);
    expect(rollTasks(doc, ids, "2026-09-15")).toBe(2);
    expect(rollTasks(doc, ids, "2026-09-15")).toBe(0);
    expect(serializeDocument(doc)).toBe(
      "Week 14/09/26\n\nMonday\n\n- B: going - 2h  // In Progress\n- C: over  // Done\n\nTuesday\n\n- A: todo - 1h\n\n- B: going\n",
    );
  });
  it("newWeek inserts above the newest week, after the backlog", () => {
    const doc = load();
    const w = newWeek(doc, "2026-09-16");
    expect(w.monday).toBe("2026-09-21");
    expect(serializeDocument(doc)).toContain("- Order chairs ?\n\n\n\nWeek 21/09/26\n\nMonday\n\nTuesday\n\nWednesday\n\nThursday\n\nFriday\n\nSaturday\n\nSunday\n\n\n\nWeek 14/09/26\n");
    expect(newWeek(parseDocument(""), "2026-09-16").monday).toBe("2026-09-14");
  });
  it("ensureDay inserts a day in weekday order", () => {
    const doc = load();
    ensureDay(doc, "2026-09-17");
    expect(doc.weeks[0]!.days.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 6]);
    expect(serializeDocument(doc)).toContain("- DOC-17: Finish user guide chapter 4 - 1h\n\n\nThursday\n\nSunday\n");
  });
  it("findTask reports the target", () => {
    const doc = load();
    const t = monTask(doc, "OPS-17");
    expect(findTask(doc, t.id)!.target).toEqual({ type: "day", date: "2026-09-14" });
  });
});

describe("lineMap", () => {
  it("has one entry per serialized line, in order", () => {
    const doc = parseDocument(FIXTURE);
    const map = lineMap(doc);
    const lines = serializeDocument(doc).split("\n");
    lines.pop(); // final newline
    expect(map).toHaveLength(lines.length);
    lines.forEach((text, i) => {
      const info = map[i]!;
      if (info.kind === "blank") expect(text.trim()).toBe("");
      if (info.kind === "task") expect(text.trimStart().startsWith("- ")).toBe(true);
      if (info.kind === "day") expect(parseDayHeader(text)).not.toBeNull();
      if (info.kind === "week") expect(parseWeekHeader(text)).toBe(info.date);
    });
    const alice = map.findIndex((l) => l.kind === "task" && lines[map.indexOf(l)]!.includes("Alice"));
    expect(map[alice]!.section).toBe("2026-09-14");
    expect(map[0]).toMatchObject({ kind: "backlog", section: "backlog" });
  });
});

describe("stats", () => {
  it("groupsOf splits on blank lines and labels by project", () => {
    const doc = parseDocument(FIXTURE);
    const groups = groupsOf(findDay(doc, "2026-09-14")!.items);
    expect(groups.map((g) => [g.label, g.tasks.length])).toEqual([
      ["APP", 1],
      ["OPS", 2],
      ["WEB", 3],
      ["DOC", 2],
    ]);
  });
  it("timelineOf places anchored tasks", () => {
    const doc = parseDocument(FIXTURE);
    const blocks = timelineOf(findDay(doc, "2026-09-14")!);
    expect(blocks.map((b) => [b.task.title, b.start, b.length])).toEqual([["Meeting with Alice @16:00", 960, 60]]);
  });
  it("day totals", () => {
    const doc = parseDocument(FIXTURE);
    const t = dayTotals(doc.weeks[0]!.days[0]!);
    expect(t).toMatchObject({ planned: 60 + 30 + 60 + 120 + 120 + 60 + 15 + 120, done: 45, count: 8, doneCount: 2 });
    expect(t.left).toBe(t.planned - t.done);
  });
  it("week by project and anchors", () => {
    const doc = parseDocument(FIXTURE);
    const rows = weekByProject(doc.weeks[0]!);
    expect(rows[0]!.project).toBe("WEB");
    expect(rows.find((r) => r.project === "DOC")!.totals.planned).toBe(120 + 60 + 60);
    expect(anchorsOf(doc.weeks[0]!.days[0]!).map((t) => t.anchor)).toEqual(["16:00"]);
  });
});

describe("export", () => {
  it("rows, csv, summary, xlsx", async () => {
    const doc = parseDocument(FIXTURE);
    const rows = toRows(doc, "planning.txt");
    expect(rows).toHaveLength(3 + 8 + 1 + 1 + 1 + 5 + 1);
    expect(rows[0]).toMatchObject({ weekday: "Backlog", key: "OPS-17", duration_minutes: 60 });
    const mon = rows.filter((r) => r.date === "2026-09-14");
    expect(mon.map((r) => r.group_index)).toEqual([0, 1, 1, 2, 2, 2, 3, 3]);
    const csv = toCsv(rows);
    expect(csv.split("\r\n")[0]).toBe("﻿file,week_start,date,weekday,project,key,title,duration_minutes,anchor,priority,status,group_index,order");
    expect(csv).toContain('"Order chairs ?"'.replace(/"/g, "") );
    const sum = toSummary(doc);
    expect(sum.find((s) => s.week_start === "2026-09-14" && s.project === "OPS")).toMatchObject({ planned_minutes: 120, done_minutes: 30 });
    const bytes = await toXlsx(rows, sum);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");
  });
  it("quotes csv cells", () => {
    const doc = parseDocument('Week 14/09/26\n\nMonday\n\n- A: say "hi", now\n');
    expect(toCsv(toRows(doc))).toContain('"say ""hi"", now"');
  });
});
