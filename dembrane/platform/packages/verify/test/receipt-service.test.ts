import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { AudioUrls, ParticipantTokens } from "@dembrane/conversations";
import { PlatformError } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import { fakeModels } from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import { DEFAULT_RECEIPT_TEMPLATE } from "@dembrane/projects";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import {
  newDemographicsItem,
  newPopcornItem,
  newSummaryItem,
  newTitleItem,
  REVISE_STALE_MS,
  type Receipt,
  UPGRADE_STALE_MS,
} from "../src/receipt/model";
import {
  decideItem,
  editItem,
  editReceipt,
  feedbackOf,
  getReceipt,
  markSeen,
  type ReceiptCtx,
  settleStale,
} from "../src/receipt/service";
import { type ArtifactRow, sealReceipt } from "../src/storage";

/**
 * The receipt routes that need no AI budget (seen, decisions, edits, the stale clear), run
 * on an in-memory store that writes the way verifyStorage.mutateReceipt does (sealReceipt).
 * The rest is covered against Postgres in receipt.integration.test.ts.
 */
const CONVERSATION = "c9200000-0000-4000-8000-000000000001";
const T0 = new Date("2026-12-01T10:00:00.000Z");
const database = createDb({ url: "postgres://unused:unused@127.0.0.1:1/unused", poolMax: 1 });
afterAll(async () => {
  await database.close();
});

function receiptOf(): Receipt {
  const at = T0.toISOString();
  return {
    v: 1,
    seq: 3,
    started_at: at,
    plan: [
      { id: "title", block: "title" },
      { id: "summary", block: "summary" },
      { id: "popcorns", block: "popcorns" },
    ],
    blocks: {
      title: { at, last_chunk_at: at },
      summary: { at, last_chunk_at: at },
      popcorns: { at, last_chunk_at: at },
    },
    upgrade: null,
    next_popcorn: 2,
    unlocked_at: null,
    items: [
      newTitleItem("Benches", "ai_fast", at),
      newSummaryItem("summary", "", "Summary", "Six benches.", "ai_fast", at),
      newPopcornItem("p1", { phrase: "Shade", kind: "need", quote: null }, 1, "ai_fast", at),
      newDemographicsItem(
        [
          { key: "age", label: "Age", value: "over 60" },
          { key: "place", label: "Place", value: "" },
        ],
        "ai_fast",
        at,
      ),
    ],
  };
}

function setup(o: { anonymize?: boolean; spans?: { text: string; kind: string }[] } = {}) {
  let clock = T0;
  let row = {
    id: "a9300000-0000-4000-8000-000000000001",
    conversation_id: CONVERSATION,
    key: "receipt",
    receipt: receiptOf(),
    approved_at: null as string | null,
    content: "",
  } as unknown as ArtifactRow;
  const titles: string[] = [];
  /** conversation.title as the Postgres writer leaves it. */
  let title: string | null = null;
  const ctx: ReceiptCtx = {
    d: {
      db: database.db,
      audio: new FilesystemStorage(mkdtempSync(join(tmpdir(), "receipt-unit-")), "http://t", "/a"),
      audioUrls: new AudioUrls("http://s3.test", "bucket"),
      models: fakeModels({ text: JSON.stringify({ spans: o.spans ?? [] }) }),
      tokens: new ParticipantTokens("s".repeat(48), false),
      limiter: new RateLimiter(new MemoryRateCounter()),
      logger: createLogger(
        { service: "t", release: "r", env: "test", level: "error" },
        new Writable({ write: (_c, _e, cb) => cb() }),
      ),
      now: () => clock,
    },
    store: {
      conversation: async () =>
        ({
          conversation: {
            id: CONVERSATION,
            deleted_at: null,
            is_finished: false,
            landscape_status: null,
          },
          project: {
            id: "p",
            deleted_at: null,
            is_verify_enabled: true,
            anonymize_transcripts: o.anonymize ?? false,
            language: "en",
            receipt_template: {
              ...DEFAULT_RECEIPT_TEMPLATE,
              popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
            },
          },
        }) as never,
      chunks: async () => [],
      topics: async () => [],
      receipt: async () => row,
      createReceipt: async () => row,
      // As the Postgres writer: a throw writes nothing, null writes nothing.
      mutateReceipt: async (_id, fn, now, t) => {
        const change = fn(row.receipt as Receipt);
        if (!change) return { row, changed: false };
        row = { ...row, ...sealReceipt(change.receipt, row.approved_at, now, t) };
        if (change.title !== undefined) {
          titles.push(change.title);
          title = change.title;
        } else if (change.untitle !== undefined && title === change.untitle) title = null;
        return { row, changed: true };
      },
    },
  };
  return {
    ctx,
    titles,
    title: () => title,
    stored: () => row.receipt as Receipt,
    row: () => row,
    tick: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err instanceof PlatformError ? [err.status, err.code] : String(err);
  }
};

