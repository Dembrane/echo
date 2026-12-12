import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PublicReportV2Artifact, ReportV2Artifact, ReportV2Spec } from "./contract";
import {
  buildFromExploreRecording,
  buildFrontDoorFixtures,
  buildLargeFixtures,
  FRONT_DOOR_REFERENCE_DATE,
  loadFrontDoorSource,
  renderFrontDoorFixture,
  renderLargeFixture,
  renderMultiFixture,
} from "./fixture-cli";
import { frontDoorPublicArtifact, frontDoorSpec } from "./fixtures/front-door";
import { largePublicArtifact, largeSpec } from "./fixtures/large";
import { validateSpec } from "./validate";

describe("fixture-cli", () => {
  test("checked-in fixtures/front-door.ts and fixtures/large.ts match rebuilt output byte for byte", () => {
    const frontDoorCheckedIn = readFileSync(
      path.resolve(import.meta.dir, "fixtures/front-door.ts"),
      "utf8",
    );
    const largeCheckedIn = readFileSync(path.resolve(import.meta.dir, "fixtures/large.ts"), "utf8");

    const rebuiltFrontDoor = renderFrontDoorFixture();
    const rebuiltLarge = renderLargeFixture();

    expect(frontDoorCheckedIn).toBe(rebuiltFrontDoor);
    expect(largeCheckedIn).toBe(rebuiltLarge);
    // Determinism across repeated runs.
    expect(renderFrontDoorFixture()).toBe(rebuiltFrontDoor);
    expect(renderLargeFixture()).toBe(rebuiltLarge);
    // Decision B: the made-up three-project fixture.
    expect(readFileSync(path.resolve(import.meta.dir, "fixtures/multi.ts"), "utf8")).toBe(
      renderMultiFixture(),
    );
  });

  test("Front Door fixture has all required views, bridge, hub edges and valid contracts", () => {
    const { spec, artifact, publicArtifact } = buildFrontDoorFixtures();
    expect(validateSpec(spec).ok).toBe(true);
    expect(ReportV2Spec.safeParse(spec).success).toBe(true);
    expect(ReportV2Artifact.safeParse(artifact).success).toBe(true);
    expect(PublicReportV2Artifact.safeParse(publicArtifact).success).toBe(true);

    const viewIds = new Set(frontDoorSpec.views.map((v) => v.id));
    expect(viewIds.has("mst")).toBe(true);
    expect(viewIds.has("themes")).toBe(true);
    expect(viewIds.has("kinds")).toBe(true);
    expect(viewIds.has("conversations")).toBe(true);
    expect(viewIds.has("categories")).toBe(true);
    expect(viewIds.has("tension_1d")).toBe(true);
    expect(viewIds.has("triangle")).toBe(true);
    expect(viewIds.has("matrix_theme_kind")).toBe(true);
    expect(viewIds.has("timeline")).toBe(true);

    const timeline = frontDoorSpec.views.find((v) => v.id === "timeline")!;
    expect(
      timeline.type === "grid" && timeline.x.kind === "time" && timeline.x.bins.length === 12,
    ).toBe(true);

    const hub = frontDoorSpec.chapters.find((c) => c.template === "hub")!;
    expect(hub.stage.highlightEdges.length).toBeGreaterThan(0);

    const bridge = frontDoorSpec.chapters.find((c) => c.template === "bridge")!;
    expect(bridge.stage.highlightEdges.length).toBe(1);
    expect(frontDoorPublicArtifact.views.length).toBe(frontDoorSpec.views.length);
  });

  test("Large fixture has required shape, views, bridges, and merged 2-conversation tag in public", () => {
    const { spec, artifact, publicArtifact } = buildLargeFixtures();
    expect(validateSpec(spec).ok).toBe(true);
    expect(ReportV2Spec.safeParse(spec).success).toBe(true);
    expect(ReportV2Artifact.safeParse(artifact).success).toBe(true);
    expect(PublicReportV2Artifact.safeParse(publicArtifact).success).toBe(true);

    expect(largeSpec.conversations.length).toBe(18);
    expect(largeSpec.popcorns.length).toBe(120);

    const viewIds = new Set(largeSpec.views.map((v) => v.id));
    expect(viewIds.has("categories")).toBe(true);
    expect(viewIds.has("categories_2")).toBe(true);
    expect(viewIds.has("tension_1d")).toBe(true);
    expect(viewIds.has("tension_1d_2")).toBe(true);
    expect(viewIds.has("tension_2d")).toBe(true);
    expect(viewIds.has("triangle")).toBe(true);
    expect(viewIds.has("matrix_theme_kind")).toBe(true);
    expect(viewIds.has("matrix_theme_tag")).toBe(true);
    expect(viewIds.has("matrix_cat_c1_cat_c2")).toBe(true);
    expect(viewIds.has("timeline")).toBe(true);
    expect(
      largeSpec.views.some(
        (v) => v.type === "grid" && v.y?.kind === "group" && v.y.by === "demographic",
      ),
    ).toBe(true);

    const bridges = largeSpec.host.explore.candidates.filter((c) => c.type === "bridge");
    expect(bridges.length).toBe(3);

    const pubTagView = largePublicArtifact.views.find((v) => v.id === "matrix_theme_tag");
    expect(
      pubTagView &&
        pubTagView.type === "grid" &&
        pubTagView.y?.kind === "group" &&
        pubTagView.y.merged,
    ).toEqual(["night-market"]);
  });

  test("throws when a recorded candidate fails its signal check", () => {
    const source = loadFrontDoorSource();
    expect(() =>
      buildFromExploreRecording(
        source,
        {
          usage: { calls: 1, tokens: 100 },
          propose: {
            tensions: [{ title: "Broken", left: "A", right: "B", horizon: "Off" }],
            triangle: null,
            categorisations: [],
            pair_tensions: false,
            matrices: [],
            spotlights: [],
          },
          scores: [], // 0% labelled -> fails checkSignals
          plan: { chapters: [] },
          prose: { themes: {}, chapters: {} },
        },
        FRONT_DOOR_REFERENCE_DATE,
      ),
    ).toThrow(/failed signal check/);
  });
});
