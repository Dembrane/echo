import { describe, expect, test } from "bun:test";
import { buildMultiFixtures } from "./fixture-cli";
import { buildTreeGeometry } from "./geometry";
import { toPublicArtifact } from "./public";
import { buildSubsetTrees, liveSubsetTrees } from "./subset-trees";
import { validateSpec } from "./validate";

describe("trees for selected groups", () => {
  const vectors = new Map([
    ["a", [1, 0]],
    ["b", [1, 1]],
    ["c", [0, 1]],
  ]);
  const conversations = [
    { id: "c1", popcornIds: ["a", "c"], projectId: "pr" },
    { id: "c2", popcornIds: ["b"], projectId: "pr" },
  ];
  const themes = [{ id: "t1", popcornIds: ["a", "c"] }];
  test("computes direct distances within groups, including singleton and project trees", () => {
    const whole = buildTreeGeometry([...vectors].map(([id, vector]) => ({ id, vector })));
    expect(whole.neighbors.get("a")?.map((e) => e.id)).toEqual(["b"]);
    const trees = buildSubsetTrees(conversations, themes, vectors);
    expect(trees.c1?.edges).toEqual([["a", "c", 1]]);
    expect(trees.t1).toEqual(trees.c1);
    expect(trees.c2).toEqual({ rootId: "b", edges: [] });
    expect(trees.pr?.edges).toHaveLength(2);
    expect(liveSubsetTrees(trees, conversations, themes, new Set(["c"]))).toEqual({
      c2: { rootId: "b", edges: [] },
    });
  });
  test("rejects foreign, cyclic or withdrawn edges and never projects project ids", () => {
    const { spec, artifact } = buildMultiFixtures();
    const id = spec.projects?.[0]?.id ?? "";
    expect(spec.subsetTrees?.[id]?.edges.length).toBeGreaterThan(0);
    expect(toPublicArtifact(artifact).subsetTrees?.[id]).toBeUndefined();
    const tree = spec.subsetTrees?.[id];
    if (!tree) throw new Error("Missing project tree");
    tree.edges[0] = [tree.rootId, tree.rootId, 0];
    expect(validateSpec(spec).ok).toBe(false);
    expect(
      liveSubsetTrees(spec.subsetTrees ?? {}, spec.conversations, spec.themes)[id],
    ).toBeUndefined();
  });
});
