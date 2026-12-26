// The CV tab: view and edit the structured CV, upload a PDF, browse versions. No framework; all text goes in via textContent.
import { ALL_SECTIONS, DATED_SECTIONS, SECTION_LABELS, EDUCATION_LEVELS, type SectionKey } from "../shared/schema";
import { richText, formatToolbar } from "./rich";
import { confirmDialog, anchorPopover } from "./ui";
import { createHistory } from "./history";
import { searchCountries, countryFor, COUNTRIES } from "./countries";
import { datePicker, chips, combobox, formatDate, phoneEntry, formatGPA, type DateMode } from "./inputs";
import { splitPhone, joinPhone, formatPhone } from "../shared/phone";
import { checkCV, normalizeCV, isBlank, formatURL, type Problem } from "../shared/cv-check";
import { PROFILE_QUESTIONS, SKILL_TEMPLATES, BULLET_QUESTIONS } from "../shared/guides";
import { cvStrength, type Target } from "./strength";

type Data = any;
interface Meta { id: number; name: string; created_at: string; updated_at: string | null; source: string; has_pdf: boolean; active: boolean }
interface Pending { id: string; filename: string; status: "reading" | "ready" | "error"; error: string | null; data: Data; flags: Problem[]; missing: string[] }

const root = document.getElementById("cv")!;
const state = {
  versions: [] as Meta[],
  /** What the form shows: a saved version (`viewing`, null before the first one exists) or an upload draft. */
  mode: "version" as "version" | "draft",
  viewing: null as number | null,
  /** When the version on screen was last saved, as loaded. */
  updatedAt: null as string | null,
  data: null as Data,
  pending: null as Pending | null,
  /** What still blocks saving, recomputed on every change. */
  problems: [] as Problem[],
  /** The content as loaded, to tell whether anything has changed. */
  baseline: "",
  notice: "",
  error: "",
};
let pollTimer: ReturnType<typeof setTimeout> | null = null;

async function api(path: string, opts?: RequestInit): Promise<any> {
  const r = await fetch(path, opts);
  const body: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || r.statusText), { body, status: r.status });
  return body;
}

// ---------- tiny DOM helpers ----------
type Child = Node | string | null | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  for (const k of kids) if (k || k === "") el.append(k);
  return el;
}
const button = (label: string, onclick: () => void, cls = "secondary") => h("button", { type: "button", className: cls, onclick }, label);

/** What would be saved, so blank rows, stray spaces and typing something then undoing it aren't changes. */
const fingerprint = (data: unknown) => JSON.stringify(normalizeCV(data));
const changed = () => !!state.data && fingerprint(state.data) !== state.baseline;

// ---------- live checking ----------
/** Links, skill categories and new entries have no id yet; problems are traced back to them with a temporary one. */
const tempKeys = new WeakMap<object, string>();
let tempCount = 0;
const keyOf = (o: any): string => o.id ?? tempKeys.get(o) ?? (tempKeys.set(o, `tmp-${++tempCount}`), tempKeys.get(o)!);

/** The same rules the server saves by. A required section with nothing in it lists what its blank entry still needs. */
function check(d: Data): Problem[] {
  const tag = (list: any[], mark: "id" | "_k", required = false) => {
    const nothing = list.every((x) => isBlank(x));
    return list.map((x, i) => ({ ...x, [mark]: keyOf(x), ...(required && nothing && i === 0 ? { _keep: true } : {}) }));
  };
  return checkCV(normalizeCV({
    ...d,
    contact: { ...d.contact, links: tag(d.contact.links, "_k") },
    education: tag(d.education, "id"),
    skills_pool: { categories: tag(d.skills_pool.categories, "_k") },
    sections: Object.fromEntries(ALL_SECTIONS.map((k) => [k, tag(d.sections[k], "id", k === "experience")])),
  }));
}

/** Parts of the form that change as it is filled in, without redrawing it (which would lose the cursor). */
let watchers: (() => void)[] = [];
const watch = (fn: () => void) => void watchers.push(fn);
function refresh() {
  if (!state.data) return;
  state.problems = check(state.data);
  for (const fn of watchers) fn();
  updateSave();
  updateHistory();
  showStatus();
}

let saveButton: HTMLButtonElement | null = null;
/** An upload can always be saved; a version only when something differs. */
const updateSave = () => { if (saveButton) saveButton.disabled = state.problems.length > 0 || (state.mode === "version" && !changed()); };

// ---------- undo and redo ----------
const history = createHistory(fingerprint);
let undoButton: HTMLButtonElement | null = null;
let redoButton: HTMLButtonElement | null = null;
/** After a save the steps are kept, so it can still be undone. */
let keepHistory = false;
const updateHistory = () => { if (undoButton) undoButton.disabled = !history.can(-1); if (redoButton) redoButton.disabled = !history.can(1); };
function travel(by: 1 | -1) {
  (document.activeElement as HTMLElement | null)?.blur(); // commit what is being typed first
  const data = history.step(by);
  if (!data) return;
  // Entries without an id yet are new objects after this, so open drawers are carried over by position.
  const cards = () => [...root.querySelectorAll<HTMLDetailsElement>("details[data-section]")].map((s) => [...s.querySelectorAll<HTMLDetailsElement>("details.card")]);
  const before = cards().map((list) => list.map((c) => c.open));
  state.data = data;
  state.notice = state.error = "";
  render();
  cards().forEach((list, i) => list.forEach((c, n) => { c.open = before[i]?.[n] ?? true; }));
}

/** The line under the version name. A message borrows it for a few seconds, so nothing moves when one appears. */
let status: HTMLElement | null = null;
let statusText = "";
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
function showStatus() {
  if (!status) return;
  const n = state.problems.length;
  const todo = !state.notice && n > 0;
  status.textContent = status.title = state.notice || (n ? `${n} required ${n === 1 ? "field" : "fields"} left · show` : statusText);
  status.classList.toggle("ok", !!state.notice);
  status.classList.toggle("todo", todo);
  status.onclick = todo ? goToProblem : null;
  status.onkeydown = todo ? (e) => { if (e.key === "Enter") goToProblem(); } : null;
  status.tabIndex = todo ? 0 : -1;
}
/** The controls the "Next" tip is pointing at now. */
let nextTargets: HTMLElement[] = [];
/**
 * Opens whatever hides a control, brings it to the middle of the view (clear of the header) and puts the cursor there.
 * Sent to a "+" button, it presses it and goes on to the first thing to fill in.
 */
