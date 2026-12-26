// The CV tab: view and edit the structured CV, upload a PDF, browse versions. No framework; all text goes in via textContent.
import { ALL_SECTIONS, DATED_SECTIONS, SECTION_LABELS, EDUCATION_LEVELS, type SectionKey } from "../shared/schema";
import { richText, formatToolbar, formatted } from "./rich";
import { confirmDialog, anchorPopover } from "./ui";
import { createHistory } from "./history";
import { searchCountries, countryFor, COUNTRIES } from "./countries";
import { datePicker, chips, combobox, formatDate, phoneEntry, formatGPA, type DateMode } from "./inputs";
import { splitPhone, joinPhone, formatPhone } from "../shared/phone";
import { addSkills, moveSkill, pruneSkills } from "../shared/skills";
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
  /** The problems pointed out so far, and those that stand in the way of having any CV at all (see `refresh`). */
  shown: [] as Problem[],
  minimum: [] as Problem[],
  /** A save was tried with problems left, so all of them are pointed out. */
  tried: false,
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

/** Fields left holding something, by entry and name: a mistake in one of these is pointed out. */
const left = new Set<string>();
/** What a CV can't do without: a name, an email, and one job with its title and dates. */
function minimum(problems: Problem[]): Problem[] {
  const out = problems.filter((p) => p.key === "experience" || (p.key === "contact" && (p.field === "name" || p.field === "email")));
  const jobs: any[] = state.data.sections.experience;
  const lacks = (e: any) => problems.filter((p) => p.key === keyOf(e) && ["title", "start", "end"].includes(p.field ?? ""));
  if (jobs.some((e) => !isBlank(e) && !lacks(e).length)) return out;
  const job = jobs.find((e) => !isBlank(e)) ?? jobs[0];
  return job ? [...out, ...lacks(job)] : out;
}

/** Parts of the form that change as it is filled in, without redrawing it (which would lose the cursor). */
let watchers: (() => void)[] = [];
const watch = (fn: () => void) => void watchers.push(fn);
function refresh() {
  if (!state.data) return;
  state.problems = check(state.data);
  state.minimum = minimum(state.problems);
  if (!state.problems.length) state.tried = false;
  // Red is kept for what is needed now. The rest waits until a field is left wrong, or a save is tried.
  state.shown = state.problems.filter((p) => state.mode === "draft" || state.tried || state.minimum.includes(p) || left.has(`${p.key}.${p.field}`));
  for (const fn of watchers) fn();
  updateSave();
  updateHistory();
  showStatus();
}

let saveButton: HTMLButtonElement | null = null;
/** An upload can always be saved; a version only when something differs. */
const updateSave = () => { if (saveButton) saveButton.disabled = state.minimum.length > 0 || (state.mode === "version" && !changed()); };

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
  const cards = () => new Map([...root.querySelectorAll<HTMLElement>("[data-section]")].map((s) => [s.dataset.section!, [...s.querySelectorAll<HTMLDetailsElement>("details.card")]]));
  const before = new Map([...cards()].map(([key, list]) => [key, list.map((c) => c.open)]));
  // A step that changes another section goes there, so it doesn't happen out of sight.
  const was = normalizeCV(state.data), next = normalizeCV(data);
  const differs = (key: string) => JSON.stringify(part(was, key)) !== JSON.stringify(part(next, key));
  const moved = differs(current) ? undefined : [...CORE, ...EXTRA].find(differs);
  if (moved) visit(moved);
  state.data = data;
  state.notice = state.error = "";
  render();
  for (const [key, list] of cards()) list.forEach((c, n) => { c.open = before.get(key)?.[n] ?? false; });
}

