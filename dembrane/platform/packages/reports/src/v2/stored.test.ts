import { describe, expect, test } from "bun:test";
import { ReportV2Spec } from "./contract";
import { ReportV2ArtifactV1 } from "./contract-v1";
import { tinySpec } from "./fixtures/tiny";
import frontDoorV1 from "./fixtures/v1/front-door.json";
import tinyV1 from "./fixtures/v1/tiny.json";
import { parseStored } from "./stored";

const GOLDENS: Record<string, unknown> = { "tiny.json": tinyV1, "front-door.json": frontDoorV1 };
const golden = (name: string) => JSON.stringify(GOLDENS[name]);

describe("parseStored", () => {
  test("empty, invalid JSON and unknown versions are null", () => {
    expect(parseStored(null)).toBeNull();
    expect(parseStored("")).toBeNull();
    expect(parseStored("{not json")).toBeNull();
    expect(parseStored(JSON.stringify({ version: 3 }))).toBeNull();
    expect(parseStored(JSON.stringify({ ...tinySpec, version: 1 }))).toBeNull();
  });

  test("a v2.1 spec round-trips", () => {
    expect(parseStored(JSON.stringify(tinySpec))).toEqual(tinySpec);
  });

  test("a v2.1 spec stored before kind summaries parses with none", () => {
    const { kindSummaries: _, ...older } = tinySpec;
    expect(parseStored(JSON.stringify(older))?.kindSummaries).toEqual([]);
  });

  test("a v2.1 spec that misses the schema is null", () => {
    expect(parseStored(JSON.stringify({ ...tinySpec, views: [] }))).toBeNull();
  });

  for (const name of ["tiny.json", "front-door.json"]) {
    test(`the v2.0 golden ${name} upcasts to a valid spec`, () => {
      const raw = golden(name);
      const v1 = ReportV2ArtifactV1.parse(JSON.parse(raw));
      const spec = parseStored(raw);
      expect(spec).not.toBeNull();
      if (!spec) return;
      expect(ReportV2Spec.safeParse(spec).error).toBeUndefined();
      expect(spec.kindSummaries).toEqual([]);
      expect(spec.popcorns.length).toBe(v1.popcorns.length);
      expect(spec.conversations.length).toBe(v1.conversations.length);
      expect(spec.views.map((v) => v.id)).toEqual(v1.layouts.map((l) => l.id));
      expect(spec.chapters.map((c) => c.viewId)).toEqual(v1.chapters.map((c) => c.layoutId));
      // Generated text survives; every ai block depends on every node (the v2.0 rule).
      for (const [i, c] of v1.chapters.entries()) {
        const up = spec.chapters[i];
        expect(up?.title).toBe(c.title);
        expect(up?.body).toBe(c.body);
        if (up?.author === "ai") expect(up.sourcePopcornIds.length).toBe(v1.popcorns.length);
      }
      if (v1.meta.ai.themes)
        expect(spec.themes.map((t) => t.synthesis)).toEqual(v1.themes.map((t) => t.synthesis));
      // No participant text is kept in the spec outside generated prose (which may cite it).
      const json = JSON.stringify({
        ...spec,
        themes: spec.themes.map((t) => ({ ...t, title: null, lead: null, synthesis: null })),
        chapters: spec.chapters.map((c) => ({ ...c, title: null, body: null })),
      });
      for (const p of v1.popcorns) expect(json.includes(p.phrase)).toBe(false);
    });
  }

  test("v2.0 tension scores become measure m1", () => {
    const spec = parseStored(golden("tiny.json"));
    const m1 = spec?.measures.find((m) => m.id === "m1");
    expect(m1?.type).toBe("scale");
    const view = spec?.views.find((v) => v.id === "tension_1d");
    expect(view?.type === "grid" && view.x.kind === "score" && view.x.measureId).toBe("m1");
    expect(view?.origin).toBe("explored");
  });
});