function goTo(el: HTMLElement | undefined | null, made = false) {
  if (!el) return;
  if (el.dataset.add && !el.hidden && !made) {
    el.click(); // redraws the form, with the new targets
    return goTo(nextTargets[0], true);
  }
  for (let d = el.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  el.scrollIntoView({ block: "center" });
  const control = "input, textarea, select, [contenteditable], button";
  const empty = el.querySelector<HTMLElement>(".bullet [contenteditable]:empty");
  const menu = el.querySelector<HTMLButtonElement>(":scope > button[popovertarget]");
  if (!empty && menu && !menu.hidden) { // its questions, with the first one ready
    menu.click();
    return menu.popoverTargetElement?.querySelector("button")?.focus({ preventScroll: true });
  }
  (el.matches(control) ? el : empty ?? el.querySelector<HTMLElement>(control))?.focus({ preventScroll: true });
}

/** While there is a tip, Tab moves to the next thing it asks for. Shift+Tab moves as it always does. */
function tabToNext(e: KeyboardEvent) {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !nextTargets.length) return;
  const from = document.activeElement as HTMLElement | null;
  if (!from?.matches("input:not([type=checkbox]):not([type=file]), textarea, select, [contenteditable]")) return;
  from.blur(); // commits what was typed, which may move the tip on
  const open = nextTargets.filter((t) => {
    if (t.hidden) return false;
    if (!t.matches(".bullets")) return !t.contains(from);
    // "Add bullet" counts from inside its own list, once the box being left has something in it.
    const add = t.querySelector<HTMLButtonElement>(":scope > button[popovertarget]");
    return !(t.contains(from) && !((from as HTMLTextAreaElement).value ?? from.textContent)) && (!!add && !add.hidden || !!t.querySelector(".bullet [contenteditable]:empty"));
  });
  const next = open.find((t) => t.contains(from) || from.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) ?? open[0];
  if (!next) return from.focus(); // nothing else to point at, so Tab carries on from here
  e.preventDefault();
  goTo(next);
}
root.addEventListener("keydown", tabToNext, true);
const goToProblem = () => goTo(root.querySelector<HTMLElement>(".f.invalid"));
function notify(message: string) {
  if (noticeTimer) clearTimeout(noticeTimer);
  state.notice = message;
  showStatus();
  noticeTimer = setTimeout(() => { state.notice = ""; showStatus(); }, 4000);
}
const touch = () => {
  state.notice = "";
  const at = document.activeElement;
  history.record(state.data, at?.matches("input:not([type=checkbox]), textarea, [contenteditable]") ? at : null);
  refresh();
};

/** The controls a "Next" tip can point at, by the object they edit and a name. Rebuilt with the form. */
let spots = new WeakMap<object, Map<string, HTMLElement>>();
function spot<T extends HTMLElement>(of: object, name: string, el: T): T {
  (spots.get(of) ?? spots.set(of, new Map()).get(of)!).set(name, el);
  return el;
}
const find = (targets: Target[]) => targets.map(([of, name]) => spots.get(of)?.get(name)).filter((el): el is HTMLElement => !!el);

let fieldCount = 0;
/** A labelled control. `key` and `name` are where its problems are reported; required ones are marked from the start. */
function wrap(key: string, name: string, label: string, control: HTMLElement, o: { required?: boolean; wide?: boolean; hint?: string; value: () => string }) {
  const id = `cv-f${++fieldCount}`;
  const input = control.matches("input, textarea, select") ? control : control.querySelector<HTMLElement>("input, button");
  const msg = h("small", { className: "msg", id: `${id}-msg` });
  if (input) {
    input.id = id;
    input.setAttribute("aria-describedby", msg.id);
    if (o.required) input.setAttribute("aria-required", "true");
  }
  const el = h("div", { className: `f${o.wide ? " wide" : ""}${o.required ? " req" : ""}` },
    h("label", { htmlFor: id }, label, o.required ? h("b", { className: "star-req", ariaHidden: "true" }, " *") : null, o.hint ? ` (${o.hint})` : ""), control, msg);
  watch(() => {
    const p = state.problems.find((x) => x.key === key && x.field === name);
    msg.textContent = !p ? "" : o.value().trim() ? p.message : "Required";
    el.classList.toggle("invalid", !!p);
    input?.setAttribute("aria-invalid", String(!!p));
  });
  return el;
}

interface FieldOptions {
  key?: string; required?: boolean; wide?: boolean; placeholder?: string;
  type?: "email" | "url"; inputMode?: "decimal"; autocomplete?: string; suggestions?: string[];
  /** Tidies the value when the field is left. */
  format?: (v: string) => string;
}
function field(obj: any, name: string, label: string, o: FieldOptions = {}) {
  const input = h("input", { type: o.type ?? "text", value: obj[name] ?? "", placeholder: o.placeholder ?? "" });
  if (o.inputMode) input.inputMode = o.inputMode;
  if (o.autocomplete) input.setAttribute("autocomplete", o.autocomplete);
  const save = () => { obj[name] = input.value; touch(); };
  input.oninput = save;
  if (o.format) input.onchange = () => { input.value = obj[name] = o.format!(input.value); touch(); };
  const control = o.suggestions ? combobox(input, o.suggestions) : h("span", { className: "control" }, input);
  return spot(obj, name, wrap(o.key ?? keyOf(obj), name, label, control, { ...o, value: () => input.value }));
}

