import { describe, expect, test } from "bun:test";
import { MIN_GROUP, PublicReportV2Artifact, REF_PATTERN, type ReportV2Artifact } from "./contract";
import { liveSnapshotFromSource } from "./fixture-cli";
import { largeArtifact, largeSpec } from "./fixtures/large";
import { loadLargeSource } from "./fixtures/large-source";
import { tinyArtifact } from "./fixtures/tiny";
import { hydrateReportV2 } from "./hydrate";
import { PUBLIC_DEMOGRAPHIC_VIEWS, toPublicArtifact, verifiedLive } from "./public";

/** The public route's path: hydrate against approved Popcorns only, then project. */
function publicLarge() {
  const live = liveSnapshotFromSource(loadLargeSource());
  return toPublicArtifact(hydrateReportV2(largeSpec, verifiedLive(live)).artifact);
}

describe("toPublicArtifact", () => {
  test("preserves Verify at generation, falling back to the live setting only for older reports", () => {
    const live = liveSnapshotFromSource(loadLargeSource());
    for (const enabled of [true, false]) {
      const current = verifiedLive({ ...live, verifyEnabled: enabled });
      const spec = structuredClone(largeSpec);
      spec.meta.verifyEnabled = !enabled;
      const saved = hydrateReportV2(spec, current).artifact;
      expect(saved.meta.verifyEnabled).toBe(!enabled);
      expect(toPublicArtifact(saved).meta.verifyEnabled).toBe(!enabled);

      delete spec.meta.verifyEnabled;
      const legacy = hydrateReportV2(spec, current).artifact;
      expect(legacy.meta.verifyEnabled).toBe(enabled);
      expect(toPublicArtifact(legacy).meta.verifyEnabled).toBe(enabled);
    }
  });

  test("PUBLIC_DEMOGRAPHIC_VIEWS is false", () => {
    expect(PUBLIC_DEMOGRAPHIC_VIEWS).toBe(false);
  });

  test("strips quotes, demographics, time of day, host, demographic views and merges small tags on large", () => {
    const pub = publicLarge();
    const parsed = PublicReportV2Artifact.safeParse(pub);
    expect(parsed.success).toBe(true);

    // No host section.
    expect("host" in pub).toBe(false);

    expect(pub.kindSummaries.length).toBeGreaterThan(0);

    // Every quote is null, every demographics array is empty.
    for (const p of pub.popcorns) {
      expect(p.quote).toBeNull();
      expect(p.demographics).toEqual([]);
    }
    for (const c of pub.conversations) {
      expect(c.demographics).toEqual([]);
      expect(c.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }

    // No demographic view or chapter pointing to a demographic view survives.
    const hasDemoView = pub.views.some(
      (v) =>
        v.type === "grid" &&
        ((v.x.kind === "group" && v.x.by === "demographic") ||
          (v.y?.kind === "group" && v.y.by === "demographic")),
    );
    expect(hasDemoView).toBe(false);
    const survivingViewIds = new Set(pub.views.map((v) => v.id));
    expect(pub.chapters.every((ch) => survivingViewIds.has(ch.viewId))).toBe(true);
    // Host largeArtifact had a demographic view and its chapter; both were dropped.
    expect(pub.views.length).toBe(largeArtifact.views.length - 1);
    expect(pub.chapters.length).toBe(largeArtifact.chapters.length - 1);

    // Tag group with < MIN_GROUP (3) distinct conversations ("night-market" on 2) is in merged.
    const tagMatrix = pub.views.find(
      (v) => v.type === "grid" && v.y?.kind === "group" && v.y.by === "tag",
    );
    expect(tagMatrix).toBeDefined();
    if (tagMatrix && tagMatrix.type === "grid" && tagMatrix.y?.kind === "group") {
      expect(tagMatrix.y.merged).toEqual(["night-market"]);
      // No unmerged tag in order has fewer than MIN_GROUP conversations.
      const tagConvCounts = new Map<string, number>();
      for (const c of pub.conversations) {
        for (const tag of new Set(c.tags)) {
          tagConvCounts.set(tag, (tagConvCounts.get(tag) ?? 0) + 1);
        }
      }
      for (const tag of tagMatrix.y.order ?? []) {
        expect(tagConvCounts.get(tag) ?? 0).toBeGreaterThanOrEqual(MIN_GROUP);
      }
    }
  });

  test("holds no unverified Popcorn and no prose, membership, edge or echo that refers to one", () => {
    const unverified = new Set(largeArtifact.popcorns.filter((p) => !p.verified).map((p) => p.id));
    // The host artifact shows them; the fixture keeps them a minority.
    expect(unverified.size).toBeGreaterThan(0);
    expect(unverified.size).toBeLessThan(largeArtifact.popcorns.length / 4);
    const unverifiedCodes = new Set(
      largeArtifact.popcorns.filter((p) => unverified.has(p.id)).map((p) => p.code),
    );

    const pub = publicLarge();
    expect(pub.popcorns.every((p) => p.verified && !unverified.has(p.id))).toBe(true);
    expect(pub.meta.counts.popcorns).toBe(largeArtifact.popcorns.length - unverified.size);

    const refersTo = (ids: readonly string[]) => ids.some((id) => unverified.has(id));
    for (const p of pub.popcorns) {
      expect(refersTo(p.mstNeighbors.map((n) => n.id))).toBe(false);
      expect(refersTo(p.echoes.map((n) => n.id))).toBe(false);
    }
    for (const c of pub.conversations) expect(refersTo(c.popcornIds)).toBe(false);
    for (const t of pub.themes) expect(refersTo(t.popcornIds)).toBe(false);
    for (const ch of pub.chapters) {
      expect(refersTo(ch.sourcePopcornIds)).toBe(false);
      expect(refersTo(ch.stage.focusIds)).toBe(false);
      expect(refersTo(ch.stage.spotlightIds)).toBe(false);
    }

    // Prose written from an unverified Popcorn is gone, cited or not.
    for (const theme of largeSpec.themes) {
      if (!refersTo(theme.sourcePopcornIds)) continue;
      const out = pub.themes.find((t) => t.id === theme.id);
      expect(out?.synthesis ?? null).toBeNull();
      expect(out?.lead ?? null).toBeNull();
    }
    for (const summary of largeSpec.kindSummaries) {
      if (!refersTo(summary.sourcePopcornIds)) continue;
      const out = pub.kindSummaries.find((k) => k.kind === summary.kind);
      expect(out?.synthesis ?? null).toBeNull();
    }
    const texts = [
      ...pub.themes.flatMap((t) => [t.lead ?? "", t.synthesis ?? ""]),
      ...pub.kindSummaries.flatMap((k) => [k.lead ?? "", k.synthesis ?? ""]),
      ...pub.chapters.flatMap((ch) => [ch.title ?? "", ch.body ?? ""]),
    ];
    for (const text of texts) {
      for (const m of text.matchAll(REF_PATTERN))
        expect(unverifiedCodes.has(m[1] ?? "")).toBe(false);
    }

    // Nowhere else either: measures, view coordinates, time bins, stage edges.
    const payload = JSON.stringify(pub);
    for (const p of largeArtifact.popcorns.filter((p) => unverified.has(p.id))) {
      expect(payload.includes(p.id)).toBe(false);
      expect(payload.includes(p.phrase)).toBe(false);
    }
  });

  test("refuses a host artifact that still holds an unverified Popcorn", () => {
    expect(() => toPublicArtifact(largeArtifact)).toThrow();
  });

  test("verifiedLive drops a conversation held up by pending Popcorns alone", () => {
    const live = liveSnapshotFromSource(loadLargeSource());
    const [convId, conv] = [...live.conversations][0]!;
    live.conversations.set(convId, { ...conv, summary: null });
    for (const p of live.popcorns.values()) {
      if (p.conversationId === convId) p.verified = false;
    }
    const out = verifiedLive(live);
    expect(out.conversations.has(convId)).toBe(false);
    expect([...out.popcorns.values()].every((p) => p.verified)).toBe(true);
    // A conversation with a summary stays, as the source read keeps it.
    expect(out.conversations.size).toBe(live.conversations.size - 1);
  });

  test("does not mutate the input artifact and applies colorBy/filter fallbacks", () => {
    const clone: ReportV2Artifact = structuredClone(tinyArtifact);
    // Point colorBy and filter.buckets at a non-existent measure to verify fallback.
    clone.chapters[0]!.stage.colorBy = "category:m9";
    clone.chapters[0]!.stage.filter = { buckets: [{ measureId: "m9", bucketId: "b1" }] };

    const pub = toPublicArtifact(clone);
    expect(pub.chapters[0]!.stage.colorBy).toBe("theme");
    expect(pub.chapters[0]!.stage.filter).toEqual({});

    // Input was untouched.
    expect(clone.popcorns[0]!.quote).not.toBeNull();
    expect(clone.host).toBeDefined();
  });
});
