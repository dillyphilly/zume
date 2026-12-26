// Dates as they are typed: "Mar 2024", "03/2024", "3 24", "2024-03", "present".

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/**
 * `month` stores "YYYY-MM" or "present". `text` stores what is printed: "May 2024" or "2024". `year` stores "2024".
 */
export type DateMode = "month" | "text" | "year";

export function parseDate(value: string): { y: number; m: number | null } | null {
  let hit = /^(\d{4})-(\d{2})$/.exec(value);
  if (hit) return { y: Number(hit[1]), m: Number(hit[2]) - 1 };
  hit = /^([A-Za-z]{3,9})\.? (\d{4})$/.exec(value);
  const m = hit ? monthsStarting(hit[1]!)[0] : undefined;
  if (hit && m !== undefined) return { y: Number(hit[2]), m };
  return /^\d{4}$/.test(value) ? { y: Number(value), m: null } : null;
}

export function formatDate(value: string) {
  if (value === "present") return "Present";
  const d = parseDate(value);
  return !d ? value : d.m === null ? String(d.y) : `${MONTHS[d.m]} ${d.y}`;
}

/** Month numbers (0-11) whose name starts with what was typed. */
export const monthsStarting = (typed: string) => {
  const t = typed.toLowerCase().replace(/\.$/, "");
  return t ? FULL.flatMap((name, i) => (name.startsWith(t) || (t.length > 3 && t.startsWith(MONTHS[i]!.toLowerCase()) && name.startsWith(t)) ? [i] : [])) : [];
};

/**
 * The value to store for what was typed, or null if it isn't a complete date for this kind of field. Two-digit years are
 * only read when `short` is set (on leaving the field), so "Mar 20" isn't taken as 2020 halfway through "Mar 2024".
 */
export function readDate(typed: string, mode: DateMode, opts: { present?: boolean; short?: boolean } = {}, now = new Date()): string | null {
  const t = typed.trim().toLowerCase().replace(/\s+/g, " ");
  if (opts.present && /^(present|current|now)$/.test(t)) return "present";
  const year = (s: string) => {
    if (s.length === 4) return Number(s);
    if (!opts.short || s.length !== 2) return null;
    const y = 2000 + Number(s);
    return y > now.getFullYear() + 10 ? y - 100 : y;
  };
  let y: number | null = null, m: number | null = null, hit: RegExpExecArray | null;
  if ((hit = /^(\d{4})[-/. ](\d{1,2})$/.exec(t))) [y, m] = [Number(hit[1]), Number(hit[2]) - 1];
  else if ((hit = /^(\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(t))) [y, m] = [year(hit[2]!), Number(hit[1]) - 1];
  else if ((hit = /^([a-z]+)\.?,? ?'?(\d{4}|\d{2})$/.exec(t))) {
    const found = monthsStarting(hit[1]!);
    if (found.length !== 1) return null;
    [y, m] = [year(hit[2]!), found[0]!];
  } else if (/^\d{4}$/.test(t) && mode !== "month") y = Number(t);
  if (y === null || y < 1900 || y > 2100 || (m !== null && (m < 0 || m > 11))) return null;
  if (mode === "month") return m === null ? null : `${y}-${String(m + 1).padStart(2, "0")}`;
  if (mode === "year") return String(y);
  return m === null ? String(y) : `${MONTHS[m]} ${y}`;
}
