import { describe, expect, test } from "bun:test";
import { RECEIPT_KINDS as PROJECT_KINDS } from "@dembrane/projects";
import {
  PublicReportV2Artifact,
  RECEIPT_KINDS,
  REF_PATTERN,
  ReportV2Artifact,
  ReportV2ProgressEvent,
  ReportV2Spec,
  ViewSpec,
} from "./contract";
import { tinyArtifact, tinyPublicArtifact, tinySpec } from "./fixtures/tiny";

describe("Report v2.1 contract", () => {
  test("its receipt kinds are the projects package's", () => {
    expect([...RECEIPT_KINDS]).toEqual([...PROJECT_KINDS]);
  });

  test("the tiny fixture parses: spec, host artifact and public artifact", () => {
    expect(ReportV2Spec.safeParse(tinySpec).error).toBeUndefined();
    expect(ReportV2Artifact.safeParse(tinyArtifact).error).toBeUndefined();
    expect(PublicReportV2Artifact.safeParse(tinyPublicArtifact).error).toBeUndefined();
  });

  test("the stored spec holds no participant text", () => {
    const json = JSON.stringify(tinySpec);
    for (const p of tinyArtifact.popcorns) {
      expect(json.includes(p.phrase)).toBe(false);
      if (p.quote) expect(json.includes(p.quote)).toBe(false);
    }
    for (const c of tinyArtifact.conversations) {
      if (c.title) expect(json.includes(c.title)).toBe(false);
      if (c.summary) expect(json.includes(c.summary)).toBe(false);
    }
    expect(json.includes('"tags"')).toBe(false);
    expect(json.includes('"demographics"')).toBe(false);
  });

  test("the public tiny fixture carries nothing host-only", () => {
    expect("host" in tinyPublicArtifact).toBe(false);
    expect(tinyPublicArtifact.popcorns.every((p) => p.quote === null)).toBe(true);
    expect(tinyPublicArtifact.popcorns.every((p) => p.demographics.length === 0)).toBe(true);
    const day = /^\d{4}-\d{2}-\d{2}$/;
    expect(
      tinyPublicArtifact.conversations.every(
        (c) => day.test(c.createdAt) && day.test(c.recordedAt),
      ),
    ).toBe(true);
  });

  test("the tiny fixture's trees are symmetric", () => {
    const nodes = [...tinyArtifact.popcorns, ...tinyArtifact.conversations];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const n of nodes)
      for (const e of n.mstNeighbors)
        expect(byId.get(e.id)?.mstNeighbors.some((back) => back.id === n.id)).toBe(true);
  });

  test("every ref in the tiny fixture resolves", () => {
    const refs = new Set<string>([
      ...tinyArtifact.popcorns.map((p) => p.code),
      ...tinyArtifact.conversations.map((c) => c.code),
      ...tinyArtifact.themes.map((t) => t.id),
    ]);
    const texts = [
      ...tinyArtifact.themes.flatMap((t) => [t.lead, t.synthesis]),
      ...tinyArtifact.chapters.flatMap((c) => [c.title, c.body]),
    ];
    for (const text of texts)
      for (const m of (text ?? "").matchAll(REF_PATTERN))
        expect(refs.has(m[1] as string)).toBe(true);
  });

  test("a node id that is not 12 characters is refused", () => {
    const bad = structuredClone(tinyArtifact);
    (bad.popcorns[0] as { id: string }).id = "short";
    expect(ReportV2Artifact.safeParse(bad).success).toBe(false);
  });

  test("the six v2.0 view ids are valid view ids", () => {
    for (const id of ["mst", "themes", "kinds", "conversations", "tension_1d", "tension_2d", "e12"])
      expect(
        ViewSpec.safeParse({
          id,
          type: "tree",
          title: null,
          origin: "base",
          entityModes: ["popcorns"],
        }).success,
      ).toBe(true);
  });

  test("progress events carry a typed detail", () => {
    expect(
      ReportV2ProgressEvent.safeParse({
        type: "checking",
        detail: {
          title: "Speed vs Trust",
          kind: "scale",
          holds: true,
          metric: "coverage",
          value: 0.64,
        },
      }).success,
    ).toBe(true);
    expect(ReportV2ProgressEvent.safeParse({ type: "naming_themes", detail: {} }).success).toBe(
      false,
    );
  });
});
