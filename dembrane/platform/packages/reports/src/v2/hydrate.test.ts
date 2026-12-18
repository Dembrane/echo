import { describe, expect, test } from "bun:test";
import { REF_PATTERN, ReportV2Artifact, type ReportV2Spec } from "./contract";
import type { ReportV2ArtifactV1 } from "./contract-v1";
import {
  liveSnapshotFromSource,
  loadFrontDoorSource,
  type MutableLiveSnapshot,
} from "./fixture-cli";
import { frontDoorSpec } from "./fixtures/front-door";
import frontDoorV1 from "./fixtures/v1/front-door.json";
import tinyV1 from "./fixtures/v1/tiny.json";
import { hydrateReportV2, pruneTree } from "./hydrate";
import { toPublicArtifact } from "./public";
import { parseStored } from "./stored";
import { validateSpec } from "./validate";

function liveFromV1Artifact(v1: ReportV2ArtifactV1): MutableLiveSnapshot {
  const conversations: MutableLiveSnapshot["conversations"] = new Map();
  for (const c of v1.conversations) {
    conversations.set(c.id, {
      dbId: v1.host?.conversationIds[c.id] ?? "00000000-0000-4000-8000-000000000000",
      title: c.title,
      summary: c.summary,
      provenance: c.provenance,
      textKey: c.textKey,
      tags: [...c.tags],
      demographics: c.demographics.map((d) => ({ ...d })),
      createdAt: c.createdAt,
      recordedAt: c.createdAt,
    });
  }
  const popcorns: MutableLiveSnapshot["popcorns"] = new Map();
  for (const p of v1.popcorns) {
    popcorns.set(p.id, {
      conversationId: p.conversationId,
      kind: p.kind,
      phrase: p.phrase,
      quote: p.quote,
      rev: p.rev,
      importanceRank: p.importanceRank,
      verified: true,
    });
  }
  return { popcorns, conversations };
}

function assertAllRefsResolve(artifact: ReportV2Artifact): void {
  const validRefs = new Set<string>([
    ...artifact.popcorns.map((p) => p.code),
    ...artifact.conversations.map((c) => c.code),
    ...artifact.themes.map((t) => t.id),
  ]);
  const check = (text: string | null) => {
    if (!text) return;
    for (const match of text.matchAll(REF_PATTERN)) {
      const ref = match[1];
      expect(ref && validRefs.has(ref)).toBe(true);
    }
  };
  for (const t of artifact.themes) {
    check(t.title);
    check(t.lead);
    check(t.synthesis);
  }
  for (const ch of artifact.chapters) {
    check(ch.title);
    check(ch.body);
  }
}