/** The line under the version name. A message borrows it for a few seconds, so nothing moves when one appears. */
let status: HTMLElement | null = null;
let statusText = "";
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
function showStatus() {
  if (!status) return;
  const n = state.shown.length;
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
  const pane = el.closest<HTMLElement>("[data-section]")?.dataset.section;
  if (pane) select(pane);
  if (el.dataset.add && !el.hidden && !made) {
    el.click(); // redraws the form, with the new targets
    if (document.activeElement?.matches("input, textarea, select")) return; // already in the new entry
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

/** What Tab can stop on in the section on screen, in order. */
const stops = () => [...root.querySelectorAll<HTMLElement>(`[data-section="${current}"] :is(input, select, textarea, button, summary, a[href], [contenteditable])`)]
  .filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.checkVisibility());
const isField = (el: HTMLElement) => el.matches("input:not([type=file]), select, textarea, [contenteditable]");
/** Tab is the browser's own within a section. Past either end it carries on into the neighbouring section. */
function tabAcross(e: KeyboardEvent) {
  if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
  const from = document.activeElement as HTMLElement;
  const here = stops();
  if (from !== here.at(e.shiftKey ? 0 : -1)) return;
  if (!e.shiftKey && from.closest(".chips") && (from as HTMLInputElement).value.trim()) return; // it adds what is typed
  const order = [...root.querySelectorAll<HTMLElement>("[data-nav]")].map((n) => n.dataset.nav!);
  const to = order[order.indexOf(current) + (e.shiftKey ? -1 : 1)];
  if (!to) return;
  e.preventDefault();
  from.blur(); // commits what was typed, which may redraw the form
  select(to);
  // A section whose entries are all closed has no field showing until one is opened.
  if (!stops().some(isField)) {
    const cards = root.querySelectorAll<HTMLDetailsElement>(`[data-section="${current}"] details.card`);
    const card = cards[e.shiftKey ? cards.length - 1 : 0];
    if (card) card.open = true;
  }
  const there = stops();
  (e.shiftKey ? there.at(-1) : there.find(isField) ?? there[0])?.focus();
}
root.addEventListener("keydown", tabAcross, true);
root.addEventListener("focusout", (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.closest<HTMLElement>(".f[data-field]");
  if (!f || f.contains(e.relatedTarget as Node) || !input.value?.trim()) return;
  left.add(f.dataset.field!);
  queueMicrotask(refresh); // not in the middle of a redraw, which also takes the focus away
});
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
    const p = state.shown.find((x) => x.key === key && x.field === name);
    msg.textContent = !p ? "" : o.value().trim() ? p.message : "Required";
    el.classList.toggle("invalid", !!p);
    el.dataset.field = `${key}.${name}`;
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
function chipField(obj: any, name: string, label: string, o: { required?: boolean; suggestions?: () => readonly string[]; menu?: () => readonly { value: string; label: string; hint?: string }[]; drag?: (item?: string) => void; changed?: (before: string[]) => void } = {}) {
  obj[name] ??= [];
  const set = (v: string[]) => { const before: string[] = obj[name]; obj[name] = v; o.changed?.(before); announce(control); };
  const control: HTMLElement = chips({ label, suggestions: o.suggestions, menu: o.menu, drag: o.drag, get: () => obj[name], set });
  if (o.suggestions) watch(() => control.dispatchEvent(new Event("refresh")));
  return spot(obj, name, wrap(keyOf(obj), name, label, control, { ...o, wide: true, value: () => (obj[name] ?? []).join() }));
}

/** A list of strings edited one per line. */
function lines(obj: any, name: string, label: string, o: { key?: string; hint?: string; required?: boolean } = {}) {
  const value: string[] = obj[name] ?? [];
  const area = h("textarea", { value: value.join("\n"), rows: Math.max(2, value.length + 1), oninput: (e: Event) => { obj[name] = (e.target as HTMLTextAreaElement).value.split("\n"); touch(); } });
  return spot(obj, name, wrap(o.key ?? keyOf(obj), name, label, area, { required: o.required, wide: true, hint: o.hint ?? "one per line", value: () => area.value }));
}

const allSkills = (): string[] => state.data.skills_pool.categories.flatMap((k: any) => (k.items ?? []).filter(Boolean));
/** The Skills page, redrawn when a job or project adds to it. Set by `form`. */
let redrawSkills = () => {};
/** The skills the jobs and projects say they used. */
const usedSkills = (): string[] => [...state.data.sections.experience, ...state.data.sections.projects].flatMap((e: any) => e.skills ?? []);
const skillOptions = () => state.data.skills_pool.categories.flatMap((k: any) =>
  (k.items ?? []).filter(Boolean).map((s: string) => ({ value: s, label: s, hint: k.name })));
/** What a job or project used, picked from the skills listed or typed as a new one, which is then listed too. */
const skillsField = (entry: any) => chipField(entry, "skills", "Skills used", {
  menu: skillOptions,
  changed: (before) => {
    const categories = state.data.skills_pool.categories;
    const was = JSON.stringify(categories);
    entry.skills = addSkills(categories, entry.skills);
    pruneSkills(categories, before.filter((s) => !entry.skills.includes(s)), usedSkills());
    if (JSON.stringify(categories) !== was) redrawSkills();
  },
});
/** The skill being dragged, and the category it is leaving. */
let dragged: { from: any; skill: string } | null = null;
/**
 * Lets a skill be dropped anywhere on an element, which moves it into `category`, or into a new one called `name`. Put
 * back on its own category, nothing happens.
 */
function takesSkills<T extends HTMLElement>(el: T, category?: any, name = "") {
  const here = (e: DragEvent, on: boolean) => {
    if (!dragged) return false;
    if (on) e.preventDefault(); // or the text would land in whatever box is under the pointer
    if (dragged.from === category) return on;
    el.classList.toggle("drop", on);
    return true;
  };
  el.addEventListener("dragover", (e) => here(e, true));
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget as Node)) here(e, false); });
  el.addEventListener("drop", (e) => {
    if (!dragged) return;
    e.preventDefault();
    if (dragged.from === category) return;
    const made = category ? null : { name, items: [], _new: true };
    if (made) state.data.skills_pool.categories.push(made);
    moveSkill(dragged!.from, category ?? made, dragged!.skill);
    dragged = null;
    touch();
    redrawSkills();
    if (made) goTo(find([[made, name ? "items" : "name"]])[0]); // open, ready to type in
  });
  return el;
}
/** Picks a skill up or puts it down. The categories that could be started are offered meanwhile, as somewhere to drop it. */
function drag(from: any, skill?: string) {
  dragged = skill ? { from, skill } : null;
  // Changing the page while a drag is starting can cancel it.
  setTimeout(() => {
    const picker = root.querySelector<HTMLElement>(".templates");
    if (picker) picker.hidden = !dragged && state.data.skills_pool.categories.some((k: any) => !(k.items ?? []).some(Boolean));
  });
}
/** A skill taken out of the Skills section is taken off the jobs and projects too. */
function dropSkills(gone: string[]) {
  const listed = new Set(allSkills());
  const lost = new Set(gone.filter((s) => !listed.has(s)));
  if (!lost.size) return;
  for (const e of [...state.data.sections.experience, ...state.data.sections.projects]) {
    if (e.skills?.some((s: string) => lost.has(s))) e.skills = e.skills.filter((s: string) => !lost.has(s));
  }
  render();
}

