import { describe, expect, it } from "vitest";
import { lineMap, serializeDocument } from "@/core/serialize";
import { parseDocument } from "@/core/parse";
import { addTask, setStatus } from "@/core/ops";
import { FIXTURE } from "@/core/__tests__/fixture";
import { analyse, taskSpans } from "../rows";

function spanText(line: string, cls: string): string[] {
  return taskSpans(line)
    .spans.filter((s) => s.cls.split(" ")[0] === cls)
    .map((s) => line.slice(s.from, s.to));
}

describe("analyse", () => {
  it("matches lineMap on a canonical file", () => {
    const a = analyse(FIXTURE);
    const lm = lineMap(a.doc);
    expect(a.rows.map((r) => [r.info.kind, r.info.id])).toEqual(lm.map((l) => [l.kind, l.id]));
  });

  it("stays aligned with the text when the backlog comes after the weeks", () => {
    const text = "Week 21/09/26\n\nMonday\n\n- A: one - 1h\n\nBacklog\n\n- B: two\n";
    const rows = analyse(text).rows;
    expect(rows.map((r) => r.info.kind)).toEqual(["week", "blank", "day", "blank", "task", "blank", "backlog", "blank", "task"]);
    expect(rows[4]!.task!.title).toBe("one");
    expect(rows[8]!.task!.title).toBe("two");
  });

  it("uses the ids of a known document after an action", () => {
    const doc = parseDocument(FIXTURE);
    const t = addTask(doc, { type: "day", date: "2026-09-15" }, "DOC-1: fresh - 1h");
    const first = doc.backlog!.items.find((l) => l.kind === "task")!;
    setStatus(doc, first.id, "done");
    const text = serializeDocument(doc);
    const rows = analyse(text, doc).rows;
    const ids = rows.flatMap((r) => (r.task ? [r.task.id] : []));
    expect(ids).toContain(t.id);
    expect(ids).toContain(first.id);
    expect(rows.length).toBe(text.split("\n").length - 1);
  });

  it("brackets groups of two tasks or more", () => {
    const text = "Backlog\n\n- A: one\n- B: two\n\n- C: three\n";
    const rows = analyse(text).rows;
    expect(rows.map((r) => r.groupPos)).toEqual([null, null, "first", "last", null, null]);
    expect(rows[2]!.group).toHaveLength(2);
  });
});

describe("taskSpans", () => {
  it("splits key, title, duration and status", () => {
    const line = "- OPS-42: Renew certificates - 30min  // Done";
    expect(spanText(line, "cm-p-key")).toEqual(["OPS-42"]);
    expect(spanText(line, "cm-p-title")).toEqual(["Renew certificates"]);
    expect(spanText(line, "cm-p-dur")).toEqual(["30min"]);
    expect(spanText(line, "cm-p-status")).toEqual(["// Done"]);
    expect(taskSpans(line).key).toBe("OPS-42");
  });

  it("marks projects without a number and time anchors", () => {
    const line = "- WEB: Meeting with Alice @16:00 - 1h";
    expect(spanText(line, "cm-p-proj")).toEqual(["WEB"]);
    expect(spanText(line, "cm-p-anchor")).toEqual(["@16:00"]);
    expect(spanText(line, "cm-p-dur")).toEqual(["1h"]);
  });

  it("marks the priority before or after the duration", () => {
    const a = "- OPS-42: Renew certificates - P1 - 30min  // Done";
    expect(spanText(a, "cm-p-prio")).toEqual(["P1"]);
    expect(spanText(a, "cm-p-title")).toEqual(["Renew certificates"]);
    expect(spanText(a, "cm-p-dur")).toEqual(["30min"]);
    expect(spanText(a, "cm-p-punc")).toEqual([":", " - ", " - "]);
    const b = "- Review notes - 1h - p2";
    expect(spanText(b, "cm-p-prio")).toEqual(["p2"]);
    expect(spanText(b, "cm-p-title")).toEqual(["Review notes"]);
    expect(spanText(b, "cm-p-dur")).toEqual(["1h"]);
    expect(taskSpans(b).spans.find((s) => s.cls.startsWith("cm-p-prio"))!.cls).toContain("p2");
    const c = "- APP: Daily @9:15 - P3 - 15min";
    expect(spanText(c, "cm-p-anchor")).toEqual(["@9:15"]);
    expect(spanText(c, "cm-p-title")).toEqual(["Daily @9:15"]);
    expect(spanText(c, "cm-p-prio")).toEqual(["P3"]);
    expect(spanText("- Fix P1 bug - 1h", "cm-p-prio")).toEqual([]);
  });

  it("handles loose durations and plain lines", () => {
    expect(spanText("- Do team weekly 15min", "cm-p-dur")).toEqual(["15min"]);
    expect(spanText("- Order chairs ?", "cm-p-title")).toEqual(["Order chairs ?"]);
  });
});
