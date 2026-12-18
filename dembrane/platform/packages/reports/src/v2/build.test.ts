import { describe, expect, test } from "bun:test";
import { buildSkeleton, embeddingTexts } from "./build";
import {
  FRONT_DOOR_REFERENCE_DATE,
  liveSnapshotFromSource,
  loadFrontDoorRecording,
  loadFrontDoorSource,
  skeletonFromRecording,
} from "./fixture-cli";
import { hydrateReportV2 } from "./hydrate";
import { toPublicArtifact, verifiedLive } from "./public";
import type { SourceSnapshot } from "./types";
import { validateSpec } from "./validate";

describe("buildSkeleton", () => {
  test("produces a valid, byte-deterministic ReportV2Spec with base views on Front Door", () => {
    const source = loadFrontDoorSource();
    const first = buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE);
    const second = buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE);

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    const check = validateSpec(first);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);

    expect(first.version).toBe(2);
    expect(first.popcorns.length).toBe(42);
    expect(first.conversations.length).toBe(12);
    expect(first.meta.vectorSource).toBe("lexical");
    expect(first.views.map((v) => v.id)).toEqual(["mst", "themes", "kinds", "conversations"]);

    // Hub chapter carries highlightEdges (root's tree edges, nearest first, max 8, label null).
    const hub = first.chapters.find((c) => c.template === "hub");
    expect(hub).toBeDefined();
    expect(hub!.stage.highlightEdges.length).toBeGreaterThan(0);
    expect(hub!.stage.highlightEdges.length).toBeLessThanOrEqual(8);
    expect(hub!.stage.highlightEdges.every((e) => e.label === null)).toBe(true);
    expect(hub!.stage.highlightEdges.every((e) => e.a === first.meta.rootId)).toBe(true);

    // Every theme in skeleton has title null and template author (no participant text in spec).
    expect(first.themes.every((t) => t.title === null && t.author === "template")).toBe(true);
  });

  test("sorts conversations by recordedAt oldest first", () => {
    const base = loadFrontDoorSource();
    const swapped: SourceSnapshot = {
      ...base,
      conversations: base.conversations.map((c, idx) => ({
        ...c,
        // Reverse recordedAt relative to createdAt to verify recordedAt drives code order.
        recordedAt: new Date(
          Date.parse("2026-01-01T10:00:00.000Z") + (base.conversations.length - idx) * 86_400_000,
        ).toISOString(),
      })),
    };
    const spec = buildSkeleton(swapped, null, FRONT_DOOR_REFERENCE_DATE);
    const firstConvDbId = spec.host.conversationIds[spec.conversations[0]!.id];
    const lastInputConv = swapped.conversations[swapped.conversations.length - 1]!;
    expect(firstConvDbId).toBe(lastInputConv.conversationId);
  });

  test("embeddingTexts includes popcorn-less conversations and requires complete embeddings", () => {
    const base = loadFrontDoorSource();
    const withEmpty: SourceSnapshot = {
      ...base,
      conversations: [
        ...base.conversations,
        {
          conversationId: "00000000-0000-4000-8000-000000000099",
          createdAt: "2026-11-30T10:00:00.000Z",
          recordedAt: "2026-11-30T10:00:00.000Z",
          title: "Quiet note without popcorns",
          summary: "Short summary with no verified popcorns yet.",
          provenance: "host",
          tags: [],
          demographics: [],
        },
      ],
    };

    const texts = embeddingTexts(withEmpty);
    expect(texts).toContain(
      `Quiet note without popcorns${String.fromCharCode(10)}Short summary with no verified popcorns yet.`,
    );

    const embeddings = new Map<string, number[]>();
    texts.forEach((t, i) => {
      const angle = (i * 2 * Math.PI) / texts.length;
      embeddings.set(t, [Math.cos(angle), Math.sin(angle)]);
    });

    const embedded = buildSkeleton(withEmpty, embeddings, FRONT_DOOR_REFERENCE_DATE);
    expect(embedded.meta.vectorSource).toBe("embedding");
    expect(validateSpec(embedded).ok).toBe(true);

    // Partial embeddings fall back all-or-nothing to lexical.
    embeddings.delete(texts[0]!);
    const partial = buildSkeleton(withEmpty, embeddings, FRONT_DOOR_REFERENCE_DATE);
    expect(partial.meta.vectorSource).toBe("lexical");
  });

  test("a conversation whose Popcorns are all in none of the above keeps a real theme", () => {
    const source = loadFrontDoorSource();
    const recording = loadFrontDoorRecording();
    // The last designed theme is all of conversation 10; leave it out.
    const themes = recording.themes?.slice(0, -1) ?? [];
    const spec = skeletonFromRecording(source, { themes }, FRONT_DOOR_REFERENCE_DATE);
    expect(validateSpec(spec).errors).toEqual([]);

    const conv = spec.conversations.find((c) => c.code === "10");
    const themeIds = new Set(spec.themes.map((t) => t.id));
    expect(
      spec.popcorns.filter((p) => conv?.popcornIds.includes(p.id)).map((p) => p.themeId),
    ).toEqual([null, null, null]);
    expect(themeIds.has(conv?.primaryThemeId ?? "")).toBe(true);

    const live = liveSnapshotFromSource(source);
    for (const artifact of [
      hydrateReportV2(spec, live).artifact,
      toPublicArtifact(hydrateReportV2(spec, verifiedLive(live)).artifact),
    ]) {
      const hydrated = artifact.conversations.find((c) => c.code === "10");
      expect(artifact.themes.map((t) => t.id)).toContain(hydrated?.primaryThemeId ?? "");
    }
  });
});