/** Things an upload wants checked. */
const flagsFor = (keys: string[]) => (state.mode === "draft" ? state.pending?.flags.filter((p) => keys.includes(p.key)) ?? [] : []);
const notes = (key: string) => flagsFor([key]).map((p) => h("p", { className: "warn" }, `⚠ ${p.message}`));

/** What a closed drawer says about its insides: what is left to fill in, or that an upload wants checking. */
function badge(keys: () => string[], empty?: () => string) {
  const el = h("span", { className: "badge" });
  watch(() => {
    const all = keys();
    const n = state.shown.filter((p) => all.includes(p.key)).length;
    el.textContent = empty?.() || (n ? `${n} ${n === 1 ? "field" : "fields"} left` : flagsFor(all).length ? "⚠ check" : "");
    el.classList.toggle("need", !!(empty?.() || n)); // red for what is required, unlike a note to check something
  });
  return el;
}

/** `what` names a whole entry, which is asked about first if there is anything in it. Smaller things go at once. */
function removeButton(arr: any[], item: any, label = "Remove", what?: () => string, after?: () => void) {
  return button(label, async () => {
    if (what && !isBlank(item) && !(await confirmDialog(`Remove ${what()}? You can undo this.`, "Remove"))) return;
    const i = arr.indexOf(item);
    if (i < 0) return;
    arr.splice(i, 1);
    after?.();
    touch();
    render();
  }, "secondary small");
}
/** Hidden while there is a blank one waiting to be filled in. */
/** Puts the cursor in the first field of an entry just added. */
function focusFirst(item: object) {
  const el = find([[item, "card"]])[0] ?? find([[item, "label"]])[0];
  const control = "input, textarea, select, [contenteditable]";
  (el?.matches(control) ? el : el?.querySelector<HTMLElement>(control))?.focus();
}
function addButton(arr: any[], make: () => any, label: string) {
  const el = button(label, () => { const item = { ...make(), _new: true };
    for (const other of [...arr]) if (!discardUntouched(other)) open.set(other.id ?? other, false); // only the new one is open
    open.set(item, true); arr.push(item); touch(); render(); focusFirst(item); }, "secondary small");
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
    menu = h("div", { className: "actions prompts", popover: "auto" },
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

/** The sidebar's sections that are always there. The rest are added by the person, or show because they hold something. */
const CORE = ["contact", "experience", "education", "projects", "skills", "profile"];
const EXTRA: SectionKey[] = ALL_SECTIONS.filter((k) => !CORE.includes(k));
const titleOf = (key: string) => ({ contact: "Contact", education: "Education", skills: "Skills", profile: "About you" })[key] ?? SECTION_LABELS[key as SectionKey];
const EXTRA_HINTS: Partial<Record<SectionKey, string>> = {
  certifications: "Licenses, certificates and courses with a credential", volunteering: "Unpaid roles and community work",
  organizations: "Clubs, societies and leadership roles", awards: "Scholarships, prizes and recognition",
  publications: "Papers, articles and books", patents: "Inventions filed or granted",
  test_scores: "Standardized tests worth showing", languages: "Languages you speak and how well",
};
/** The section on screen, and the extra ones asked for. */
let current = "contact";
const added = new Set<string>();
const listed = () => [...CORE, ...EXTRA.filter((k) => added.has(k) || state.data.sections[k].some((e: any) => !isBlank(e)))];
/** Makes a section the current one, keeping an extra one in the sidebar even if it is emptied. */
function visit(key: string) {
  if (!CORE.includes(key)) added.add(key);
  current = key;
}
/** Switches without redrawing, so the controls a tip points at stay the same ones. */
function select(key: string) {
  if (key === current) return;
  visit(key);
  for (const el of root.querySelectorAll<HTMLElement>("[data-section]")) el.hidden = el.dataset.section !== key;
  for (const el of root.querySelectorAll<HTMLElement>("[data-nav]")) el.setAttribute("aria-current", String(el.dataset.nav === key));
  root.querySelector(".panes")?.scrollTo(0, 0);
  refresh();
}
/** The part of the CV a section edits. */
const part = (d: Data, key: string) =>
  key === "contact" ? d.contact : key === "education" ? d.education : key === "skills" ? d.skills_pool : key === "profile" ? d.profile : d.sections[key];
/** The things a section holds. Contact is a single form. */
const entriesOf = (key: string): any[] | null =>
  key === "contact" ? null
    : key === "profile" ? [...Object.values<string>(state.data.profile.answers ?? {}), ...state.data.profile.facts].filter((v: any) => v?.trim())
    : key === "skills" ? state.data.skills_pool.categories : part(state.data, key);

/** Which entries are open, by id (or by object until they have one). */
const open = new Map<unknown, boolean>();

/** Removes an entry nothing was filled into. A skill category started from a template has only its name. */
function discardUntouched(item: any): boolean {
  const untouched = Array.isArray(item.items) ? !item.items.some(Boolean) && (!item.name.trim() || !!templateFor(item.name)) : isBlank(item);
  if (!untouched) return false;
  const lists: any[][] = [state.data.education, state.data.skills_pool.categories, ...Object.values<any[]>(state.data.sections)];
  const list = lists.find((l) => l.includes(item));
  list?.splice(list.indexOf(item), 1);
  return !!list;
}

/** One entry inside a section: it reads like the resume until opened to edit. */
function card(item: any, describe: () => [string, string], ...kids: Child[]) {
  const title = h("span"), detail = h("small"), preview = h("ul", { className: "written" });
  const label = () => {
    [title.textContent, detail.textContent] = describe();
    const written = (item.bullets ?? []).filter((b: any) => b.text?.trim());
    preview.replaceChildren(...written.map((b: any) => h("li", {}, ...formatted(b.text))));
  };
  label();
  const keys = () => [keyOf(item), ...(item.bullets ?? []).map((b: any) => b.id)];
  const key = item.id ?? item;
  const summary = h("summary", {}, h("span", { className: "head" }, title, badge(keys), detail), preview);
  const el = h("details", { className: "card" }, summary, ...(item.id ? notes(item.id) : []), ...kids);
  summary.onclick = (ev) => {
    if (!el.open || !discardUntouched(item)) return;
    ev.preventDefault();
    touch();
    render();
  };
  el.open = open.get(key) ?? false;
  el.ontoggle = () => {
    open.set(key, el.open);
    // Opening another entry closes this one, which drops it if empty, as Done does.
    if (el.open || !el.isConnected) return;
    setTimeout(() => { // once the entry being opened has been noted as open
      if (!discardUntouched(item)) return;
      touch();
      render();
    });
  };
  el.addEventListener("input", label);
  return spot(item, "card", el);
}

/** The page for one section. Opening an entry closes the one that was open. */
function section(key: string, ...kids: Child[]) {
  const el = h("div", { className: "pane", hidden: key !== current }, h("h2", {}, titleOf(key)), ...notes(key), ...kids);
  el.dataset.section = key;
  for (const c of el.querySelectorAll(":scope > details.card")) c.setAttribute("name", `cv-${key}`);
  return el;
}

/** A section's row in the sidebar: how much it holds and what is left to fill in. */
function navItem(key: string) {
  const count = h("span", { className: "count" });
  const filled = () => (entriesOf(key) ?? []).filter((e) => typeof e === "string" || !isBlank(e)).length;
  watch(() => { const n = key === "skills" ? allSkills().length : entriesOf(key) ? filled() : 0; count.textContent = n ? String(n) : ""; });
  const keys = () => [key, ...(key === "profile" ? [] : entriesOf(key) ?? []).flatMap((e: any) => [keyOf(e), ...(e.bullets ?? []).map((b: any) => b.id)]),
    ...(key === "contact" ? state.data.contact.links.map(keyOf) : [])];
  // Only one job is needed; its blank entry's fields are not three separate things to add.
  const empty = key === "experience" ? () => (filled() ? "" : "1 job required") : undefined;
  const el = button("", () => select(key), "nav-item");
  el.append(h("span", {}, titleOf(key)), count, badge(keys, empty));
  el.dataset.nav = key;
  el.setAttribute("aria-current", String(key === current));
  return el;
}

/** The sections not in the sidebar yet. Choosing one opens it with a blank entry to type in. */
function addSection(): Child[] {
  const unused = EXTRA.filter((k) => !listed().includes(k));
  if (!unused.length) return [];
  const opener = button("+ Add section", () => {}, "nav-add");
  const menu = h("div", { className: "actions sections", popover: "auto" }, ...unused.map((k) => {
    const choice = button("", () => {
      visit(k);
      const list = state.data.sections[k];
      if (!list.length) { const item = { title: "", bullets: [], _new: true }; open.set(item, true); list.push(item); }
      touch();
      render();
      goTo(find([[list[list.length - 1], "title"]])[0]);
    }, "");
    choice.append(h("strong", {}, SECTION_LABELS[k]), h("small", {}, EXTRA_HINTS[k] ?? ""));
    return choice;
  }));
  opener.popoverTargetElement = menu;
  opener.setAttribute("aria-haspopup", "true");
  anchorPopover(menu, opener);
  menuKeys(menu, opener);
  return [opener, menu];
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
  const menu = h("div", { className: "actions prompts", popover: "auto" },
    ...PROFILE_QUESTIONS.filter((q) => !asked.includes(q)).map((q) => button(q.question, () => create(q.id), "")),
    button("Write your own", () => create(), "own"));
  add.popoverTargetElement = menu;
  add.setAttribute("aria-haspopup", "true");
  anchorPopover(menu, add);
  menuKeys(menu, add);
  watch(() => { add.hidden = values().some((v) => !v.trim()); });
  group.append(...answers, ...own, add, menu);

  return section("profile",
    h("p", { className: "hint" }, "All optional. The summary is written from these and your bullets, and claims nothing else."),
    spot(profile, "add", group));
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
    ...unused.map((t) => takesSkills(button(`+ ${t.name}`, () => add(t.name), "secondary small"), undefined, t.name)),
    takesSkills(button("+ New category", () => add(""), "secondary small")));
  watch(() => { el.hidden = skills.some((k) => !(k.items ?? []).some(Boolean)); });
  return el;
}

/** A required list starts with somewhere to type. A blank entry is never saved, so this changes nothing on its own. */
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
  const entrySection = (key: SectionKey) => {
    const dated = (DATED_SECTIONS as readonly string[]).includes(key);
    const entries = d.sections[key];
    const plain = PLAIN_FIELDS[key];
    const noun = NOUNS[key];
    const side = (e: any) => plain!.side.date ? dateField(e, "right", plain!.side.label, plain!.side.date)
      : field(e, "right", plain!.side.label, { placeholder: plain!.side.placeholder, suggestions: plain!.side.suggestions });
    return section(key,
      ...entries.map((e: any) => card(e,
        () => [join(e.title || `New ${noun}`, dated ? e.subtitle : ""), dated ? join(e.start || e.end ? `${formatDate(e.start || "?")} – ${formatDate(e.end || "?")}` : "", key === "projects" ? e.skills?.join(", ") : "") : formatDate(e.right ?? "")],
        h("div", { className: "grid" },
          field(e, "title", "Title", { required: true }),
          dated ? (key === "projects" ? null : field(e, "subtitle", "Organization")) : side(e),
          dated ? dateField(e, "start", "Start", "month", { required: true }) : null,
          dated ? dateField(e, "end", "End", "month", { required: true, present: true }) : null,
          plain?.link ? field(e, "url", "Link (optional)", { type: "url", format: formatURL, placeholder: "https://…" }) : null,
          !dated && (plain!.under || e.lines?.length) ? lines(e, "lines", plain!.under ?? "Details", { hint: "shown under the title, one per line" }) : null,
          key === "experience" || key === "projects" ? skillsField(e) : null),
        // Awards are printed without bullets, so none are offered unless the entry already has some.
        key !== "awards" || e.bullets?.length ? bulletEditor(e, key) : null,
        removeButton(entries, e, `Remove ${noun}`, () => e.title || `this ${noun}`,
          () => pruneSkills(state.data.skills_pool.categories, e.skills ?? [], usedSkills())))),
      spot(d, `add:${key}`, addButton(entries, () => ({ title: "", bullets: [] }), `+ New ${noun}`)));
  };
  const pages: Record<string, () => HTMLElement> = {
    contact: () => section("contact",
      h("div", { className: "grid" },
        field(c, "name", "Name", { key: "contact", required: true, autocomplete: "name" }),
        field(c, "email", "Email", { key: "contact", required: true, type: "email", autocomplete: "email", placeholder: "you@example.com" }),
        phoneFields(c),
        field(c, "location", "Location", { key: "contact", autocomplete: "address-level2", placeholder: "City, ST" })),
      ...c.links.map((l: any) => h("div", { className: "grid" },
        field(l, "label", "Link label", { required: true, suggestions: ["LinkedIn", "GitHub", "Portfolio", "Website"] }),
        linkURL(l), removeButton(c.links, l))),
      spot(d, "add:links", addButton(c.links, () => ({ label: "", url: "" }), "+ New link"))),
    profile: () => about(d.profile),
    education: () => section("education",
      ...d.education.map((e: any) => card(e, () => [e.institution || "New school", join(e.degree, e.graduated)],
        h("div", { className: "grid" },
          field(e, "institution", "Institution", { required: true }),
          h("label", { className: "f" }, h("span", {}, "Degree"),
            h("select", { onchange: (ev: Event) => { e.level = (ev.target as HTMLSelectElement).value; touch(); } },
              ...[...EDUCATION_LEVELS].reverse().map((v) => h("option", { value: v, selected: (e.level ?? "college") === v }, LEVEL_LABELS[v])))),
          field(e, "degree", "Major", { placeholder: "e.g. Computer Science" }),
          dateField(e, "graduated", "Graduated", "text", { required: true }),
          field(e, "location", "Location", { placeholder: "City, ST" }), field(e, "gpa", "GPA", { inputMode: "decimal", format: formatGPA, placeholder: "3.8/4.0" }),
          e.detail_line ? field(e, "detail_line", "Additional details", { wide: true }) : null, chipField(e, "courses_pool", "Courses")),
        removeButton(d.education, e, "Remove school", () => e.institution || "this school"))),
      spot(d, "add:education", addButton(d.education, () => ({ level: "college" }), "+ New school"))),
    skills: () => section("skills",
      ...skills.map((k: any) => takesSkills(card(k, () => [k.name || "New category", (k.items ?? []).filter(Boolean).join(", ")],
        h("div", { className: "grid" }, field(k, "name", "Category", { wide: true, required: true }),
          chipField(k, "items", "Skills", { suggestions: () => templateFor(k.name)?.suggestions ?? [], drag: (skill) => drag(k, skill), changed: (before) => {
          // Taken out here and put back by hand, a skill counts as listed here, not as a job's.
          if (k.auto) k.auto = k.auto.filter((s: string) => k.items.includes(s));
          dropSkills(before.filter((s) => !k.items.includes(s)));
        } })),
        removeButton(skills, k, "Remove category", () => k.name || "this category", () => dropSkills(k.items ?? []))), k)),
      spot(d, "templates", categoryPicker(skills))),
  };
  redrawSkills = () => { root.querySelector('[data-section="skills"]')?.replaceWith(pages.skills!()); refresh(); };
  const shown = listed();
  if (!shown.includes(current)) current = "contact";
  const side = h("nav", { className: "side", ariaLabel: "CV sections" }, ...shown.map(navItem), ...addSection());
  return { side, panes: shown.map((key) => pages[key]?.() ?? entrySection(key as SectionKey)) };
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
  Object.assign(state, { mode, viewing, data, tried: false });
  left.clear();
  state.baseline = fingerprint(data);
  startBlank(data.sections.experience, () => ({ title: "", bullets: [] }));
  render();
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
  added.clear();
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
  if (state.problems.length) {
    state.tried = true;
    refresh();
    return goToProblem();
  }
  const draft = state.mode === "draft";
  const first = !state.versions.length;
  try {
    // An upload (or the very first CV) makes a new version; otherwise the version on screen is edited.
    const r = draft || state.viewing === null
      ? await send("POST", "/api/cv/versions", { data: state.data, importId: draft ? state.pending!.id : undefined })
      : await send("PUT", `/api/cv/versions/${state.viewing}`, { data: state.data, updatedAt: state.updatedAt });
    state.viewing = r.id;
    keepHistory = true;
    await load();
    notify(first ? "✓ Saved. You can now generate resumes" : draft ? "✓ Saved and now used for resumes" : "✓ Changes saved");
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
    // Two flows, one at a time. Red is what has to be done before resumes can be made (or this save can go through);
    // blue, once that is over, is what would make the CV stronger.
    const unsaved = !state.versions.length;
    const lacking = (field: string) => state.minimum.some((p) => p.key === "contact" && p.field === field);
    const who = [lacking("name") && "name", lacking("email") && "email"].filter(Boolean).join(" and ");
    const required = who ? `add your ${who}`
      : state.minimum.length ? "add a job or internship"
      : (state.tried || state.mode === "draft") && state.problems.length ? "finish the highlighted fields"
      : unsaved ? "save your CV to make resumes" : "";
    const need = required ? [...root.querySelectorAll<HTMLElement>(".f.invalid")] : [];
    if (!state.data.sections.experience.length) need.push(...find([[state.data, "add:experience"]]).filter((el) => el.isConnected));
    if (required && !need.length && unsaved && saveButton) need.push(saveButton);
    // Besides the next step, the section on screen keeps its own basics marked.
    const suggested = required ? [] : find([...(s.next?.targets ?? []), ...(s.basics[current]?.() ?? [])]).filter((el) => el.isConnected);
    nextTargets = [...new Set([...need, ...suggested])].filter((el) => el !== saveButton);
    tip.textContent = required ? `Required: ${required}` : s.next ? `Next: ${s.next.tip}` : "";
    tip.classList.toggle("required", !!required);
    for (const el of [...root.querySelectorAll(".suggested, .required-next, .holds-next, .holds-required"), saveButton]) el?.classList.remove("suggested", "required-next", "holds-next", "holds-required");
    const mark = (el: HTMLElement, kind: string, holds: string) => {
      el.classList.add(kind);
      for (let d = el.closest("details"); d && root.contains(d); d = d.parentElement!.closest("details")) d.classList.add(holds);
      const pane = el.closest<HTMLElement>("[data-section]")?.dataset.section;
      root.querySelector(`[data-nav="${pane}"]`)?.classList.add(holds);
    };
    for (const el of suggested) mark(el, "suggested", "holds-next");
    for (const el of need) mark(el, "required-next", "holds-required");
    tip.onclick = () => goTo(required ? need[0] : find(s.next?.targets ?? [])[0]);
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
      absent.length ? h("p", { className: "hint" }, `Not found in this PDF: ${absent.join(", ")}. Add them from the sidebar; the less common ones are under "+ Add section".`) : null,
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
  // Redrawing the same section keeps the place in it.
  const scroller = root.querySelector<HTMLElement>(".panes");
  const scroll = scroller?.dataset.at === current ? scroller.scrollTop : 0;
  watchers = [];
  spots = new WeakMap();
  const { side, panes: pages } = form(state.data);
  const { pinned, review } = bar();
  const panes = h("div", { className: "panes" }, ...review.filter(Boolean) as Node[], h("fieldset", {}, ...pages));
  const editor = h("section", { className: "panel editor" }, pinned, h("div", { className: "layout" }, side, panes));
  root.replaceChildren(editor);
  panes.dataset.at = current;
  panes.scrollTop = scroll;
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
