export const currentYM = () => new Date().toISOString().slice(0, 7);
export const monthIndex = (ym: string, now = currentYM()) => {
  const s = ym === "present" ? now : ym;
  return +s.slice(0, 4) * 12 + (+s.slice(5, 7) - 1);
};
export const ymFromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/** Most recent first: end date desc, then start date desc. */
export function sortByRecency<T>(items: T[], get: (t: T) => { start: string; end: string }): T[] {
  return [...items].sort((a, b) => {
    const x = get(a), y = get(b);
    return monthIndex(y.end) - monthIndex(x.end) || monthIndex(y.start) - monthIndex(x.start);
  });
}
