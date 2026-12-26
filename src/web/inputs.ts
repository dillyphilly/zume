// Form controls that enter a value in the shape the CV wants: month picker, phone and URL tidying, chips.
import { anchorPopover } from "./ui";
import { editPhone, formatPhone } from "../shared/phone";
import { MONTHS, parseDate, formatDate, readDate, monthsStarting, type DateMode } from "../shared/date-entry";
export { formatDate, type DateMode };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}) => Object.assign(document.createElement(tag), props);
const btn = (text: string, onclick: () => void, className = "") => el("button", { type: "button", textContent: text, className, onclick });

/**
 * A date that can be typed ("Mar 2024", "03/2024", "present") or picked from the calendar under the box. Typing narrows
 * the calendar. Down moves into it, arrows move around it, Enter picks and Escape closes.
 */
export function datePicker(opts: { mode: DateMode; label: string; present?: boolean; get: () => string; set: (v: string) => void }) {
  const { mode } = opts;
  const input = el("input", { type: "text", autocomplete: "off", ariaLabel: opts.label, placeholder: mode === "year" ? "e.g. 2024" : "e.g. Mar 2024", value: formatDate(opts.get()) });
  const toggle = el("button", { type: "button", className: "cal-toggle", tabIndex: -1, ariaLabel: `Calendar for ${opts.label}`, textContent: "▾" });
  const pop = el("div", { className: "calendar", popover: "manual" });
  const box = el("span", { className: "datebox" });
  box.append(input, toggle, pop);
  anchorPopover(pop, input);
  let year = new Date().getFullYear();
  const isOpen = () => pop.matches(":popover-open");
  const close = () => { if (isOpen()) pop.hidePopover(); };
  const store = (v: string) => { if (v !== opts.get()) opts.set(v); };
  /** Takes what is in the box. Anything unreadable is kept, so the form can say what is wrong with it. */
  const commit = () => {
    const typed = input.value.trim();
    store(typed ? readDate(typed, mode, { present: opts.present, short: true }) ?? typed : "");
    input.value = formatDate(opts.get());
  };
  const pick = (v: string) => { input.value = formatDate(v); store(v); close(); input.focus(); close(); };

  function draw() {
    const typed = input.value.trim().toLowerCase();
    const chosen = parseDate(opts.get());
    const word = /^[a-z]+/.exec(typed)?.[0] ?? "";
    const number = /^(\d{1,2})(?=[-/. ]|$)/.exec(typed)?.[1];
    const narrowed = word ? monthsStarting(word) : number && Number(number) >= 1 && Number(number) <= 12 ? [Number(number) - 1] : null;
    const first = year - (year % 12);
    const head = el("div", { className: "cal-head" });
    const step = (by: number) => { year += by * (mode === "year" ? 12 : 1); draw(); };
    head.append(Object.assign(btn("‹", () => step(-1)), { ariaLabel: "Earlier" }),
      el("strong", { textContent: mode === "year" ? `${first} – ${first + 11}` : String(year) }),
      Object.assign(btn("›", () => step(1)), { ariaLabel: "Later" }));
    const grid = el("div", { className: "cal-grid" });
    if (mode === "year") {
      for (let y = first; y < first + 12; y++) grid.append(btn(String(y), () => pick(String(y)), chosen?.y === y ? "on" : String(y).startsWith(typed) ? "" : "dim"));
    } else {
      MONTHS.forEach((name, m) => grid.append(btn(name, () => pick(mode === "month" ? `${year}-${String(m + 1).padStart(2, "0")}` : `${name} ${year}`),
        chosen?.y === year && chosen.m === m ? "on" : narrowed && !narrowed.includes(m) ? "dim" : "")));
    }
    const foot = el("div", { className: "cal-foot" });
    if (mode === "text") foot.append(btn("Year only", () => pick(String(year))));
    if (opts.present) foot.append(btn("Present (current)", () => pick("present"), opts.get() === "present" ? "on" : ""));
    foot.append(btn("Clear", () => pick("")));
    pop.replaceChildren(head, grid, foot);
  }
  const open = () => {
    year = parseDate(opts.get())?.y ?? year;
    draw();
    if (!isOpen()) pop.showPopover();
  };

  input.addEventListener("focus", () => { open(); input.select(); });
  input.addEventListener("click", open);
  toggle.onclick = () => (isOpen() ? close() : (input.focus(), open()));
  input.addEventListener("input", (e) => {
    if (!(e instanceof InputEvent)) return;
    const done = readDate(input.value, mode, { present: opts.present });
    if (done) store(done);
    year = Number(/\d{4}/.exec(input.value)?.[0]) || year;
    open();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commit(); close(); }
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation(); // or the calendar would take this press too and move on a row
      open();
      (pop.querySelector<HTMLElement>(".cal-grid .on") ?? pop.querySelector<HTMLElement>(".cal-grid button:not(.dim)"))?.focus();
    } else if (e.key === "Tab") close(); // on to the next field, not through the calendar
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) { e.preventDefault(); e.stopPropagation(); input.focus(); close(); return; }
    const cells = [...pop.querySelectorAll<HTMLElement>(".cal-grid button")];
    const at = cells.indexOf(document.activeElement as HTMLElement);
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    if (at < 0 || !by) return;
    e.preventDefault();
    const to = at + by;
    if (to >= 0 && to < cells.length) return cells[to]!.focus();
    year += Math.sign(by) * (mode === "year" ? 12 : 1); // off the edge: the next year
    draw();
    pop.querySelectorAll<HTMLElement>(".cal-grid button")[(to + 12) % 12]?.focus();
  });
  pop.addEventListener("mousedown", (e) => e.preventDefault()); // the cursor stays in the box
  box.addEventListener("focusout", (e) => {
    if (e.relatedTarget instanceof Node && box.contains(e.relatedTarget)) return;
    close();
    commit();
  });
  return box;
}