describe("seen", () => {
  test("stamps each named item once, ignores unknown ids, and writes nothing on a repeat", async () => {
    const s = setup();
    const v = await markSeen(s.ctx, CONVERSATION, ["title", "nope"]);
    expect(v.seq).toBe(4);
    expect(v.items.find((i) => i.id === "title")?.shown_at).toBe(T0.toISOString());
    s.tick(1000);
    expect((await markSeen(s.ctx, CONVERSATION, ["title"])).seq).toBe(4);
  });
});

describe("decisions", () => {
  test("approving the title asks for the conversation title and stamps shown_at", async () => {
    const s = setup();
    const v = await decideItem(s.ctx, CONVERSATION, "title", { status: "approved", rev: 1 });
    expect(s.titles).toEqual(["Benches"]);
    expect(v.items[0]).toMatchObject({ status: "approved", decided_at: T0.toISOString() });
    expect(s.row().content).toBe("# Benches");
    expect(s.row().approved_at).toBe(T0.toISOString());
  });

  test("putting back clears decided_at, approved_at and the conversation title; dropping writes no title", async () => {
    const s = setup();
    await decideItem(s.ctx, CONVERSATION, "title", { status: "approved", rev: 1 });
    expect(s.title()).toBe("Benches");
    await decideItem(s.ctx, CONVERSATION, "title", { status: "pending", rev: 1 });
    expect(s.stored().items[0]?.decided_at).toBeNull();
    expect(s.row().approved_at).toBeNull();
    expect(s.title()).toBeNull();
    await decideItem(s.ctx, CONVERSATION, "title", { status: "dropped", rev: 1 });
    expect(s.titles).toEqual(["Benches"]);
    expect(s.title()).toBeNull();
  });

  test("the download omits participant details just like the share link", async () => {
    const s = setup();
    await decideItem(s.ctx, CONVERSATION, "title", { status: "approved", rev: 1 });
    const v = await decideItem(s.ctx, CONVERSATION, "demographics", { status: "approved", rev: 1 });
    expect(v.markdown).toContain("over 60");
    expect(v.share_markdown).toBe("# Benches");
  });

  test("the owner's view carries the share token and the approved markdown", async () => {
    const s = setup();
    const v = await decideItem(s.ctx, CONVERSATION, "title", { status: "approved", rev: 1 });
    expect(v.markdown).toBe("# Benches");
    expect(s.ctx.d.tokens.readShare(v.share_token)).toBe(CONVERSATION);
    expect(v.share_token).not.toContain(CONVERSATION);
  });

  test("an older rev is 409 and writes nothing; an unknown item is 404", async () => {
    const s = setup();
    const before = s.stored();
    expect(
      await codeOf(decideItem(s.ctx, CONVERSATION, "p1", { status: "approved", rev: 2 })),
    ).toEqual([409, "verify.receipt_item_changed"]);
    expect(
      await codeOf(decideItem(s.ctx, CONVERSATION, "p9", { status: "approved", rev: 1 })),
    ).toEqual([404, "verify.receipt_item_not_found"]);
    expect(s.stored()).toBe(before);
  });

  test("three approvals unlock Finish, and putting one back keeps it unlocked", async () => {
    const s = setup();
    for (const id of ["title", "summary", "p1"])
      await decideItem(s.ctx, CONVERSATION, id, { status: "approved", rev: 1 });
    expect(s.stored().unlocked_at).toBe(T0.toISOString());
    const v = await decideItem(s.ctx, CONVERSATION, "p1", { status: "pending", rev: 1 });
    expect(v.finish_unlocked).toBe(true);
  });
});