/** The country picked: codes are shared, and one picked before there is a number isn't stored. */
const picked = new WeakMap<object, { code: string; iso: string }>();
const shownAs = (code: string, iso?: string) => { const found = countryFor(code, iso); return found ? `${found.flag} ${code}` : code; };
/** The country code and the number, edited apart and stored together. */
function phoneFields(c: any) {
  const start = splitPhone(c.phone ?? "");
  const kept = picked.get(c);
  let dial = c.phone ? start.code : kept?.code ?? "+1";
  const code = h("input", { type: "text", value: shownAs(dial, kept?.iso) });
  const box = combobox(code, (typed) => searchCountries(typed).map((x) => ({ value: `${x.flag} ${x.code}`, label: `${x.flag}  ${x.name}  ${x.code}` })));
  box.classList.add("countries");
  const number = h("input", { type: "text", value: start.number });
  number.setAttribute("autocomplete", "tel-national");
  const intl = () => dial !== "+1";
  const hint = () => { number.placeholder = intl() ? "Number" : "(555) 123-4567"; };
  const save = () => { c.phone = joinPhone(dial, number.value); touch(); };
  const setCode = (next: string, iso?: string) => {
    dial = next;
    picked.set(c, { code: next, iso: iso ?? countryFor(next)?.iso ?? "" });
    code.value = shownAs(next, iso);
    hint();
    const d = number.value.replace(/\D/g, "");
    number.value = intl() ? number.value.replace(/[^\d ]/g, "") : formatPhone(d);
    save();
  };
  /** A choice from the list, which reads "🇩🇪 +49". */
  const choose = () => {
    const [flag, chosen] = code.value.split(" ");
    const country = COUNTRIES.find((x) => x.flag === flag && x.code === chosen);
    if (country) setCode(country.code, country.iso);
  };
  code.addEventListener("focus", () => code.select());
  code.addEventListener("input", (e) => { if (!(e instanceof InputEvent)) choose(); });
  // Left half typed: take the best match, or put back what was there.
  code.addEventListener("blur", () => {
    const typed = code.value.trim();
    if (typed === shownAs(dial, picked.get(c)?.iso)) return;
    const best = typed ? searchCountries(typed)[0] : undefined;
    if (best) setCode(best.code, best.iso);
    else code.value = shownAs(dial, picked.get(c)?.iso);
  });
  phoneEntry(number, {
    intl,
    changed: save,
    full: (raw) => { const p = splitPhone(raw); number.value = ""; setCode(p.code); number.value = p.number; save(); },
  });
  hint();
  const el = h("div", { className: "phone" },
    wrap("contact", "code", "Country code", box, { value: () => dial }),
    spot(c, "phone", wrap("contact", "phone", "Phone", h("span", { className: "control" }, number), { value: () => number.value })));
  return el;
}

/** Controls that aren't inputs announce a change themselves, so entry headings and counts follow. */
const announce = (el: HTMLElement) => { el.dispatchEvent(new Event("input", { bubbles: true })); touch(); };
function dateField(obj: any, name: string, label: string, mode: DateMode, o: { required?: boolean; present?: boolean } = {}) {
  const control: HTMLElement = datePicker({ mode, label, present: o.present, get: () => obj[name] ?? "", set: (v) => { obj[name] = v; announce(control); } });
  return spot(obj, name, wrap(keyOf(obj), name, label, control, { ...o, value: () => obj[name] ?? "" }));
}
function chipField(obj: any, name: string, label: string, o: { required?: boolean; suggestions?: () => readonly string[] } = {}) {
  obj[name] ??= [];
  const control: HTMLElement = chips({ label, suggestions: o.suggestions, get: () => obj[name], set: (v) => { obj[name] = v; announce(control); } });
  if (o.suggestions) watch(() => control.dispatchEvent(new Event("refresh")));
  return spot(obj, name, wrap(keyOf(obj), name, label, control, { ...o, wide: true, value: () => (obj[name] ?? []).join() }));
}

/** A list of strings edited one per line. */
function lines(obj: any, name: string, label: string, o: { key?: string; hint?: string; required?: boolean } = {}) {
  const value: string[] = obj[name] ?? [];
  const area = h("textarea", { value: value.join("\n"), rows: Math.max(2, value.length + 1), oninput: (e: Event) => { obj[name] = (e.target as HTMLTextAreaElement).value.split("\n"); touch(); } });
  return wrap(o.key ?? keyOf(obj), name, label, area, { required: o.required, wide: true, hint: o.hint ?? "one per line", value: () => area.value });
}

/** Things an upload wants checked. */
const flagsFor = (keys: string[]) => (state.mode === "draft" ? state.pending?.flags.filter((p) => keys.includes(p.key)) ?? [] : []);
const notes = (key: string) => flagsFor([key]).map((p) => h("p", { className: "warn" }, `⚠ ${p.message}`));

/** What a closed drawer says about its insides: what is left to fill in, or that an upload wants checking. */
function badge(keys: () => string[], empty?: () => string) {
  const el = h("span", { className: "badge" });
  watch(() => {
    const all = keys();
    const n = state.problems.filter((p) => all.includes(p.key)).length;
    el.textContent = empty?.() || (n ? `${n} ${n === 1 ? "field" : "fields"} left` : flagsFor(all).length ? "⚠ check" : "");
    el.classList.toggle("need", !!(empty?.() || n)); // red for what is required, unlike a note to check something
  });
  return el;
}

/** `what` names a whole entry, which is asked about first if there is anything in it. Smaller things go at once. */
function removeButton(arr: any[], item: any, label = "Remove", what?: () => string) {
  return button(label, async () => {
    if (what && !isBlank(item) && !(await confirmDialog(`Remove ${what()}? You can undo this.`, "Remove"))) return;
    const i = arr.indexOf(item);
    if (i < 0) return;
    arr.splice(i, 1);
    touch();
    render();
  }, "secondary small");
}
/** Hidden while there is a blank one waiting to be filled in. */
function addButton(arr: any[], make: () => any, label: string) {
  const el = button(label, () => { const item = make(); open.set(item, true); arr.push(item); touch(); render(); }, "secondary small");
  el.dataset.add = "true";
  watch(() => { el.hidden = arr.some((x) => isBlank(x)); });
  return el;
}

/** Arrows move through a menu's choices instead of scrolling the page. */
function menuKeys(menu: HTMLElement, opener: HTMLElement) {
  const items = () => [...menu.querySelectorAll<HTMLElement>("button")];
  menu.addEventListener("toggle", () => { if (menu.matches(":popover-open")) items()[0]?.focus({ preventScroll: true }); });
  menu.addEventListener("keydown", (e) => {
    const all = items(), at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus({ preventScroll: true });
  });
  opener.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (!menu.matches(":popover-open")) menu.showPopover();
  });
}

/**
 * An entry's bullets. Where its section has questions, "Add bullet" offers them, and a bullet that answers one shows it.
 * Bullets written freely or imported are plain boxes.
 */
