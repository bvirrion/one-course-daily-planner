/**
 * Editor for the recurring-events file (Schedules mode): plain text with its
 * own undo history, the planner look (key, @time chip, duration), the day list
 * shown as a Mon…Sun strip at the end of each line, and bad lines tinted red
 * with the reason.
 */
import { Annotation, type EditorState, type Extension, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType, drawSelection, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { parseDaySpec, parseScheduleLine } from "@/core/schedule";
import { plannerTheme } from "./theme";

/** Marks changes that came from the tab state (reload), not from typing. */
export const scheduleExternal = Annotation.define<boolean>();

const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

class DaysWidget extends WidgetType {
  constructor(
    readonly days: number[],
    readonly time: string,
  ) {
    super();
  }
  override eq(o: DaysWidget): boolean {
    return o.days.join() === this.days.join() && o.time === this.time;
  }
  toDOM(): HTMLElement {
    const w = document.createElement("span");
    w.className = "cm-s-strip";
    w.title = `${this.time} on ${this.days.length === 7 ? "every day" : this.days.map((d) => NAMES[d]).join(", ")}`;
    LETTERS.forEach((l, i) => {
      const d = document.createElement("i");
      d.textContent = l;
      if (this.days.includes(i)) d.className = "on";
      w.appendChild(d);
    });
    return w;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class ErrorWidget extends WidgetType {
  constructor(readonly reason: string) {
    super();
  }
  override eq(o: ErrorWidget): boolean {
    return o.reason === this.reason;
  }
  toDOM(): HTMLElement {
    const w = document.createElement("span");
    w.className = "cm-s-why";
    w.textContent = this.reason;
    return w;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const ANCHOR_G = /(^|\s)(@\d{1,2}(?:[:h]\d{2}|h)?)(?=$|[\s,.;)])/gi;
const DUR_G = /(?<=\s[-–—]\s)(\d+(?:[.,]\d+)?\s*h(?:\d{1,2}(?:min|m)?)?|\d+\s*(?:min|m))(?=$|\s)/gi;
const PREFIX = /^(\s*(?:[-*]\s+)?)([A-Z][A-Z0-9]*(?:-\d+)?)(\s*[:,])/;
const LAST_SEG = /\s[-–—]\s(?!.*\s[-–—]\s)(.+)$/;

const mark = (cls: string) => Decoration.mark({ class: cls });

function decorate(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const text = line.text;
    if (!text.trim()) continue;
    if (/^\s*(#|\/\/)/.test(text)) {
      out.push(Decoration.line({ class: "cm-s-comment" }).range(line.from));
      continue;
    }
    const parsed = parseScheduleLine(text);
    const p = PREFIX.exec(text);
    if (p) {
      const from = line.from + p[1]!.length;
      out.push(mark(/-\d+$/.test(p[2]!) ? "cm-p-key" : "cm-p-proj").range(from, from + p[2]!.length));
    }
    for (const m of text.matchAll(ANCHOR_G)) {
      const from = line.from + m.index! + m[1]!.length;
      out.push(mark("cm-p-anchor").range(from, from + m[2]!.length));
    }
    for (const m of text.matchAll(DUR_G)) {
      const from = line.from + m.index!;
      out.push(mark("cm-p-dur").range(from, from + m[0].length));
    }
    const seg = LAST_SEG.exec(text);
    if (seg && parseDaySpec(seg[1]!)) {
      const from = line.from + seg.index + seg[0].length - seg[1]!.length;
      out.push(mark("cm-s-days").range(from, line.to));
    }
    if (parsed?.ok) {
      out.push(Decoration.widget({ widget: new DaysWidget(parsed.days, parsed.anchor), side: 1 }).range(line.to));
    } else if (parsed) {
      out.push(Decoration.line({ class: "cm-s-err" }).range(line.from));
      out.push(Decoration.widget({ widget: new ErrorWidget(parsed.reason), side: 1 }).range(line.to));
    }
  }
  return Decoration.set(out, true);
}

const decorations = StateField.define<DecorationSet>({
  create: decorate,
  update: (deco, tr) => (tr.docChanged ? decorate(tr.state) : deco),
  provide: (f) => EditorView.decorations.from(f),
});

const scheduleTheme = EditorView.theme({
  ".cm-line.cm-s-comment": { color: "#9aa5b1", fontStyle: "italic" },
  ".cm-line.cm-s-err": { background: "rgba(239, 71, 111, 0.07)", textDecoration: "underline wavy rgba(239, 71, 111, 0.5)", textUnderlineOffset: "4px" },
  ".cm-s-days": { color: "var(--oc-dark-blue)", fontWeight: "600" },
  ".cm-s-why": {
    marginLeft: "14px",
    fontFamily: "var(--sans)",
    fontSize: "11.5px",
    fontWeight: "700",
    color: "var(--red-d)",
    background: "rgba(239, 71, 111, 0.1)",
    borderRadius: "999px",
    padding: "1px 8px",
    userSelect: "none",
  },
  ".cm-s-strip": {
    display: "inline-flex",
    gap: "2px",
    marginLeft: "14px",
    verticalAlign: "middle",
    position: "relative",
    top: "-1px",
    userSelect: "none",
  },
  ".cm-s-strip i": {
    fontStyle: "normal",
    width: "15px",
    height: "15px",
    lineHeight: "15px",
    textAlign: "center",
    borderRadius: "4px",
    fontFamily: "var(--sans)",
    fontSize: "9.5px",
    fontWeight: "800",
    color: "#b3bec9",
    background: "rgba(31, 36, 48, 0.05)",
  },
  ".cm-s-strip i.on": { color: "#fff", background: "var(--oc-dark-blue)" },
});

export function scheduleExtensions(onText: (text: string) => void): Extension {
  return [
    lineNumbers(),
    history(),
    highlightSpecialChars(),
    drawSelection(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    search({ top: true }),
    keymap.of([...historyKeymap, ...searchKeymap, indentWithTab, ...defaultKeymap]),
    decorations,
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.annotation(scheduleExternal))) onText(u.state.doc.toString());
    }),
    plannerTheme,
    scheduleTheme,
  ];
}
