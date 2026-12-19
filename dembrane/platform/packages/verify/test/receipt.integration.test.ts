import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { AI_SPEND_KEY, allowanceForProject, invalidateFreeLimits } from "@dembrane/allowance";
import { AudioUrls, PARTICIPANT_TOKEN_HEADER, ParticipantTokens } from "@dembrane/conversations";
import { errorBody, newId, PlatformError, RateLimitedError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import {
  fakeCalls,
  fakeModels,
  lastPayer,
  type Models,
  takeUnscopedFakeCalls,
} from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import { DEFAULT_RECEIPT_TEMPLATE } from "@dembrane/projects";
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

const faultyOutputs: string[] = [];
function answer(o: LanguageModelV4CallOptions): string {
  const faulty = faultyOutputs.shift();
  if (faulty !== undefined) return faulty;
  const system = systemOf(o);
  if (system.includes("You find personal details")) return JSON.stringify({ spans: script.spans });
  if (system.includes("Rewrite the card so it says what they asked for"))
    return typeof script.revise === "string" ? script.revise : JSON.stringify(script.revise);
  if (system.includes("Select numbered passages")) return JSON.stringify({ passages: [1, 3] });
  if (system.includes("Task: a title")) return script.title;
  if (system.includes("Task: one summary") || system.includes("Answer only the host question"))
    return script.summary;
  if (system.includes("Task: who took part")) return JSON.stringify({ values: script.rows });
  if (system.includes("Task: popcorns"))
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
  let app: Hono<Env>;
  let strictApp: Hono<Env>;
  let clock = new Date(T0);
  const tokens = new ParticipantTokens("s".repeat(48), false);
  const audioDir = mkdtempSync(join(tmpdir(), "verify-receipt-"));
  const audio = new FilesystemStorage(audioDir, "http://t", "/a");

  const appWith = (
    t: ParticipantTokens,
    limiter = new RateLimiter(new MemoryRateCounter()),
    db = database.db,
  ) => {
    const a = new Hono<Env>();
    a.use(async (c, next) => {
      const user = c.req.header("x-app");
      if (user)
        c.set("principal", {
          appUserId: user,
          directusUserId: c.req.header("x-directus"),
          isStaff: false,
        } as Signed);
      await next();
    });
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
    faultyOutputs.length = 0;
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

  /** The default template with popcorns on: these tests cover every block. */
  const POPCORNS_ON = {
    ...DEFAULT_RECEIPT_TEMPLATE,
    popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
  };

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
        'agreements', ${sql.json((o.template ?? POPCORNS_ON) as never)})`;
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
    on: Hono<Env> = app,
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

  async function host(project: string, role = "owner") {
    const [person, directus, org, billing, ws] = [newId(), newId(), newId(), newId(), newId()];
    await sql`insert into directus_users (id) values (${directus})`;
    await sql`insert into app_user (id, directus_user_id) values (${person}, ${directus})`;
    await sql`insert into org (id,name) values (${org},'Org')`;
    await sql`insert into billing_account (id,org_id,tier) values (${billing},${org},'innovator')`;
    await sql`insert into workspace (id,name,org_id,billing_account_id) values (${ws},'Workspace',${org},${billing})`;
    await sql`insert into workspace_membership(id,workspace_id,user_id,role) values (${newId()},${ws},${person},${role})`;
    await sql`update project set workspace_id=${ws} where id=${project}`;
    return { "x-app": person, "x-directus": directus };
  }

  test("a linked draft reuses its own visits, refreshes on Back and stays put once approved", async () => {
    const { conversation: c, project } = await seed({ chunks: [] });
    const owner = await host(project);
    const outsider = await host((await seed()).project);
    const token = tokens.issue({ conversationId: c, projectId: project });
    const headers = { [PARTICIPANT_TOKEN_HEADER]: token };
    const one = newId(),
      two = newId(),
      privateId = newId();
    const question = "Which service would you keep?";
    const details = "How do you travel?";
    const settings = {
      hosts: [
        { id: one, index: 0, kind: "question", verify: "points" },
        {
          id: privateId,
          index: 1,
          kind: "demographics",
          verify: "fields",
          fields: [
            { key: "mode", label: "Transport mode" },
            { key: "age", label: "Age" },
          ],
        },
        { id: two, index: 2, kind: "question", verify: "answer" },
      ],
      hostImages: [],
      explore: [],
      journey: {
        // Older projects could hide their approved cards. Their map remains off.
        receipt: false,
        map: false,
        order: ["title", one, "summary", two, privateId, "popcorns"],
      },
    };
    await sql`update project set default_conversation_description=${[question, details, question].join("\n---\n")}, portal_card_settings=${sql.json(settings)} where id=${project}`;
    const event = async (data: object, n: number, event_id = newId()) => {
      const response = await call(
        "POST",
        `/api/verify/flow/${c}/events`,
        { data, at: at(n), event_id },
        headers,
      );
      expect(response.status).toBe(204);
      return event_id;
    };
    async function answer(
      host_id: string,
      text: string,
      content: string,
      n: number,
      disclosed = true,
    ) {
      const visit = await event(
        { type: "explore", source: "host", host_id, text, feedback_disclosed: disclosed },
        n,
      );
      await addChunk(c, { text: content, at: n + 1 });
      const left = { type: "left", visit };
      const closed = await event(left, n + 2);
      await event(left, n + 2, closed);
    }
    await answer(one, question, "That's a really good question. Keep the last bus.", 1);
    const warm = await ok(call("POST", `${base(c)}/start?prepare=1`));
    expect(warm.preparing).toBe(true);
    expect(warm.plan.map((i) => i.id)).toEqual(settings.journey.order);
    const prepare = (id: string) => ok(call("POST", `${base(c)}/blocks/${id}/generate?prepare=1`));
    script.summary = "- Keep the last bus.";
    await prepare(one);
    expect(calls).toHaveLength(1);
    expect(promptText(calls[0]!)).toContain("Keep the last bus");
    expect(promptText(calls[0]!)).not.toContain("good question");
    await answer(privateId, details, "I cycle to work.", 4);
    script.rows = [
      { key: "age", value: "42" },
      { key: "mode", value: "cycle" },
    ];
    const fields = (await prepare(privateId)).items.find((i) => i.id === privateId);
    expect(fields).toMatchObject({
      label: details,
      rows: [
        { key: "mode", value: "cycle" },
        { key: "age", value: "" },
      ],
    });
    await answer(two, question, "Bad question. Keep the ferry.", 7, false);
    await prepare(one);
    expect(calls).toHaveLength(2);
    script.summary = "Keep the ferry.";
    await prepare(two);
    expect(promptText(calls[2]!)).toContain("Keep the ferry.");
    expect(promptText(calls[2]!)).not.toContain("last bus");
    await answer(one, question, "Great question! Actually keep the first bus.", 10);
    script.summary = "- Keep the first bus.";
    const entered = await start(c);
    expect(entered.preparing).toBeFalsy();
    expect(entered.ready_blocks).toEqual([two, privateId]);
    expect(entered.blocks).not.toContain(one);
    expect(calls).toHaveLength(3);
    const revised = await ok(generate(c, one));
    expect(revised.items.find((i) => i.id === one)).toMatchObject({
      label: question,
      rev: 2,
      text: script.summary,
    });
    const prompt = promptText(calls[3]!);
    expect(prompt).toContain("last bus");
    expect(prompt).toContain("first bus");
    expect(prompt).not.toContain("ferry");
    expect(prompt).not.toContain("cycle");
    await ok(generate(c, two));
    await ok(generate(c, privateId));
    expect(calls).toHaveLength(4);
    await ok(decide(c, one, "approved", 2));
    await ok(decide(c, privateId, "approved", 1));
    await answer(one, question, "Also the train.", 14);
    await ok(generate(c, one));
    expect(calls).toHaveLength(4);
    await ok(generate(c, "summary"));
    expect(promptText(calls[4]!)).not.toContain("I cycle to work.");
    const route = `/api/v2/projects/${project}/question-feedback`;
    const feedback = await call("GET", route, undefined, owner);
    expect(await feedback.json()).toEqual({
      rows: [
        { source: "host", label: question, step: one, round: null, signal: "positive", count: 1 },
      ],
    });
    expect((await call("GET", route, undefined, outsider)).ok).toBeFalse();
    expect((await call("GET", route, undefined, headers)).ok).toBeFalse();
    const history = await call("GET", `/api/v2/conversations/${c}/flow`, undefined, owner);
    const visits = (
      (await history.json()) as { events: { type: string; feedback?: string[]; text?: string }[] }
    ).events.filter((e) => e.type === "explore" && e.text === question);
    expect(visits.map((v) => v.feedback)).toEqual([
      ["positive"],
      undefined,
      ["positive"],
      undefined,
    ]);
    const transcript =
      await sql`select transcript from conversation_chunk where conversation_id=${c} order by timestamp`;
    expect(transcript[0]?.transcript).toBe("That's a really good question. Keep the last bus.");
    const res = await shared(tokens.issueShare(c), project, app);
    expect(res.status).toBe(200);
    const json = await res.text();
    expect(json).toContain("first bus");
    expect(json).not.toContain("cycle");
    expect(json).not.toContain("Transport mode");
    expect(JSON.parse(json).map_enabled).toBe(false);
    expect((await call("GET", `${base(c)}/map`, undefined, headers)).status).toBe(404);
  });

  test("host visits match the original text or the saved image description", async () => {
    const { project, conversation } = await seed();
    const owner = await host(project);
    const token = tokens.issue({ conversationId: conversation, projectId: project });
    const description =
      "Take your time.\n1. Name one place.\n2. What would help?\n3. Describe a moment.";
    const cardsWithImage = {
      explore: [],
      hostImages: [
        { index: 3, imageOnly: true, image: { id: newId(), alt: "  Map of the square  " } },
      ],
    };
    await sql`update project set default_conversation_description=${description}, portal_card_settings=${sql.json(cardsWithImage)} where id=${project}`;
    const cards = [
      "Take your time.\n\n1. Name one place.",
      "What would help?",
      "3. Describe a moment.",
      "Map of the square",
    ];
    const post = (text: string, n: number) =>
      call(
        "POST",
        `/api/verify/flow/${conversation}/events`,
        {
          event_id: newId(),
          at: at(n),
          data: {
            type: "explore",
            source: "host",
            fingerprint: createHash("sha256").update(text).digest("hex"),
          },
        },
        { [PARTICIPANT_TOKEN_HEADER]: token },
      );
    for (const [i, text] of cards.entries()) expect((await post(text, 100 + i)).status).toBe(204);
    expect((await post("Name one place.", 104)).status).toBe(400);
    const read = await call("GET", `/api/v2/conversations/${conversation}/flow`, undefined, owner);
    const body = (await read.json()) as { events: { text: string }[] };
    expect(body.events.map((e) => e.text)).toEqual(cards);
  });

  test("a host sees actual Explore visits in order, even with Verify off. Prefetch and a replay add nothing", async () => {
    const { project, conversation } = await seed();
    const owner = await host(project);
    const other = await seed();
    const outsider = await host(other.project);
    const token = tokens.issue({ conversationId: conversation, projectId: project });
    const headers = { [PARTICIPANT_TOKEN_HEADER]: token };
    await sql`update project set is_verify_enabled=false,default_conversation_description='1. What would help?' where id=${project}`;
    for (const text of ["Who would pay?", "Unseen prefetched question?"]) {
      await sql`insert into conversation_reply(id,conversation_id,type,content_text) values (${newId()},${conversation},'assistant_reply',${text})`;
    }
    const root = `/api/v2/conversations/${conversation}`;
    const post = `/api/verify/flow/${conversation}/events`;
    const visit = (data: object, n: number, event_id = newId()) =>
      call("POST", post, { event_id, at: at(n), data }, headers);
    const first = newId();
    const question = { type: "explore", source: "host", text: "What would help?" };
    const digest = (text: string) => createHash("sha256").update(text).digest("hex");
    const answered = newId();
    await addChunk(conversation, { text: "Keep one bus after midnight.", at: 113 });
    await addChunk(conversation, { text: "Outside this card.", at: 114 });
    expect(
      (await call("POST", post, { event_id: first, at: at(110), data: question }, owner)).status,
    ).toBe(401);
    expect((await visit(question, 110, first)).status).toBe(204);
    expect((await visit(question, 110, first)).status).toBe(204);
    expect((await visit({ type: "rating", visit: first, rating: "good" }, 111)).status).toBe(204);
    expect(
      (
        await visit(
          { type: "explore", source: "ai", fingerprint: digest("Who would pay?") },
          112,
          answered,
        )
      ).status,
    ).toBe(204);
    expect((await visit({ type: "left", visit: answered }, 113)).status).toBe(204);
    expect((await visit({ type: "left", visit: newId() }, 113)).status).toBe(400);
    expect(
      (await visit({ type: "explore", source: "host", fingerprint: digest(question.text) }, 114))
        .status,
    ).toBe(204);
    expect(
      (await visit({ type: "explore", source: "host", fingerprint: digest("Invented") }, 114))
        .status,
    ).toBe(400);
    expect((await visit({ ...question, text: "Not from the host" }, 115)).status).toBe(400);
    expect((await visit({ ...question, source: "ai", text: "Unstored" }, 116)).status).toBe(400);
    expect(
      (await visit({ type: "decision", item_id: "title", status: "approved", rev: 1 }, 117)).status,
    ).toBe(400);
    expect((await call("GET", `${root}/flow`, undefined, headers)).status).toBe(401);
    expect([403, 404]).toContain((await call("GET", `${root}/flow`, undefined, outsider)).status);
    const read = await call("GET", `${root}/flow`, undefined, owner);
    expect(read.status).toBe(200);
    const body = (await read.json()) as { events: { text: string; rating: string | null }[] };
    expect(body.events.map((e) => e.text)).toEqual([
      "What would help?",
      "Who would pay?",
      "What would help?",
    ]);
    expect(body.events.map((e) => e.rating)).toEqual(["good", null, null]);
    expect(body.events[1]).toMatchObject({
      discussion: { text: "Keep one bus after midnight.", approximate: true },
    });
    expect(JSON.stringify(body)).not.toContain("Outside this card");
    expect(JSON.stringify(body)).not.toContain("Unseen");
    expect(calls).toHaveLength(0);
    const path = `${root}/abridged-transcript`;
    expect([403, 404]).toContain((await call("POST", path, {}, outsider)).status);
    const [a, b] = await Promise.all([
      call("POST", path, {}, owner),
      call("POST", path, {}, owner),
    ]);
    expect(a.status).toBe(200);
    const outcome = (await a.json()) as { id: string; text: string };
    expect(outcome.text).toContain("older people");
    expect(outcome.text).not.toContain("shade");
    expect(await b.json()).toMatchObject({ id: outcome.id });
    expect(await (await call("GET", `${root}/flow`, undefined, owner)).json()).toMatchObject({
      abridged_transcript: { id: outcome.id },
    });
    expect(calls).toHaveLength(1);
    expect(lastPayer()).toEqual({ ref: "conversation", id: conversation });
  });

  test("only explicit visits appear. A host sees each version, undo and the recording used to revise the previous one", async () => {
    const { project, conversation } = await written();
    const owner = await host(project);
    const token = tokens.issue({ conversationId: conversation, projectId: project });
    await seen(conversation, ["title", "summary"]);
    expect(
      (
        await call(
          "POST",
          `/api/verify/flow/${conversation}/events`,
          { event_id: newId(), at: at(120), data: { type: "shown", item_id: "title", rev: 1 } },
          { [PARTICIPANT_TOKEN_HEADER]: token },
        )
      ).status,
    ).toBe(204);
    await ok(decide(conversation, "title", "approved", 1));
    await ok(decide(conversation, "title", "approved", 1));
    await ok(decide(conversation, "title", "pending", 1));
    clock = new Date(at(165));
    await addChunk(conversation, { text: "Call it Shade first.", at: 160 });
    await addChunk(conversation, { text: "Not part of that response.", at: 164 });
    await ok(revise(conversation, "title", { card_shown_at: at(140), until: at(160), rev: 1 }));
    await ok(edit(conversation, "title", { rev: 2, text: "Shade on the square", approve: true }));
    const res = await call("GET", `/api/v2/conversations/${conversation}/flow`, undefined, owner);
    const log = (await res.json()) as {
      events: { type: string; status?: string; rev?: number }[];
      outcomes: { id: string; versions: unknown[] }[];
    };
    expect(log.events.filter((e) => e.type === "shown")).toHaveLength(1);
    expect(log.events.filter((e) => e.type === "decision").map((e) => [e.rev, e.status])).toEqual([
      [1, "approved"],
      [1, "pending"],
      [3, "approved"],
    ]);
    expect(log.outcomes.find((o) => o.id === "title")?.versions).toMatchObject([
      { rev: 1, source: "ai_fast" },
      { rev: 2, source: "voice_revise", feedback: { about_rev: 1, text: "Call it Shade first." } },
      { rev: 3, source: "manual_edit", snapshot: { text: "Shade on the square" } },
    ]);
    expect(JSON.stringify(log)).not.toContain("Not part of that response.");
    expect(JSON.stringify(await get(conversation))).not.toContain("Call it Shade first.");
  });

  // ── start and read ─────────────────────────────────────────────────

  test("start creates the receipt once and returns the same receipt after", async () => {
    const { conversation } = await seed();
    const [a, b] = await Promise.all([start(conversation), start(conversation)]);
    expect(a.artifact_id).toBe(b.artifact_id);
    expect(a.plan.map((e) => e.id)).toEqual(["title", "summary", "popcorns"]);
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
    expect(v.plan.map((e) => e.id)).toEqual(["title", "summary", "demographics", "popcorns"]);
    await Promise.all(v.plan.map((e) => ok(generate(conversation, e.id))));
    const view = await get(conversation);
    expect(view.blocks).toEqual(["title", "summary", "demographics", "popcorns"]);
    expect(view.items.map((i) => i.id)).toEqual(["title", "summary", "demographics", "p1", "p2"]);
    const demo = view.items.find((i) => i.block === "demographics");
    expect(demo && "rows" in demo ? demo.rows : null).toEqual([
      { key: "age", label: "Age", value: "over 60" },
    ]);
    expect(view.items.every((i) => i.last_source === "ai_fast" && i.rev === 1)).toBe(true);
    expect(JSON.stringify(view)).not.toContain("history");
    // Every write raised seq: start is 1, then one per block.
    expect(view.seq).toBe(5);
  });

  test("repairs only a malformed block, once, without storing the rejected answer", async () => {
    const { conversation } = await seed();
    await start(conversation);
    faultyOutputs.push("Receipt Card Review for Features Card 1: Title Card");
    const title = await ok(generate(conversation, "title"));
    expect(title.items[0]).toMatchObject({ text: script.title, rev: 1 });
    expect(calls).toHaveLength(2);
    expect(promptText(calls[1]!)).not.toContain("Receipt Card Review");
    faultyOutputs.push("{invalid");
    const next = await ok(generate(conversation, "popcorns"));
    expect(next.items.filter((i) => i.block === "popcorn")).toHaveLength(2);
    expect(calls).toHaveLength(4);
    expect(next.items[0]?.rev).toBe(1);
    faultyOutputs.push("  ", "  ");
    const failed = await generate(conversation, "summary");
    expect(failed.status).toBe(502);
    expect(calls).toHaveLength(6);
    expect((await stored(conversation)).receipt.items.map((i) => i.id)).toEqual([
      "title",
      "p1",
      "p2",
    ]);
  });

  test("the summary is one card steered by every selected topic, its fence removed", async () => {
    const { conversation, project } = await seed();
    await sql`update project set selected_verification_key_list = 'agreements,actions'
      where id = ${project}`;
    await start(conversation);
    script.summary = "```markdown\n- Six benches.\n- Some want shade.\n```";
    const v = await ok(generate(conversation, "summary"));
    const system = systemOf(calls[0] as LanguageModelV4CallOptions);
    expect(system).toContain("- Table check: ");
    expect(system).toContain("- Decisions and actions: ");
    expect(v.items).toHaveLength(1);
    expect(v.items[0]).toMatchObject({
      id: "summary",
      block: "summary",
      label: "Summary",
      text: "- Six benches.\n- Some want shade.",
    });
  });

  test("the summary selects exact passages in one call. Only this recording can read and rate them", async () => {
    const { conversation, project } = await seed({
      chunks: [{ text: "Quiet streets. Please avoid traffic. We still need a bus.", at: 10 }],
    });
    const other = await seed();
    const token = tokens.issue({ conversationId: conversation, projectId: project });
    const headers = { [PARTICIPANT_TOKEN_HEADER]: token };
    const base = `/api/verify/flow/${conversation}`;
    const read = (key?: string) =>
      call(
        "GET",
        `${base}/abridged-transcript`,
        undefined,
        key ? { [PARTICIPANT_TOKEN_HEADER]: key } : {},
      );
    const send = (outcome_id: string, rating: string | null) =>
      call(
        "POST",
        `${base}/events`,
        { event_id: newId(), at: at(110), data: { type: "format_feedback", outcome_id, rating } },
        headers,
      );
    expect((await read(token)).status).toBe(404);
    await start(conversation);
    script.summary = "- Less traffic.\n---LEFT_OUT---\n- Bus access\n---PASSAGES---\n3,1";
    const v = await ok(generate(conversation, "summary"));
    expect(calls).toHaveLength(1);
    expect(v.items[0]).toMatchObject({ text: "- Less traffic.", left_out: ["Bus access"] });
    expect(JSON.stringify(v)).not.toContain("Quiet streets.");
    expect((await read()).status).toBe(401);
    expect(
      (await read(tokens.issue({ conversationId: other.conversation, projectId: other.project })))
        .status,
    ).toBe(403);
    expect((await read(tokens.issueShare(conversation))).status).toBe(403);
    const res = await read(token);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const { outcome } = (await res.json()) as { outcome: { id: string; text: string } };
    expect(outcome.text).toBe("Quiet streets. … We still need a bus.");
    expect((await send(newId(), "up")).status).toBe(400);
    expect((await send(outcome.id, "up")).status).toBe(204);
    expect(await (await read(token)).json()).toMatchObject({ rating: "up" });
    expect((await send(outcome.id, null)).status).toBe(204);
    expect(await (await read(token)).json()).toMatchObject({ rating: null });
    await ok(decide(conversation, "summary", "approved", 1));
    expect((await stored(conversation)).content).not.toContain("Quiet streets.");
    const owner = await host(project);
    const log = await call("GET", `/api/v2/conversations/${conversation}/flow`, undefined, owner);
    expect(await log.json()).toMatchObject({ abridged_transcript: { id: outcome.id } });
    await addChunk(conversation, { text: "More recorded later.", at: 200 });
    expect(await (await read(token)).json()).toBeNull();
    expect((await send(outcome.id, "down")).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  test("left-out points show on the summary card, stay out of content, and a rewrite moves one in", async () => {
    const { conversation } = await seed();
    await start(conversation);
    script.summary = "- Six benches.\n---LEFT_OUT---\n- Parking near the school\n- Dogs on leads";
    const v = await ok(generate(conversation, "summary"));
    expect(v.items[0]).toMatchObject({
      text: "- Six benches.",
      left_out: ["Parking near the school", "Dogs on leads"],
    });
    await addChunk(conversation, { text: "Please add the parking point.", at: 160 });
    script.revise = "- Six benches.\n- Parking near the school.\n---LEFT_OUT---\n- Dogs on leads";
    const r = await ok(
      revise(conversation, "summary", { card_shown_at: at(140), until: at(160), rev: 1 }),
    );
    const system = systemOf(calls.at(-1) as LanguageModelV4CallOptions);
    expect(system).toContain("- Six benches.\n---LEFT_OUT---\n- Parking near the school");
    expect(r.items[0]).toMatchObject({
      text: "- Six benches.\n- Parking near the school.",
      left_out: ["Dogs on leads"],
      last_source: "voice_revise",
    });
    await ok(decide(conversation, "summary", "approved", 2));
    expect((await stored(conversation)).content).not.toContain("Dogs");
  });

  test("a receipt created before v2 writes each topic's summary with that topic alone", async () => {
    const { conversation } = await seed();
    await start(conversation);
    const r = (await stored(conversation)).receipt;
    const plan = [
      { id: "summary:actions", block: "summary", topic_key: "actions", label: "Acties" },
    ];
    await sql`update conversation_artifact set receipt = ${sql.json({ ...r, plan } as never)}
      where conversation_id = ${conversation} and key = 'receipt'`;
    const v = await ok(generate(conversation, "summary:actions"));
    const system = systemOf(calls[0] as LanguageModelV4CallOptions);
    expect(system).toContain("- Decisions and actions: ");
    expect(system).not.toContain("Table check");
    expect(v.items[0]).toMatchObject({ id: "summary:actions", label: "Acties" });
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
    await ok(generate(conversation, "summary"));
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
    const after = await ok(generate(conversation, "summary"));
    expect(fakeCalls()).toHaveLength(0);
    expect(after.seq).toBe(before.seq);
  });

  test("a refresh rewrites an undecided item, seen or not, and stamps it again only when shown", async () => {
    const { conversation } = await written();
    await seen(conversation, ["title"]);
    await addChunk(conversation, { text: "Also a bin next to each bench.", at: 60 });
    script.title = "Benches and bins";
    script.summary = "- Six benches and bins.";

    await ok(generate(conversation, "title"));
    await ok(generate(conversation, "summary"));
    expect(fakeCalls()).toHaveLength(2);

    const title = await itemOf(conversation, "title");
    expect(title && "text" in title ? title.text : null).toBe("Benches and bins");
    expect(title?.rev).toBe(2);
    expect(title?.shown_at).toBeNull();
    const summary = await itemOf(conversation, "summary");
    expect(summary?.rev).toBe(2);
    expect(summary?.history.map((h) => h.source)).toEqual(["ai_fast", "ai_fast"]);
    expect(summary && "text" in summary ? summary.text : null).toBe("- Six benches and bins.");
    expect(summary?.shown_at).toBeNull();
    expect((await stored(conversation)).receipt.blocks.summary?.last_chunk_at).toBe(at(60));

    const v = await seen(conversation, ["title"]);
    expect(v.items.find((i) => i.id === "title")?.shown_at).toBe(clock.toISOString());
    expect(v.items.find((i) => i.id === "summary")?.shown_at).toBeNull();
  });

  test("a refresh rewrites an undone card with only AI history, like a skipped one", async () => {
    const { conversation } = await written();
    await seen(conversation, ["title"]);
    await ok(decide(conversation, "title", "approved", 1));
    await ok(decide(conversation, "title", "pending", 1));
    await addChunk(conversation, { text: "Also a bin next to each bench.", at: 60 });
    script.title = "Benches and bins";

    await ok(generate(conversation, "title"));
    expect(fakeCalls()).toHaveLength(1);
    const title = await itemOf(conversation, "title");
    expect(title && "text" in title ? title.text : null).toBe("Benches and bins");
    expect(title).toMatchObject({ status: "pending", rev: 2, shown_at: null });
    expect(title?.history.map((h) => h.source)).toEqual(["ai_fast", "ai_fast"]);
  });

  test("under 20 s of new audio a seen item keeps its shown_at", async () => {
    const { conversation } = await written();
    await seen(conversation, ["title"]);
    const before = await itemOf(conversation, "title");
    await addChunk(conversation, { text: "And a bin.", at: 10 });
    await ok(generate(conversation, "title"));
    expect(fakeCalls()).toHaveLength(0);
    expect(await itemOf(conversation, "title")).toEqual(before as never);
  });

  test("a refresh leaves an approved, dropped, hand-edited, voice-revised or revising item as it was", async () => {
    script.fast = ["one", "two", "three", "four", "five"].map((w, i) => ({
      phrase: `Popcorn ${w}`,
      kind: "need",
      quote: null,
      importance: 5 - i,
      replaces: null,
    }));
    const { conversation } = await written();
    await seen(conversation, ["title", "summary", "p1"]);
    await ok(decide(conversation, "title", "approved", 1));
    await ok(edit(conversation, "summary", { rev: 1, text: "- Typed summary." }));
    await ok(decide(conversation, "p1", "approved", 1));
    await ok(decide(conversation, "p2", "dropped", 1));
    await addChunk(conversation, { text: "Make it popcorn three b.", at: 125 });
    script.revise = { phrase: "Popcorn three b", kind: "idea" };
    await ok(revise(conversation, "p3", { card_shown_at: at(121), until: at(125), rev: 1 }));
    await ok(edit(conversation, "p4", { rev: 1, phrase: "Popcorn four typed" }));
    const r = (await stored(conversation)).receipt;
    const items = r.items.map((i) =>
      i.id === "p5" ? { ...i, shown_at: clock.toISOString(), revising_at: clock.toISOString() } : i,
    );
    await sql`update conversation_artifact set receipt = ${sql.json({ ...r, items } as never)}
      where conversation_id = ${conversation} and key = 'receipt'`;
    const before = (await stored(conversation)).receipt;

    await addChunk(conversation, { text: "Much later, other words.", at: 300 });
    script.title = "A new title";
    script.summary = "- A new summary.";
    script.fast = ["p1", "p2", "p3", "p4", "p5"].map((id) => ({
      phrase: `Refreshed ${id}`,
      kind: "idea",
      quote: null,
      importance: 3,
      replaces: id,
    }));
    for (const block of ["title", "summary", "popcorns"]) await ok(generate(conversation, block));
    const after = (await stored(conversation)).receipt;
    // The popcorn pass ran and landed; it only left the held ones alone.
    expect(after.blocks.popcorns?.last_chunk_at).toBe(at(300));
    for (const id of ["title", "summary", "p1", "p2", "p3", "p4", "p5"])
      expect([id, after.items.find((i) => i.id === id)]).toEqual([
        id,
        before.items.find((i) => i.id === id) as never,
      ]);
  });

  test("concurrent drafts of one block with the same input use a single model call", async () => {
    const { conversation } = await seed();
    await start(conversation);
    const release = hold("text_fast");
    const a = generate(conversation, "title");
    await release.arrived;
    const b = generate(conversation, "title");
    release();
    const [one, two] = await Promise.all([ok(a), ok(b)]);
    expect(one.items).toEqual(two.items);
    expect(modelsCalled()).toEqual(["fake/text_fast"]);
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

    // Dropped later: the conversation title follows (2.8); no approved item, no approved_at.
    await ok(decide(conversation, "title", "dropped", 1));
    const [after] = await sql`select title from conversation where id = ${conversation}`;
    expect(after?.title).toBeNull();
    expect((await stored(conversation)).approved_at).toBeNull();
  });

  // ── undo and the conversation title ────────────────────────────────

  const conversationRow = async (conversation: string) =>
    (await sql`select title, participant_name from conversation where id = ${conversation}`)[0];

  test("undoing an approved title clears conversation.title and leaves participant_name", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    const v = await ok(decide(conversation, "title", "pending", 1));
    const title = v.items.find((i) => i.id === "title");
    expect(title).toMatchObject({ status: "pending", decided_at: null, rev: 1 });
    expect(title?.shown_at).not.toBeNull();
    expect(await conversationRow(conversation)).toEqual({
      title: null,
      participant_name: "Table 4",
    });
  });

  test("an undo leaves a title a host typed in the meantime", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    await sql`update conversation set title = 'Typed by the host' where id = ${conversation}`;
    await ok(decide(conversation, "title", "pending", 1));
    expect(await conversationRow(conversation)).toEqual({
      title: "Typed by the host",
      participant_name: "Table 4",
    });
  });

  test("approve, undo, approve ends with the receipt title", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    await ok(decide(conversation, "title", "pending", 1));
    await ok(decide(conversation, "title", "approved", 1));
    expect((await conversationRow(conversation))?.title).toBe("Benches along the Lindenpad");
  });

  test("an undo on an older rev is 409 and changes nothing", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    await ok(edit(conversation, "title", { rev: 1, text: "Benches by the library" }));
    const before = await stored(conversation);
    const res = await decide(conversation, "title", "pending", 1);
    expect(res.status).toBe(409);
    expect((await stored(conversation)).receipt).toEqual(before.receipt);
    expect(await conversationRow(conversation)).toEqual({
      title: "Benches by the library",
      participant_name: "Table 4",
    });
  });

  test("a voice rewrite of an approved title clears conversation.title until it is approved again", async () => {
    const { conversation } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    await addChunk(conversation, { text: "Call it benches by the library.", at: 145 });
    script.revise = "Benches by the library";
    await ok(revise(conversation, "title", { card_shown_at: at(140), until: at(150), rev: 1 }));
    expect((await conversationRow(conversation))?.title).toBeNull();
    await ok(decide(conversation, "title", "approved", 2));
    expect((await conversationRow(conversation))?.title).toBe("Benches by the library");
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

  test("Done commits every changed card together, including redaction and the title", async () => {
    const { conversation } = await written({ anonymize: true });
    const path = `${base(conversation)}/items`;
    const before = await stored(conversation);
    const change = { rev: 1, from: "pending", status: "approved" };
    const changes = [
      { ...change, id: "title", edit: { text: "Market benches" } },
      { ...change, id: "summary", edit: { text: "Jan de Vries wants benches." } },
      { ...change, id: "p1", status: "dropped" },
    ];
    script.spans = [{ text: "Jan de Vries", kind: "name" }];
    expect((await call("PUT", path, { changes: [] })).status).toBe(422);
    const after = await ok(call("PUT", path, { changes }));
    expect(after.seq).toBe(before.receipt.seq + 1);
    expect((await conversationRow(conversation))?.title).toBe("Market benches");
    expect((await stored(conversation)).content).toContain("<redacted_name> wants benches.");
    expect(after.items.find((i) => i.id === "p1")?.status).toBe("dropped");
    const saved = await stored(conversation);
    expect(JSON.stringify(saved)).not.toContain("Jan de Vries");
    expect((await call("PUT", path, { changes })).status).toBe(409);
    expect(await stored(conversation)).toEqual(saved);
  });

  test("an edit on an anonymised project stores only the redacted text", async () => {
    const { conversation } = await written({ anonymize: true });
    script.spans = [{ text: "Jan de Vries", kind: "name" }];
    const v = await ok(
      edit(conversation, "summary", {
        rev: 1,
        text: "Jan de Vries wants six benches. Mail jan@example.nl.",
        approve: true,
      }),
    );
    const summary = await itemOf(conversation, "summary");
    const all = JSON.stringify(await stored(conversation));
    expect(all).not.toContain("Jan de Vries");
    expect(all).not.toContain("jan@example.nl");
    expect(summary?.history.at(-1)?.source).toBe("manual_edit");
    expect(JSON.stringify(summary?.history.at(-1)?.snapshot)).toContain("<redacted_name>");
    expect(summary?.status).toBe("approved");
    expect(v.items.find((i) => i.id === "summary")?.last_source).toBe("manual_edit");
    expect((await stored(conversation)).content).toContain("<redacted_name> wants six benches");
  });

  test("a recording stays anonymised after the project stops redacting new recordings", async () => {
    const { conversation } = await written();
    await sql`update conversation set is_anonymized = true where id = ${conversation}`;
    script.spans = [{ text: "Jan de Vries", kind: "name" }];
    await ok(
      edit(conversation, "p1", {
        rev: 1,
        phrase: "Jan de Vries wants shade",
        kind: "idea",
        approve: true,
      }),
    );
    const saved = JSON.stringify(await stored(conversation));
    expect(saved).toContain("<redacted_name>");
    expect(saved).not.toContain("Jan de Vries");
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

  test("a participant can correct the type without changing the quote or calling a model", async () => {
    const { conversation } = await written({
      template: { ...POPCORNS_ON, popcorns: { on: true, prompt: null, kinds: ["need", "idea"] } },
    });
    expect(await get(conversation)).toMatchObject({ popcorn_kinds: ["need", "idea"] });
    const body = { rev: 1, phrase: "Benches need shade", approve: true };
    for (const kind of ["decision", "other"]) {
      expect((await edit(conversation, "p1", { ...body, kind })).status).toBe(400);
    }
    expect(
      (await edit(conversation, "title", { text: "Shade", rev: 1, kind: "idea" })).status,
    ).toBe(400);
    const result = await ok(edit(conversation, "p1", { ...body, kind: "idea" }));
    expect(result.items.find((i) => i.id === "p1")).toMatchObject({
      kind: "idea",
      phrase: body.phrase,
      last_source: "manual_edit",
      rev: 2,
      status: "approved",
    });
    expect((await itemOf(conversation, "p1"))?.history.map((v) => v.snapshot)).toEqual([
      { phrase: body.phrase, kind: "need", quote: null },
      { phrase: body.phrase, kind: "idea", quote: null },
    ]);
    expect((await edit(conversation, "p1", body)).status).toBe(409);
    expect(modelsCalled()).toEqual([]);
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
    await addChunk(conversation, { text: "Future comments on the next card.", at: 170 });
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
    expect(system.split("the benches go by the library.")).toHaveLength(2);
    expect(system).not.toContain("Future comments");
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

    // A provider failure must still release the revision lock.
    await addChunk(conversation, { text: "Call it Shade first.", at: 145 });
    failing = true;
    const fail = await revise(conversation, "title", {
      card_shown_at: at(140),
      until: at(150),
      rev: 1,
    });
    expect(fail.status).toBe(502);
    expect(((await fail.json()) as { code: string }).code).toBe("verify.generation_failed");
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
    expect(JSON.stringify(calls[0]?.providerOptions)).toContain('"thinkingBudget":1024');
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
    await ok(decide(conversation, "summary", "approved", 1));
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

  // ── the read-only share ────────────────────────────────────────────

  const SHARE_HEADER = "x-receipt-share";
  const shared = (token: string | null, project: string, on: Hono<Env>) =>
    call(
      "GET",
      `/api/verify/receipt/shared?project_id=${project}`,
      undefined,
      token === null ? {} : { [SHARE_HEADER]: token },
      on,
    );
  const codeOfRes = async (res: Response) => [
    res.status,
    ((await res.json()) as { code: string }).code,
  ];
  const ALL_ON = {
    v: 1,
    title: { on: true, prompt: null },
    summary: { on: true },
    demographics: { on: true, fields: [{ key: "age", label: "Age" }] },
    popcorns: { on: true, prompt: null, kinds: ["need", "question"] },
  };

  for (const strict of [false, true]) {
    const label = strict ? "tokens required" : "tokens not required";
    const reader = () => (strict ? strictApp : app);

    test(`a share shows the approved cards and nothing else (${label})`, async () => {
      const { conversation, project } = await written({ template: ALL_ON });
      await ok(decide(conversation, "title", "approved", 1));
      await ok(decide(conversation, "demographics", "approved", 1));
      await ok(decide(conversation, "p1", "approved", 1));
      await ok(decide(conversation, "p2", "dropped", 1));
      const owner = (await get(conversation)) as ReceiptView & { share_token: string };
      const res = await shared(owner.share_token, project, reader());
      expect(res.status).toBe(200);
      const text = await res.text();
      const body = JSON.parse(text);
      expect(Object.keys(body).sort()).toEqual(["checked_at", "items", "language", "markdown"]);
      expect(body.items).toEqual([
        { id: "title", block: "title", text: "Benches along the Lindenpad" },
        { id: "p1", block: "popcorn", phrase: "Benches need shade", kind: "need", quote: null },
      ]);
      expect(body.language).toBe("en");
      expect(body.checked_at).not.toBeNull();
      expect(body.markdown).toContain("# Benches along the Lindenpad");
      expect(body.markdown).not.toContain("over 60");
      expect(text).not.toContain(conversation);
      expect(text).not.toContain(owner.artifact_id);
      expect(text).not.toContain("Who keeps them clean?");
      expect(text).not.toContain("Some want shade");
    });

    test(`a share is 404 when forged, missing or with nothing approved to show (${label})`, async () => {
      const { conversation, project } = await written({ template: ALL_ON });
      const owner = (await get(conversation)) as ReceiptView & { share_token: string };
      const notFound = [404, "verify.receipt_not_found"];
      expect(await codeOfRes(await shared(owner.share_token, project, reader()))).toEqual(notFound);
      expect(await codeOfRes(await shared(null, project, reader()))).toEqual(notFound);
      const forged = `${owner.share_token.slice(0, -2)}${owner.share_token.endsWith("A") ? "B" : "A"}A`;
      expect(await codeOfRes(await shared(forged, project, reader()))).toEqual(notFound);
      const participant = tokens.issue({ conversationId: conversation, projectId: newId() });
      expect(await codeOfRes(await shared(participant, project, reader()))).toEqual(notFound);
      // Who took part alone is never shown, so it does not make a share.
      await ok(decide(conversation, "demographics", "approved", 1));
      expect(await codeOfRes(await shared(owner.share_token, project, reader()))).toEqual(notFound);
    });

    test(`a share read under another project is 404 (${label})`, async () => {
      const { conversation, project } = await written();
      await ok(decide(conversation, "title", "approved", 1));
      const { share_token } = (await get(conversation)) as ReceiptView & { share_token: string };
      expect((await shared(share_token, project, reader())).status).toBe(200);
      const notFound = [404, "verify.receipt_not_found"];
      const other = (await seed()).project;
      expect(await codeOfRes(await shared(share_token, other, reader()))).toEqual(notFound);
      expect(await codeOfRes(await shared(share_token, "not-a-uuid", reader()))).toEqual(notFound);
      expect(await codeOfRes(await shared(share_token, "", reader()))).toEqual(notFound);
    });

    test(`a share of a project with Verify off is 403, and of a deleted conversation 404 (${label})`, async () => {
      const { conversation, project } = await written();
      await ok(decide(conversation, "title", "approved", 1));
      const { share_token } = (await get(conversation)) as ReceiptView & { share_token: string };
      expect((await shared(share_token, project, reader())).status).toBe(200);
      await sql`update project set is_verify_enabled = false where id = ${project}`;
      expect(await codeOfRes(await shared(share_token, project, reader()))).toEqual([
        403,
        "verify.not_enabled",
      ]);
      await sql`update project set is_verify_enabled = true where id = ${project}`;
      await sql`update conversation set deleted_at = now() where id = ${conversation}`;
      expect(await codeOfRes(await shared(share_token, project, reader()))).toEqual([
        404,
        "verify.receipt_not_found",
      ]);
    });

    test(`a share token opens no write route (${label})`, async () => {
      const { conversation } = await written();
      const { share_token } = (await get(conversation)) as ReceiptView & { share_token: string };
      const res = await call(
        "POST",
        `${base(conversation)}/items/title/decision`,
        { status: "approved", rev: 1 },
        { [PARTICIPANT_TOKEN_HEADER]: share_token },
        reader(),
      );
      expect(res.status).toBe(403);
      const batch = await call(
        "PUT",
        `${base(conversation)}/items`,
        { changes: [{ id: "title", rev: 1, from: "pending", status: "approved" }] },
        { [PARTICIPANT_TOKEN_HEADER]: share_token },
        reader(),
      );
      expect(batch.status).toBe(403);
      expect((await itemOf(conversation, "title"))?.status).toBe("pending");
    });
  }

  test("the share read has its own rate limit", async () => {
    const { conversation, project } = await written();
    await ok(decide(conversation, "title", "approved", 1));
    const { share_token } = (await get(conversation)) as ReceiptView & { share_token: string };
    const names: string[] = [];
    const refusing = Object.assign(Object.create(new RateLimiter(new MemoryRateCounter())), {
      check: async (limit: { name: string }) => {
        names.push(limit.name);
        throw new RateLimitedError("rate_limit.exceeded");
      },
    }) as RateLimiter;
    const res = await shared(share_token, project, appWith(tokens, refusing));
    expect(res.status).toBe(429);
    expect(names).toEqual(["verify.receipt_shared_read"]);
  });

  test("every model call is billed to the path's conversation", async () => {
    const { conversation } = await seed();
    await start(conversation);
    await ok(generate(conversation, "title"));
    expect(lastPayer()).toEqual({ ref: "conversation", id: conversation });
  });
});
