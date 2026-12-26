import { test, expect } from "bun:test";
import { readDate, formatDate, monthsStarting } from "../src/shared/date-entry";
import { parseForSave, validPhone, validLocation, formatURL } from "../src/shared/cv-check";

const now = new Date(2026, 11, 25);

test("typed dates in the usual shapes", () => {
  for (const t of ["Mar 2024", "march 2024", "03/2024", "3-2024", "2024-03", "3 2024", "mar, 2024"]) expect(readDate(t, "month")).toBe("2024-03");
  expect(readDate("mar 24", "month", { short: true }, now)).toBe("2024-03");
  expect(readDate("6/98", "month", { short: true }, now)).toBe("1998-06");
  expect(readDate("present", "month", { present: true })).toBe("present");
  expect(readDate("May 2027", "text")).toBe("May 2027");
  expect(readDate("2024", "text")).toBe("2024");
});

test("unfinished or impossible dates aren't taken", () => {
  for (const t of ["", "mar", "mar 2", "mar 20", "13/2024", "2024", "ma 2024", "present"]) expect(readDate(t, "month")).toBeNull();
  expect(monthsStarting("ma")).toEqual([2, 4]);
  expect(formatDate("2024-03")).toBe("Mar 2024");
});

test("phone and location must be whole; a bare web address gets https://", () => {
  expect(["(408) 966-5319", "408-966-5319", "1 408 966 5319", "+44 20 7946 0958"].every(validPhone)).toBe(true);
  expect(["(4", "(408) 966-531", "+44 20", "call me 4089665319"].some(validPhone)).toBe(false);
  expect(["Boston, MA", "London, United Kingdom", "Remote"].every(validLocation)).toBe(true);
  expect(["Boston", "Boston,", ", MA", "Boston, M"].some(validLocation)).toBe(false);
  expect(formatURL("github.com/me")).toBe("https://github.com/me");
  expect(formatURL("git")).toBe("git");
});

test("saving refuses a partial phone or location and completes a link", () => {
  const base = {
    contact: { name: "T", email: "t@example.com", phone: "(4", location: "Boston", links: [{ label: "GitHub", url: "github.com/me" }] },
    education: [], profile: { facts: [] }, skills_pool: { categories: [] },
    sections: { experience: [{ title: "Engineer", start: "2024-01", end: "present", bullets: [] }] },
  };
  const bad = parseForSave(base);
  expect(!bad.ok && bad.problems.map((p) => p.field).sort()).toEqual(["location", "phone"]);
  const good = parseForSave({ ...base, contact: { ...base.contact, phone: "(408) 966-5319", location: "Boston, MA" } });
  expect(good.ok && good.cv.contact.links[0]!.url).toBe("https://github.com/me");
});