function bulletEditor(entry: any, section: string) {
  entry.bullets ??= [];
  const questions = BULLET_QUESTIONS[section] ?? [];
  const group = h("div", { className: "bullets" });

  const row = (b: any) => {
    const q = questions.find((x) => x.id === b.prompt);
    const box = richText(b.text ?? "", (markup) => { b.text = markup; touch(); }, q?.question ?? "Bullet", q?.example);
    spot(b, "box", box);
    return h("div", { className: q ? "answer" : "" }, q ? h("span", {}, q.question) : null,
      h("div", { className: "bullet" }, box, removeButton(entry.bullets, b, "✕")),
      b.facts?.length ? lines(b, "facts", "Supporting facts") : null, ...(b.id ? notes(b.id) : []));
  };
  const create = (prompt?: string) => {
    const b = prompt ? { prompt, text: "" } : { text: "" };
    entry.bullets.push(b);
    touch();
    render();
    find([[b, "box"]])[0]?.querySelector<HTMLElement>(".text")?.focus();
  };

  const add = button("+ Add bullet", () => { if (!questions.length) create(); }, "secondary small");
  const unused = questions.filter((q) => !entry.bullets.some((b: any) => b.prompt === q.id));
  let menu: HTMLElement | null = null;
  if (questions.length) {
    menu = h("div", { className: "actions prompts", popover: "auto" }, h("span", {}, "Start from a question"),
      ...unused.map((q) => button(q.question, () => create(q.id), "")), button("Write your own", () => create(), "own"));
    add.popoverTargetElement = menu;
    add.setAttribute("aria-haspopup", "true");
    anchorPopover(menu, add);
    menuKeys(menu, add);
  }
  watch(() => { add.hidden = entry.bullets.some((b: any) => isBlank(b.text)); });

  // append() would print a null, so the optional part is spread in.
  group.append(h("div", { className: "bullets-head" }, h("span", {}, "Bullets"), entry.bullets.length ? formatToolbar(group) : null),
    ...entry.bullets.map(row), add, ...(menu ? [menu] : []));
  return spot(entry, "bullets", group);
}

/**
 * The entry fields besides the title differ by section. `side` is printed on the right of the title, `under` beneath it.
 * Publications and languages normally have nothing under the title, so that box only shows if there is already text in it.
 */
interface Side { label: string; date?: DateMode; placeholder?: string; suggestions?: string[] }
const PLAIN_FIELDS: Record<string, { side: Side; under?: string; link?: boolean }> = {
  certifications: { side: { label: "Date", date: "text" }, under: "Issuing organization" },
  awards: { side: { label: "Year", date: "year" }, under: "Awarded by, and any details" },
  publications: { side: { label: "Publisher and year", placeholder: "e.g. WPI, 2024" }, link: true },
  patents: { side: { label: "Year", date: "year" }, under: "Patent number and office", link: true },
  test_scores: { side: { label: "Score", placeholder: "e.g. 1500" }, under: "Test date and details" },
  languages: {
    side: { label: "Proficiency or experience", placeholder: "Pick one or type your own",
      suggestions: ["Native or bilingual", "Full professional", "Professional working", "Limited working", "Elementary"] },
  },
};

/** Which drawers are open: sections by name, entries by id (or by object until they have one). */
const open = new Map<unknown, boolean>([["contact", true]]);
/** Opened on a blank form, so what has to be filled in is in front of you. */
const REQUIRED = new Set(["experience"]);
function drawer(key: unknown, props: Record<string, any>, ...kids: Child[]) {
  const el = h("details", props, ...kids);
  el.open = open.get(key) ?? (state.mode === "version" && state.viewing === null && REQUIRED.has(key as string));
  el.ontoggle = () => open.set(key, el.open);
  return el;
}

/** One collapsible entry inside a section. */
function card(item: any, describe: () => [string, string], ...kids: Child[]) {
  const title = h("span"), detail = h("small");
  const label = () => { [title.textContent, detail.textContent] = describe(); };
  label();
  const keys = () => [keyOf(item), ...(item.bullets ?? []).map((b: any) => b.id)];
  const el = drawer(item.id ?? item, { className: "card" }, h("summary", {}, title, detail, badge(keys)), ...(item.id ? notes(item.id) : []), ...kids);
  el.addEventListener("input", label);
  return el;
}

/** `entries` are the things the section holds, so the header can show a count and what is missing inside. */
function section(title: string, key: string, entries: any[] | null, ...kids: Child[]) {
  const keys = () => [key, ...(entries ?? []).flatMap((e) => [keyOf(e), ...(e.bullets ?? []).map((b: any) => b.id)]),
    ...(key === "contact" ? state.data.contact.links.map(keyOf) : [])];
  const count = h("span");
  const filled = () => (entries ?? []).filter((e) => !isBlank(e)).length;
  if (entries) watch(() => { const n = filled(); count.textContent = n ? ` (${n})` : " (empty)"; });
  // Only one job is needed; its blank entry's fields are not three separate things to add.
  const empty = key === "experience" ? () => (filled() ? "" : "1 job required") : undefined;
  const el = drawer(key, {}, h("summary", {}, title, count, badge(keys, empty)), ...notes(key), ...kids);
  el.dataset.section = key;
  return el;
}
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

