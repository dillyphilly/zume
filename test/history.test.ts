import { test, expect } from "bun:test";
import { createHistory } from "../src/web/history";
import { searchCountries, countryFor } from "../src/web/countries";

test("undo and redo step through changes, and typing is grouped", () => {
  const h = createHistory((d) => d.name.trim());
  h.reset({ name: "" });
  h.record({ name: "A" }, "box", 0);
  h.record({ name: "Al" }, "box", 200);
  h.record({ name: "Al " }, "box", 300); // nothing that would save
  h.record({ name: "Alex" }, "box", 5000);
  expect(h.step(-1).name).toBe("Al ");
  expect(h.step(-1).name).toBe("");
  expect(h.step(-1)).toBeNull();
  expect(h.step(1).name).toBe("Al ");
  h.record({ name: "Bo" });
  expect(h.can(1)).toBe(false);
});

test("countries are found by name, letters or code", () => {
  expect(searchCountries("germ")[0]!.iso).toBe("DE");
  expect(searchCountries("+44")[0]!.iso).toBe("GB");
  expect(searchCountries("1")[0]!.iso).toBe("US");
  expect(searchCountries("kingdom")[0]!.iso).toBe("GB");
  expect(countryFor("+1", "CA")!.flag).toBe("🇨🇦");
});
