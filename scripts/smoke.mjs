// Browser-mode smoke test: drives the UI served by `pnpm dev` at http://localhost:1420 with
// Playwright (chromium) and checks the produced file text. Usage: node scripts/smoke.mjs [url]
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
let pw;
try {
  pw = require("playwright-core");
} catch {
  pw = require(path.resolve(process.cwd(), "../node_modules/playwright-core"));
}
const cache = path.join(homedir(), ".cache", "ms-playwright");
const dir = readdirSync(cache).find((d) => d.startsWith("chromium-"));
const executablePath = path.join(cache, dir, "chrome-linux64", "chrome");
const url = process.argv[2] ?? "http://localhost:1420/";

const browser = await pw.chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1240, height: 820 } });
page.on("pageerror", (e) => console.error("PAGE ERROR:", e.message));
page.on("console", (m) => {
  if (m.type() === "error") console.error("CONSOLE:", m.text());
});

const text = () => page.evaluate(() => window.__planner.activeTab.value.text);
const checked = () => page.evaluate(() => window.__planner.activeTab.value.checked.length);
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : " " + extra}`);
  if (!ok) failures++;
};

await page.goto(url);
await page.evaluate(() => localStorage.clear());
await page.goto(url);
await page.waitForSelector(".cm-editor", { timeout: 15000 });
check("text mode by default", (await page.locator(".cm-editor").count()) === 1);
check("initial file has Backlog + week", /^Backlog\n\n\n\nWeek \d\d\/\d\d\/\d\d\n\nMonday\n\nTuesday/.test(await text()), JSON.stringify(await text()));
check("Suggest my day is visible in text mode", await page.locator(".sug").first().isVisible());

// Ctrl+N starts a line at the end of today; typing is plain text editing.
await page.locator(".cm-content").click();
await page.keyboard.press("Control+n");
await page.keyboard.type("OPS-42: Renew certificates @16:00 - 30min");
await page.keyboard.press("Enter");
await page.keyboard.type("- APP: Daily - 1h");
await page.waitForTimeout(400);
check("typed tasks reach the file", (await text()).includes("- OPS-42: Renew certificates @16:00 - 30min\n- APP: Daily - 1h"), JSON.stringify(await text()));

// Gutter checkboxes + Ctrl+D on the checked lines.
const boxes = page.locator(".cm-p-cbgutter .cb");
check("task lines have checkboxes", (await boxes.count()) === 2);
await boxes.nth(0).click();
await boxes.nth(1).click();
check("two lines checked", (await checked()) === 2);
await page.keyboard.press("Control+d");
check("Ctrl+D marks the checked lines done", ((await text()).match(/\/\/ Done/g) ?? []).length === 2, JSON.stringify(await text()));

// Right-click menu: Windows-style, with the checked-lines section.
await page.locator(".cm-line", { hasText: "Renew certificates" }).click({ button: "right" });
check("context menu opens", (await page.locator(".osmenu").count()) >= 1);
check("menu shows the checked count", ((await page.locator(".osmenu .label").textContent()) ?? "").includes("2 checked"));
await page.locator(".osmenu button", { hasText: "Send to backlog" }).click();
check("send to backlog", /^Backlog\n\n- OPS-42/.test(await text()), JSON.stringify(await text()));
await page.keyboard.press("Escape");
check("Esc unchecks", (await checked()) === 0);

// Undo is one step for the whole bulk action.
await page.keyboard.press("Control+z");
check("undo brings them back to today", !/^Backlog\n\n- OPS-42/.test(await text()));

// View mode.
await page.keyboard.press("Control+e");
await page.waitForSelector(".viewmode");
check("Ctrl+E switches to the view", (await page.locator(".viewmode").count()) === 1);
check("today's tasks listed", (await page.locator(".viewmode .lrow").count()) >= 2);
await page.locator(".viewmode .lrow .status-dot").first().click();
check("status circle toggles done", ((await text()).match(/\/\/ Done/g) ?? []).length === 1, JSON.stringify(await text()));
await page.locator(".viewmode .lrow").first().dblclick();
await page.keyboard.press("Control+a");
await page.keyboard.type("OPS-42: Renamed - 45min  // in progress");
await page.keyboard.press("Enter");
check("inline edit rewrites the line", (await text()).includes("- OPS-42: Renamed - 45min  // In Progress"), JSON.stringify(await text()));
await page.keyboard.press("Control+e");
await page.waitForSelector(".cm-editor");
check("back to text mode", (await page.locator(".cm-editor").count()) === 1);

// Schedules: a recurring event typed there is added to today when leaving the tab.
await page.keyboard.press("Control+Shift+s");
await page.waitForSelector(".schedmode .cm-editor");
check("Ctrl+Shift+S opens Schedules", (await page.locator(".schedmode").count()) === 1);
await page.locator(".schedmode .cm-content").click();
await page.keyboard.press("Control+End");
await page.keyboard.press("Enter");
await page.keyboard.type("Standup @9:00 - 15min - Daily");
check("valid line shows its day strip", (await page.locator(".schedmode .cm-s-strip").count()) >= 1);
await page.keyboard.press("Enter");
await page.keyboard.type("Broken line - 1h");
check("bad line is flagged", (await page.locator(".schedmode .cm-s-why").count()) === 1);
await page.keyboard.press("Control+Shift+s");
await page.waitForSelector(".cm-editor:not(.schedmode .cm-editor)");
check("new event written into today", (await text()).includes("- Standup @9:00 - 15min"), JSON.stringify(await text()));

// Suggest my day (display only): blocks on the timeline, nothing written.
await page.keyboard.press("Control+e");
await page.waitForSelector(".viewmode");
const before = await text();
await page.keyboard.press("Control+j");
check("suggestion drawn on the timeline", (await page.locator(".timeline .blk.sugg").count()) >= 1);
check("list becomes a time-ordered agenda", (await page.locator(".viewmode .agrow").count()) >= 1);
// A day that is not in the file: a clear message instead of nothing.
await page.locator(".viewmode .navb").last().click();
for (let i = 0; i < 7; i++) await page.locator(".viewmode .navb").last().click();
check("missing day explains itself", (await page.locator(".sgempty").count()) >= 1);
await page.locator(".viewmode .nav .btn", { hasText: "Today" }).click();
check("suggestion writes nothing", (await text()) === before);
await page.keyboard.press("Control+j");
await page.keyboard.press("Control+e");

await page.screenshot({ path: "smoke.png" });
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
