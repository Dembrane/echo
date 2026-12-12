import { describe, expect, test } from "bun:test";
import { buildSkeleton } from "./build";
import { FRONT_DOOR_REFERENCE_DATE, loadFrontDoorSource } from "./fixture-cli";
import {
  buildLargeExploreRecording,
  LARGE_REFERENCE_DATE,
  loadLargeSource,
} from "./fixtures/large-source";
import { aggregateLabels, checkSignals } from "./signal";
import type { MeasuredCandidate } from "./types";
import { applyViews, deterministicCandidates, validateProposal } from "./views";

describe("views", () => {
  test("deterministicCandidates produces theme x kind, theme x tag, host-only demographic, timeline, and 3 bridges on large", () => {
    const source = loadLargeSource();
    const spec = buildSkeleton(source, null, LARGE_REFERENCE_DATE);
    const cands = deterministicCandidates(spec, source);

    expect(cands.some((c) => c.type === "matrix" && c.x === "theme" && c.y === "kind")).toBe(true);
    expect(cands.some((c) => c.type === "matrix" && c.x === "theme" && c.y === "tag")).toBe(true);
    expect(
      cands.some((c) => c.type === "matrix" && c.x === "theme" && c.y === "demographic:district"),
    ).toBe(true);
    expect(cands.some((c) => c.type === "timeline")).toBe(true);

    const bridges = cands.filter((c) => c.type === "bridge");
    expect(bridges.length).toBe(3);
    // Every bridge connects Popcorns from different themes and different conversations.
    const byId = new Map(spec.popcorns.map((p) => [p.id, p]));
    for (const b of bridges) {
      if (b.type !== "bridge") continue;
      const pa = byId.get(b.a)!;
      const pb = byId.get(b.b)!;
      expect(pa.themeId).not.toBe(pb.themeId);
      expect(pa.conversationId).not.toBe(pb.conversationId);
    }
  });

  test("validateProposal sanitises strings, drops invalid matrices/demographics, and resolves spotlights", () => {
    const source = loadFrontDoorSource();
    const spec = buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE);

    const { candidates, spotlights } = validateProposal(spec, source, {
      tensions: [
        {
          title: "Dembrane \u2014 speed vs trust",
          left: "Fast",
          right: "Careful",
          horizon: "Other",
        },
        { title: "", left: "Bad", right: "Empty title", horizon: "Off" },
      ],
      triangle: { title: "Three poles", a: "A", b: "B", c: "C", horizon: "Off" },
      categorisations: [
        {
          title: "Buckets",
          buckets: [
            { label: "One", description: "Desc 1" },
            { label: "Two", description: "Desc 2" },
            { label: "Three", description: "Desc 3" },
          ],
        },
        {
          title: "Too few buckets",
          buckets: [{ label: "Only one", description: "" }],
        },
      ],
      pair_tensions: true, // only 1 valid scale -> no scale_2d
      matrices: [
        { title: "Valid cat x theme", x: "category:c1", y: "theme" },
        { title: "Forbidden demo", x: "theme", y: "demographic:district" },
      ],
      spotlights: [
        { code: "04.3", why: "Strong hub" },
        { code: "99.9", why: "Missing code" },
      ],
    });

    const scale = candidates.find((c) => c.type === "scale");
    expect(scale && scale.type === "scale" ? scale.title : "").toBe("dembrane, speed vs trust");
    expect(candidates.some((c) => c.type === "scale_2d")).toBe(false);
    expect(candidates.filter((c) => c.type === "categories").length).toBe(1);
    expect(candidates.filter((c) => c.type === "matrix").length).toBe(1);
    expect(spotlights.length).toBe(1);
    expect(spotlights[0]!.id).toBe(spec.popcorns.find((p) => p.code === "04.3")!.id);
  });

  test("applyViews orders explored views as categories, scale, scale_2d, triangle, matrix, timeline and logs all candidates", () => {
    const source = loadLargeSource();
    const spec = buildSkeleton(source, null, LARGE_REFERENCE_DATE);
    const rec = buildLargeExploreRecording();
    const det = deterministicCandidates(spec, source);
    const prop = validateProposal(spec, source, rec.propose);
    const all = [...det, ...prop.candidates];
    const measured = all.filter(
      (c): c is MeasuredCandidate =>
        c.type === "scale" || c.type === "triangle" || c.type === "categories",
    );
    const values = aggregateLabels(spec, measured, rec.scores);
    const checked = checkSignals(spec, source, all, values);
    const applied = applyViews(spec, checked);

    const exploredIds = applied.views.filter((v) => v.origin === "explored").map((v) => v.id);
    expect(exploredIds.slice(0, 6)).toEqual([
      "categories",
      "categories_2",
      "tension_1d",
      "tension_1d_2",
      "tension_2d",
      "triangle",
    ]);
    expect(exploredIds[exploredIds.length - 1]).toBe("timeline");
    expect(applied.host.explore.candidates.length).toBe(checked.length);
  });
});
