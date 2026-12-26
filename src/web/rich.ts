// Bullet editor: shows bold / underline / italic as formatting while the stored value stays in the CV's markup.
import { parse, runsToMarkup, type Run, type Style } from "../server/markup";

const TAG: Record<Style, "b" | "u" | "i"> = { bold: "b", underline: "u", italic: "i" };
const COMMAND: Record<Style, string> = { bold: "bold", underline: "underline", italic: "italic" };
const KEY: Record<string, Style> = { b: "bold", u: "underline", i: "italic" };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

type Nodes = NonNullable<ReturnType<typeof parse>>;
const toDOM = (nodes: Nodes): Node[] => nodes.map((n) => {
  if (typeof n === "string") return document.createTextNode(n);
  const el = document.createElement(TAG[n.cmd]);
  el.append(...toDOM(n.kids));
  return el;
});

/** Markup as formatted nodes, for reading. */
export const formatted = (markup: string): Node[] => {
  const tree = parse(markup);
  return tree ? toDOM(tree) : [document.createTextNode(markup)];
};

/** Formatted text runs from whatever markup the browser's editing commands produced. */
function toRuns(node: Node, styles: Set<Style>, out: Run[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push({ text: (node.textContent ?? "").replace(/\s/g, " "), styles: [...styles] });
    return;
  }
  const el = node as HTMLElement;
  const next = new Set(styles);
  const set = (s: Style, on: boolean) => (on ? next.add(s) : next.delete(s));
  if (el.tagName === "B" || el.tagName === "STRONG") set("bold", true);
  if (el.tagName === "I" || el.tagName === "EM") set("italic", true);
  if (el.tagName === "U") set("underline", true);
  const { fontWeight, fontStyle, textDecorationLine } = el.style;
  if (fontWeight) set("bold", fontWeight === "bold" || Number(fontWeight) >= 600);
  if (fontStyle) set("italic", fontStyle === "italic");
  if (textDecorationLine.includes("underline")) set("underline", true);
  for (const child of el.childNodes) toRuns(child, next, out);
}

// execCommand is deprecated but is still the one way to toggle a style on a selection with native undo, in every browser.
// It fires "input" on the editor, which is how the change gets saved.
function apply(style: Style) {
  document.execCommand("styleWithCSS", false, "false");
  document.execCommand(COMMAND[style]);
}

/**
 * Styles chosen with nothing selected, for what is typed next. Browsers differ in remembering this themselves (and can
 * forget it), so it is kept here and put on the first characters typed, which what follows then carries on from.
 */
let pending: { at: Node; offset: number; styles: Partial<Record<Style, boolean>> } | null = null;
const waiting = () => {
  const s = getSelection();
  return pending && s?.isCollapsed && s.anchorNode === pending.at && s.anchorOffset === pending.offset ? pending : null;
};
const isOn = (style: Style) => waiting()?.styles[style] ?? document.queryCommandState(COMMAND[style]);

function toggle(style: Style) {
  const s = getSelection();
  if (!s?.anchorNode || !s.isCollapsed) return apply(style);
  pending = { at: s.anchorNode, offset: s.anchorOffset, styles: { ...waiting()?.styles, [style]: !isOn(style) } };
  toolbars.forEach((update) => update());
}

/** Gives the text just typed the styles that were waiting for it. */
function styleTyped(e: InputEvent) {
  const chosen = pending, s = getSelection();
  if (!chosen || !e.data || e.isComposing || (e.inputType !== "insertText" && e.inputType !== "insertCompositionText")) return;
  pending = null;
  if (!s?.isCollapsed) return;
  for (let i = 0; i < e.data.length; i++) s.modify("extend", "backward", "character");
  for (const [style, on] of Object.entries(chosen.styles) as [Style, boolean][]) if (document.queryCommandState(COMMAND[style]) !== on) apply(style);
  s.collapseToEnd();
}

const toolbars = new Set<() => void>();
document.addEventListener("selectionchange", () => toolbars.forEach((update) => update()));

/** B / U / I buttons for the editors inside `group`. It stays put, so nothing moves as focus goes from one to the next. */
export function formatToolbar(group: HTMLElement): HTMLElement {
  const tools = document.createElement("div");
  tools.className = "tools";
  const buttons = (Object.entries(KEY) as [string, Style][]).map(([key, style]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.tabIndex = -1; // keyboard users have the shortcuts
    b.disabled = true;
    b.title = `${style[0]!.toUpperCase()}${style.slice(1)} (${isMac ? "⌘" : "Ctrl+"}${key.toUpperCase()})`;
    b.setAttribute("aria-label", style);
    const face = document.createElement(TAG[style]);
    face.textContent = key.toUpperCase();
    b.append(face);
    b.onmousedown = (e) => e.preventDefault(); // keep the selection in the text
    b.onclick = () => toggle(style);
    tools.append(b);
    return [b, style] as const;
  });
  const update = () => {
    if (!group.isConnected) return void toolbars.delete(update);
    const active = document.activeElement;
    const editing = !!active && active.matches(".rich .text") && group.contains(active);
    for (const [b, style] of buttons) {
      b.disabled = !editing;
      b.setAttribute("aria-pressed", String(editing && isOn(style)));
    }
  };
  group.addEventListener("focusin", () => { toolbars.add(update); update(); });
  group.addEventListener("focusout", () => queueMicrotask(update));
  return tools;
}

export function richText(value: string, onChange: (markup: string) => void, label = "Bullet", placeholder = ""): HTMLElement {
  const box = document.createElement("div");
  box.className = "rich";
  const text = document.createElement("div");
  text.className = "text";
  text.contentEditable = "true";
  text.setAttribute("role", "textbox");
  text.setAttribute("aria-label", label);
  if (placeholder) text.dataset.placeholder = placeholder;
  text.append(...formatted(value));

  const changed = () => {
    const runs: Run[] = [];
    toRuns(text, new Set(), runs);
    const merged: Run[] = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (!r.text) continue;
      if (last && last.styles.join() === r.styles.join()) last.text += r.text;
      else merged.push(r);
    }
    onChange(runsToMarkup(merged));
  };
  // Deleting everything can leave a stray <br> behind, which would hide the placeholder.
  text.oninput = (e) => { if (!text.textContent) text.replaceChildren(); styleTyped(e as InputEvent); changed(); };
  text.onblur = () => { pending = null; };
  text.onkeydown = (e) => {
    if (e.key === "Enter") return e.preventDefault(); // a bullet is one paragraph
    const style = (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey ? KEY[e.key.toLowerCase()] : undefined;
    if (style) { e.preventDefault(); toggle(style); }
  };
  // Paste and drop as plain text, so no outside formatting or line breaks get in.
  const insert = (s: string | undefined) => { if (s) document.execCommand("insertText", false, s.replace(/\s*[\r\n]+\s*/g, " ")); };
  text.onpaste = (e) => { e.preventDefault(); insert(e.clipboardData?.getData("text/plain")); };
  text.ondrop = (e) => e.preventDefault();

  box.append(text);
  return box;
}
