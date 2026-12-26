import { test, expect } from "bun:test";
import { editPhone, formatPhone, splitPhone, joinPhone } from "../src/shared/phone";

/** Runs edits from a cursor position, the way the input does. "<" is Backspace, ">" is Delete. */
function type(keys: string, value = "", caret = value.length, intl = false) {
  for (const k of keys) {
    const kind = k === "<" ? "deleteContentBackward" : k === ">" ? "deleteContentForward" : "insertText";
    ({ value, caret } = editPhone(value, caret, caret, kind, k, intl));
  }
  return { value, caret };
}

test("punctuation appears from the first digit", () => {
  expect(["4", "40", "408", "4089", "4089665", "4089665319"].map((k) => type(k).value))
    .toEqual(["(4", "(40", "(408", "(408) 9", "(408) 966-5", "(408) 966-5319"]);
});

test("only digits are accepted, and a US number stops at ten", () => {
  expect(type("4a-0 8x").value).toBe("(408");
  expect(type("40896653190").value).toBe("(408) 966-5319");
});

test("backspace removes a digit and any punctuation around it", () => {
  expect(type("<", "(408) 9").value).toBe("(408");
  expect(type("<<<<<<<<<<", "(408) 966-5319").value).toBe("");
  // Right after ") " the digit before the punctuation goes.
  expect(type("<", "(408) 966-5319", 6)).toEqual({ value: "(409) 665-319", caret: 3 });
  expect(type(">", "(408) 966-5319", 4).value).toBe("(408) 665-319");
});

test("editing in the middle keeps the cursor with its digit", () => {
  expect(type("1", "(408) 96", 2)).toEqual({ value: "(410) 896", caret: 3 });
});

test("replacing a selection, pasting and autofill", () => {
  expect(editPhone("(408) 966-5319", 0, 14, "insertText", "5").value).toBe("(5");
  expect(editPhone("", 0, 0, "insertFromPaste", "1-408-966-5319").value).toBe("(408) 966-5319");
  expect(formatPhone("408-966-5319")).toBe("(408) 966-5319");
});

test("another country's number takes digits and spaces, ungrouped", () => {
  expect(type("20 7946-x", "", 0, true).value).toBe("20 7946");
  expect(type("<<", "20", 2, true).value).toBe("");
});

test("the country code is split off and joined back", () => {
  expect(splitPhone("(408) 966-5319")).toEqual({ code: "+1", number: "(408) 966-5319" });
  expect(splitPhone("+1 408.966.5319")).toEqual({ code: "+1", number: "(408) 966-5319" });
  expect(splitPhone("+442079460958")).toEqual({ code: "+44", number: "2079460958" });
  expect(splitPhone("+353 1 234 5678")).toEqual({ code: "+353", number: "1 234 5678" });
  expect(joinPhone("+1", "(408) 966-5319")).toBe("(408) 966-5319");
  expect(joinPhone("+44", "20 7946 0958")).toBe("+44 20 7946 0958");
  expect(joinPhone("+44", "")).toBe("");
});
