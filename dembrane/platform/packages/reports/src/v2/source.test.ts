import { describe, expect, test } from "bun:test";
import { CONVERSATION_MAX, POPCORN_MAX } from "./contract";
import {
  buildEligibleSet,
  normalizePopcorns,
  type RawConversationRow,
  type RawPopcornRow,
  selectConversationText,
} from "./source";

function convRow(overrides: Partial<RawConversationRow> = {}): RawConversationRow {
  return {
    conversation_id: overrides.conversation_id ?? "11111111-1111-1111-1111-111111111111",
    created_at: overrides.created_at ?? "2026-10-01T10:00:00.000Z",
    recording_started_at:
      "recording_started_at" in overrides ? (overrides.recording_started_at ?? null) : null,
    is_anonymized: overrides.is_anonymized ?? false,
    landscape_status: "landscape_status" in overrides ? (overrides.landscape_status ?? null) : null,
    host_title: "host_title" in overrides ? (overrides.host_title ?? null) : "Host title",
    host_summary: "host_summary" in overrides ? (overrides.host_summary ?? null) : "Host summary",
    verified_title:
      "verified_title" in overrides ? (overrides.verified_title ?? null) : "Verified title",
    verified_summary:
      "verified_summary" in overrides ? (overrides.verified_summary ?? null) : "Verified summary",
    demographics: overrides.demographics ?? [],
    tags: overrides.tags ?? [],
  };
}

function popcornRow(
  conversationId: string,
  popcornId: string,
  overrides: Partial<RawPopcornRow> = {},
): RawPopcornRow {
  return {
    conversation_id: conversationId,
    popcorn_id: popcornId,
    kind: overrides.kind ?? "idea",
    phrase: overrides.phrase ?? `Phrase ${popcornId}`,
    quote: overrides.quote ?? null,
    rev: overrides.rev ?? 1,
    importance_rank: overrides.importance_rank ?? 1,
    status: overrides.status === undefined ? "approved" : overrides.status,
    landscape_status: overrides.landscape_status ?? null,
  };
}

describe("selectConversationText", () => {
  test("gated conversation uses only approved receipt items, never host title/summary", () => {
    const out = selectConversationText(
      convRow({
        landscape_status: "accepted",
        host_title: "Host private title",
        host_summary: "Host private summary",
        verified_title: "Verified title",
        verified_summary: "Verified summary",
      }),
      { hasApprovedPopcorns: true, anonymizeTranscripts: false },
    );
    expect(out).toEqual({
      title: "Verified title",
      summary: "Verified summary",
      provenance: "verified",
    });

    const missingVerified = selectConversationText(
      convRow({
        landscape_status: "accepted",
        host_title: "Host private title",
        host_summary: "Host private summary",
        verified_title: null,
        verified_summary: null,
      }),
      { hasApprovedPopcorns: false, anonymizeTranscripts: false },
    );
    expect(missingVerified).toEqual({
      title: "",
      summary: null,
      provenance: "verified",
    });
  });

  test("anonymize_transcripts uses only verified items and refuses host fallback", () => {
    const out = selectConversationText(
      convRow({
        landscape_status: null,
        host_title: "Unredacted host title",
        host_summary: "Unredacted host summary",
        verified_title: null,
        verified_summary: null,
      }),
      { hasApprovedPopcorns: false, anonymizeTranscripts: true },
    );
    expect(out).toEqual({ title: "", summary: null, provenance: "verified" });
  });

  test("ungated conversation without receipt falls back to the host summary, never the title", () => {
    const out = selectConversationText(
      convRow({
        landscape_status: null,
        host_title: "Host title",
        host_summary: "Host summary",
        verified_title: null,
        verified_summary: null,
      }),
      { hasApprovedPopcorns: false, anonymizeTranscripts: false },
    );
    expect(out).toEqual({
      title: "",
      summary: "Host summary",
      provenance: "host",
    });
  });
});