/** Like an entry's bullets: each thing about you is added one at a time, from a question or written freely. */
function about(profile: any) {
  profile.answers ??= {};
  profile.facts ??= [];
  const group = h("div", { className: "bullets" });
  const asked = Object.keys(profile.answers).map((id) => PROFILE_QUESTIONS.find((q) => q.id === id)).filter((q) => !!q);
  const values = () => [...Object.values<string>(profile.answers), ...(profile.facts as string[])];

  const box = (label: string, value: string, placeholder: string, set: (v: string) => void) =>
    h("textarea", { rows: 2, value, placeholder, ariaLabel: label, oninput: (e: Event) => { set((e.target as HTMLTextAreaElement).value); touch(); } });
  const drop = (run: () => void) => button("✕", () => { run(); touch(); render(); }, "secondary small");
  const answers = asked.map((q) => spot(profile, q.id, h("div", { className: "f wide answer" }, h("span", {}, q.question),
    h("div", { className: "bullet" }, box(q.question, profile.answers[q.id], q.example, (v) => { profile.answers[q.id] = v; }),
      drop(() => delete profile.answers[q.id])))));
  const own = (profile.facts as string[]).map((fact, i) => spot(profile, `own-${i}`, h("div", { className: "f wide" },
    h("div", { className: "bullet" }, box("About you", fact, "Anything else worth knowing about you", (v) => { profile.facts[i] = v; }),
      drop(() => profile.facts.splice(i, 1))))));

  const create = (id?: string) => {
    if (id) profile.answers[id] = "";
    else profile.facts.push("");
    touch();
    render();
    find([[profile, id ?? `own-${profile.facts.length - 1}`]])[0]?.querySelector("textarea")?.focus();
  };
  const add = button("+ Add detail", () => {}, "secondary small");
  const menu = h("div", { className: "actions prompts", popover: "auto" }, h("span", {}, "Start from a question"),
    ...PROFILE_QUESTIONS.filter((q) => !asked.includes(q)).map((q) => button(q.question, () => create(q.id), "")),
    button("Write your own", () => create(), "own"));
  add.popoverTargetElement = menu;
  add.setAttribute("aria-haspopup", "true");
  anchorPopover(menu, add);
  menuKeys(menu, add);
  watch(() => { add.hidden = values().some((v) => !v.trim()); });
  group.append(...answers, ...own, add, menu);

  const count = h("span");
  watch(() => { const n = values().filter((v) => v.trim()).length; count.textContent = n ? ` (${n})` : " (empty)"; });
  const el = drawer("profile", {}, h("summary", {}, "About", count, badge(() => ["profile"])), ...notes("profile"),
    h("p", { className: "hint" }, "All optional. The summary is written from these and your bullets, and claims nothing else."),
    spot(profile, "add", group));
  el.dataset.section = "profile";
  return el;
}

const templateFor = (name: string) => SKILL_TEMPLATES.find((t) => t.name.toLowerCase() === name?.trim().toLowerCase());
/** Starting points for a new skill category. Hidden while one is still waiting for its first skill. */
function categoryPicker(skills: any[]) {
  const add = (name: string) => {
    const item = { name, items: [] };
    open.set(item, true);
    skills.push(item);
    touch();
    render();
    goTo(find([[item, name ? "items" : "name"]])[0]); // ready to type in
  };
  const unused = SKILL_TEMPLATES.filter((t) => !skills.some((k) => templateFor(k.name) === t));
  const el = h("div", { className: "templates" }, h("span", {}, skills.length ? "Keep adding above, or add another category" : "Pick a category to start"),
    ...unused.map((t) => button(`+ ${t.name}`, () => add(t.name), "secondary small")),
    button("+ New category", () => add(""), "secondary small"));
  watch(() => { el.hidden = skills.some((k) => !(k.items ?? []).some(Boolean)); });
  return el;
}

/** A required list always shows somewhere to type. A blank entry is never saved, so this changes nothing on its own. */
function startBlank(list: any[], make: () => any) {
  if (list.length) return;
  const item = make();
  open.set(item, true);
  list.push(item);
}

const LINK_EXAMPLES: Record<string, string> = {
  linkedin: "https://linkedin.com/in/your-name", github: "https://github.com/your-username", portfolio: "https://your-name.com", website: "https://your-name.com",
};
/** The URL box shows what an address for the chosen label looks like. */
function linkURL(link: any) {
  const el = field(link, "url", "URL", { required: true, type: "url", format: formatURL });
  const input = el.querySelector("input")!;
  watch(() => { input.placeholder = LINK_EXAMPLES[link.label?.trim().toLowerCase()] ?? "https://…"; });
  return el;
}

const LEVEL_LABELS = { high_school: "High school", associate: "Associate's", college: "Bachelor's", master: "Master's", doctorate: "Doctorate (PhD, MD, JD)" };

/** What one entry of each section is called. */
const NOUNS: Record<SectionKey, string> = {
  experience: "job", certifications: "certification", projects: "project", volunteering: "volunteer role", awards: "award",
  publications: "publication", patents: "patent", test_scores: "test score", languages: "language", organizations: "organization",
};

