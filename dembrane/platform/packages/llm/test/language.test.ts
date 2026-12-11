import { expect, test } from "bun:test";
import {
  inOutputLanguage,
  keepToLanguage,
  type LanguageRequest,
  outputLanguage,
  plainLanguage,
  templateLanguage,
} from "../src";

const DUTCH =
  "De buurt wil een moestuin achter de speeltuin, maar niemand wil de sleutel beheren. " +
  "Ze spraken af dat de gemeente het hek betaalt en dat drie bewoners samen het rooster maken.";
const ENGLISH =
  "The neighbourhood wants a vegetable garden behind the playground, but nobody wants to hold " +
  "the key. They agreed that the council pays for the fence and three residents share the rota.";

test("every project language is named in words, region codes included", () => {
  expect(
    ["en", "nl", "de", "fr", "es", "it", "cs", "uk"].map((c) => outputLanguage(c)?.name),
  ).toEqual(["English", "Dutch", "German", "French", "Spanish", "Italian", "Czech", "Ukrainian"]);
  expect(outputLanguage("nl-NL")).toEqual({ code: "nl", name: "Dutch" });
  expect(outputLanguage(" DE ")).toEqual({ code: "de", name: "German" });
  expect(outputLanguage("en_GB")).toEqual({ code: "en", name: "English" });
});

test("multi, empty, null and unknown values fix no language", () => {
  for (const v of ["multi", "", "  ", null, undefined, "pt", "constructor", "__proto__", 42])
    expect(outputLanguage(v)).toBeNull();
});

test("templates render in the fixed language, otherwise as they always did", () => {
  expect(templateLanguage("nl-NL")).toBe("nl");
  expect(templateLanguage("cs")).toBe("cs");
  expect(templateLanguage("multi")).toBe("multi");
  expect(templateLanguage("pt")).toBe("pt");
  expect(templateLanguage("")).toBe("en");
  expect(templateLanguage(null)).toBe("en");
});

test("a fixed language is named before the prompt and repeated at its end", () => {
  const r = inOutputLanguage("PROMPT", "summary", "nl");
  expect(r.system).toBe("Always write in Dutch.");
  expect(r.prompt.startsWith("Write your answer in Dutch.\n\nPROMPT\n\n")).toBe(true);
  expect(
    r.prompt.endsWith("Write the summary in Dutch, even if the text above is in another language."),
  ).toBe(true);
});

test("without a fixed language the prompt is sent exactly as before", () => {
  for (const v of ["multi", "", null, "pt"])
    expect(inOutputLanguage("PROMPT", "summary", v)).toEqual({ prompt: "PROMPT" });
});

test("the check names a plain language and stays unsure on short or mixed text", () => {
  expect(plainLanguage(DUTCH)).toBe("nl");
  expect(plainLanguage(ENGLISH)).toBe("en");
  expect(plainLanguage("Grid delays")).toBeNull();
  expect(plainLanguage(`${DUTCH} ${ENGLISH}`)).toBeNull();
});

function asker(answers: (string | Error)[]) {
  const seen: LanguageRequest[] = [];
  const ask = async (r: LanguageRequest) => {
    seen.push(r);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  return { seen, ask };
}

test("a summary in the project's language is kept without another call", async () => {
  const { seen, ask } = asker([]);
  expect(await keepToLanguage(ENGLISH, "summary", "en", ask)).toBe(ENGLISH);
  expect(seen).toHaveLength(0);
});

test("a summary plainly in another language is rewritten once in the project's language", async () => {
  const { seen, ask } = asker([ENGLISH]);
  expect(await keepToLanguage(DUTCH, "summary", "en", ask)).toBe(ENGLISH);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.system).toBe("Always write in English.");
  expect(seen[0]?.prompt).toContain(`<summary>\n${DUTCH}\n</summary>`);
});

test("the check fails open: errors, empty or still foreign rewrites keep the first summary", async () => {
  for (const answer of [new Error("503"), "", DUTCH, "Too short"]) {
    const { seen, ask } = asker([answer]);
    expect(await keepToLanguage(DUTCH, "summary", "en", ask)).toBe(DUTCH);
    expect(seen).toHaveLength(1);
  }
});

test("no check without a fixed language or when the text is too short to tell", async () => {
  for (const [text, language] of [
    [DUTCH, "multi"],
    [DUTCH, null],
    [DUTCH, ""],
    ["Kort.", "en"],
  ] as const) {
    const { seen, ask } = asker([ENGLISH]);
    expect(await keepToLanguage(text, "summary", language, ask)).toBe(text);
    expect(seen).toHaveLength(0);
  }
});