describe("buildEligibleSet", () => {
  test("uses recording_started_at for recordedAt with fallback to created_at", () => {
    const c1 = "00000000-0000-0000-0000-000000000001";
    const c2 = "00000000-0000-0000-0000-000000000002";
    const out = buildEligibleSet({
      rawConversations: [
        convRow({
          conversation_id: c1,
          created_at: "2026-10-05T10:00:00.000Z",
          recording_started_at: "2026-10-03T08:30:00.000Z",
        }),
        convRow({
          conversation_id: c2,
          created_at: "2026-10-06T12:00:00.000Z",
          recording_started_at: null,
        }),
      ],
      rawPopcorns: [popcornRow(c1, "p1"), popcornRow(c2, "p2")],
      anonymizeTranscripts: false,
      applyCaps: true,
    });

    expect(out.conversations[0]?.recordedAt).toBe("2026-10-03T08:30:00.000Z");
    expect(out.conversations[0]?.createdAt).toBe("2026-10-05T10:00:00.000Z");
    expect(out.conversations[1]?.recordedAt).toBe("2026-10-06T12:00:00.000Z");
  });

  test("round-robins Popcorns across conversations when capping at POPCORN_MAX", () => {
    const convs: RawConversationRow[] = [];
    const popcorns: RawPopcornRow[] = [];
    for (let i = 0; i < POPCORN_MAX / 5; i++) {
      const id = `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
      convs.push(convRow({ conversation_id: id, verified_title: `Conv ${i}` }));
      for (let j = 0; j < 8; j++) {
        popcorns.push(popcornRow(id, `p-${i}-${j}`, { importance_rank: j + 1 }));
      }
    }

    const out = buildEligibleSet({
      rawConversations: convs,
      rawPopcorns: popcorns,
      anonymizeTranscripts: false,
      applyCaps: true,
    });

    expect(out.capped).toBe(true);
    expect(out.popcorns.length).toBe(POPCORN_MAX);
    expect(out.conversations.length).toBe(POPCORN_MAX / 5);

    const counts = new Map<string, number>();
    for (const p of out.popcorns) {
      counts.set(p.conversationId, (counts.get(p.conversationId) ?? 0) + 1);
    }
    for (const count of counts.values()) {
      expect(count).toBe(5);
    }
  });

  test("caps conversations at CONVERSATION_MAX and leaves live mode uncapped", () => {
    const convs: RawConversationRow[] = [];
    const popcorns: RawPopcornRow[] = [];
    for (let i = 0; i < CONVERSATION_MAX + 20; i++) {
      const id = `00000000-0000-0000-0001-${String(i).padStart(12, "0")}`;
      convs.push(convRow({ conversation_id: id, verified_title: `Conv ${i}` }));
      popcorns.push(popcornRow(id, `p-${i}`));
    }

    const capped = buildEligibleSet({
      rawConversations: convs,
      rawPopcorns: popcorns,
      anonymizeTranscripts: false,
      applyCaps: true,
    });
    expect(capped.capped).toBe(true);
    expect(capped.conversations.length).toBe(CONVERSATION_MAX);

    const uncapped = buildEligibleSet({
      rawConversations: convs,
      rawPopcorns: popcorns,
      anonymizeTranscripts: false,
      applyCaps: false,
    });
    expect(uncapped.capped).toBe(false);
    expect(uncapped.conversations.length).toBe(CONVERSATION_MAX + 20);
  });

  test("ignores unknown kinds and empty phrases", () => {
    const cid = "00000000-0000-0000-0000-000000000001";
    const out = buildEligibleSet({
      rawConversations: [convRow({ conversation_id: cid })],
      rawPopcorns: [
        popcornRow(cid, "ok", { kind: "need", phrase: "Later buses" }),
        popcornRow(cid, "bad-kind", { kind: "made_up", phrase: "Ignored" }),
        popcornRow(cid, "empty", { kind: "idea", phrase: "   " }),
      ],
      anonymizeTranscripts: false,
      applyCaps: true,
    });
    expect(out.popcorns.map((p) => p.popcornId)).toEqual(["ok"]);
  });
});

describe("pending Popcorns", () => {
  const ungated = "00000000-0000-0000-0000-0000000000a1";
  const gated = "00000000-0000-0000-0000-0000000000a2";

  test("an ungated conversation on an ordinary project shows them unverified, on host text", () => {
    const out = buildEligibleSet({
      rawConversations: [
        convRow({ conversation_id: ungated, verified_title: null, verified_summary: null }),
      ],
      rawPopcorns: [
        popcornRow(ungated, "p1", { status: "pending" }),
        popcornRow(ungated, "p2", { status: "pending" }),
      ],
      anonymizeTranscripts: false,
      applyCaps: true,
    });
    expect(out.popcorns.map((p) => [p.popcornId, p.verified])).toEqual([
      ["p1", false],
      ["p2", false],
    ]);
    // Pending Popcorns do not make the conversation's text verified.
    expect(out.conversations[0]?.provenance).toBe("host");
    expect(out.conversations[0]?.title).toBe("");
  });

  test("an approved Popcorn beside them is verified and makes the text verified", () => {
    const out = buildEligibleSet({
      rawConversations: [
        convRow({ conversation_id: ungated, verified_title: null, verified_summary: null }),
      ],
      rawPopcorns: [
        popcornRow(ungated, "p1", { status: "approved" }),
        popcornRow(ungated, "p2", { status: "pending" }),
      ],
      anonymizeTranscripts: false,
      applyCaps: false,
    });
    expect(out.popcorns.map((p) => p.verified)).toEqual([true, false]);
    expect(out.conversations[0]?.provenance).toBe("verified");
  });

  test("a gated conversation keeps approved Popcorns only", () => {
    const out = buildEligibleSet({
      rawConversations: [convRow({ conversation_id: gated, landscape_status: "accepted" })],
      rawPopcorns: [
        popcornRow(gated, "p1", { status: "approved", landscape_status: "accepted" }),
        popcornRow(gated, "p2", { status: "pending", landscape_status: "accepted" }),
      ],
      anonymizeTranscripts: false,
      applyCaps: true,
    });
    expect(out.popcorns.map((p) => p.popcornId)).toEqual(["p1"]);
  });

  test("an anonymize_transcripts project keeps approved Popcorns only", () => {
    const out = buildEligibleSet({
      rawConversations: [convRow({ conversation_id: ungated })],
      rawPopcorns: [
        popcornRow(ungated, "p1", { status: "approved" }),
        popcornRow(ungated, "p2", { status: "pending" }),
      ],
      anonymizeTranscripts: true,
      applyCaps: true,
    });
    expect(out.popcorns.map((p) => p.popcornId)).toEqual(["p1"]);
  });

  test("a dropped or unknown status never passes", () => {
    const rows = [
      popcornRow(ungated, "dropped", { status: "dropped" }),
      popcornRow(ungated, "none", { status: null }),
      popcornRow(ungated, "odd", { status: "archived" }),
      popcornRow(ungated, "kept", { status: "pending" }),
    ];
    expect(
      normalizePopcorns(rows, { anonymizeTranscripts: false }).map((p) => p.popcornId),
    ).toEqual(["kept"]);
  });
});
