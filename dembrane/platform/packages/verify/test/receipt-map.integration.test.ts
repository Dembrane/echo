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
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { AI_SPEND_KEY, allowanceForProject, invalidateFreeLimits } from "@dembrane/allowance";
import { AnalysisStore, clientOf } from "@dembrane/analysis";
import { AudioUrls, PARTICIPANT_TOKEN_HEADER, ParticipantTokens } from "@dembrane/conversations";
import { errorBody, newId, PlatformError, RateLimitedError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Embedder } from "@dembrane/llm";
import { fakeModels } from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { Hono } from "hono";
import postgres from "postgres";
import { type PhraseVectors, phraseVectors, verifyRoutes } from "../src";
import type { PopcornMapView } from "../src/receipt/map";

/** The Popcorn map routes end to end on Postgres (portal map spec, 2.8). */
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `verify_receipt_map_${process.pid}`;

setDefaultTimeout(60_000);

const DIMS = 8;
/** A fixed, nonzero vector per text. */
const vectorOf = (text: string) =>
  [...createHash("sha256").update(text).digest().subarray(0, DIMS)].map((b) => b + 1);

/** An embedder that records every text it is asked for, or throws. */
function countingEmbedder(o: { failing?: boolean } = {}) {
  const texts: string[] = [];
  const embedder: Embedder = {
    model: "fake-embedding",
    endpoint: "test",
    dimensions: DIMS,
    async embed(text) {
      texts.push(text);
      if (o.failing) throw Object.assign(new Error("no"), { statusCode: 500 });
      return vectorOf(text);
    },
  };
  return { embedder, texts };
}

