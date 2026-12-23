import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LOCALES, parsePo } from "@dembrane/i18n";
import { actionLabels, NAMED_ACTIONS, NAMED_OBJECTS, objectLabels } from "../src/labels";

/** The languages whose words are written by hand; the catalog translator fills the rest. */
const WRITTEN = new Set(["en-US", "nl-NL"]);

const catalog = (locale: string) =>
  new Map(
    parsePo(readFileSync(new URL(`../../i18n/locales/${locale}.po`, import.meta.url), "utf8"))
      .entries.filter((e) => !e.obsolete && e.msgid.startsWith("audit."))
      .map((e) => [e.msgid, e.msgstr]),
  );

const ids = [
  ...[...NAMED_ACTIONS].map((a) => `audit.action.${a}`),
  ...[...NAMED_OBJECTS].map((t) => `audit.object.${t}`),
].sort();

test("every locale lists every action and object, and nothing left behind by a rename", () => {
  for (const locale of LOCALES) expect([...catalog(locale).keys()].sort()).toEqual(ids);
});

test("English and Dutch have words for all of them, and no two actions share any", () => {
  for (const locale of WRITTEN) {
    const entries = catalog(locale);
    expect(ids.filter((id) => !entries.get(id)).map((id) => `${locale} ${id}`)).toEqual([]);
    const words = [...NAMED_ACTIONS].map((a) => entries.get(`audit.action.${a}`));
    expect(new Set(words).size).toBe(words.length);
  }
});

test("actions and objects are said in the reader's language", () => {
  expect(actionLabels("nl-NL")("audit.export")).toBe("Auditlogboek exporteren");
  expect(actionLabels(null)("transcript.view")).toBe("View transcript");
  expect(actionLabels(null)("POST /api/none")).toBe("POST /api/none");
  expect(objectLabels("nl")("conversation")).toBe("Gesprek");
  expect(objectLabels(null)("membership")).toBe("Member");
  expect(objectLabels(null)("something_new")).toBe("Item");
  expect(objectLabels(null)(null)).toBeNull();
});