describe("hydrateReportV2", () => {
  test("parses and hydrates v1 tiny.json and v1 front-door.json cleanly with intact generated text", () => {
    for (const name of ["tiny.json", "front-door.json"] as const) {
      const text = JSON.stringify(name === "tiny.json" ? tinyV1 : frontDoorV1);
      const raw = JSON.parse(text) as ReportV2ArtifactV1;
      const spec = parseStored(text);
      expect(spec).not.toBeNull();
      expect(validateSpec(spec!).errors).toEqual([]);
      expect(validateSpec(spec!).ok).toBe(true);

      const live = liveFromV1Artifact(raw);
      const res = hydrateReportV2(spec!, live);
      expect(res.withdrawn).toBe(0);
      expect(res.edited).toBe(0);
      expect(res.proseDropped).toBe(0);
      expect(res.newPopcorns).toBe(0);
      expect(res.newConversations).toBe(0);

      expect(ReportV2Artifact.safeParse(res.artifact).success).toBe(true);
      expect(res.artifact.meta.counts).toEqual({
        popcorns: raw.popcorns.length,
        conversations: raw.conversations.length,
        themes: raw.themes.length,
      });
      assertAllRefsResolve(res.artifact);

      // Generated text stayed intact.
      for (let i = 0; i < raw.themes.length; i++) {
        expect(res.artifact.themes[i]?.title).toBe(raw.themes[i]?.title);
        expect(res.artifact.themes[i]?.lead).toBe(raw.themes[i]?.lead);
        expect(res.artifact.themes[i]?.synthesis).toBe(raw.themes[i]?.synthesis);
      }
      for (let i = 0; i < raw.chapters.length; i++) {
        expect(res.artifact.chapters[i]?.title).toBe(raw.chapters[i]?.title);
        expect(res.artifact.chapters[i]?.body).toBe(raw.chapters[i]?.body);
      }
    }
  });

  test("withdrawing one Popcorn from frontDoorSpec drops exactly the blocks that list it", () => {
    const live = liveSnapshotFromSource(loadFrontDoorSource());
    const target = frontDoorSpec.popcorns.find((p) => p.code === "04.3")!;
    live.popcorns.delete(target.id);

    const expectedThemeDrops = new Set(
      frontDoorSpec.themes
        .filter((t) => t.author === "ai" && t.sourcePopcornIds.includes(target.id))
        .map((t) => t.id),
    );
    const expectedChapterDrops = new Set(
      frontDoorSpec.chapters
        .filter((c) => c.author === "ai" && c.sourcePopcornIds.includes(target.id))
        .map((c) => c.id),
    );
    const expectedKindDrops = new Set(
      frontDoorSpec.kindSummaries
        .filter((k) => k.sourcePopcornIds.includes(target.id))
        .map((k) => k.kind),
    );
    expect(expectedThemeDrops.size).toBeGreaterThan(0);
    expect(expectedChapterDrops.size).toBeGreaterThan(0);
    expect(expectedKindDrops.size).toBe(1);

    const res = hydrateReportV2(frontDoorSpec, live);
    expect(res.withdrawn).toBe(1);
    expect(res.edited).toBe(0);
    expect(res.proseDropped).toBe(
      expectedThemeDrops.size + expectedChapterDrops.size + expectedKindDrops.size,
    );
    expect(res.artifact.kindSummaries.map((k) => k.kind)).toEqual(
      frontDoorSpec.kindSummaries.map((k) => k.kind),
    );
    for (const k of res.artifact.kindSummaries) {
      const orig = frontDoorSpec.kindSummaries.find((x) => x.kind === k.kind)!;
      if (expectedKindDrops.has(k.kind)) {
        expect(k.lead).toBeNull();
        expect(k.synthesis).toBeNull();
      } else {
        expect(k.synthesis).toBe(orig.synthesis);
      }
    }
    expect(res.artifact.popcorns.some((p) => p.id === target.id)).toBe(false);
    expect(res.artifact.popcorns.length).toBe(frontDoorSpec.popcorns.length - 1);

    for (const t of res.artifact.themes) {
      if (expectedThemeDrops.has(t.id)) {
        expect(t.author).toBe("template");
        expect(t.lead).toBeNull();
        expect(t.synthesis).toBeNull();
      } else {
        const orig = frontDoorSpec.themes.find((x) => x.id === t.id)!;
        expect(t.author).toBe(orig.author);
        if (orig.title !== null) expect(t.title).toBe(orig.title);
      }
    }

    for (const ch of res.artifact.chapters) {
      if (expectedChapterDrops.has(ch.id)) {
        expect(ch.author).toBe("template");
        expect(ch.title).toBeNull();
        expect(ch.body).toBeNull();
      } else {
        const orig = frontDoorSpec.chapters.find((x) => x.id === ch.id)!;
        expect(ch.author).toBe(orig.author);
        expect(ch.title).toBe(orig.title);
      }
    }
  });

  test("editing one Popcorn keeps the node with new text and drops the exact same blocks", () => {
    const live = liveSnapshotFromSource(loadFrontDoorSource());
    const target = frontDoorSpec.popcorns.find((p) => p.code === "04.3")!;
    const liveTarget = live.popcorns.get(target.id)!;
    const newPhrase = "Click straight from any summary to the verified speaker sentence";
    live.popcorns.set(target.id, { ...liveTarget, rev: liveTarget.rev + 1, phrase: newPhrase });

    const expectedDrops =
      frontDoorSpec.themes.filter(
        (t) => t.author === "ai" && t.sourcePopcornIds.includes(target.id),
      ).length +
      frontDoorSpec.chapters.filter(
        (c) => c.author === "ai" && c.sourcePopcornIds.includes(target.id),
      ).length +
      frontDoorSpec.kindSummaries.filter((k) => k.sourcePopcornIds.includes(target.id)).length;

    const res = hydrateReportV2(frontDoorSpec, live);
    expect(res.withdrawn).toBe(0);
    expect(res.edited).toBe(1);
    expect(res.proseDropped).toBe(expectedDrops);
    expect(res.artifact.popcorns.length).toBe(frontDoorSpec.popcorns.length);

    const kept = res.artifact.popcorns.find((p) => p.id === target.id)!;
    expect(kept.phrase).toBe(newPhrase);
    expect(kept.rev).toBe(liveTarget.rev + 1);
  });

  test("keeps one kind summary per kind still present and drops a kind whose Popcorns are all gone", () => {
    const live = liveSnapshotFromSource(loadFrontDoorSource());
    const todo = frontDoorSpec.kindSummaries.find((k) => k.kind === "todo")!;
    const todoIds = [...live.popcorns].filter(([, p]) => p.kind === "todo").map(([id]) => id);
    expect(todoIds.length).toBeGreaterThan(0);
    for (const id of todoIds) live.popcorns.delete(id);

    const res = hydrateReportV2(frontDoorSpec, live);
    expect(todo.synthesis).not.toBeNull();
    expect(res.artifact.kindSummaries.some((k) => k.kind === "todo")).toBe(false);
    expect(res.artifact.kindSummaries.length).toBe(frontDoorSpec.kindSummaries.length - 1);
  });

  test("counts newPopcorns and newConversations only when not capped, and never drops host blocks", () => {
    const live = liveSnapshotFromSource(loadFrontDoorSource());
    const extraConvId = "extraConv001";
    live.conversations.set(extraConvId, {
      dbId: "00000000-0000-4000-8000-000000000777",
      title: "New conversation",
      summary: null,
      provenance: "verified",
      textKey: "abc123456789",
      tags: [],
      demographics: [],
      createdAt: "2026-12-02T10:00:00.000Z",
      recordedAt: "2026-12-02T10:00:00.000Z",
    });
    live.popcorns.set("extraPop0001", {
      conversationId: extraConvId,
      kind: "idea",
      phrase: "A new verified popcorn",
      quote: null,
      rev: 1,
      importanceRank: 1,
      verified: true,
    });

    const hostAuthored: ReportV2Spec = structuredClone(frontDoorSpec);
    const target = hostAuthored.popcorns[0]!;
    hostAuthored.chapters[0]!.author = "host";
    hostAuthored.chapters[0]!.sourcePopcornIds = [target.id];
    live.popcorns.delete(target.id);

    const uncapped = hydrateReportV2(hostAuthored, live);
    expect(uncapped.newPopcorns).toBe(1);
    expect(uncapped.newConversations).toBe(1);
    expect(uncapped.artifact.chapters[0]!.author).toBe("host");
    expect(uncapped.artifact.chapters[0]!.title).toBe(hostAuthored.chapters[0]!.title);

    hostAuthored.meta.capped = true;
    const capped = hydrateReportV2(hostAuthored, live);
    expect(capped.newPopcorns).toBe(0);
    expect(capped.newConversations).toBe(0);
  });

  test("reads verification live: a later approval flips a Popcorn, a drop withdraws it", () => {
    const live = liveSnapshotFromSource(loadFrontDoorSource());
    const pending = [...live.popcorns].filter(([, p]) => !p.verified).map(([id]) => id);
    expect(pending.length).toBeGreaterThan(1);
    const [approvedLater, droppedLater] = pending as [string, string];

    const before = hydrateReportV2(frontDoorSpec, live).artifact;
    expect(before.popcorns.find((p) => p.id === approvedLater)?.verified).toBe(false);

    const entry = live.popcorns.get(approvedLater);
    if (entry) live.popcorns.set(approvedLater, { ...entry, verified: true });
    live.popcorns.delete(droppedLater);
    const after = hydrateReportV2(frontDoorSpec, live);
    expect(after.artifact.popcorns.find((p) => p.id === approvedLater)?.verified).toBe(true);
    expect(after.artifact.popcorns.some((p) => p.id === droppedLater)).toBe(false);
    expect(after.withdrawn).toBe(1);
  });

  test("an artifact written before verification existed parses its Popcorns as verified", () => {
    const hydrated = hydrateReportV2(frontDoorSpec, liveSnapshotFromSource(loadFrontDoorSource()));
    const older = structuredClone(hydrated.artifact) as unknown as {
      popcorns: Record<string, unknown>[];
    };
    for (const p of older.popcorns) delete p.verified;
    const parsed = ReportV2Artifact.parse(older);
    expect(parsed.popcorns.every((p) => p.verified)).toBe(true);
  });

  test("pruneTree reconnects remaining nodes into one connected symmetric tree", () => {
    const nodes = [
      { id: "a", mstNeighbors: [{ id: "b", distance: 0.2 }] },
      {
        id: "b",
        mstNeighbors: [
          { id: "a", distance: 0.2 },
          { id: "c", distance: 0.3 },
          { id: "d", distance: 0.4 },
        ],
      },
      { id: "c", mstNeighbors: [{ id: "b", distance: 0.3 }] },
      { id: "d", mstNeighbors: [{ id: "b", distance: 0.4 }] },
    ];
    const pruned = pruneTree(nodes, new Set(["b"]));
    expect(pruned.size).toBe(3);
    // a is nearest to b, so c and d reconnect to a.
    expect(pruned.get("a")?.map((n) => n.id)).toEqual(["c", "d"]);
    expect(pruned.get("c")?.map((n) => n.id)).toEqual(["a"]);
    expect(pruned.get("d")?.map((n) => n.id)).toEqual(["a"]);
  });
});

