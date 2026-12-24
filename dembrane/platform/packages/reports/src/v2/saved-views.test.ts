import { describe, expect, test } from "bun:test";
import { buildSkeleton } from "./build";
import { chapterScope } from "./compose";
import { buildWriteChapterUserPrompt } from "./explore";
import {
  FRONT_DOOR_REFERENCE_DATE,
  liveSnapshotFromSource,
  loadFrontDoorSource,
} from "./fixture-cli";
import { hydrateReportV2 } from "./hydrate";
import { sourcePopcornNodeId } from "./keys";
import { toPublicArtifact } from "./public";
import { composeViews, selectSavedSource, ViewPlan } from "./saved-views";
import { validateSpec } from "./validate";

function example() {
  const all = loadFrontDoorSource();
  const eligible = all.popcorns.filter((p) => p.verified).slice(0, 12);
  const ids = eligible.map((p) => sourcePopcornNodeId(all, p));
  const plan = ViewPlan.parse({
    revisions: Object.fromEntries(eligible.map((p, i) => [ids[i], p.rev])),
    views: [
      {
        entity: "points",
        layout: "local",
        ids: ids.slice(0, 2),
        playback: false,
        selectedId: null,
      },
      {
        entity: "conversations",
        layout: "timeline",
        ids: ids.slice(2),
        playback: false,
        selectedId: null,
      },
      { entity: "points", layout: "popcorn", ids, playback: true, selectedId: ids[1] },
    ],
  });
  const source = selectSavedSource(all, plan);
  if (!source) throw new Error("Missing sample selection");
  return { all, ids, plan, source };
}

describe("reports made from saved views", () => {
  test("rechecks the exact approved union and never reads new or unchecked points into it", () => {
    const { all, source, plan, ids } = example();
    expect(source.popcorns.length).toBe(12);
    expect(source.popcorns.length).toBeLessThan(all.popcorns.length);
    const point = source.popcorns[0]!;
    point.rev++;
    expect(selectSavedSource(all, plan)).toBeNull();
    point.rev--;
    point.verified = false;
    expect(selectSavedSource(all, plan)).toBeNull();
    expect(ViewPlan.safeParse({ ...plan, revisions: {} }).success).toBe(false);
    expect(
      ViewPlan.safeParse({ ...plan, views: [{ ...plan.views[0], ids, body: "private" }] }).success,
    ).toBe(false);
  });
  test("preserves order and scope through validation, writing and publication", () => {
    const { source, plan, ids } = example();
    const report = composeViews(
      buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE),
      plan,
      source,
    );
    expect(validateSpec(report)).toMatchObject({ ok: true });
    expect(report.chapters.map((c) => c.stage.savedView?.layout ?? c.template)).toEqual([
      "intro",
      "local",
      "timeline",
      "popcorn",
      "finale",
    ]);
    const first = report.chapters[1]!;
    expect(first.stage.camera.type).toBe("fit_all");
    const scope = chapterScope(report, source, first);
    expect(new Set(scope.popcornIds)).toEqual(new Set(ids.slice(0, 2)));
    expect(scope.withSummaries).toBe(false);
    const prompt = buildWriteChapterUserPrompt(
      report,
      source,
      first,
      scope,
      new Map(),
      "en",
      "",
      "verified",
    );
    expect(prompt).toContain("layout: local");
    expect(prompt).toContain("supplied points: 2 of 2");
    expect(prompt).not.toContain("THEMES");
    expect(chapterScope(report, source, report.chapters[2]!).withSummaries).toBe(true);
    const live = liveSnapshotFromSource(source);
    const published = () => toPublicArtifact(hydrateReportV2(report, live).artifact);
    expect(published().chapters[1]?.stage.savedView?.ids).toEqual(ids.slice(0, 2));
    live.popcorns.get(ids[0]!)!.verified = false;
    expect(published().chapters[1]?.stage.savedView?.ids).toEqual([ids[1]!]);
    live.popcorns.delete(ids[1]!);
    const next = published();
    expect(next.chapters.map((c) => c.id)).not.toContain(first.id);
    expect(next.chapters.some((c) => c.stage.savedView?.playback)).toBe(false);
    expect(JSON.stringify(next)).not.toContain(ids[1]!);
  });
});