function form(d: Data) {
  const c = d.contact;
  c.links ??= [];
  const skills = d.skills_pool.categories;
  startBlank(d.sections.experience, () => ({ title: "", bullets: [] }));
  const entrySection = (key: SectionKey) => {
    const dated = (DATED_SECTIONS as readonly string[]).includes(key);
    const entries = d.sections[key];
    const plain = PLAIN_FIELDS[key];
    const noun = NOUNS[key];
    const side = (e: any) => plain!.side.date ? dateField(e, "right", plain!.side.label, plain!.side.date)
      : field(e, "right", plain!.side.label, { placeholder: plain!.side.placeholder, suggestions: plain!.side.suggestions });
    return section(SECTION_LABELS[key], key, entries,
      ...entries.map((e: any) => card(e,
        () => [e.title || `New ${noun}`, dated ? join(e.subtitle, e.start || e.end ? `${formatDate(e.start || "?")} – ${formatDate(e.end || "?")}` : "") : formatDate(e.right ?? "")],
        h("div", { className: "grid" },
          field(e, "title", "Title", { required: true }),
          dated ? field(e, "subtitle", key === "projects" ? "Tools / subtitle" : "Organization") : side(e),
          dated ? dateField(e, "start", "Start", "month", { required: true }) : null,
          dated ? dateField(e, "end", "End", "month", { required: true, present: true }) : null,
          plain?.link ? field(e, "url", "Link (optional)", { type: "url", format: formatURL, placeholder: "https://…" }) : null,
          !dated && (plain!.under || e.lines?.length) ? lines(e, "lines", plain!.under ?? "Details", { hint: "shown under the title, one per line" }) : null),
        // Awards are printed without bullets, so none are offered unless the entry already has some.
        key !== "awards" || e.bullets?.length ? bulletEditor(e, key) : null,
        removeButton(entries, e, `Remove ${noun}`, () => e.title || `this ${noun}`))),
      spot(d, `add:${key}`, addButton(entries, () => ({ title: "", bullets: [] }), `+ New ${noun}`)));
  };
  // LinkedIn's order.
  return [
    section("Contact", "contact", null,
      h("div", { className: "grid" },
        field(c, "name", "Name", { key: "contact", required: true, autocomplete: "name" }),
        field(c, "email", "Email", { key: "contact", required: true, type: "email", autocomplete: "email", placeholder: "you@example.com" }),
        phoneFields(c),
        field(c, "location", "Location", { key: "contact", autocomplete: "address-level2", placeholder: "City, ST" })),
      ...c.links.map((l: any) => h("div", { className: "grid" },
        field(l, "label", "Link label", { required: true, suggestions: ["LinkedIn", "GitHub", "Portfolio", "Website"] }),
        linkURL(l), removeButton(c.links, l))),
      spot(d, "add:links", addButton(c.links, () => ({ label: "", url: "" }), "+ New link"))),
    about(d.profile),
    entrySection("experience"),
    section("Education", "education", d.education,
      ...d.education.map((e: any) => card(e, () => [e.institution || "New school", join(e.degree, e.graduated)],
        h("div", { className: "grid" },
          field(e, "institution", "Institution", { required: true }), field(e, "degree", "Degree"),
          dateField(e, "graduated", "Graduated", "text", { required: true }),
          field(e, "location", "Location", { placeholder: "City, ST" }), field(e, "gpa", "GPA", { inputMode: "decimal", format: formatGPA, placeholder: "3.8/4.0" }),
          h("label", { className: "f" }, h("span", {}, "Level"),
            h("select", { onchange: (ev: Event) => { e.level = (ev.target as HTMLSelectElement).value; touch(); } },
              ...EDUCATION_LEVELS.map((v) => h("option", { value: v, selected: (e.level ?? "college") === v }, LEVEL_LABELS[v])))),
          e.detail_line ? field(e, "detail_line", "Additional details", { wide: true }) : null, chipField(e, "courses_pool", "Courses")),
        removeButton(d.education, e, "Remove school", () => e.institution || "this school"))),
      spot(d, "add:education", addButton(d.education, () => ({ level: "college" }), "+ New school"))),
    entrySection("certifications"), entrySection("projects"), entrySection("volunteering"),
    section("Skills", "skills", skills,
      ...skills.map((k: any) => card(k, () => [k.name || "New category", `${(k.items ?? []).filter(Boolean).length} skills`],
        h("div", { className: "grid" }, field(k, "name", "Category", { wide: true, required: true }),
          chipField(k, "items", "Skills", { suggestions: () => templateFor(k.name)?.suggestions ?? [] })), removeButton(skills, k, "Remove category", () => k.name || "this category"))),
      spot(d, "templates", categoryPicker(skills))),
    ...(["awards", "publications", "patents", "test_scores", "languages", "organizations"] as const).map(entrySection),
  ];
}

/** LinkedIn sections an upload has nothing for, so the person knows what they could add. */
function absentSections(d: Data): string[] {
  return [
    ...(d.education.length ? [] : ["Education"]),
    ...(d.education.some((e: any) => e.courses_pool?.length) ? [] : ["Courses"]),
    ...(d.skills_pool.categories.length ? [] : ["Skills"]),
    ...ALL_SECTIONS.filter((k) => !d.sections[k].length).map((k) => SECTION_LABELS[k]),
  ];
}

const emptyCV = (): Data => ({
  contact: { links: [] }, education: [], profile: { facts: [] }, skills_pool: { categories: [] },
  sections: Object.fromEntries(ALL_SECTIONS.map((k) => [k, []])),
});

// ---------- loading ----------
async function load() {
  state.versions = await api("/api/cv/versions");
  const { import: pending } = await api("/api/cv/import");
  state.pending = pending;
  if (pending?.status === "ready") return showDraft();
  await show(state.viewing);
  if (pending?.status === "reading") pollImport();
}
/** Puts `data` in the form and remembers it as the unchanged state. */
function present(mode: typeof state.mode, viewing: number | null, data: Data) {
  Object.assign(state, { mode, viewing, data });
  state.baseline = fingerprint(data);
  render();
  // After the render, which may have added a blank entry to type in.
  if (keepHistory) history.replace(state.data);
  else history.reset(state.data);
  keepHistory = false;
  updateHistory();
}
/** Shows a saved version; without one, the active version. */
async function show(id: number | null) {
  const v = state.versions.find((x) => x.id === id) ?? state.versions.find((x) => x.active);
  const loaded = v ? await api(`/api/cv/versions/${v.id}`) : null;
  state.updatedAt = loaded?.updated_at ?? null;
  present("version", v?.id ?? null, loaded?.data ?? emptyCV());
}
function showDraft() {
  present("draft", null, structuredClone(state.pending!.data));
}
async function showVersion(id: number) {
  if (!(await confirmDiscard())) return;
  state.notice = state.error = "";
  await show(id);
}
const confirmDiscard = async () => !changed() || confirmDialog("Discard unsaved changes?", "Discard");

function pollImport() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    const { import: pending } = await api("/api/cv/import");
    state.pending = pending;
    if (pending?.status === "reading") return pollImport();
    // Don't throw away edits in progress; the bar offers the draft instead.
    if (pending?.status === "ready" && !changed()) showDraft(); else render();
  }, 1500);
}

// ---------- actions ----------
async function upload(file: File) {
  if (!(await confirmDiscard())) return;
  state.notice = state.error = "";
  const body = new FormData();
  body.append("file", file);
  try {
    await api("/api/cv/import", { method: "POST", body });
    state.baseline = fingerprint(state.data); // already confirmed
    await load();
  } catch (e: any) { state.error = e.message; render(); }
}

const send = (method: string, path: string, body: unknown) => api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function save() {
  state.notice = state.error = "";
  const draft = state.mode === "draft";
  try {
    // An upload (or the very first CV) makes a new version; otherwise the version on screen is edited.
    const r = draft || state.viewing === null
      ? await send("POST", "/api/cv/versions", { data: state.data, importId: draft ? state.pending!.id : undefined })
      : await send("PUT", `/api/cv/versions/${state.viewing}`, { data: state.data, updatedAt: state.updatedAt });
    state.viewing = r.id;
    keepHistory = true;
    await load();
    notify(draft ? "✓ Saved and now used for resumes" : "✓ Changes saved");
  } catch (e: any) {
    state.error = e.message;
    if (e.status === 422) state.error = e.body.problems.map((p: Problem) => p.message).join("\n");
  }
  render();
}

