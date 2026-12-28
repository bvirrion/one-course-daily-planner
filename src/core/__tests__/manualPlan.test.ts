import { describe, expect, it } from "vitest";
import { parseDocument } from "../parse";
import { parseRanges } from "../hours";
import { isTask, type Line } from "../model";
import { suggestDay } from "../suggest";
import { applyManualPlan, blockKey, moveBlocks, placeTask, rebasePlan, resizeBlock, snapshotPlan, unplaceBlocks, type ManualPlan } from "../manualPlan";

const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
const LIMIT = 23 * 60;
const items = (lines: string) => parseDocument(`Week 14/09/26\n\nMonday\n\n${lines}\n`).weeks[0]!.days[0]!.items;
const DAY = "- A - 1h\n- Daily @10:00 - 30min\n- B - 2h\n- C";
const idOf = (day: Line[], prefix: string) => day.filter(isTask).find((t) => t.body.startsWith(prefix))!.id;
const at = (plan: ManualPlan, day: Line[], prefix: string) =>
  plan.blocks.filter((b) => b.taskId === idOf(day, prefix)).map((b) => [b.start / 60, b.end / 60]);

describe("manual plan", () => {
  const day = items(DAY);
  const shown = suggestDay(day, hours, { now: null });
  const plan = snapshotPlan(shown, day);

  it("freezes the shown layout without the fixed tasks, and shows it the same way", () => {
    expect(plan.blocks.some((b) => b.body.startsWith("Daily"))).toBe(false);
    const s = applyManualPlan(plan, day, hours);
    expect(s.blocks.map((b) => [b.start, b.end, b.fixed, b.part, b.parts])).toEqual(shown.blocks.map((b) => [b.start, b.end, b.fixed, b.part, b.parts]));
    expect(s.overflow).toEqual([]);
  });

  it("finds tasks again by body after an edit, and drops deleted or cancelled ones", () => {
    const edited = items(DAY.replace("- A - 1h", "- A - 1h  // Done").replace("- C", "- C  // Cancelled"));
    const re = rebasePlan(plan, edited);
    expect(at(re, edited, "A")).toEqual([[9, 10]]);
    expect(re.blocks.some((b) => b.body.startsWith("C"))).toBe(false);
    const gone = items("- A - 1h\n- Daily @10:00 - 30min\n- C");
    expect(rebasePlan(plan, gone).blocks.some((b) => b.body.startsWith("B"))).toBe(false);
  });

  it("moves selected blocks together, clamped to the day, and merges back-to-back parts", () => {
    const a = plan.blocks.find((b) => b.taskId === idOf(day, "A"))!;
    expect(at(moveBlocks(plan, [blockKey(a)], 30, LIMIT), day, "A")).toEqual([[9.5, 10.5]]);
    expect(at(moveBlocks(plan, [blockKey(a)], -600, LIMIT), day, "A")).toEqual([[0, 1]]);
    expect(at(moveBlocks(plan, [blockKey(a)], 1000, LIMIT), day, "A")).toEqual([[22, 23]]);
    // B is split 10:30-12:00 + 13:00-13:30; moving the second part to 12:00 joins them.
    const b2 = plan.blocks.filter((b) => b.taskId === idOf(day, "B"))[1]!;
    expect(at(moveBlocks(plan, [blockKey(b2)], -60, LIMIT), day, "B")).toEqual([[10.5, 12.5]]);
  });

  it("keeps overlapping blocks: tasks run in parallel", () => {
    const c = plan.blocks.find((b) => b.taskId === idOf(day, "C"))!;
    const moved = moveBlocks(plan, [blockKey(c)], 9 * 60 - c.start, LIMIT);
    const s = applyManualPlan(moved, day, hours);
    const starts = s.blocks.filter((b) => b.start === 9 * 60).map((b) => b.label);
    expect(starts.sort()).toEqual(["A - 1h", "C"]);
  });

  it("resizing shorter sends the rest to Remaining; unplace and place move tasks in and out", () => {
    const a = plan.blocks.find((b) => b.taskId === idOf(day, "A"))!;
    expect(applyManualPlan(resizeBlock(plan, blockKey(a), 9 * 60 + 30, LIMIT), day, hours).overflow).toEqual([{ taskId: a.taskId, minutes: 30 }]);
    // At least 15 minutes long.
    expect(at(resizeBlock(plan, blockKey(a), 9 * 60, LIMIT), day, "A")).toEqual([[9, 9.25]]);

    const off = unplaceBlocks(plan, [blockKey(a)]);
    expect(applyManualPlan(off, day, hours).overflow).toEqual([{ taskId: a.taskId, minutes: 60 }]);
    const back = placeTask(off, { id: a.taskId, body: a.body }, 20 * 60, 60, LIMIT);
    const s = applyManualPlan(back, day, hours);
    const blk = s.blocks.find((b) => b.taskId === a.taskId)!;
    expect([blk.start, blk.end, blk.overtime]).toEqual([1200, 1260, true]);
    expect(s.overflow).toEqual([]);
    // Placed too late: cut at 23:00, the rest stays remaining.
    const late = applyManualPlan(placeTask(off, { id: a.taskId, body: a.body }, 22 * 60 + 30, 60, LIMIT), day, hours);
    expect(late.overflow).toEqual([{ taskId: a.taskId, minutes: 30 }]);
  });

  it("puts tasks added after the edit in Remaining", () => {
    const more = items(DAY + "\n- Extra - 45min");
    const s = applyManualPlan(plan, more, hours);
    expect(s.overflow).toEqual([{ taskId: idOf(more, "Extra"), minutes: 45 }]);
  });
});
