// Undo and redo for the CV form, kept as whole copies of the data. A CV is small, so that is cheap and can't drift.

/** Typing in one box within this long of the last keystroke is one step. */
const PAUSE = 1000;
const LIMIT = 200;

/** `same` says whether two copies would save the same, so blank rows and stray spaces aren't steps. */
export function createHistory(same: (data: any) => string) {
  let steps: { json: string; print: string }[] = [];
  let at = 0;
  let last: { from: unknown; time: number } | null = null;
  const snapshot = (data: unknown) => ({ json: JSON.stringify(data), print: same(data) });
  return {
    reset(data: unknown) { steps = [snapshot(data)]; at = 0; last = null; },
    /** `from` is the box being typed in, or null for a change that is always a step of its own. */
    record(data: unknown, from: unknown = null, now = Date.now()) {
      if (!steps.length) return;
      const next = snapshot(data);
      if (next.print === steps[at]!.print) { steps[at] = next; return; }
      steps.length = at + 1; // a new change drops what could have been redone
      const merge = !!from && last?.from === from && now - last.time < PAUSE && at > 0;
      if (merge) steps[at] = next;
      else steps.push(next);
      if (steps.length > LIMIT) steps.shift();
      at = steps.length - 1;
      last = from ? { from, time: now } : null;
    },
    /** The data as it is now saved (the server adds ids), in place of the current step. */
    replace(data: unknown) { if (steps.length) steps[at] = snapshot(data); last = null; },
    can: (by: 1 | -1) => !!steps[at + by],
    /** The data one step back (-1) or forward (1), or null at the end. */
    step(by: 1 | -1): any {
      if (!steps[at + by]) return null;
      at += by;
      last = null;
      return JSON.parse(steps[at]!.json);
    },
  };
}