describe("receipt editing", () => {
  const change = {
    id: "title",
    rev: 1,
    from: "pending",
    status: "approved",
    edit: { text: "Benches by the library", phrase: null, rows: null },
  } as const;

  test("one write updates the title, history, decisions and approved markdown", async () => {
    const s = setup();
    const before = s.stored().seq;
    const updated = await editReceipt(s.ctx, CONVERSATION, [
      change,
      {
        ...change,
        id: "summary",
        status: "pending",
        edit: { ...change.edit, text: "Only a draft" },
      },
      { ...change, id: "p1", status: "dropped", edit: null },
    ]);
    expect(updated.seq).toBe(before + 1);
    expect(s.title()).toBe(change.edit.text);
    expect(updated.markdown).toBe("# Benches by the library");
    expect(s.stored().items[1]?.history.at(-1)).toMatchObject({ rev: 2, source: "manual_edit" });
    expect(updated.items.find((i) => i.id === "p1")).toMatchObject({ status: "dropped", rev: 1 });
  });
  test("rejects duplicate, invalid or stale entries without applying the rest", async () => {
    const s = setup();
    const before = s.stored();
    for (const [other, status] of [
      [change, 400],
      [{ ...change, id: "p1" }, 400],
      [{ ...change, id: "summary", rev: 2 }, 409],
      [{ ...change, id: "summary", from: "approved" }, 409],
    ] as const) {
      expect(await codeOf(editReceipt(s.ctx, CONVERSATION, [change, other]))).toMatchObject([
        status,
        expect.any(String),
      ]);
    }
    expect(s.stored()).toBe(before);
    expect(s.title()).toBeNull();
  });
  test("checks again under the write lock after redacting the edited fields", async () => {
    const s = setup({ anonymize: true, spans: [{ text: "Jan de Vries", kind: "name" }] });
    const write = s.ctx.store.mutateReceipt;
    s.ctx.store.mutateReceipt = (...args) => {
      const current = s.stored().items[1];
      if (current) current.status = "dropped";
      return write(...args);
    };
    expect(
      await codeOf(
        editReceipt(s.ctx, CONVERSATION, [
          change,
          {
            ...change,
            id: "summary",
            edit: { ...change.edit, text: "Jan de Vries wants benches." },
          },
        ]),
      ),
    ).toEqual([409, "verify.receipt_item_changed"]);
    expect(s.title()).toBeNull();
    expect(JSON.stringify(s.row())).not.toContain("Jan");
  });
});

describe("typed edits", () => {
  const body = { rev: 1, text: null, phrase: null, rows: null, approve: false };

  test("an anonymised edit is redacted before it is stored, in history and content", async () => {
    const s = setup({ anonymize: true, spans: [{ text: "Jan de Vries", kind: "name" }] });
    await editItem(s.ctx, CONVERSATION, "summary", {
      ...body,
      text: "Jan de Vries wants six benches.",
      approve: true,
    });
    const item = s.stored().items[1];
    expect(item?.history.at(-1)).toMatchObject({
      rev: 2,
      source: "manual_edit",
      snapshot: { text: "<redacted_name> wants six benches." },
    });
    expect(JSON.stringify(s.row())).not.toContain("Jan");
  });

  test("a typed summary edit keeps the left-out points", async () => {
    const s = setup();
    s.stored().items[1] = newSummaryItem(
      "summary",
      "",
      "Summary",
      "Six benches.",
      "ai_fast",
      T0.toISOString(),
      ["Parking"],
    );
    await editItem(s.ctx, CONVERSATION, "summary", { ...body, text: "Seven benches." });
    expect(s.stored().items[1]).toMatchObject({ text: "Seven benches.", left_out: ["Parking"] });
  });

  test("a popcorn phrase is collapsed and cut, never refused for length", async () => {
    const s = setup();
    const long = `Shade   ${"and more words ".repeat(20)}`;
    const v = await editItem(s.ctx, CONVERSATION, "p1", { ...body, phrase: long });
    const p1 = v.items.find((i) => i.id === "p1");
    const phrase = p1 && "phrase" in p1 ? p1.phrase : "";
    expect(phrase.startsWith("Shade and more words")).toBe(true);
    expect(phrase).not.toContain("  ");
    expect(phrase.length).toBeLessThan(long.length);
  });

  test("the wrong field for the block is refused", async () => {
    const s = setup();
    expect(await codeOf(editItem(s.ctx, CONVERSATION, "p1", { ...body, text: "x" }))).toEqual([
      400,
      "request.field_required",
    ]);
  });
});