/**
 * Digits in, punctuation added: every edit goes through editPhone, which sets the value and the cursor. A whole number
 * with its country code, pasted or autofilled, is handed to `full` to be split between the two fields.
 */
export function phoneEntry(input: HTMLInputElement, o: { intl: () => boolean; changed: () => void; full: (raw: string) => void }) {
  input.inputMode = "tel";
  const isFull = (text: string) => text.trim().startsWith("+") && text.replace(/\D/g, "").length >= 8;
  input.addEventListener("beforeinput", (e) => {
    if (!/^(insert|delete)/.test(e.inputType) || e.isComposing) return;
    e.preventDefault();
    const data = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
    if (isFull(data)) return o.full(data);
    const next = editPhone(input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0, e.inputType, data, o.intl());
    if (next.value !== input.value) { input.value = next.value; o.changed(); }
    input.setSelectionRange(next.caret, next.caret);
  });
  // Autofill and undo change the value without the event above.
  input.addEventListener("input", () => {
    if (isFull(input.value)) return o.full(input.value);
    input.value = o.intl() ? input.value.replace(/[^\d ]/g, "") : formatPhone(input.value);
    o.changed();
  });
}
/** A bare "3.8" is shown on the usual scale: "3.8/4.0". */
export const formatGPA = (raw: string) => (/^[0-4]\.\d{1,2}$/.test(raw.trim()) && Number(raw) <= 4 ? `${raw.trim()}/4.0` : raw);

/** Splits at commas and line breaks, except inside brackets: "AWS (S3, EC2), Git" is two items. Keeps empty parts. */
function split(text: string) {
  const out = [""];
  let depth = 0;
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "\n" || (c === "," && depth <= 0)) out.push("");
    else out[out.length - 1] += c;
  }
  return out;
}
export const splitItems = (text: string) => split(text).map((s) => s.trim()).filter(Boolean);