async function discardUpload() {
  if (!(await confirmDialog("Discard this upload?", "Discard"))) return;
  await api("/api/cv/import", { method: "DELETE" });
  state.notice = state.error = "";
  if (state.mode === "version" && changed()) { state.pending = null; render(); } else await load();
}

/** Copies a version and opens the copy. The version used for resumes stays the same. */
async function duplicate(v: Meta) {
  if (!(await confirmDiscard())) return;
  state.notice = state.error = "";
  try {
    const r = await api(`/api/cv/versions/${v.id}/duplicate`, { method: "POST" });
    state.versions = await api("/api/cv/versions");
    await show(r.id);
    notify("✓ This is the new copy");
  } catch (e: any) { state.error = e.message; render(); }
}

/** Makes a version the one resumes are generated from. Unsaved edits on screen are left alone. */
async function activate(id: number) {
  state.error = "";
  try {
    const r = await api(`/api/cv/versions/${id}/activate`, { method: "POST" });
    state.versions = await api("/api/cv/versions");
    notify("★ Now used for resumes");
  } catch (e: any) { state.error = e.message; }
  render();
}

async function remove(v: Meta) {
  const next = state.versions.length === 1 ? " It's your only CV, so you'll need a new one before making resumes."
    : v.active ? " The newest remaining version will be used for resumes." : "";
  if (!(await confirmDialog(`Delete ${v.name}?${next}`, "Delete"))) return;
  state.error = "";
  try {
    await api(`/api/cv/versions/${v.id}`, { method: "DELETE" });
    if (state.mode === "version" && state.viewing === v.id) { state.viewing = null; await load(); }
    else state.versions = await api("/api/cv/versions"); // keep what is on screen, edits included
    notify(`Deleted ${v.name}`);
  } catch (e: any) { state.error = e.message; }
  render();
}

// ---------- layout ----------
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const SOURCE: Record<string, string> = { seed: "from cv.yaml", upload: "uploaded PDF", manual: "typed in", edit: "made", restore: "restored", copy: "copied" };
/** A marker that reads as text too, not by colour or shape alone. */
const star = () => h("span", { className: "star", title: "Used for resumes", ariaLabel: "Used for resumes", role: "img" }, "★");

function uploadButton() {
  const input = h("input", { type: "file", accept: "application/pdf,.pdf", hidden: true, onchange: () => { if (input.files?.[0]) void upload(input.files[0]); input.value = ""; } });
  return h("span", { className: "upload" }, Object.assign(button("Upload PDF", () => input.click()), { title: "Adds a new version from a PDF" }), input);
}

/** The "⋯" button on a version row, and the actions it opens. */
function rowActions(menu: HTMLDetailsElement, v: Meta) {
  const pop = h("div", { className: "actions", popover: "auto" });
  const action = (label: string, run: () => void, cls = "") => button(label, () => { menu.open = false; run(); }, cls);
  pop.append(...[
    v.active ? null : action("Use for resumes", () => void activate(v.id)),
    action("Duplicate", () => void duplicate(v)),
    action("Delete", () => void remove(v), "danger"),
  ].filter((x) => x !== null));
  const more = Object.assign(button("⋯", () => {}, "more"), { ariaLabel: `Actions for ${v.name}`, title: "Actions", popoverTargetElement: pop });
  anchorPopover(pop, more, "right");
  return [more, pop];
}

/** The version name, which opens the list of versions. */
function picker(current: Meta) {
  const row = (v: Meta) => h("li", { className: v.id === current.id ? "sel" : "" },
    h("button", { type: "button", className: "pick", onclick: () => { menu.open = false; void showVersion(v.id); } },
      h("strong", {}, v.active ? star() : null, v.name),
      h("small", {}, `${SOURCE[v.source] ?? v.source} ${when(v.created_at)}${v.updated_at ? ` · edited ${when(v.updated_at)}` : ""}`)),
    ...rowActions(menu, v));
  const menu: HTMLDetailsElement = h("details", { className: "picker" },
    h("summary", { title: "Switch version" }, current.active ? star() : null, current.name),
    h("div", { className: "menu" }));
  menu.lastElementChild!.append(h("ul", {}, ...state.versions.map(row)), uploadButton(), h("p", { className: "hint" }, "★ is used for resumes."));
  // Placed actions don't follow their row, so they close if the list scrolls.
  menu.lastElementChild!.addEventListener("scroll", () => menu.querySelector<HTMLElement>(":popover-open")?.hidePopover());
  return menu;
}
// The version menu closes like any menu: on a click elsewhere or Escape.
const closeMenus = (except?: EventTarget | null) => root.querySelectorAll<HTMLDetailsElement>("details.picker[open]").forEach((m) => { if (!(except instanceof Node && m.contains(except))) m.open = false; });
document.addEventListener("click", (e) => closeMenus(e.target));
// Escape closes an open "⋯" first (the browser does that), then the list.
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !root.querySelector(":popover-open")) closeMenus(); });

/** A version's name (or what is on screen instead), with its status underneath. */
function heading(title: Node | string, about: string, ...actions: Child[]) {
  statusText = about;
  status = h("small");
  showStatus();
  return h("div", { className: "heading" }, h("div", { className: "title" }, typeof title === "string" ? h("strong", {}, title) : title, status), ...actions);
}

/** How complete the CV is, with the most useful thing to do next. */
function meter() {
  const fill = h("span"), score = h("strong"), tip = h("button", { type: "button", className: "tip" });
  const track = h("span", { className: "track", role: "progressbar", ariaLabel: "CV strength" }, fill);
  watch(() => {
    // Contact's problems share one key; links, entries and schools each have their own.
    const s = cvStrength(state.data, (of) => state.problems.filter((p) => p.key === (of === state.data.contact ? "contact" : keyOf(of))).map((p) => p.field ?? ""));
    // Nothing is complete while a required field is missing or wrong.
    if (state.problems.length) s.percent = Math.min(s.percent, 95);
    if (state.problems.length && s.percent >= 90) s.label = "Strong";
    fill.style.width = `${s.percent}%`;
    track.setAttribute("aria-valuenow", String(s.percent));
    score.textContent = `${s.percent}% · ${s.label}`;
    tip.textContent = s.next ? `Next: ${s.next.tip}` : state.problems.length ? "Next: fix the highlighted fields" : "";
    const targets = s.next ? find(s.next.targets) : [...root.querySelectorAll<HTMLElement>(".f.invalid")];
    nextTargets = targets;
    root.querySelectorAll(".suggested, .holds-next").forEach((el) => el.classList.remove("suggested", "holds-next"));
    for (const el of targets) {
      el.classList.add("suggested");
      for (let d = el.closest("details"); d && root.contains(d); d = d.parentElement!.closest("details")) d.classList.add("holds-next");
    }
    tip.onclick = () => goTo(targets[0]);
  });
  return h("div", { className: "strength" }, h("span", {}, "CV strength"), track, score, tip);
}

