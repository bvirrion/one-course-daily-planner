import { beforeEach, describe, expect, it } from "vitest";
import { MemoryPlanningStore } from "@/storage/memoryStore";
import { isTask, type Line } from "@/core/model";
import { parseRanges } from "@/core/hours";
import { suggestDay } from "@/core/suggest";
import { buildPlanRequest } from "@/core/llmPlan";
import { addDays, formatWeekHeader, mondayOf, todayISO } from "@/core/dates";
import { createTab, loadTab, type TabState } from "../state";
import { workspace } from "../workspace";
import { planDay, planKey, planScope } from "../planDay";
import { editManual, manualPlanFor } from "../manualPlan";

// This week: hand-made layouts older than two weeks are dropped.
const MONDAY = mondayOf(todayISO());
const file = (lines: string) => `${formatWeekHeader(MONDAY)}\n\nMonday\n\n${lines}\n\nTuesday\n`;
const hours = parseRanges("9:00-12:00, 13:00-18:00").ranges;
const titles = (items: Line[]) => items.filter(isTask).map((t) => t.title);

async function open(path: string, text: string): Promise<TabState> {
  const tab = createTab(new MemoryPlanningStore(path, text));
  await loadTab(tab);
  workspace.tabs.push(tab);
  return tab;
}

let work: TabState;
let perso: TabState;
beforeEach(async () => {
  workspace.tabs.splice(0);
  workspace.settings.suggestScope = "tab";
  workspace.settings.manualPlans = {};
  work = await open("/p/planning.txt", file("- APP: Daily @9:15 - 15min\n- OPS-1: Report - P3 - 1h"));
  perso = await open("/p/perso.txt", file("- APP: Daily @9:15 - 15min\n- Call the bank - P1 - 30min"));
});

describe("planDay", () => {
  it("this file: the tab's own day, ids unchanged", () => {
    const p = planDay(work, MONDAY)!;
    expect(p).toMatchObject({ scope: "tab", key: "/p/planning.txt", files: 1 });
    expect(p.items).toBe(work.doc.weeks[0]!.days[0]!.items);
    expect(titles(p.items)).toEqual(["Daily @9:15", "Report"]);
  });

  it("all files: every file's day merged in tab order, with unique prefixed ids", () => {
    workspace.settings.suggestScope = "all";
    expect(planScope()).toBe("all");
    const p = planDay(perso, MONDAY)!;
    expect(p).toMatchObject({ scope: "all", key: "*all*", files: 2 });
    expect(titles(p.items)).toEqual(["Daily @9:15", "Report", "Daily @9:15", "Call the bank"]);
    const ids = p.items.filter(isTask).map((t) => t.id);
    // The same line in both files gets the same id within its file: the prefix tells them apart.
    expect(new Set(ids).size).toBe(4);
    // The same merged day whichever tab is active.
    expect(planDay(work, MONDAY)!.items.filter(isTask).map((t) => t.id)).toEqual(ids);
    expect(planKey(work)).toBe(planKey(perso));
  });

  it("owners map each merged task back to its file and real task", () => {
    workspace.settings.suggestScope = "all";
    const p = planDay(work, MONDAY)!;
    const bank = p.items.filter(isTask).find((t) => t.title === "Call the bank")!;
    const o = p.owners.get(bank.id)!;
    expect(o.tab).toBe(perso);
    expect(o.task).toBe(perso.doc.weeks[0]!.days[0]!.items.filter(isTask)[1]);
  });

  it("falls back to this file when only one file is open, and to null when no file has the day", async () => {
    workspace.settings.suggestScope = "all";
    workspace.tabs.splice(1);
    expect(planScope()).toBe("tab");
    expect(planDay(work, MONDAY)!.scope).toBe("tab");
    expect(planDay(work, addDays(MONDAY, 70))).toBeNull();
  });

  it("lays both files out by priority, and names the files for Grok", () => {
    workspace.settings.suggestScope = "all";
    const p = planDay(work, MONDAY)!;
    const s = suggestDay(p.items, hours, { now: null });
    const order = [...new Set(s.blocks.filter((b) => !b.fixed).map((b) => b.label))];
    expect(order).toEqual(["Call the bank - P1 - 30min", "OPS-1: Report - P3 - 1h"]);
    // Both dailies are laid out (one per file).
    expect(s.blocks.filter((b) => b.fixed)).toHaveLength(2);

    const req = buildPlanRequest(p.items, MONDAY, null, hours, "", (t) => p.owners.get(t.id)?.tab.title ?? null);
    expect(JSON.parse(req.user).tasks.map((t: { file: string }) => t.file)).toEqual(["planning", "planning", "perso", "perso"]);
    expect(JSON.parse(buildPlanRequest(p.items, MONDAY, null, hours, "").user).tasks[0]).not.toHaveProperty("file");
  });

  it("a layout adjusted by hand on all files is shared by every tab, apart from the single-file ones", () => {
    workspace.settings.suggestScope = "all";
    const p = planDay(work, MONDAY)!;
    editManual(work, MONDAY, suggestDay(p.items, hours, { now: null }), (plan) => plan);
    expect(manualPlanFor(perso, MONDAY)!.blocks.length).toBeGreaterThan(0);
    workspace.settings.suggestScope = "tab";
    expect(manualPlanFor(work, MONDAY)).toBeNull();
    expect(manualPlanFor(perso, MONDAY)).toBeNull();
  });
});
