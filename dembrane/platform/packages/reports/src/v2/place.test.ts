import { describe, expect, test } from "bun:test";
import { liveSnapshotFromSource, loadFrontDoorSource } from "./fixture-cli";
import { frontDoorSpec } from "./fixtures/front-door";
import { lexicalVectors } from "./lexical";
import { placeNewNodes } from "./place";
import { validateSpec } from "./validate";

describe("placeNewNodes", () => {
  test("keeps both trees single trees, preserves all existing codes, and updates views and measures", () => {
    const source = loadFrontDoorSource();
    const live = liveSnapshotFromSource(source);

    // Add 1 new Popcorn to an existing conversation AND 1 new conversation with 2 new Popcorns.
    const existingConv = frontDoorSpec.conversations[0]!;
    const newPopInExisting = "newPopExist1";
    live.popcorns.set(newPopInExisting, {
      conversationId: existingConv.id,
      kind: "idea",
      phrase: "Listen to riders at the bus stop before council meetings",
      quote: "listen to riders at the bus stop",
      rev: 1,
      importanceRank: 5,
      verified: true,
    });

    const newConvId = "newConv00001";
    live.conversations.set(newConvId, {
      dbId: "00000000-0000-4000-8000-000000000888",
      title: "Library evening listening corner",
      summary: "Residents talk about surveys and exact quotes.",
      provenance: "verified",
      textKey: "newtextkey01",
      tags: [],
      demographics: [],
      createdAt: "2026-12-02T10:00:00.000Z",
      recordedAt: "2026-12-02T10:00:00.000Z",
    });
    const newPopA = "newPopConv01";
    const newPopB = "newPopConv02";
    live.popcorns.set(newPopA, {
      conversationId: newConvId,
      kind: "need",
      phrase: "Link every summary directly to the exact sentence spoken",
      quote: "link every summary to the exact sentence",
      rev: 1,
      importanceRank: 1,
      verified: true,
    });
    live.popcorns.set(newPopB, {
      conversationId: newConvId,
      kind: "practice",
      phrase: "Hold small kitchen table sessions instead of surveys",
      quote: "small kitchen table sessions",
      rev: 1,
      importanceRank: 2,
      verified: true,
    });

    // Compute vectors for all live Popcorns.
    const orderedIds = [...live.popcorns.keys()];
    const vecs = lexicalVectors(
      orderedIds.map((id) => ({ parts: [{ text: live.popcorns.get(id)!.phrase, weight: 1 }] })),
    );
    const vectorMap = new Map<string, readonly number[]>();
    for (const [i, id] of orderedIds.entries()) vectorMap.set(id, vecs[i] ?? []);

    const existingCodes = new Map(frontDoorSpec.popcorns.map((p) => [p.id, p.code]));
    const existingConvCodes = new Map(frontDoorSpec.conversations.map((c) => [c.id, c.code]));
    const origChaptersJson = JSON.stringify(frontDoorSpec.chapters);

    // Supply scores for the new Popcorns on measures m1 (categories), m2 (scale), m3 (triangle).
    const extended = placeNewNodes(frontDoorSpec, live, vectorMap, [
      {
        keys: ["m1", "m2", "m3"],
        items: [
          { code: "01.5", v0: "b2", v1: "2", v2: "a" },
          { code: "13.1", v0: "b4", v1: "1", v2: "c" },
          { code: "13.2", v0: "b2", v1: "2", v2: "ab" },
        ],
      },
    ]);

    // Full structural + tree validation passes (both Popcorn and Conversation trees stay single trees!).
    const check = validateSpec(extended);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);

    expect(extended.popcorns.length).toBe(frontDoorSpec.popcorns.length + 3);
    expect(extended.conversations.length).toBe(frontDoorSpec.conversations.length + 1);

    // Existing codes never changed.
    for (const [id, code] of existingCodes) {
      expect(extended.popcorns.find((p) => p.id === id)?.code).toBe(code);
    }
    for (const [id, code] of existingConvCodes) {
      expect(extended.conversations.find((c) => c.id === id)?.code).toBe(code);
    }

    // New codes increment from highest existing numbers.
    expect(extended.popcorns.find((p) => p.id === newPopInExisting)?.code).toBe("01.5");
    expect(extended.conversations.find((c) => c.id === newConvId)?.code).toBe("13");
    expect(extended.popcorns.find((p) => p.id === newPopA)?.code).toBe("13.1");
    expect(extended.popcorns.find((p) => p.id === newPopB)?.code).toBe("13.2");

    // Frames order and timeline bin gained the new conversation.
    const frames = extended.views.find((v) => v.id === "conversations")!;
    expect(frames.type === "frames" && frames.order[frames.order.length - 1]).toBe(newConvId);

    const timeline = extended.views.find((v) => v.id === "timeline")!;
    expect(
      timeline.type === "grid" &&
        timeline.x.kind === "time" &&
        timeline.x.bins.some(
          (b) => b.key === "2026-12-02" && b.conversationIds.includes(newConvId),
        ),
    ).toBe(true);

    // Chapters and prose untouched.
    expect(JSON.stringify(extended.chapters)).toBe(origChaptersJson);

    // Measure scores populated for new Popcorns and new conversation.
    const scaleM = extended.measures.find((m) => m.type === "scale")!;
    if (scaleM.type === "scale") {
      expect(scaleM.scores[newPopA]).toBe(0.5);
      expect(scaleM.scores[newPopB]).toBe(1);
      expect(scaleM.scores[newConvId]).toBe(0.75);
    }
  });
});
