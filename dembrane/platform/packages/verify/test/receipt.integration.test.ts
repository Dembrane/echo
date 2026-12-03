import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { AI_SPEND_KEY, allowanceForProject, invalidateFreeLimits } from "@dembrane/allowance";
import { AudioUrls, PARTICIPANT_TOKEN_HEADER, ParticipantTokens } from "@dembrane/conversations";
import { errorBody, newId, PlatformError, RateLimitedError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import {
  fakeCalls,
  fakeModels,
  lastPayer,
  type Models,
  takeUnscopedFakeCalls,
} from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { Hono } from "hono";
import postgres from "postgres";
import { verifyRoutes } from "../src";
import { seedDefaultTopics } from "../src/defaults";
import type { Receipt, ReceiptView } from "../src/receipt/model";

/**
 * The receipt routes end to end on Postgres (portal-receipt spec, section 3 and slice 1).
 * The clock is a variable, so the 20 s refresh and the 90 s staleness windows can be
 * crossed; model calls can be held at a gate, so "meanwhile" cases run in a fixed order.
 */
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `verify_receipt_${process.pid}`;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const LONG =
  "We need more benches along the Lindenpad, because older people cannot walk far without a rest. " +
  "Some said the benches should have shade. One person asked who would keep them clean. " +
  "We agreed to ask the council for six benches before summer.";

setDefaultTimeout(60_000);

type LanguageModelV4 = ReturnType<Models["model"]>;
type LanguageModelV4CallOptions = Parameters<LanguageModelV4["doGenerate"]>[0];

// ── the scripted model ─────────────────────────────────────────────────

interface Script {
  title: string;
  summary: string;
  rows: { key: string; value: string }[];
  fast: object[];
  pro: object[];
  revise: string | object;
  spans: { text: string; kind: string }[];
}
const baseScript = (): Script => ({
  title: "Benches along the Lindenpad",
  summary: "- Six benches before summer.\n- Some want shade.",
  rows: [{ key: "age", value: "over 60" }],
  fast: [
    { phrase: "Benches need shade", kind: "need", quote: null, importance: 5, replaces: null },
    {
      phrase: "Who keeps them clean?",
      kind: "question",
      quote: null,
      importance: 3,
      replaces: null,
    },
  ],
  pro: [],
  revise: "Benches by the library",
  spans: [],
});
let script = baseScript();
const calls: LanguageModelV4CallOptions[] = [];

const systemOf = (o: LanguageModelV4CallOptions) =>
  o.prompt
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");
const promptText = (o: LanguageModelV4CallOptions) => JSON.stringify(o.prompt);

function answer(o: LanguageModelV4CallOptions): string {
  const system = systemOf(o);
  if (system.includes("You find personal details")) return JSON.stringify({ spans: script.spans });
  if (system.includes("Rewrite the card so it says what they asked for"))
    return typeof script.revise === "string" ? script.revise : JSON.stringify(script.revise);
  if (system.includes("Task: a title")) return script.title;
  if (system.includes("Task: one summary card")) return script.summary;
  if (system.includes("Task: who took part")) return JSON.stringify({ values: script.rows });
  if (system.includes("Task: moments"))
    return JSON.stringify({
      items: system.includes("Return at most 8 items") ? script.fast : script.pro,
    });
  return "ok";
}

/**
 * Model calls on a group wait here while a gate is set for it. `arrived` resolves when a
 * call reaches the gate, so a test acts "meanwhile" only once the call is really waiting.
 */
const gates = new Map<string, { wait: Promise<void>; arrive: () => void }>();
function hold(group: string) {
  let open = () => {};
  let arrive = () => {};
  const arrived = new Promise<void>((r) => (arrive = r));
  gates.set(group, { wait: new Promise<void>((r) => (open = r)), arrive });
  const release = () => {
    gates.delete(group);
    open();
  };
  return Object.assign(release, { arrived });
}
let failing = false;

const inner = fakeModels({
  text: (prompt) => answer({ prompt } as LanguageModelV4CallOptions),
  calls,
});
const gated = (group: Parameters<Models["model"]>[0]): LanguageModelV4 => {
  const m = inner.model(group);
  return {
    specificationVersion: m.specificationVersion,
    provider: m.provider,
    modelId: m.modelId,
    supportedUrls: m.supportedUrls,
    doGenerate: async (o) => {
      const gate = gates.get(group);
      if (gate) {
        gate.arrive();
        await gate.wait;
      }
      if (failing) throw Object.assign(new Error("upstream said no"), { statusCode: 500 });
      return m.doGenerate(o);
    },
    doStream: (o) => m.doStream(o),
  };
};
const models: Models = { model: gated, embedding: () => inner.embedding() };

const modelsCalled = () => fakeCalls().map((c) => c.model);

run("the receipt routes", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono;
  let strictApp: Hono;
  let clock = new Date(T0);
  const tokens = new ParticipantTokens("s".repeat(48), false);
  const audioDir = mkdtempSync(join(tmpdir(), "verify-receipt-"));
  const audio = new FilesystemStorage(audioDir, "http://t", "/a");

  const appWith = (
    t: ParticipantTokens,
    limiter = new RateLimiter(new MemoryRateCounter()),
    db = database.db,
  ) => {
    const a = new Hono();
    a.route(
      "/",
      verifyRoutes({
        db,
        access: new Access(new DrizzleAccessStore(database.db)),
        audio,
        audioUrls: new AudioUrls("http://s3.test", "bucket"),
        models,
        tokens: t,
        limiter,
        logger: createLogger(
          { service: "t", release: "r", env: "test", level: "error" },
          new Writable({ write: (_c, _e, cb) => cb() }),
        ),
        now: () => clock,
      }),
    );
    a.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    return a;
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 6 });
    await seedDefaultTopics(database.db);
    sql = postgres(url, { max: 2, onnotice: () => {} });
    app = appWith(tokens);
    strictApp = appWith(new ParticipantTokens("s".repeat(48), true));
  });

  beforeEach(() => {
    script = baseScript();
    clock = new Date(T0 + 120_000);
    failing = false;
    calls.length = 0;
    takeUnscopedFakeCalls();
    invalidateFreeLimits();
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  // ── seeding and calling ──────────────────────────────────────────────

  interface Seed {
    anonymize?: boolean;
    template?: object;
    chunks?: { text?: string | null; audio?: boolean; at: number }[];
    budgetSpent?: number;
  }

  async function seed(o: Seed = {}) {
    const project = newId();
    const conversation = newId();
    let workspace: string | null = null;
    if (o.budgetSpent !== undefined) {
      const [org, billing] = [newId(), newId()];
      workspace = newId();
      await sql`insert into org (id, name) values (${org}, 'Org')`;
      await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'free')`;
      await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspace}, 'W', ${org}, ${billing})`;
    }
    await sql`insert into project (id, name, language, workspace_id, is_conversation_allowed,
        is_verify_enabled, anonymize_transcripts, selected_verification_key_list, receipt_template)
      values (${project}, 'Benches', 'en', ${workspace}, true, true, ${o.anonymize ?? false},
        'agreements', ${o.template ? sql.json(o.template as never) : null})`;
    await sql`insert into conversation (id, project_id, participant_name) values (${conversation}, ${project}, 'Table 4')`;
    for (const c of o.chunks ?? [{ text: LONG, at: 0 }]) await addChunk(conversation, c);
    if (o.budgetSpent !== undefined) {
      const a = await allowanceForProject(database.db, project, clock);
      if (!a) throw new Error("expected a free account");
      const [w] = await sql`select billing_account_id from workspace where id = ${workspace}`;
      await sql`insert into free_usage (billing_account_id, period_start, key, amount)
        values (${w?.billing_account_id}, ${a.periodStart.toISOString()}, ${AI_SPEND_KEY}, ${o.budgetSpent})`;
    }
    return { project, conversation };
  }

  async function addChunk(
    conversation: string,
    c: { text?: string | null; audio?: boolean; at: number },
  ) {
    const id = newId();
    let path: string | null = null;
    if (c.audio) {
      path = `audio/${id}.mp3`;
      await audio.put(path, new Uint8Array([1, 2, 3, 4]));
    }
    await sql`insert into conversation_chunk (id, conversation_id, transcript, path, timestamp)
      values (${id}, ${conversation}, ${c.text ?? null}, ${path}, ${at(c.at)})`;
    return id;
  }

  const base = (conversation: string) => `/api/verify/receipt/${conversation}`;
  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    on: Hono = app,
  ) =>
    on.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const ok = async (res: Response | Promise<Response>): Promise<ReceiptView> => {
    const r = await res;
    const body = await r.json();
    if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(body)}`);
    return body as ReceiptView;
  };
  const start = (c: string) => ok(call("POST", `${base(c)}/start`));
  const get = (c: string) => ok(call("GET", base(c)));
  const generate = (c: string, block: string) =>
    call("POST", `${base(c)}/blocks/${encodeURIComponent(block)}/generate`);
  const upgrade = (c: string) => call("POST", `${base(c)}/popcorns/upgrade`);
  const seen = (c: string, ids: string[]) => ok(call("POST", `${base(c)}/seen`, { ids }));
  const decide = (c: string, item: string, status: string, rev: number) =>
    call("POST", `${base(c)}/items/${encodeURIComponent(item)}/decision`, { status, rev });
  const edit = (c: string, item: string, body: object) =>
    call("PUT", `${base(c)}/items/${encodeURIComponent(item)}`, body);
  const revise = (c: string, item: string, body: object) =>
    call("POST", `${base(c)}/items/${encodeURIComponent(item)}/revise`, body);

  async function stored(conversation: string): Promise<{
    receipt: Receipt;
    content: string;
    approved_at: string | null;
  }> {
    const [row] = await sql`select receipt, content, approved_at from conversation_artifact
      where conversation_id = ${conversation} and key = 'receipt'`;
    return row as never;
  }
  const itemOf = async (conversation: string, id: string) =>
    (await stored(conversation)).receipt.items.find((i) => i.id === id);

  /** A receipt with every block written once, at T0 + 120 s. */
  async function written(o: Seed = {}) {
    const s = await seed(o);
    const v = await start(s.conversation);
    for (const e of v.plan) await ok(generate(s.conversation, e.id));
    takeUnscopedFakeCalls();
    calls.length = 0;
    return s;
  }

  // ── start and read ─────────────────────────────────────────────────

  test("start creates the receipt once and returns the same receipt after", async () => {
    const { conversation } = await seed();
    const [a, b] = await Promise.all([start(conversation), start(conversation)]);
    expect(a.artifact_id).toBe(b.artifact_id);
    expect(a.plan.map((e) => e.id)).toEqual(["title", "summary:agreements", "popcorns"]);
    expect(a.items).toEqual([]);
    expect(a.finish_unlocked).toBe(false);
    const [n] = await sql`select count(*)::int as n from conversation_artifact
      where conversation_id = ${conversation} and key = 'receipt'`;
    expect(n?.n).toBe(1);

    await ok(generate(conversation, "title"));
    const again = await start(conversation);
    expect(again.artifact_id).toBe(a.artifact_id);
    expect(again.items.map((i) => i.id)).toEqual(["title"]);
    const [row] = await sql`select topic_label, read_aloud_stream_url from conversation_artifact
      where conversation_id = ${conversation} and key = 'receipt'`;
    expect(row).toEqual({ topic_label: "Receipt", read_aloud_stream_url: "" });
  });

  test("start needs a chunk; GET answers 404 before start", async () => {
    const { conversation } = await seed({ chunks: [] });
    const res = await call("POST", `${base(conversation)}/start`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("verify.no_chunks");
    const missing = await call("GET", base(conversation));
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { code: string }).code).toBe("verify.receipt_not_found");
  });

  test("unknown blocks and items are 404 with their own codes", async () => {
    const { conversation } = await written();
    const block = await generate(conversation, "demographics");
    expect(block.status).toBe(404);
    expect(((await block.json()) as { code: string }).code).toBe("verify.receipt_block_unknown");
    const item = await decide(conversation, "p99", "approved", 1);
    expect(item.status).toBe(404);
    expect(((await item.json()) as { code: string }).code).toBe("verify.receipt_item_not_found");
  });

  // ── the fast pass ──────────────────────────────────────────────────

  test("generate for every block at once writes each block, in deck order", async () => {
    const { conversation } = await seed({
      template: {
        v: 1,
        title: { on: true, prompt: null },
        summary: { on: true },
        demographics: { on: true, fields: [{ key: "age", label: "Age" }] },
        popcorns: { on: true, prompt: null, kinds: ["need", "question"] },
      },
    });
    const v = await start(conversation);
    expect(v.plan.map((e) => e.id)).toEqual([
      "title",
      "summary:agreements",
      "demographics",
      "popcorns",
    ]);
    await Promise.all(v.plan.map((e) => ok(generate(conversation, e.id))));
    const view = await get(conversation);
    expect(view.blocks).toEqual(["title", "summary:agreements", "demographics", "popcorns"]);
    expect(view.items.map((i) => i.id)).toEqual([
      "title",
      "summary:agreements",
      "demographics",
      "p1",
      "p2",
    ]);
    const demo = view.items.find((i) => i.block === "demographics");
    expect(demo && "rows" in demo ? demo.rows : null).toEqual([
      { key: "age", label: "Age", value: "over 60" },
    ]);
    expect(view.items.every((i) => i.last_source === "ai_fast" && i.rev === 1)).toBe(true);
    expect(JSON.stringify(view)).not.toContain("history");
    // Every write raised seq: start is 1, then one per block.
    expect(view.seq).toBe(5);
  });

  test("a fast pass is text_fast without audio, thinking off", async () => {
    const { conversation } = await seed();
    await start(conversation);
    await ok(generate(conversation, "popcorns"));
    expect(modelsCalled()).toEqual(["fake/text_fast"]);
    expect(JSON.stringify(calls[0]?.providerOptions)).toContain('"thinkingBudget":0');
  });

  test("a fast pass with audio attached is multi_modal_fast and sends the audio", async () => {
    const { conversation } = await seed({
      chunks: [
        { text: LONG, at: 0 },
        { audio: true, at: 30 },
      ],
    });
    await start(conversation);
    await ok(generate(conversation, "summary:agreements"));
    expect(modelsCalled()).toEqual(["fake/multi_modal_fast"]);
    expect(promptText(calls[0] as LanguageModelV4CallOptions)).toContain('"type":"file"');
  });

  test("a thin transcript gives the title the audio; a full one does not", async () => {
    const thin = await seed({
      chunks: [
        { text: "Benches.", at: 0 },
        { audio: true, at: 30 },
      ],
    });
    await start(thin.conversation);
    await ok(generate(thin.conversation, "title"));
    expect(modelsCalled()).toEqual(["fake/multi_modal_fast"]);

    takeUnscopedFakeCalls();
    const full = await seed({
      chunks: [
        { text: LONG, at: 0 },
        { audio: true, at: 30 },
      ],
    });
    await start(full.conversation);
    await ok(generate(full.conversation, "title"));
    expect(modelsCalled()).toEqual(["fake/text_fast"]);
  });

  test("a refresh is skipped under 20 s of new audio", async () => {
    const { conversation } = await written();
    const before = await get(conversation);
    await addChunk(conversation, { text: "And a bin.", at: 10 });
    const after = await ok(generate(conversation, "summary:agreements"));
    expect(fakeCalls()).toHaveLength(0);
    expect(after.seq).toBe(before.seq);
  });

  test("a refresh rewrites an unseen item and leaves a seen one as it was", async () => {
    const { conversation } = await written();
    await seen(conversation, ["title"]);
    const titleBefore = await itemOf(conversation, "title");
    await addChunk(conversation, { text: "Also a bin next to each bench.", at: 60 });
    script.title = "Benches and bins";
    script.summary = "- Six benches and bins.";

    await ok(generate(conversation, "title"));
    expect(fakeCalls()).toHaveLength(0);
    await ok(generate(conversation, "summary:agreements"));
    expect(fakeCalls()).toHaveLength(1);

    expect(await itemOf(conversation, "title")).toEqual(titleBefore);
    const summary = await itemOf(conversation, "summary:agreements");
    expect(summary?.rev).toBe(2);
    expect(summary?.history.map((h) => h.source)).toEqual(["ai_fast", "ai_fast"]);
    expect(summary && "text" in summary ? summary.text : null).toBe("- Six benches and bins.");
    expect((await stored(conversation)).receipt.blocks["summary:agreements"]?.last_chunk_at).toBe(
      at(60),
    );
  });

  test("an older pass that lands after a newer one is dropped", async () => {
    const { conversation } = await written();
    await addChunk(conversation, { text: "Shade matters most.", at: 60 });
    const release = hold("text_fast");
    const older = generate(conversation, "title");
    await release.arrived;
    gates.delete("text_fast");
    await addChunk(conversation, { text: "Shade over every bench.", at: 90 });
    script.title = "Shaded benches";
    await ok(generate(conversation, "title"));
    script.title = "Older title";
    release();
    await ok(older);
    const title = await itemOf(conversation, "title");
    expect(title && "text" in title ? title.text : null).toBe("Shaded benches");
    expect(title?.rev).toBe(2);
  });

  // ── seen, decisions, edits ─────────────────────────────────────────

  test("seen stamps each named item once and ignores unknown ids", async () => {
    const { conversation } = await written();
    const first = await seen(conversation, ["title", "nope"]);
    const stamp = first.items.find((i) => i.id === "title")?.shown_at;
    expect(stamp).toBe(clock.toISOString());
    clock = new Date(clock.getTime() + 5_000);
    const second = await seen(conversation, ["title"]);
    expect(second.seq).toBe(first.seq);
    expect(second.items.find((i) => i.id === "title")?.shown_at).toBe(stamp);
  });

  test("approving the title writes conversation.title and leaves participant_name", async () => {
    const { conversation } = await written();
    const v = await ok(decide(conversation, "title", "approved", 1));
    const title = v.items.find((i) => i.id === "title");
    expect(title?.status).toBe("approved");
    expect(title?.shown_at).not.toBeNull();
    const [conv] =
      await sql`select title, participant_name from conversation where id = ${conversation}`;
    expect(conv).toEqual({ title: "Benches along the Lindenpad", participant_name: "Table 4" });
    const s = await stored(conversation);
    expect(s.content).toBe("# Benches along the Lindenpad");
    expect(s.approved_at).not.toBeNull();

    // Dropped later: the conversation keeps its title; no approved item, no approved_at.
    await ok(decide(conversation, "title", "dropped", 1));
    const [after] = await sql`select title from conversation where id = ${conversation}`;
    expect(after?.title).toBe("Benches along the Lindenpad");
    expect((await stored(conversation)).approved_at).toBeNull();
  });

  test("a decision on an older rev is 409 and changes nothing", async () => {
    const { conversation } = await written();
    await ok(edit(conversation, "p1", { rev: 1, phrase: "Benches need shade trees" }));
    const before = await stored(conversation);
    const res = await decide(conversation, "p1", "approved", 1);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("verify.receipt_item_changed");
    expect((await stored(conversation)).receipt).toEqual(before.receipt);
  });

  test("an edit on an anonymised project stores only the redacted text", async () => {
    const { conversation } = await written({ anonymize: true });
    script.spans = [{ text: "Jan de Vries", kind: "name" }];
    const v = await ok(
      edit(conversation, "summary:agreements", {
        rev: 1,
        text: "Jan de Vries wants six benches. Mail jan@example.nl.",
        approve: true,
      }),
    );
    const summary = await itemOf(conversation, "summary:agreements");
    const all = JSON.stringify(await stored(conversation));
    expect(all).not.toContain("Jan de Vries");
    expect(all).not.toContain("jan@example.nl");
    expect(summary?.history.at(-1)?.source).toBe("manual_edit");
    expect(JSON.stringify(summary?.history.at(-1)?.snapshot)).toContain("<redacted_name>");
    expect(summary?.status).toBe("approved");
    expect(v.items.find((i) => i.id === "summary:agreements")?.last_source).toBe("manual_edit");
    expect((await stored(conversation)).content).toContain("<redacted_name> wants six benches");
  });

  test("an edit of an approved title updates conversation.title, cut to 60 code points", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    const long = "Benches shade bins and a lot more words that run past the sixty character limit";
    const v = await ok(edit(conversation, "title", { rev: 1, text: long }));
    const title = v.items.find((i) => i.id === "title");
    const text = title && "text" in title ? title.text : "";
    expect([...text].length).toBeLessThanOrEqual(60);
    expect(long.startsWith(text)).toBe(true);
    expect(title?.status).toBe("approved");
    const [conv] = await sql`select title from conversation where id = ${conversation}`;
    expect(conv?.title).toBe(text);
  });

  test("an identical edit adds no version", async () => {
    const { conversation } = await written();
    await ok(edit(conversation, "p1", { rev: 1, phrase: "Benches need shade" }));
    expect((await itemOf(conversation, "p1"))?.rev).toBe(1);
  });

  // ── voice rewrite ──────────────────────────────────────────────────

  test("revise from a transcript stores a voice_revise version with its feedback window", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "p1", "approved", 1));
    await addChunk(conversation, { text: "Before the card: unrelated.", at: 130 });
    await addChunk(conversation, { text: "No, the benches go by the library.", at: 160 });
    script.revise = { phrase: "Benches by the library", kind: "need" };
    const v = await ok(
      revise(conversation, "p1", { card_shown_at: at(140), until: at(160), rev: 1 }),
    );
    const p1 = v.items.find((i) => i.id === "p1");
    expect(p1 && "phrase" in p1 ? p1.phrase : null).toBe("Benches by the library");
    expect(p1?.status).toBe("pending");
    expect(p1?.revising_at).toBeNull();
    expect(p1?.last_source).toBe("voice_revise");
    expect(p1?.previous).toEqual({ phrase: "Benches need shade", kind: "need", quote: null });
    const stored1 = await itemOf(conversation, "p1");
    expect(stored1?.history.at(-1)?.feedback_window).toEqual({ from: at(140), until: at(160) });
    expect(modelsCalled()).toEqual(["fake/text_fast"]);
    const system = systemOf(calls[0] as LanguageModelV4CallOptions);
    const feedback = system.slice(system.indexOf("Feedback, each line"));
    expect(feedback).toContain(`[${at(160)}] No, the benches go by the library.`);
    expect(feedback).not.toContain("Before the card: unrelated.");
    expect(system).toContain(`The card appeared on screen at ${at(140)}`);
  });

  test("revise from audio sends the clip on multi_modal_fast", async () => {
    const { conversation } = await written();
    await addChunk(conversation, { audio: true, at: 160 });
    const v = await ok(
      revise(conversation, "title", { card_shown_at: at(140), until: at(160), rev: 1 }),
    );
    expect(v.items.find((i) => i.id === "title")?.last_source).toBe("voice_revise");
    expect(modelsCalled()).toEqual(["fake/multi_modal_fast"]);
    expect(promptText(calls[0] as LanguageModelV4CallOptions)).toContain('"type":"file"');
    expect(systemOf(calls[0] as LanguageModelV4CallOptions)).toContain(
      `from ${at(0)} to ${at(160)}`,
    );
  });

  test("a who-took-part rewrite keeps the values the model left out", async () => {
    script.rows = [
      { key: "age", value: "over 60" },
      { key: "place", value: "Lindenwijk" },
    ];
    const { conversation } = await written({
      template: {
        v: 1,
        title: { on: false, prompt: null },
        summary: { on: false },
        demographics: {
          on: true,
          fields: [
            { key: "age", label: "Age" },
            { key: "place", label: "Place" },
          ],
        },
        popcorns: { on: false, prompt: null, kinds: ["need"] },
      },
    });
    await addChunk(conversation, { text: "Most of us are over 70, not 60.", at: 160 });
    script.revise = { values: [{ key: "age", value: "over 70" }] };
    const v = await ok(
      revise(conversation, "demographics", { card_shown_at: at(140), until: at(160), rev: 1 }),
    );
    const demo = v.items.find((i) => i.id === "demographics");
    expect(demo && "rows" in demo ? demo.rows : null).toEqual([
      { key: "age", label: "Age", value: "over 70" },
      { key: "place", label: "Place", value: "Lindenwijk" },
    ]);
  });

  test("revise clears revising_at on every way out", async () => {
    const { conversation } = await written();
    // No feedback in the window: 400.
    const none = await revise(conversation, "title", {
      card_shown_at: at(140),
      until: at(150),
      rev: 1,
    });
    expect(none.status).toBe(400);
    expect(((await none.json()) as { code: string }).code).toBe("verify.no_new_feedback");
    expect((await itemOf(conversation, "title"))?.revising_at).toBeNull();
    expect((await itemOf(conversation, "title"))?.shown_at).not.toBeNull();

    // The model fails: 500.
    await addChunk(conversation, { text: "Call it Shade first.", at: 145 });
    failing = true;
    const fail = await revise(conversation, "title", {
      card_shown_at: at(140),
      until: at(150),
      rev: 1,
    });
    expect(fail.status).toBe(500);
    expect((await itemOf(conversation, "title"))?.revising_at).toBeNull();
    failing = false;

    // The item changed meanwhile: 409.
    const release = hold("text_fast");
    const pending = revise(conversation, "title", {
      card_shown_at: at(140),
      until: at(150),
      rev: 1,
    });
    await release.arrived;
    expect((await itemOf(conversation, "title"))?.revising_at).not.toBeNull();
    await ok(edit(conversation, "title", { rev: 1, text: "Typed title" }));
    release();
    expect((await pending).status).toBe(409);
    const title = await itemOf(conversation, "title");
    expect(title?.revising_at).toBeNull();
    expect(title && "text" in title ? title.text : null).toBe("Typed title");
  });

  test("a rewrite in progress answers a second Revise with the view, until it goes stale", async () => {
    const { conversation } = await written();
    await addChunk(conversation, { text: "Call it Shade first.", at: 145 });
    const release = hold("text_fast");
    const first = revise(conversation, "title", { card_shown_at: at(140), until: at(150), rev: 1 });
    await release.arrived;
    const second = await ok(
      revise(conversation, "title", { card_shown_at: at(140), until: at(150), rev: 1 }),
    );
    expect(second.items.find((i) => i.id === "title")?.revising_at).not.toBeNull();
    release();
    await ok(first);

    // A revising_at left behind (a crash) is cleared on read, once, with a higher seq.
    const r = (await stored(conversation)).receipt;
    const items = r.items.map((i) =>
      i.id === "title" ? { ...i, revising_at: clock.toISOString() } : i,
    );
    await sql`update conversation_artifact set receipt = ${sql.json({ ...r, items } as never)}
      where conversation_id = ${conversation} and key = 'receipt'`;
    const during = await get(conversation);
    expect(during.items.find((i) => i.id === "title")?.revising_at).not.toBeNull();
    clock = new Date(clock.getTime() + 91_000);
    const settled = await get(conversation);
    expect(settled.seq).toBe(during.seq + 1);
    expect(settled.items.find((i) => i.id === "title")?.revising_at).toBeNull();
    expect((await get(conversation)).seq).toBe(settled.seq);
  });

  // ── the upgrade ────────────────────────────────────────────────────

  test("upgrade runs once for two concurrent calls, on multi_modal_pro", async () => {
    const { conversation } = await written();
    expect((await get(conversation)).upgrade).toEqual({ state: null, due: true });
    script.pro = [
      {
        phrase: "Benches need shade trees",
        kind: "need",
        quote: null,
        importance: 5,
        replaces: "p1",
      },
    ];
    const release = hold("multi_modal_pro");
    const a = upgrade(conversation);
    await release.arrived;
    const b = await ok(upgrade(conversation));
    expect(b.upgrade).toEqual({ state: "running", due: false });
    release();
    const done = await ok(a);
    expect(done.upgrade).toEqual({ state: "done", due: false });
    expect(modelsCalled()).toEqual(["fake/multi_modal_pro"]);
    expect(JSON.stringify(calls[0]?.providerOptions)).toContain('"thinkingBudget":2048');
    const p1 = await itemOf(conversation, "p1");
    expect(p1 && "phrase" in p1 ? p1.phrase : null).toBe("Benches need shade trees");
    expect(p1?.history.map((h) => h.source)).toEqual(["ai_fast", "ai_pro"]);
  });

  test("two upgrades that both find it due before either claims run one pass and spend one limit hit", async () => {
    const { conversation } = await written();
    // Both calls wait at the claim's transaction, after their unlocked read found the upgrade due.
    let arrivals = 0;
    let bothArrived = () => {};
    let open = () => {};
    const arrived = new Promise<void>((r) => (bothArrived = r));
    const opened = new Promise<void>((r) => (open = r));
    const gatedDb = new Proxy(database.db, {
      get(target, prop, receiver) {
        if (prop !== "transaction") return Reflect.get(target, prop, receiver);
        return async (...args: Parameters<typeof target.transaction>) => {
          arrivals += 1;
          if (arrivals === 2) bothArrived();
          await opened;
          return target.transaction(...args);
        };
      },
    });
    let upgradeHits = 0;
    const limiter = new RateLimiter(new MemoryRateCounter());
    const countingLimiter = Object.assign(Object.create(limiter) as RateLimiter, {
      check: async (limit: Parameters<RateLimiter["check"]>[0], id: string) => {
        if (limit.name === "verify.receipt_upgrade") upgradeHits += 1;
        return limiter.check(limit, id);
      },
    });
    const racing = appWith(tokens, countingLimiter, gatedDb);
    const a = call("POST", `${base(conversation)}/popcorns/upgrade`, undefined, {}, racing);
    const b = call("POST", `${base(conversation)}/popcorns/upgrade`, undefined, {}, racing);
    await arrived;
    open();
    const [ra, rb] = await Promise.all([ok(a), ok(b)]);
    expect([ra.upgrade.state, rb.upgrade.state].sort()).toEqual(["done", "running"]);
    expect(modelsCalled()).toEqual(["fake/multi_modal_pro"]);
    expect((await stored(conversation)).receipt.upgrade?.attempts).toBe(1);
    expect(upgradeHits).toBe(1);
  });

  test("upgrade never changes a stamped, decided, revised or edited popcorn", async () => {
    script.fast = ["one", "two", "three", "four", "five"].map((w, i) => ({
      phrase: `Moment ${w}`,
      kind: "need",
      quote: null,
      importance: 5 - i,
      replaces: null,
    }));
    const { conversation } = await written();
    await seen(conversation, ["p1"]);
    await ok(decide(conversation, "p2", "dropped", 1));
    await addChunk(conversation, { text: "Make it moment three b.", at: 125 });
    script.revise = { phrase: "Moment three b", kind: "idea" };
    await ok(revise(conversation, "p3", { card_shown_at: at(121), until: at(125), rev: 1 }));
    await ok(edit(conversation, "p4", { rev: 1, phrase: "Moment four typed" }));
    const before = (await stored(conversation)).receipt;
    script.pro = ["p1", "p2", "p3", "p4", "p5"].map((id) => ({
      phrase: `Better ${id}`,
      kind: "idea",
      quote: null,
      importance: 3,
      replaces: id,
    }));
    await ok(upgrade(conversation));
    const after = (await stored(conversation)).receipt;
    for (const id of ["p1", "p2", "p3", "p4"])
      expect(after.items.find((i) => i.id === id)).toEqual(
        before.items.find((i) => i.id === id) as never,
      );
    const p5 = after.items.find((i) => i.id === "p5");
    expect(p5 && "phrase" in p5 ? p5.phrase : null).toBe("Better p5");
  });

  test("a revise in progress locks the item against an upgrade landing meanwhile", async () => {
    const { conversation } = await written();
    await addChunk(conversation, { text: "Shade from trees, not roofs.", at: 125 });
    script.revise = { phrase: "Shade from trees", kind: "need" };
    script.pro = [
      { phrase: "Pro rewrite of p1", kind: "idea", quote: null, importance: 5, replaces: "p1" },
    ];
    const release = hold("text_fast");
    const rewriting = revise(conversation, "p1", {
      card_shown_at: at(121),
      until: at(125),
      rev: 1,
    });
    await release.arrived;
    await ok(upgrade(conversation));
    expect((await itemOf(conversation, "p1"))?.history.map((h) => h.source)).toEqual(["ai_fast"]);
    release();
    await ok(rewriting);
    const p1 = await itemOf(conversation, "p1");
    expect(p1?.history.map((h) => h.source)).toEqual(["ai_fast", "voice_revise"]);
    expect(p1 && "phrase" in p1 ? p1.phrase : null).toBe("Shade from trees");
  });

  test("upgrade reads no chunk newer than the fast pass", async () => {
    const { conversation } = await written();
    await addChunk(conversation, { text: "LATER WORDS read aloud from a card.", at: 300 });
    await ok(upgrade(conversation));
    expect(modelsCalled()).toEqual(["fake/multi_modal_pro"]);
    const prompt = promptText(calls[0] as LanguageModelV4CallOptions);
    expect(prompt).toContain("Lindenpad");
    expect(prompt).not.toContain("LATER WORDS");
  });

  test("upgrade drops its result when the conversation finished meanwhile", async () => {
    const { conversation } = await written();
    script.pro = [
      { phrase: "A brand new moment", kind: "idea", quote: null, importance: 5, replaces: null },
    ];
    const before = (await stored(conversation)).receipt.items;
    const release = hold("multi_modal_pro");
    const pending = upgrade(conversation);
    await release.arrived;
    await sql`update conversation set is_finished = true where id = ${conversation}`;
    release();
    const v = await ok(pending);
    expect(v.upgrade).toEqual({ state: "skipped", due: false });
    const s = (await stored(conversation)).receipt;
    expect(s.items).toEqual(before);
    expect(s.upgrade?.reason).toBe("finished");
  });

  test("upgrade on a finished conversation is skipped with 200", async () => {
    const { conversation } = await written();
    await sql`update conversation set is_finished = true where id = ${conversation}`;
    const v = await ok(upgrade(conversation));
    expect(v.upgrade).toEqual({ state: "skipped", due: false });
    expect(fakeCalls()).toHaveLength(0);
    expect((await stored(conversation)).receipt.upgrade?.reason).toBe("finished");
  });

  test("upgrade with the AI budget used up is skipped with 200", async () => {
    const { conversation } = await written({ budgetSpent: 0 });
    await sql`update free_usage set amount = 5000000000`;
    invalidateFreeLimits();
    const v = await ok(upgrade(conversation));
    expect(v.upgrade).toEqual({ state: "skipped", due: false });
    expect(fakeCalls()).toHaveLength(0);
    expect((await stored(conversation)).receipt.upgrade?.reason).toBe("ai_unavailable");
  });

  test("upgrade over its rate limit is skipped with 200 and calls no model", async () => {
    const { conversation } = await written();
    const refusing = Object.assign(Object.create(new RateLimiter(new MemoryRateCounter())), {
      check: async () => {
        throw new RateLimitedError("rate_limit.exceeded");
      },
    }) as RateLimiter;
    const on = appWith(tokens, refusing);
    const v = await ok(call("POST", `${base(conversation)}/popcorns/upgrade`, undefined, {}, on));
    expect(v.upgrade).toEqual({ state: "skipped", due: false });
    expect(fakeCalls()).toHaveLength(0);
    expect((await stored(conversation)).receipt.upgrade?.reason).toBe("rate_limited");
  });

  test("a failed upgrade can be tried once more", async () => {
    const { conversation } = await written();
    failing = true;
    expect((await ok(upgrade(conversation))).upgrade).toEqual({ state: "failed", due: true });
    expect((await ok(upgrade(conversation))).upgrade).toEqual({ state: "failed", due: false });
    expect((await stored(conversation)).receipt.upgrade?.attempts).toBe(2);
  });

  test("Finish stays unlocked after the upgrade adds pending items", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    await ok(decide(conversation, "summary:agreements", "approved", 1));
    expect((await get(conversation)).finish_unlocked).toBe(false);
    const v = await ok(decide(conversation, "p1", "approved", 1));
    expect(v.finish_unlocked).toBe(true);
    await ok(decide(conversation, "p1", "pending", 1));
    script.pro = [
      { phrase: "A brand new moment", kind: "idea", quote: null, importance: 5, replaces: null },
    ];
    const after = await ok(upgrade(conversation));
    expect(after.items.some((i) => "phrase" in i && i.phrase === "A brand new moment")).toBe(true);
    expect(after.finish_unlocked).toBe(true);
  });

  test("seq rises on every write", async () => {
    const { conversation } = await seed();
    const seqs = [(await start(conversation)).seq];
    seqs.push((await ok(generate(conversation, "title"))).seq);
    seqs.push((await seen(conversation, ["title"])).seq);
    seqs.push((await ok(decide(conversation, "title", "approved", 1))).seq);
    seqs.push((await ok(edit(conversation, "title", { rev: 1, text: "New title" }))).seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
  });

  // ── access ─────────────────────────────────────────────────────────

  test("a token for another conversation is refused; no token passes while not required", async () => {
    const one = await seed();
    const other = await seed();
    await start(one.conversation);
    const wrong = tokens.issue({ conversationId: other.conversation, projectId: other.project });
    const res = await call("GET", base(one.conversation), undefined, {
      [PARTICIPANT_TOKEN_HEADER]: wrong,
    });
    expect(res.status).toBe(403);
    const right = tokens.issue({ conversationId: one.conversation, projectId: one.project });
    expect(
      (await call("GET", base(one.conversation), undefined, { [PARTICIPANT_TOKEN_HEADER]: right }))
        .status,
    ).toBe(200);
    expect((await call("GET", base(one.conversation))).status).toBe(200);
    const strict = await call("GET", base(one.conversation), undefined, {}, strictApp);
    expect(strict.status).toBe(401);
  });

  test("a project without Verify refuses every receipt route", async () => {
    const { conversation, project } = await seed();
    await sql`update project set is_verify_enabled = false where id = ${project}`;
    const res = await call("POST", `${base(conversation)}/start`);
    expect(res.status).toBe(403);
  });

  test("every model call is billed to the path's conversation", async () => {
    const { conversation } = await seed();
    await start(conversation);
    await ok(generate(conversation, "title"));
    expect(lastPayer()).toEqual({ ref: "conversation", id: conversation });
  });
});