describe("who took part edits", () => {
  const body = { rev: 1, text: null, phrase: null, approve: false };

  test("an unknown key or a line break in a value is refused", async () => {
    const s = setup();
    expect(
      await codeOf(
        editItem(s.ctx, CONVERSATION, "demographics", {
          ...body,
          rows: [{ key: "x", value: "1" }],
        }),
      ),
    ).toEqual([400, "request.invalid"]);
    expect(
      await codeOf(
        editItem(s.ctx, CONVERSATION, "demographics", {
          ...body,
          rows: [{ key: "age", value: "60\n70" }],
        }),
      ),
    ).toEqual([400, "request.invalid"]);
  });

  test("an anonymised edit of two values stores both redacted, in field order", async () => {
    const s = setup({ anonymize: true, spans: [{ text: "Jan de Vries", kind: "name" }] });
    await editItem(s.ctx, CONVERSATION, "demographics", {
      ...body,
      rows: [
        { key: "place", value: "Mail jan@example.nl" },
        { key: "age", value: "Jan de Vries, over 70" },
      ],
    });
    const item = s.stored().items.find((i) => i.id === "demographics");
    expect(item && "rows" in item ? item.rows : null).toEqual([
      { key: "age", label: "Age", value: "<redacted_name>, over 70" },
      { key: "place", label: "Place", value: "Mail <redacted_email>" },
    ]);
    expect(item?.history.at(-1)?.source).toBe("manual_edit");
    expect(JSON.stringify(s.row())).not.toContain("Jan");
  });
});

describe("stale state", () => {
  test("a stale revising_at and a stale running upgrade are cleared once on read", async () => {
    const s = setup();
    const r = s.stored();
    const at = T0.toISOString();
    (s.row() as { receipt: unknown }).receipt = {
      ...r,
      upgrade: {
        state: "running",
        last_chunk_at: at,
        started_at: at,
        finished_at: null,
        attempts: 1,
      },
      items: r.items.map((i) => (i.id === "p1" ? { ...i, revising_at: at } : i)),
    };
    const during = await getReceipt(s.ctx, CONVERSATION);
    expect(during.seq).toBe(3);
    s.tick(Math.max(REVISE_STALE_MS, UPGRADE_STALE_MS) + 1);
    const settled = await getReceipt(s.ctx, CONVERSATION);
    expect(settled.seq).toBe(4);
    expect(settled.upgrade).toEqual({ state: "failed", due: true });
    expect(s.stored().items[2]?.revising_at).toBeNull();
    expect((await getReceipt(s.ctx, CONVERSATION)).seq).toBe(4);
    expect(settleStale(s.stored(), new Date(T0.getTime() + 10 * UPGRADE_STALE_MS))).toBeNull();
  });
});

test("feedback is what was cut after the card appeared and up to until", () => {
  const chunk = (id: string, ts: string, transcript: string | null, path: string | null) => ({
    id,
    timestamp: ts,
    transcript,
    path,
  });
  const chunks = [
    chunk("a", "2026-12-01 10:00:00+00", "Before.", null),
    chunk("b", "2026-12-01 10:00:30+00", null, "audio/b.mp3"),
    chunk("c", "2026-12-01 10:01:00+00", "Make it shorter.", null),
    chunk("d", "2026-12-01 10:01:30+00", "After.", null),
  ];
  const f = feedbackOf(chunks, new Date("2026-12-01T10:00:10Z"), new Date("2026-12-01T10:01:00Z"));
  expect(f.feedback).toBe("[2026-12-01T10:01:00.000Z] Make it shorter.");
  expect(f.clips.map((c) => c.id)).toEqual(["b"]);
  expect(f.windows).toEqual([
    { from: "2026-12-01T10:00:00.000Z", until: "2026-12-01T10:00:30.000Z" },
  ]);
});

test("a rewrite reads only the sentences in the feedback interval and cannot recover unredacted segments", () => {
  const chunk = {
    id: "card",
    timestamp: "2026-12-01T10:00:20Z",
    transcript: "Earlier answer. Change the title.",
    path: null,
    segments: {
      seconds: 20,
      sentences: [
        { text: "Earlier answer.", start: 2, end: 9 },
        { text: "Change the title.", start: 12, end: 18 },
      ],
    },
  };
  const feedback = (c: typeof chunk) =>
    feedbackOf([c], new Date("2026-12-01T10:00:10Z"), new Date("2026-12-01T10:00:20Z"));
  expect(feedback(chunk).feedback).toBe("[2026-12-01T10:00:20.000Z] Change the title.");
  expect(feedback({ ...chunk, transcript: "[redacted]" }).feedback).toBe(
    "[2026-12-01T10:00:20.000Z] [redacted]",
  );
});
