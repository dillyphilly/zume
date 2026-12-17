import { monthIndex, ymFromIndex } from "./dates";
import type { DatedEntry } from "../shared/schema";

export interface Range { start: number; end: number } // month indices, inclusive
export const toRange = (e: { start: string; end: string }, now?: string): Range => ({ start: monthIndex(e.start, now), end: monthIndex(e.end, now) });

function coveredSet(rs: Range[]): Set<number> {
  const s = new Set<number>();
  for (const r of rs) for (let m = r.start; m <= r.end; m++) s.add(m);
  return s;
}

/**
 * Gap rule. The timeline of a resume runs from the earliest included job to the latest end date in the *full* CV
 * (so dropping the current job is a gap, dropping old jobs off the tail is not). A violation is any month inside that window
 * that some job in the full CV covers but no *selected* job covers. Months no job covers even in the full CV are unavoidable.
 * Returns violating month-ranges as "YYYY-MM" strings.
 */
export function findGaps(all: DatedEntry[], selectedIds: string[], now?: string): { start: string; end: string }[] {
  const sel = all.filter((e) => selectedIds.includes(e.id));
  if (!sel.length) return all.length ? [{ start: ymFromIndex(Math.min(...all.map((e) => toRange(e, now).start))), end: ymFromIndex(Math.max(...all.map((e) => toRange(e, now).end))) }] : [];
  const base = coveredSet(all.map((e) => toRange(e, now)));
  const got = coveredSet(sel.map((e) => toRange(e, now)));
  const lo = Math.min(...sel.map((e) => toRange(e, now).start));
  const hi = Math.max(...all.map((e) => toRange(e, now).end));
  const gaps: { start: string; end: string }[] = [];
  let open: number | null = null;
  for (let m = lo; m <= hi + 1; m++) {
    const bad = m <= hi && base.has(m) && !got.has(m);
    if (bad && open === null) open = m;
    if (!bad && open !== null) { gaps.push({ start: ymFromIndex(open), end: ymFromIndex(m - 1) }); open = null; }
  }
  return gaps;
}

/** Deterministic repair: greedily add the entry that closes the most uncovered months until no gaps remain. */
export function repairGaps(all: DatedEntry[], selectedIds: string[], now?: string): string[] {
  const ids = [...selectedIds];
  for (let guard = 0; guard < all.length; guard++) {
    const gaps = findGaps(all, ids, now);
    if (!gaps.length) break;
    const missing = coveredSet(gaps.map((g) => ({ start: monthIndex(g.start), end: monthIndex(g.end) })));
    let best: DatedEntry | null = null, bestN = 0;
    for (const e of all) {
      if (ids.includes(e.id)) continue;
      const r = toRange(e, now);
      let n = 0;
      for (let m = r.start; m <= r.end; m++) if (missing.has(m)) n++;
      if (n > bestN) { best = e; bestN = n; }
    }
    if (!best) break;
    ids.push(best.id);
  }
  return ids;
}

/** Entries that would close the given gaps (shown to the LLM on re-prompt). */
export function candidatesFor(all: DatedEntry[], selectedIds: string[], gaps: { start: string; end: string }[]): string[] {
  return all.filter((e) => !selectedIds.includes(e.id) && gaps.some((g) => {
    const r = toRange(e);
    return r.start <= monthIndex(g.end) && r.end >= monthIndex(g.start);
  })).map((e) => e.id);
}
