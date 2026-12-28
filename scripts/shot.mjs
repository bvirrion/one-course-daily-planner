// Screenshots of the UI (text and view modes) with a realistic sample file, wide and narrow. Usage: node scripts/shot.mjs [url]
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
let pw;
try { pw = require("playwright-core"); } catch { pw = require(path.resolve(process.cwd(), "../node_modules/playwright-core")); }
const cache = path.join(homedir(), ".cache", "ms-playwright");
const dir = readdirSync(cache).find((d) => d.startsWith("chromium-"));
const executablePath = path.join(cache, dir, "chrome-linux64", "chrome");
const url = process.argv[2] ?? "http://localhost:1420/";
const out = process.env.SHOT_DIR ?? ".";

const d = new Date();
const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
const prev = new Date(monday); prev.setDate(monday.getDate() - 7);
const fmt = (x) => `${String(x.getDate()).padStart(2, "0")}/${String(x.getMonth() + 1).padStart(2, "0")}/${String(x.getFullYear()).slice(2)}`;
const wd = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][(d.getDay() + 6) % 7];
const sample = `Backlog

- OPS-17: Cleanup old test servers - 1h
- WEB-3: Write sign-up form - 1h
- ADM-3: Write first documentation - 1h

Week ${fmt(monday)}

${wd}

- APP: Daily + Sprint plan - 1h

- OPS-42: Renew certificates - 30min  // Done
- OPS-17: Cleanup old test servers - 1h

- WEB: Implement search from menu - 2h  // In Progress
- WEB-8: Implement dark mode - 2h
- WEB: Meeting with Alice @16:00 - 1h

- Do team weekly - 15min  // Done
- DOC-14: Publish first help pages - 2h
- DOC-16: Translate user guide chapter 4 - 1h  // Cancelled

Week ${fmt(prev)}

Monday

- APP: Do daily (and help Bob test imports) - 1h  // Done
- APP-12: Recontact supplier - 30min  // Done
- OPS-41: Improve backup logs - 2h  // Done
- DOC-10: Automate screenshots - 2h  // Done

Tuesday

- APP: Do planning meeting - 2h30  // Done
- DOC-6: Create style guide v1 - 2h  // Done
`;

const browser = await pw.chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
for (const [name, w, h] of [["wide", 1240, 820], ["narrow", 620, 720]]) {
  for (const mode of ["text", "view"]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    page.on("pageerror", (e) => console.error("PAGE ERROR:", e.message));
    await page.goto(url);
    await page.evaluate((m) => {
      localStorage.clear();
      localStorage.setItem("daily-planner.settings", JSON.stringify({ mode: m }));
    }, mode);
    await page.goto(url);
    await page.waitForSelector(mode === "text" ? ".cm-editor" : ".viewmode");
    await page.evaluate((t) => window.__planner.restore(window.__planner.activeTab.value, t), sample);
    await page.waitForTimeout(600);
    console.log(name, mode, "status:", (await page.locator("footer.statusbar").textContent()).replace(/\s+/g, " ").trim());
    await page.screenshot({ path: path.join(out, `shot-${mode}-${name}.png`) });
    await page.close();
  }
}
await browser.close();