/** A list of short items as removable chips. Enter or a comma adds one; Backspace in an empty box takes the last back. */
export function chips(opts: { label: string; get: () => string[]; set: (v: string[]) => void; suggestions?: () => readonly string[] }) {
  const box = el("div", { className: "chips" });
  const input = el("input", { placeholder: "Type and press Enter", ariaLabel: opts.label });
  const items = () => opts.get().filter(Boolean);
  const change = (next: string[]) => { opts.set(next); draw(); };
  const commit = () => {
    const added = splitItems(input.value);
    input.value = "";
    if (added.length) change([...items(), ...added]);
  };
  // The box itself stays put: taking a focused input out of the page, even briefly, would blur it.
  box.append(input);
  const offers = el("div", { className: "offers" });
  const offer = () => {
    const have = new Set(items().map((i) => i.toLowerCase()));
    offers.replaceChildren(...(opts.suggestions?.() ?? []).filter((s) => !have.has(s.toLowerCase()))
      .map((s) => btn(`+ ${s}`, () => change([...items(), s]))));
  };
  function draw() {
    box.querySelectorAll(".chip").forEach((c) => c.remove());
    input.before(...items().map((item, i) => {
      const chip = el("span", { className: "chip", textContent: item });
      chip.append(Object.assign(btn("×", () => { change(items().filter((_, n) => n !== i)); input.focus(); }), { ariaLabel: `Remove ${item}` }));
      return chip;
    }));
    offer();
  }
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); commit(); }
    else if (e.key === "Backspace" && !input.value) change(items().slice(0, -1));
  });
  // A typed or pasted comma ends an item, unless it is inside brackets.
  input.addEventListener("input", () => {
    const parts = split(input.value);
    if (parts.length < 2) return;
    input.value = parts.pop()!.trimStart();
    const added = parts.map((s) => s.trim()).filter(Boolean);
    if (added.length) change([...items(), ...added]);
  });
  input.addEventListener("blur", commit);
  draw();
  const wrapper = el("div", { className: "chipbox" });
  wrapper.append(box, offers);
  // Suggestions depend on the category's name, which may change.
  wrapper.addEventListener("refresh", offer);
  return wrapper;
}

/**
 * A text box with suggestions underneath. Anything may be typed; the list narrows as you do. Arrows move, Enter or a
 * click picks, Escape closes.
 */
export interface Option { value: string; label: string }
/** `options` are either plain strings, or a search that returns what to show; then the best match is ready for Enter. */
export function combobox(input: HTMLInputElement, options: readonly string[] | ((typed: string) => Option[])) {
  const id = `combo-${Math.random().toString(36).slice(2, 8)}`;
  const list = el("ul", { id, className: "options", role: "listbox", hidden: true });
  for (const [k, v] of [["role", "combobox"], ["aria-autocomplete", "list"], ["aria-controls", id], ["aria-expanded", "false"], ["autocomplete", "off"]]) input.setAttribute(k!, v!);
  let shown: Option[] = [];
  let active = -1;
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
    if (active >= 0) input.setAttribute("aria-activedescendant", `${id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
    list.children[active]?.scrollIntoView({ block: "nearest" });
  };
  const close = () => { list.hidden = true; active = -1; input.setAttribute("aria-expanded", "false"); mark(); };
  const pick = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    close();
  };
  // `all` lists everything, so reopening a filled box still offers the other choices.
  const open = (all: boolean) => {
    const typed = all ? "" : input.value.trim().toLowerCase();
    const search = typeof options === "function";
    shown = search ? options(typed) : options.filter((o) => o.toLowerCase().includes(typed)).map((o) => ({ value: o, label: o }));
    if (!shown.length || (!search && shown.length === 1 && shown[0]!.value.toLowerCase() === typed)) return close();
    active = !search ? -1 : all ? shown.findIndex((o) => o.value === input.value) : 0;
    list.replaceChildren(...shown.map(({ value, label }, i) => {
      const li = el("li", { id: `${id}-${i}`, role: "option", textContent: label });
      li.onmousedown = (e) => e.preventDefault(); // keep the cursor in the box
      li.onclick = (e) => { e.preventDefault(); pick(value); };
      return li;
    }));
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    mark();
  };
  input.addEventListener("focus", () => open(true));
  input.addEventListener("click", () => { if (list.hidden) open(true); });
  input.addEventListener("input", (e) => { if (e instanceof InputEvent) open(false); }); // not for our own event from pick()
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) return open(true);
      active = (active + (e.key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + shown.length) % shown.length;
      mark();
    } else if (e.key === "Enter" && !list.hidden && active >= 0) { e.preventDefault(); pick(shown[active]!.value); }
    else if (e.key === "Escape" && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") close();
  });
  const box = el("span", { className: "control combo" });
  box.append(input, list);
  return box;
}