run("the popcorn map routes", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const tokens = new ParticipantTokens("s".repeat(48), false);
  const strictTokens = new ParticipantTokens("s".repeat(48), true);
  const audio = new FilesystemStorage("/tmp/verify-map-unused", "http://t", "/a");

  const appWith = (
    o: { t?: ParticipantTokens; limiter?: RateLimiter; vectors?: PhraseVectors } = {},
  ) => {
    const a = new Hono();
    a.route(
      "/",
      verifyRoutes({
        db: database.db,
        access: new Access(new DrizzleAccessStore(database.db)),
        audio,
        audioUrls: new AudioUrls("http://s3.test", "bucket"),
        models: fakeModels({ text: () => "ok" }),
        tokens: o.t ?? tokens,
        limiter: o.limiter ?? new RateLimiter(new MemoryRateCounter()),
        logger: createLogger(
          { service: "t", release: "r", env: "test", level: "error" },
          new Writable({ write: (_c, _e, cb) => cb() }),
        ),
        now: () => new Date(),
        ...(o.vectors ? { vectors: o.vectors } : {}),
      }),
    );
    a.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    return a;
  };
  const vectorsWith = (embedder: Embedder) =>
    phraseVectors({ store: new AnalysisStore(clientOf(database.db)), embedder });

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 6 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
  });

  beforeEach(() => invalidateFreeLimits());

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  // ── seeding ──────────────────────────────────────────────────────────

  async function project(
    o: {
      crossPollination?: boolean;
      mapShared?: boolean | null;
      verify?: boolean;
      budgetSpent?: number;
    } = {},
  ) {
    const id = newId();
    let workspace: string | null = null;
    if (o.budgetSpent !== undefined) {
      const [org, billing] = [newId(), newId()];
      workspace = newId();
      await sql`insert into org (id, name) values (${org}, 'Org')`;
      await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'free')`;
      await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspace}, 'W', ${org}, ${billing})`;
    }
    await sql`insert into project (id, name, language, workspace_id, is_conversation_allowed,
        is_verify_enabled, is_get_reply_cross_pollination_enabled, is_receipt_map_shared)
      values (${id}, 'Benches', 'en', ${workspace}, true, ${o.verify ?? true}, ${o.crossPollination ?? true},
        ${o.mapShared === undefined ? true : o.mapShared})`;
    if (o.budgetSpent !== undefined) {
      const a = await allowanceForProject(database.db, id, new Date());
      if (!a) throw new Error("expected a free account");
      await sql`insert into free_usage (billing_account_id, period_start, key, amount)
        values (${a.accountId}, ${a.periodStart.toISOString()}, ${AI_SPEND_KEY}, ${o.budgetSpent})`;
    }
    return id;
  }

  interface Card {
    phrase: string;
    status?: "approved" | "pending" | "dropped";
    rank?: number;
  }

  /** A conversation whose receipt holds these Popcorns (and a summary nobody else may see). */
  async function conversation(
    projectId: string,
    cards: Card[],
    o: { name?: string; landscape?: "pending" | null; approved?: boolean } = {},
  ) {
    const id = newId();
    await sql`insert into conversation (id, project_id, participant_name, landscape_status)
      values (${id}, ${projectId}, ${o.name ?? "Table 4"}, ${o.landscape ?? null})`;
    const items = [
      { id: "summary", block: "summary", status: "approved", text: `Summary of ${id}` },
      ...cards.map((c, i) => ({
        id: `p${i + 1}`,
        block: "popcorn",
        status: c.status ?? "approved",
        phrase: c.phrase,
        kind: "need",
        quote: `Said: ${c.phrase}`,
        importance_rank: c.rank ?? i + 1,
        decided_at: new Date(Date.now() - i * 1000).toISOString(),
      })),
    ];
    await sql`insert into conversation_artifact (id, conversation_id, key, topic_label, content,
        receipt, read_aloud_stream_url, date_created, approved_at)
      values (${newId()}, ${id}, 'receipt', 'Receipt', '', ${sql.json({ v: 2, seq: 1, items } as never)},
        '', now(), ${o.approved === false ? null : new Date().toISOString()})`;
    return id;
  }

  const participant = (on: Hono, projectId: string, c: string, strict = false) =>
    on.request(`/api/verify/receipt/${c}/map`, {
      headers: strict
        ? { [PARTICIPANT_TOKEN_HEADER]: tokens.issue({ conversationId: c, projectId }) }
        : {},
    });
  const shared = (on: Hono, projectId: string, token: string | null) =>
    on.request(`/api/verify/receipt/shared/map?project_id=${projectId}`, {
      headers: token === null ? {} : { "x-receipt-share": token },
    });
  const ok = async (res: Response | Promise<Response>): Promise<PopcornMapView> => {
    const r = await res;
    const body = await r.json();
    if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(body)}`);
    return body as PopcornMapView;
  };
  const codeOf = async (res: Response | Promise<Response>) => {
    const r = await res;
    return [r.status, ((await r.json()) as { code: string }).code];
  };
  const phrases = (v: PopcornMapView, mine: boolean) =>
    v.nodes
      .filter((n) => n.mine === mine)
      .map((n) => n.phrase)
      .sort();

  for (const strict of [false, true]) {
    const label = strict ? "tokens required" : "tokens not required";
    const on = () => appWith({ t: strict ? strictTokens : tokens });

    test(`each table sees its own as mine and the other's as not (${label})`, async () => {
      const p = await project();
      const a = await conversation(p, [{ phrase: "Benches need shade" }, { phrase: "More bins" }]);
      const b = await conversation(p, [{ phrase: "Safer crossings" }]);
      const va = await ok(participant(on(), p, a, strict));
      expect(phrases(va, true)).toEqual(["Benches need shade", "More bins"]);
      expect(phrases(va, false)).toEqual(["Safer crossings"]);
      expect(va.edges).toHaveLength(2);
      expect(va.scope).toBe("project");
      expect(va.focus).toBe(va.nodes.find((n) => n.phrase === "Benches need shade")?.id ?? "");
      const vb = await ok(participant(on(), p, b, strict));
      expect(phrases(vb, true)).toEqual(["Safer crossings"]);
      expect(vb.nodes.find((n) => !n.mine)?.quote).toBeNull();
      expect(vb.nodes.find((n) => n.mine)?.quote).toBe("Said: Safer crossings");
    });

    test(`pending, dropped, unapproved, deleted and other projects' Popcorns are absent (${label})`, async () => {
      const p = await project();
      const mine = await conversation(p, [
        { phrase: "Shown" },
        { phrase: "Waiting", status: "pending" },
        { phrase: "Dropped", status: "dropped" },
      ]);
      await conversation(p, [{ phrase: "Not approved receipt" }], { approved: false });
      const gone = await conversation(p, [{ phrase: "Deleted table" }]);
      await sql`update conversation set deleted_at = now() where id = ${gone}`;
      await conversation(await project(), [{ phrase: "Other project" }]);
      const v = await ok(participant(on(), p, mine, strict));
      expect(v.nodes.map((n) => n.phrase)).toEqual(["Shown"]);
      expect(v.edges).toEqual([]);
    });

    test(`a held conversation is absent for others, present for itself (${label})`, async () => {
      const p = await project();
      const held = await conversation(p, [{ phrase: "Held back" }], { landscape: "pending" });
      const other = await conversation(p, [{ phrase: "In the room" }]);
      expect(phrases(await ok(participant(on(), p, other, strict)), false)).toEqual([]);
      expect(phrases(await ok(participant(on(), p, held, strict)), true)).toEqual(["Held back"]);
    });

    test(`an upgrade with no map audience never inherits Explore sharing (${label})`, async () => {
      const p = await project({ crossPollination: true, mapShared: null });
      const a = await conversation(p, [{ phrase: "Ours" }]);
      await conversation(p, [{ phrase: "Theirs" }]);
      const app = on();
      for (const map of [
        await ok(participant(app, p, a, strict)),
        await ok(shared(app, p, tokens.issueShare(a))),
      ]) {
        expect(map.scope).toBe("own");
        expect(map.nodes.map((n) => n.phrase)).toEqual(["Ours"]);
        expect(map.edges).toEqual([]);
        expect(map.pairs).toBeUndefined();
      }
    });

    test(`cross-pollination off: each table sees only its own (${label})`, async () => {
      const p = await project({ crossPollination: false, mapShared: null });
      const a = await conversation(p, [{ phrase: "Ours" }]);
      await conversation(p, [{ phrase: "Theirs" }]);
      const v = await ok(participant(on(), p, a, strict));
      expect(v.scope).toBe("own");
      expect(v.nodes.map((n) => [n.phrase, n.mine])).toEqual([["Ours", true]]);
    });

    test(`a map audience is independent of Explore, including on shared receipts (${label})`, async () => {
      const p = await project({ crossPollination: true });
      const a = await conversation(p, [{ phrase: "Ours" }]);
      await conversation(p, [{ phrase: "Theirs" }]);
      await sql`update project set is_receipt_map_shared=false where id=${p}`;
      expect((await ok(participant(on(), p, a, strict))).scope).toBe("own");
      expect((await ok(shared(on(), p, tokens.issueShare(a)))).scope).toBe("own");
      await sql`update project set is_receipt_map_shared=true,is_get_reply_cross_pollination_enabled=false where id=${p}`;
      expect((await ok(participant(on(), p, a, strict))).scope).toBe("project");
      expect((await ok(shared(on(), p, tokens.issueShare(a)))).scope).toBe("project");
    });

    test(`a disabled map stays unavailable on both receipt links (${label})`, async () => {
      const p = await project();
      const a = await conversation(p, [{ phrase: "Ours" }]);
      const settings = {
        explore: [],
        hostImages: [],
        journey: { receipt: true, map: false, order: [] },
      };
      await sql`update project set portal_card_settings=${sql.json(settings)} where id=${p}`;
      const app = on();
      expect((await participant(app, p, a, strict)).status).toBe(404);
      expect((await shared(app, p, tokens.issueShare(a))).status).toBe(404);
    });

    test(`the share route gives the participant route's view (${label})`, async () => {
      const p = await project();
      const a = await conversation(p, [{ phrase: "Benches" }, { phrase: "Bins" }]);
      await conversation(p, [{ phrase: "Crossings" }]);
      const app = on();
      expect(await ok(shared(app, p, tokens.issueShare(a)))).toEqual(
        await ok(participant(app, p, a, strict)),
      );
    });
  }

  test("refusals: forged token, wrong project, Verify off, no participant token", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "Benches" }]);
    const app = appWith();
    const notFound = [404, "verify.receipt_not_found"];
    expect(await codeOf(shared(app, p, null))).toEqual(notFound);
    expect(await codeOf(shared(app, p, "r1.forged"))).toEqual(notFound);
    expect(await codeOf(shared(app, p, tokens.issue({ conversationId: a, projectId: p })))).toEqual(
      notFound,
    );
    expect(await codeOf(shared(app, await project(), tokens.issueShare(a)))).toEqual(notFound);
    expect(await codeOf(shared(app, "not-a-uuid", tokens.issueShare(a)))).toEqual(notFound);
    await sql`update conversation set deleted_at = now() where id = ${a}`;
    expect(await codeOf(shared(app, p, tokens.issueShare(a)))).toEqual(notFound);

    const off = await project({ verify: false });
    const b = await conversation(off, [{ phrase: "Off" }]);
    expect(await codeOf(shared(app, off, tokens.issueShare(b)))).toEqual([
      403,
      "verify.not_enabled",
    ]);
    expect(await codeOf(participant(app, off, b))).toEqual([403, "verify.not_enabled"]);

    const c = await conversation(p, [{ phrase: "Strict" }]);
    const strict = appWith({ t: strictTokens });
    expect((await participant(strict, p, c)).status).toBe(401);
    const wrong = tokens.issue({ conversationId: a, projectId: p });
    const res = await strict.request(`/api/verify/receipt/${c}/map`, {
      headers: { [PARTICIPANT_TOKEN_HEADER]: wrong },
    });
    expect(res.status).toBe(403);
  });

  test("a receipt with nothing approved still opens the others' map", async () => {
    const p = await project();
    const empty = await conversation(p, [], { approved: false });
    expect(await ok(shared(appWith(), p, tokens.issueShare(empty)))).toEqual({
      nodes: [],
      edges: [],
      focus: null,
      capped: false,
      scope: "project",
    });
    await conversation(p, [{ phrase: "Theirs" }]);
    const v = await ok(shared(appWith(), p, tokens.issueShare(empty)));
    expect(v.nodes.map((n) => [n.phrase, n.mine, n.quote])).toEqual([["Theirs", false, null]]);
    expect(v.focus).toBeNull();
  });

  test("the body holds no conversation id, no name and no summary", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "Benches" }], { name: "Alice Jansen" });
    const b = await conversation(p, [{ phrase: "Bins" }], { name: "Bob de Vries" });
    const body = await (await shared(appWith(), p, tokens.issueShare(a))).text();
    for (const secret of [
      a,
      b,
      "Alice",
      "Bob",
      "Summary of",
      '"p1"',
      "importance",
      tokens.issueShare(a),
    ])
      expect(body).not.toContain(secret);
  });

  test("vectors: embedded once and stored; a second read embeds nothing", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "Benches need shade" }, { phrase: "Benches" }]);
    await conversation(p, [{ phrase: "Safer crossings" }]);
    const { embedder, texts } = countingEmbedder();
    const app = appWith({ vectors: vectorsWith(embedder) });
    const first = await ok(shared(app, p, tokens.issueShare(a)));
    expect(texts.filter((t) => t !== "dembrane embedding dimension probe").sort()).toEqual([
      "Benches",
      "Benches need shade",
      "Safer crossings",
    ]);
    const [{ n }] =
      (await sql`select count(*)::int as n from map_embedding where project_id = ${p}`) as [
        { n: number },
      ];
    expect(n).toBe(3);
    expect(first.edges.every((e) => e.distance < 1)).toBe(true);
    expect(Buffer.from(first.pairs ?? "", "base64")).toHaveLength(3 * 4);
    texts.length = 0;
    const second = await ok(shared(app, p, tokens.issueShare(a)));
    expect(texts).toEqual([]);
    expect(second).toEqual(first);
    // When the host restricts the map, the cached pair data must shrink with it.
    await sql`update project set is_receipt_map_shared = false where id = ${p}`;
    const own = await ok(shared(app, p, tokens.issueShare(a)));
    expect(own.nodes).toHaveLength(2);
    expect(own.pairs).toBeUndefined();
    expect(texts).toEqual([]);
  });

  test("vectors: a failing embed still answers 200 with one connected tree", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "One" }, { phrase: "Two" }, { phrase: "Three" }]);
    const failing: PhraseVectors = {
      cached: async () => new Map(),
      embed: async () => {
        throw new Error("model down");
      },
    };
    const v = await ok(shared(appWith({ vectors: failing }), p, tokens.issueShare(a)));
    expect(v.nodes).toHaveLength(3);
    expect(v.edges).toHaveLength(2);
    expect(v.edges.every((e) => e.distance === 1)).toBe(true);
    // The embedder itself throwing, probe included, is the same 200.
    const { embedder } = countingEmbedder({ failing: true });
    const slow = await shared(appWith({ vectors: vectorsWith(embedder) }), p, tokens.issueShare(a));
    expect(slow.status).toBe(200);
  });

  test("vectors: readers arriving together share one embed batch", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "Shade on the square" }]);
    const b = await conversation(p, [{ phrase: "More bike racks" }]);
    const inner = vectorsWith(countingEmbedder().embedder);
    let batches = 0;
    const counted: PhraseVectors = {
      cached: (projectId, texts) => inner.cached(projectId, texts),
      embed: async (projectId, texts) => {
        batches += 1;
        await Bun.sleep(300);
        return inner.embed(projectId, texts);
      },
    };
    const app = appWith({ vectors: counted });
    const views = await Promise.all(
      [a, a, b, b].map((c) => ok(shared(app, p, tokens.issueShare(c)))),
    );
    expect(batches).toBe(1);
    for (const v of views) expect(v.nodes).toHaveLength(2);
  });

  test("vectors: an exhausted AI budget embeds no phrase", async () => {
    const p = await project({ budgetSpent: 5_000_000_000 });
    const a = await conversation(p, [{ phrase: "Unbudgeted" }]);
    await conversation(p, [{ phrase: "Also unbudgeted" }]);
    const { embedder, texts } = countingEmbedder();
    const v = await ok(
      shared(appWith({ vectors: vectorsWith(embedder) }), p, tokens.issueShare(a)),
    );
    // The process's one probe of the deployment is not a phrase.
    expect(texts.filter((t) => t !== "dembrane embedding dimension probe")).toEqual([]);
    expect(v.edges.map((e) => e.distance)).toEqual([1]);
  });

  test("the 61st read in a window is 429, and the limits come in order", async () => {
    const p = await project();
    const a = await conversation(p, [{ phrase: "Benches" }]);
    const app = appWith();
    for (let i = 0; i < 60; i++)
      expect((await shared(app, p, tokens.issueShare(a))).status).toBe(200);
    expect((await shared(app, p, tokens.issueShare(a))).status).toBe(429);
    expect((await participant(app, p, a)).status).toBe(429);

    const names: string[] = [];
    const counting = Object.assign(Object.create(new RateLimiter(new MemoryRateCounter())), {
      check: async (limit: { name: string }, key: string) => {
        names.push(`${limit.name}:${key === p ? "project" : key === a ? "conversation" : key}`);
      },
    }) as RateLimiter;
    await ok(shared(appWith({ limiter: counting }), p, tokens.issueShare(a)));
    expect(names).toEqual([
      "verify.receipt_map_read:conversation",
      "verify.receipt_map_project:project",
    ]);
    const refusing = Object.assign(Object.create(new RateLimiter(new MemoryRateCounter())), {
      check: async () => {
        throw new RateLimitedError("rate_limit.exceeded");
      },
    }) as RateLimiter;
    expect((await shared(appWith({ limiter: refusing }), p, tokens.issueShare(a))).status).toBe(
      429,
    );
  });
});