/** `pinned` stays in view while scrolling (name, Save, messages); `review` scrolls with the form. */
function bar(): { pinned: HTMLElement; review: Child[] } {
  const p = state.pending;
  const kids: Child[] = [];
  const review: Child[] = [];
  saveButton = null;
  status = null;
  const mac = /Mac/.test(navigator.platform);
  const step = (paths: string[], name: string, keys: string, by: 1 | -1) => {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(...paths.map((d) => { const path = document.createElementNS(ns, "path"); path.setAttribute("d", d); return path; }));
    const b = Object.assign(button("", () => travel(by), "secondary step"), { ariaLabel: name, title: `${name} (${keys})` });
    b.append(svg);
    return b;
  };
  const UNDO = ["M9 14 4 9l5-5", "M4 9h11a5 5 0 0 1 0 10h-3"], REDO = ["m15 14 5-5-5-5", "M20 9H9a5 5 0 0 0 0 10h3"];
  undoButton = step(UNDO, "Undo", mac ? "⌘Z" : "Ctrl+Z", -1);
  redoButton = step(REDO, "Redo", mac ? "⇧⌘Z" : "Ctrl+Shift+Z", 1);
  const steps = h("span", { className: "steps" }, undoButton, redoButton);
  if (p?.status === "reading") kids.push(h("p", { className: "status" }, h("span", { className: "spinner" }), `Reading ${p.filename}…`, button("Cancel", discardUpload, "secondary small")));
  if (p?.status === "error") kids.push(h("p", { className: "err" }, `Could not read ${p.filename}: ${p.error} `, button("Dismiss", discardUpload, "secondary small")));
  if (state.mode === "draft") {
    const absent = absentSections(state.data);
    kids.push(
      heading("Review upload", `Unsaved: ${p!.filename}`,
        h("a", { href: `/api/cv/import/pdf?v=${p!.id}`, target: "_blank" }, "Open PDF"), button("Discard", discardUpload), steps, (saveButton = button("Save as new version", save, ""))));
    review.push(
      h("p", { className: "hint" }, "Nothing changes until you save. Check the flagged fields."),
      absent.length ? h("p", { className: "hint" }, `Not found in this PDF: ${absent.join(", ")}. You can add them below.`) : null,
      ...notes("general"),
      p!.missing.length ? h("details", { className: "missing" }, h("summary", {}, `In the CV you use now but not in this upload (${p!.missing.length}). The new version won't have these.`),
        h("ul", { className: "plain" }, ...p!.missing.map((m) => h("li", {}, m)))) : null);
  } else {
    const v = state.versions.find((x) => x.id === state.viewing);
    const actions = [
      v?.has_pdf ? h("a", { href: `/api/cv/versions/${v.id}/pdf`, target: "_blank" }, "Source PDF") : null,
      p?.status === "ready" ? button("Review upload", () => void confirmDiscard().then((ok) => { if (ok) showDraft(); })) : null,
      v && !v.active ? button("☆ Use for resumes", () => void activate(v.id)) : null,
      v ? null : uploadButton(), // with versions, it is in the list under the name
      steps,
      (saveButton = Object.assign(button(v ? "Save changes" : "Save", save, ""), { title: /Mac/.test(navigator.platform) ? "⌘S" : "Ctrl+S" })),
    ];
    kids.push(v ? heading(picker(v), v.active ? "Used for resumes" : "Not used for resumes", ...actions)
      : heading("No CV yet", "Upload a PDF or fill in the form", ...actions));
  }
  kids.push(meter());
  if (state.error) kids.push(h("p", { className: "err" }, state.error));
  return { pinned: h("div", { className: "bar" }, ...kids), review };
}

function render() {
  if (!state.data) return;
  const scroll = root.querySelector(".editor")?.scrollTop ?? 0;
  watchers = [];
  spots = new WeakMap();
  const fields = h("fieldset", {}, ...form(state.data));
  const { pinned, review } = bar();
  const editor = h("section", { className: "panel editor" }, pinned, ...review.filter(Boolean) as Node[], fields);
  root.replaceChildren(editor);
  editor.scrollTop = scroll;
  refresh();
}

/** Opened from the tab bar, or from a resume's CV version link. */
export async function openCV(version?: number) {
  if (!state.data || !changed()) await load();
  if (version) await showVersion(version);
}
// ⌘S / Ctrl+S saves from anywhere on the CV tab.
window.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s" || root.hidden) return;
  e.preventDefault(); // not the browser's "save page"
  if (e.repeat || !saveButton || document.querySelector("dialog[open]")) return;
  const at = document.activeElement as HTMLElement | null;
  at?.blur(); at?.focus(); // tidy and commit what is being typed first
  if (!saveButton.disabled) saveButton.click();
  else if (state.problems.length) goToProblem();
});
// ⌘Z, ⇧⌘Z and Ctrl+Y. The browser's own undo only knows about single boxes, and would leave the data behind.
const ownText = () => { const at = document.activeElement; return at instanceof HTMLInputElement && !!at.closest(".chips") && !!at.value; };
window.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  if (!(e.metaKey || e.ctrlKey) || e.altKey || (key !== "z" && key !== "y") || root.hidden) return;
  if (!state.data || document.querySelector("dialog[open]") || ownText()) return;
  e.preventDefault();
  travel(key === "y" || e.shiftKey ? 1 : -1);
});
root.addEventListener("beforeinput", (e) => { // Edit > Undo in the menu bar
  if (!e.inputType.startsWith("history") || ownText()) return;
  e.preventDefault();
  travel(e.inputType === "historyUndo" ? -1 : 1);
});
window.addEventListener("beforeunload", (e) => { if (changed()) e.preventDefault(); });
(window as any).openCV = openCV;
