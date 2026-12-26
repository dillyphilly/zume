// Phone entry. The country code has its own field, "+1" unless changed. The number takes digits only: a US one gets its
// punctuation added, "(408) 966-5319", and another country's keeps digits and spaces, since formats differ. The two are
// stored as one string, with the code left off for +1.

const TWO_DIGIT = /^(2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/;
export const formatCode = (raw: string) => `+${raw.replace(/\D/g, "").slice(0, 3)}`;

export function splitPhone(raw: string): { code: string; number: string } {
  const t = raw.trim();
  if (!t.startsWith("+")) return { code: "+1", number: formatPhone(t) };
  const spaced = /^\+(\d{1,3})[\s.(-]+(.*)$/.exec(t);
  const d = t.slice(1).replace(/\D/g, "");
  const code = spaced?.[1] ?? (/^[17]/.test(d) ? d.slice(0, 1) : TWO_DIGIT.test(d) ? d.slice(0, 2) : d.slice(0, 3));
  const rest = spaced?.[2] ?? d.slice(code.length);
  return { code: `+${code}`, number: code === "1" ? formatPhone(rest) : rest.replace(/[^\d ]/g, " ").replace(/ +/g, " ").trim() };
}
export const joinPhone = (code: string, number: string) => (!number.trim() ? "" : code === "+1" ? number : `${code} ${number}`);

/** How a US number is shown. Anything with more digits is left as it is. */
export function formatPhone(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length > 10) return raw;
  if (!d) return "";
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

const digitsIn = (s: string) => s.replace(/\D/g, "").length;
/** Where the cursor goes to sit just after the k-th digit. */
function after(text: string, k: number) {
  if (k <= 0) return text.startsWith("(") ? 1 : 0;
  for (let i = 0, seen = 0; i < text.length; i++) if (/\d/.test(text[i]!) && ++seen === k) return i + 1;
  return text.length;
}

/**
 * The result of one edit (typing, pasting or deleting) on the range `start`–`end`. Deleting works on digits: the
 * punctuation in between is skipped, never deleted by itself.
 */
export function editPhone(value: string, start: number, end: number, type: string, data = "", intl = false): { value: string; caret: number } {
  const deleting = type.startsWith("delete");
  const typed = deleting ? "" : data;
  if (intl) {
    // Ordinary text editing, limited to digits and spaces.
    if (deleting && start === end) type.endsWith("Forward") ? end++ : (start = Math.max(0, start - 1));
    const add = typed.replace(/[^\d ]/g, "");
    if (!deleting && !add) return { value, caret: end };
    const next = value.slice(0, start) + add + value.slice(end);
    return digitsIn(next) > 14 ? { value, caret: end } : { value: next, caret: start + add.length };
  }

  const digits = value.replace(/\D/g, "");
  let from = digitsIn(value.slice(0, start)), to = digitsIn(value.slice(0, end));
  if (deleting && from === to) {
    if (/Line|Word/.test(type)) type.endsWith("Forward") ? (to = digits.length) : (from = 0);
    else if (type.endsWith("Forward")) to = Math.min(digits.length, to + 1);
    else from = Math.max(0, from - 1);
  }
  const add = typed.replace(/\D/g, "");
  if (!deleting && !add) return { value, caret: end }; // letters and symbols do nothing
  let next = digits.slice(0, from) + add + digits.slice(to);
  let k = from + add.length;
  if (next.length === 11 && next.startsWith("1")) { next = next.slice(1); k--; }
  if (add && next.length > 10) return { value, caret: end }; // full
  const text = next.length > 10 ? next : formatPhone(next);
  return { value: text, caret: after(text, k) };
}
