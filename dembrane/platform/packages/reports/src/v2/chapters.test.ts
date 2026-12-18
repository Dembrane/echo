import { describe, expect, test } from "bun:test";
import { buildChapters, defaultStage } from "./chapters";
import type { ReceiptKind } from "./contract";
import { tinyArtifact, tinySpec } from "./fixtures/tiny";

describe("chapters", () => {
  test("defaultStage sets expected stage defaults and applies overrides", () => {
    const stage = defaultStage({ entityMode: "conversations" });
    expect(stage.entityMode).toBe("conversations");
    expect(stage.colorBy).toBe("theme");
    expect(stage.belowHorizon).toBe("dim");
    expect(stage.camera).toEqual({ type: "fit_all" });
    expect(stage.highlightEdges).toEqual([]);
  });

  test("buildChapters builds deterministic chapters with hub highlightEdges and range chapter", () => {
    const popcornKinds = new Map<string, ReceiptKind>(
      tinyArtifact.popcorns.map((p) => [p.id, p.kind]),
    );
    const chapters = buildChapters({
      popcorns: tinySpec.popcorns,
      popcornKinds,
      conversations: tinySpec.conversations,
      themes: tinySpec.themes.map((t) => ({ ...t, title: null, author: "template" as const })),
      rootId: tinySpec.meta.rootId,
    });

    const templates = chapters.map((c) => c.template);
    expect(templates[0]).toBe("intro");
    expect(templates[1]).toBe("hub");
    expect(templates).toContain("branch");
    expect(templates).toContain("outliers");
    expect(templates).toContain("themes");
    expect(templates).toContain("kinds");
    expect(templates).toContain("conversations");
    expect(templates).toContain("range");
    expect(templates[templates.length - 1]).toBe("finale");

    const hub = chapters.find((c) => c.template === "hub")!;
    expect(hub.stage.spotlightIds).toEqual([tinySpec.meta.rootId]);
    expect(hub.stage.highlightEdges.length).toBeGreaterThan(0);
    expect(
      hub.stage.highlightEdges.every((e) => e.a === tinySpec.meta.rootId && e.label === null),
    ).toBe(true);

    // Every deterministic chapter is template-authored with empty source arrays and no participant titles in facts.
    for (const ch of chapters) {
      expect(ch.author).toBe("template");
      expect(ch.title).toBeNull();
      expect(ch.body).toBeNull();
      expect(ch.sourcePopcornIds).toEqual([]);
      expect(ch.sourceConversationIds).toEqual([]);
    }

    const range = chapters.find((c) => c.template === "range")!;
    expect(range.facts.code).toBe("03");
    expect(range.facts.title).toBe("");
  });
});
