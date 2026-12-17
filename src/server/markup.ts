// Bullet mini-markup: **bold**, __underline__, *italic*  ->  LaTeX. The LLM never writes raw LaTeX.

const SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", "$": "\\$", "#": "\\#", "_": "\\_",
  "{": "\\{", "}": "\\}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "|": "\\textbar{}",
};
export const escapeTeX = (s: string) => s.replace(/[\\&%$#_{}~^|]/g, (c) => SPECIAL[c]!);

type Node = string | { cmd: "bold" | "underline" | "italic"; kids: Node[] };
const CMD = { "**": ["bold", "\\textbf{"], "__": ["underline", "\\underline{"], "*": ["italic", "\\textit{"] } as const;

/** Parse markup into a tree; returns null when markers are unbalanced or cross. */
function parse(s: string): Node[] | null {
  const parts = s.split(/(\*\*|__|\*)/);
  const root: Node[] = [];
  const stack: { mark: string; kids: Node[]; cmd: any }[] = [];
  const cur = () => (stack.length ? stack[stack.length - 1]!.kids : root);
  for (const p of parts) {
    if (p === "**" || p === "__" || p === "*") {
      const top = stack[stack.length - 1];
      if (top && top.mark === p) {
        stack.pop();
        cur().push({ cmd: top.cmd, kids: top.kids });
      } else if (stack.some((f) => f.mark === p)) {
        return null; // crossing
      } else {
        stack.push({ mark: p, kids: [], cmd: CMD[p][0] });
      }
    } else if (p) cur().push(p);
  }
  return stack.length ? null : root;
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
