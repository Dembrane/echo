import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { catalogEntries, LOCALES } from "@dembrane/i18n";
import { actionLabels, NAMED_ACTIONS } from "../src/labels";

test("every named action has words in every language, and no two share them", () => {
  for (const locale of LOCALES) {
    const url = new URL(`../../i18n/locales/${locale}.po`, import.meta.url);
    const entries = catalogEntries(readFileSync(url, "utf8"));
    const words = [...NAMED_ACTIONS].map((a) => [a, entries.get(`audit.action.${a}`)] as const);
    expect(words.filter(([, text]) => !text).map(([a]) => `${locale} ${a}`)).toEqual([]);
    expect(new Set(words.map(([, text]) => text)).size).toBe(words.length);
    // Words left behind by a renamed action.
    const named = new Set([...NAMED_ACTIONS].map((a) => `audit.action.${a}`));
    expect(
      [...entries.keys()].filter((k) => k.startsWith("audit.action.") && !named.has(k)),
    ).toEqual([]);
  }
});

test("an action is said in the reader's language, and a route without a name keeps its code", () => {
  expect(actionLabels("nl-NL")("audit.export")).toBe("Auditlogboek geëxporteerd");
  expect(actionLabels(null)("transcript.view")).toBe("Viewed a transcript");
  expect(actionLabels(null)("POST /api/v2/feedback/reports")).toBe("POST /api/v2/feedback/reports");
});
