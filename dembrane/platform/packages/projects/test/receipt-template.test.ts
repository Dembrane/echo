import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RECEIPT_TEMPLATE,
  parseReceiptTemplate,
  RECEIPT_KINDS,
  resolveReceiptTemplate,
} from "../src";

const valid = () => ({
  v: 1,
  title: { on: true, prompt: "A short title" },
  summary: { on: true },
  demographics: { on: true, fields: [{ key: "age_group", label: "Age group" }] },
  popcorns: { on: true, prompt: null, kinds: ["idea", "need"] },
});

describe("DEFAULT_RECEIPT_TEMPLATE", () => {
  test("title and summary on; popcorns off with every kind listed; who took part off", () => {
    expect(DEFAULT_RECEIPT_TEMPLATE).toEqual({
      v: 1,
      title: { on: true, prompt: null },
      summary: { on: true },
      demographics: { on: false, fields: [] },
      popcorns: { on: false, prompt: null, kinds: [...RECEIPT_KINDS] },
    });
  });
});

describe("RECEIPT_KINDS", () => {
  test("the eight Popcorn room kinds plus todo, in deck order", () => {
    expect([...RECEIPT_KINDS]).toEqual([
      "need",
      "observation",
      "distinction",
      "practice",
      "idea",
      "objection",
      "question",
      "decision",
      "todo",
    ]);
  });
});

describe("parseReceiptTemplate", () => {
  test("accepts the Popcorn room kinds, in catalog order", () => {
    const t = valid();
    t.popcorns.kinds = ["decision", "objection", "practice", "distinction"];
    expect(parseReceiptTemplate(t)?.popcorns.kinds).toEqual([
      "distinction",
      "practice",
      "objection",
      "decision",
    ]);
  });

  test("accepts a valid template and keeps kinds in catalog order", () => {
    expect(parseReceiptTemplate(valid())).toEqual({
      ...valid(),
      v: 1,
      popcorns: { on: true, prompt: null, kinds: ["need", "idea"] },
    });
  });

  test("a blank prompt reads as null", () => {
    const t = valid();
    t.title.prompt = "   ";
    expect(parseReceiptTemplate(t)?.title.prompt).toBeNull();
  });

  test("refuses null, other versions and missing blocks", () => {
    expect(parseReceiptTemplate(null)).toBeNull();
    expect(parseReceiptTemplate({ ...valid(), v: 2 })).toBeNull();
    const { summary: _summary, ...rest } = valid();
    expect(parseReceiptTemplate(rest)).toBeNull();
  });

  test("refuses every block off", () => {
    const t = valid();
    t.title.on = false;
    t.summary.on = false;
    t.demographics.on = false;
    t.popcorns.on = false;
    expect(parseReceiptTemplate(t)).toBeNull();
  });

  test("who took part on needs a field; off may keep none", () => {
    const t = valid();
    t.demographics.fields = [];
    expect(parseReceiptTemplate(t)).toBeNull();
    t.demographics.on = false;
    expect(parseReceiptTemplate(t)?.demographics).toEqual({ on: false, fields: [] });
  });

  test("field keys follow the pattern and are unique", () => {
    for (const key of ["Age", "age-group", "", "a".repeat(41)]) {
      const t = valid();
      t.demographics.fields = [{ key, label: "Age" }];
      expect(parseReceiptTemplate(t)).toBeNull();
    }
    const t = valid();
    t.demographics.fields = [
      { key: "age", label: "Age" },
      { key: "age", label: "Age again" },
    ];
    expect(parseReceiptTemplate(t)).toBeNull();
  });

  test("field labels hold 1 to 60 characters", () => {
    const t = valid();
    t.demographics.fields = [{ key: "a", label: " " }];
    expect(parseReceiptTemplate(t)).toBeNull();
    t.demographics.fields = [{ key: "a", label: "x".repeat(61) }];
    expect(parseReceiptTemplate(t)).toBeNull();
    t.demographics.fields = [{ key: "a", label: "x".repeat(60) }];
    expect(parseReceiptTemplate(t)).not.toBeNull();
  });

  test("at most 8 fields", () => {
    const t = valid();
    t.demographics.fields = Array.from({ length: 9 }, (_, i) => ({ key: `f${i}`, label: `F${i}` }));
    expect(parseReceiptTemplate(t)).toBeNull();
    t.demographics.fields.pop();
    expect(parseReceiptTemplate(t)?.demographics.fields).toHaveLength(8);
  });

  test("popcorns on needs a kind, and every kind must be known", () => {
    const t = valid();
    t.popcorns.kinds = [];
    expect(parseReceiptTemplate(t)).toBeNull();
    t.popcorns.kinds = ["need", "tension"];
    expect(parseReceiptTemplate(t)).toBeNull();
  });

  test("a prompt over 2000 characters is refused", () => {
    const t = valid();
    t.title.prompt = "x".repeat(2001);
    expect(parseReceiptTemplate(t)).toBeNull();
  });
});

describe("resolveReceiptTemplate", () => {
  test("null and invalid fall back to the default", () => {
    expect(resolveReceiptTemplate(null)).toEqual(DEFAULT_RECEIPT_TEMPLATE);
    expect(resolveReceiptTemplate({ v: 1 })).toEqual(DEFAULT_RECEIPT_TEMPLATE);
  });

  test("a valid template is used", () => {
    expect(resolveReceiptTemplate(valid()).demographics.on).toBe(true);
  });
});
