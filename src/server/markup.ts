// Bullet mini-markup: **bold**, __underline__, *italic*  ->  LaTeX. The LLM never writes raw LaTeX.

const SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#", "_": "\\_",
  "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "|": "\\textbar{}",
};
export const escapeTeX = (s: string) => s.replace(/[\\&%$#_{}~^|]/g, (c) => SPECIAL[c]!);

type Node = string | { cmd: "bold" | "underline" | "italic"; kids: Node[] };
const CMD = { "**": ["bold", "\\textbf{"], "__": ["underline", "\\underline{"], "*": ["italic", "\\textit{"] } as const;

export type Style = "bold" | "underline" | "italic";

/** Parse markup into a tree; returns null when markers are unbalanced or cross. */
export function parse(s: string): Node[] | null {
  const parts = s.split(/(\*+|__)/);
  const root: Node[] = [];
  const stack: { mark: keyof typeof CMD; kids: Node[] }[] = [];
  const cur = () => (stack.length ? stack[stack.length - 1]!.kids : root);
  const open = (mark: keyof typeof CMD) => {
    if (stack.some((f) => f.mark === mark)) return false; // crossing
    stack.push({ mark, kids: [] });
    return true;
  };
  const close = () => { const top = stack.pop()!; cur().push({ cmd: CMD[top.mark][0], kids: top.kids }); };

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (i % 2 === 0) { if (p) cur().push(p); continue; }
    if (p === "__") {
      if (stack[stack.length - 1]?.mark === "__") close();
      else if (!open("__")) return null;
      continue;
    }
    // A run of asterisks: close what it can, innermost first, then open with what is left.
    let n = p.length;
    while (n > 0) {
      const top = stack[stack.length - 1]?.mark;
      if (top === "*" && n !== 2) { close(); n -= 1; }
      else if (top === "**" && n >= 2) { close(); n -= 2; }
      else if (n === 3 && !stack.some((f) => f.mark === "*" || f.mark === "**")) {
        // "***" opens both. Whichever is closed first is the inner one.
        const next = parts.slice(i + 1).find((x, k) => k % 2 === 1 && x.startsWith("*"));
        const order = next?.length === 2 ? (["*", "**"] as const) : (["**", "*"] as const);
        if (!open(order[0]) || !open(order[1])) return null;
        n = 0;
      } else {
        const mark = n >= 2 ? "**" : "*";
        if (!open(mark)) return null;
        n -= mark.length;
      }
    }
  }
  return stack.length ? null : root;
}

export interface Run { text: string; styles: Style[] }

/** The inverse of parse: formatted runs of text (as edited on screen) back to markup. */
export function runsToMarkup(runs: Run[]): string {
  const MARK: Record<Style, string> = { bold: "**", underline: "__", italic: "*" };
  // Keep spaces outside the markers: they take only the styles shared by the words on both sides.
  const parts = runs.flatMap((r) => {
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.text)!;
    return [{ text: lead!, styles: [] as Style[], space: true }, { text: core!, styles: r.styles, space: false }, { text: trail!, styles: [] as Style[], space: true }];
  }).filter((r) => r.text);
  parts.forEach((part, i) => {
    if (!part.space) return;
    const before = parts.slice(0, i).reverse().find((x) => !x.space)?.styles ?? [];
    const after = parts.slice(i + 1).find((x) => !x.space)?.styles ?? [];
    part.styles = before.filter((s) => after.includes(s));
  });

  let out = "";
  const stack: Style[] = [];
  parts.forEach((part, i) => {
    const firstUnwanted = stack.findIndex((s) => !part.styles.includes(s));
    if (firstUnwanted >= 0) while (stack.length > firstUnwanted) out += MARK[stack.pop()!];
    // Open the longest-lasting style first so it ends up outermost.
    const lasts = (s: Style) => { let k = i; while (parts[k]?.styles.includes(s)) k++; return k; };
    for (const s of part.styles.filter((x) => !stack.includes(x)).sort((a, b) => lasts(b) - lasts(a))) { out += MARK[s]; stack.push(s); }
    out += part.text;
  });
  while (stack.length) out += MARK[stack.pop()!];
  return out;
}

const emit = (nodes: Node[]): string =>
  nodes.map((n) => (typeof n === "string" ? escapeTeX(n) : `${CMD[n.cmd === "bold" ? "**" : n.cmd === "underline" ? "__" : "*"][1]}${emit(n.kids)}}`)).join("");

export function markupToTeX(s: string): string {
  const tree = parse(s);
  if (tree) return emit(tree);
  return escapeTeX(s.replace(/\*\*|__|\*/g, "")); // malformed markup: drop formatting, keep text
}

/** Plain text with markup markers removed (for validation / matching). */
export const stripMarkup = (s: string) => s.replace(/\*\*|__|\*/g, "");