test("edited, unconfirmed or withdrawn evidence never produces a new majority from an old assessment", () => {
  const spec: ReportV2Spec = structuredClone(frontDoorSpec);
  const theme = spec.themes.find(
    (t) =>
      t.author === "ai" &&
      new Set(spec.popcorns.filter((p) => t.popcornIds.includes(p.id)).map((p) => p.conversationId))
        .size >= 2,
  )!;
  const first = spec.popcorns.find((p) => theme.popcornIds.includes(p.id))!;
  const second = spec.popcorns.find(
    (p) => theme.popcornIds.includes(p.id) && p.conversationId !== first.conversationId,
  )!;
  theme.sourcePopcornIds = [...theme.popcornIds];
  theme.position = { support: [first.id], oppose: [second.id], complete: true };
  expect(validateSpec(spec).errors).toEqual([]);
  const source = loadFrontDoorSource();
  for (const p of source.popcorns) p.verified = true;
  const live = liveSnapshotFromSource(source);
  const get = () => hydrateReportV2(spec, live).artifact;
  expect(get().themes.find((t) => t.id === theme.id)?.position).toEqual(theme.position);
  expect(toPublicArtifact(get()).themes.find((t) => t.id === theme.id)?.position).toEqual(
    theme.position,
  );
  const item = live.popcorns.get(second.id)!;
  live.popcorns.set(second.id, { ...item, verified: false });
  expect(get().themes.find((t) => t.id === theme.id)?.position).toBeUndefined();
  live.popcorns.set(second.id, { ...item, rev: item.rev + 1 });
  expect(get().themes.find((t) => t.id === theme.id)?.position).toBeUndefined();
  live.popcorns.set(second.id, item);
  live.conversations.delete(spec.conversations.find((c) => !c.themeIds.includes(theme.id))!.id);
  expect(get().themes.find((t) => t.id === theme.id)?.position).toBeUndefined();
  theme.position.oppose.push(first.id);
  expect(validateSpec(spec).errors.some((e) => e.includes("invalid position evidence"))).toBe(true);
});
