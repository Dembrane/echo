import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { connect, createDb, createTestDatabase } from "@dembrane/db";
import type { ModelCall } from "@dembrane/llm";
import type postgres from "postgres";
import {
  type CostAlertMessage,
  type OverrideFile,
  priceBook,
  priceCall,
  priceStartup,
  syncPrices,
} from "../src";
import { loadOverrides } from "../src/prices/book";
import fixture from "./fixtures/models-dev.json";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `metering_sync_${process.pid}`;

const MODELS_DEV = "https://models.dev.test/api.json";
const ECB = "https://ecb.test/eurofxref-daily.xml";
const ecbXml = (usd: string) => `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube><Cube time='2026-11-02'><Cube currency='USD' rate='${usd}'/><Cube currency='JPY' rate='163.21'/></Cube></Cube>
</gesmes:Envelope>`;

type Fixture = typeof fixture;
const clone = (): Fixture => structuredClone(fixture);
const cost = (f: Fixture, model: string) =>
  (f["google-vertex"].models as Record<string, { cost: Record<string, unknown> }>)[model]
    ?.cost as Record<string, unknown>;

const logs: { level: string; msg: string }[] = [];
const logger = {
  info: (_o: unknown, msg?: string) => logs.push({ level: "info", msg: msg ?? "" }),
  warn: (_o: unknown, msg?: string) => logs.push({ level: "warn", msg: msg ?? "" }),
  error: (_o: unknown, msg?: string) => logs.push({ level: "error", msg: msg ?? "" }),
  debug() {},
} as never;

const configured = Object.keys(loadOverrides().models).sort();
const fromModelsDev = Object.entries(loadOverrides().models)
  .filter(([, e]) => "modelsDev" in e)
  .map(([k]) => k)
  .sort();
// A day before the book's scheduled Flash price, so models.dev is what prices Flash here. The
// book reads the clock itself, so the clock is set rather than passed in.
const NOW = new Date("2026-11-02T12:00:00Z");
const day = NOW.toISOString().slice(0, 10);

run("price sync", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let db: ReturnType<typeof createDb>;
  const posts: string[] = [];
  // sam's inbox: each alert's text, in order.
  const alerts = async (m: CostAlertMessage) => void posts.push(m.json.text);

  const deps = (fetchText: (url: string) => Promise<string>) => ({
    db: db.db,
    fetchText,
    logger,
    alerts,
    modelsDevUrl: MODELS_DEV,
    vertexLocation: "global",
    ecbUrl: ECB,
    now: () => new Date(),
  });
  const serve =
    (f: unknown, usd = "1.0800") =>
    async (url: string) => {
      if (url === MODELS_DEV) return JSON.stringify(f);
      if (url === ECB) return ecbXml(usd);
      throw new Error(`unexpected ${url}`);
    };
  const offline = async (): Promise<string> => {
    throw new Error("getaddrinfo ENOTFOUND");
  };
  const rows = () =>
    sql<{ provider: string; model: string }[]>`
      select * from ai_price order by provider, model, effective_from, id`;
  const fx = () => sql`select day::text, usd_to_eur::text, fetched_at from ai_fx_rate order by day`;

  beforeAll(async () => {
    setSystemTime(NOW);
    const url = await createTestDatabase(admin as string, dbName);
    sql = connect(url, { max: 1, onnotice: () => {} });
    db = createDb({ url, poolMax: 2 });
  });

  // A stored price is keyed by the time it starts, so each test gets a later minute.
  let minutes = 0;
  beforeEach(() => {
    setSystemTime(new Date(NOW.getTime() + ++minutes * 60_000));
  });

  afterAll(async () => {
    setSystemTime();
    await sql?.end();
    await db?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("startup with no prices stored and models.dev unreachable logs an error and posts", async () => {
    const book = priceBook(db.db, logger);
    logs.length = 0;
    posts.length = 0;
    // The download hangs until released: startup returns on the loaded book without it.
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const gated = async (): Promise<string> => {
      await gate;
      throw new Error("getaddrinfo ENOTFOUND");
    };
    const started = await priceStartup(deps(gated), book, [
      "vertex/gemini-3.8-flash",
      "openai-compatible/glm-5.3",
    ]);
    expect(book.current().prices.size).toBe(0);
    expect(posts).toHaveLength(0);
    release();
    await started.settled;
    // Hand prices do not need the download; models.dev's models stay unpriced.
    expect(new Set((await rows()).map((r) => (r as { source?: string }).source))).toEqual(
      new Set(["override"]),
    );
    expect(book.current().prices.has("openai-compatible/glm-5.3")).toBe(true);
    expect(logs.filter((l) => l.level === "error")).toHaveLength(1);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain("vertex/gemini-3.8-flash");
    // The next sync prices it: no hand price is asked for, and hand prices are held now.
    expect(posts[0]).toContain("models.dev could not be read, so the next sync prices them");
    expect(posts[0]).not.toContain("hand price");
    expect(posts[0]).toContain("charged at the highest price held");
    expect(posts[0]).not.toContain("glm-5.3");
    expect(posts[0]).not.toContain("\u2014");
  });

  test("startup whose sync throws logs an error, posts, and does not throw", async () => {
    const broken = createDb({ url: "postgres://nobody:x@127.0.0.1:1/none", poolMax: 1 });
    logs.length = 0;
    posts.length = 0;
    const started = await priceStartup(
      { ...deps(serve(fixture)), db: broken.db },
      priceBook(broken.db, logger),
      ["vertex/gemini-3.8-flash"],
    );
    await started.settled;
    expect(logs.filter((l) => l.level === "error").length).toBeGreaterThanOrEqual(1);
    expect(posts.some((p) => p.startsWith("AI price sync failed at startup"))).toBe(true);
    await broken.close();
  });

  test("first sync stores one row per configured model and today's rate; a second stores nothing", async () => {
    posts.length = 0;
    const first = await syncPrices(deps(serve(fixture)));
    const stored = await rows();
    expect([...new Set(stored.map((r) => `${r.provider}/${r.model}`))].sort()).toEqual(configured);
    expect(first.changed.slice().sort()).toEqual(fromModelsDev);
    expect(first.rejected).toEqual([]);
    expect(first.fxChanged).toBe(true);
    const rate = await fx();
    expect(rate).toHaveLength(1);
    expect(rate[0]?.day).toBe(day);
    expect(Number(rate[0]?.usd_to_eur)).toBeCloseTo(1 / 1.08, 10);

    posts.length = 0;
    const second = await syncPrices(deps(serve(fixture)));
    expect(second).toEqual({ changed: [], rejected: [], fxChanged: false, sourceRead: true });
    expect(await rows()).toHaveLength(stored.length);
    expect(await fx()).toHaveLength(1);
    expect(posts).toEqual([]);
  });

  test("an override's euro prices are stored as EUR with source override", async () => {
    const [glm] = await sql`
      select currency, source, input_per_m::float8 as input, output_per_m::float8 as output
      from ai_price where provider = 'openai-compatible' and model = 'glm-5.3'`;
    expect(glm).toEqual({ currency: "EUR", source: "override", input: 1.8, output: 5.5 });
    const [flash] = await sql`
      select currency, source from ai_price where model = 'gemini-3.8-flash'
      order by effective_from limit 1`;
    expect(flash).toEqual({ currency: "USD", source: "models.dev" });
  });

  test("the search lookup price lands on every row of its provider, and a stored-book lookup costs", async () => {
    const r = await sql<{ provider: string; q: number | null }[]>`
      select provider, per_search_query::float8 as q from ai_price`;
    for (const row of r)
      if (row.provider === "vertex") expect(row.q).toBe(0.014);
      else expect(row.q).toBeNull();

    const book = priceBook(db.db, logger);
    await book.reload();
    const call: ModelCall = {
      startedAt: new Date(),
      group: "text_fast",
      provider: "vertex",
      model: "gemini-3.8-flash",
      kind: "generate",
      status: "ok",
      error: null,
      finishReason: "stop",
      attempt: 1,
      fallback: false,
      ms: 10,
      inputTokens: null,
      cachedInputTokens: null,
      audioInputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      audioSeconds: null,
      searchQueries: 1,
      usageEstimated: false,
    } as ModelCall;
    const priced = priceCall(call, book.current());
    expect(priced.priceMissing).toBe(false);
    expect(priced.costMicroEur).toBeGreaterThan(0);
  });

  test("a price that more than triples stores a new row and posts a large change", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    posts.length = 0;
    const res = await syncPrices(deps(serve(f)));
    expect(res.changed).toEqual(["vertex/gemini-3.8-flash"]);
    expect(res.rejected).toEqual([]);
    const flash = await sql`
      select input_per_m::float8 as input from ai_price where model = 'gemini-3.8-flash'
        and effective_from <= ${new Date()} order by effective_from`;
    expect(flash.map((x) => x.input)).toEqual([0.75, 3]);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toStartWith("Large change: ");
    expect(posts[0]).toContain(
      "vertex/gemini-3.8-flash input price changed from 0.75 to 3 per million",
    );
  });

  test("a price that disappears is rejected: the old row stays and one post goes out", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    delete cost(f, "gemini-3.7-flash").input;
    const before = await rows();
    posts.length = 0;
    const res = await syncPrices(deps(serve(f)));
    expect(res.changed).toEqual([]);
    expect(res.rejected).toEqual(["vertex/gemini-3.7-flash"]);
    expect(await rows()).toEqual(before);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain("vertex/gemini-3.7-flash");
    expect(posts[0]).not.toContain("\u2014");
  });

  test("a price that drops to zero is rejected and the last good price kept", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    cost(f, "gemini-3.5-flash").output = 0;
    const before = await rows();
    posts.length = 0;
    const res = await syncPrices(deps(serve(f)));
    expect(res.rejected).toEqual(["vertex/gemini-3.5-flash"]);
    expect(await rows()).toEqual(before);
    expect(posts).toHaveLength(1);
  });

  test("unreachable or unreadable sources change nothing", async () => {
    const before = { prices: await rows(), fx: await fx() };
    const res = await syncPrices(deps(offline));
    expect(res).toEqual({ changed: [], rejected: [], fxChanged: false, sourceRead: false });
    expect({ prices: await rows(), fx: await fx() }).toEqual(before);

    logs.length = 0;
    const garbage = async () => "<html>maintenance</html>";
    expect(await syncPrices(deps(garbage))).toEqual({
      changed: [],
      rejected: [],
      fxChanged: false,
      sourceRead: false,
    });
    expect({ prices: await rows(), fx: await fx() }).toEqual(before);
    expect(logs.filter((l) => l.level === "warn").length).toBeGreaterThanOrEqual(2);
  });

  test("a new ECB rate replaces today's row", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    const res = await syncPrices(deps(serve(f, "1.2500")));
    expect(res.fxChanged).toBe(true);
    const rate = await fx();
    expect(rate).toHaveLength(1);
    expect(Number(rate[0]?.usd_to_eur)).toBeCloseTo(0.8, 10);
  });

  test("an ECB rate outside 0.5 to 2 EUR per USD is rejected: the last good rate stays, logged and posted", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    for (const usd of ["0.3000", "5.0000"]) {
      const before = await fx();
      posts.length = 0;
      logs.length = 0;
      const res = await syncPrices(deps(serve(f, usd)));
      expect(res.fxChanged).toBe(false);
      expect(await fx()).toEqual(before);
      expect(logs.some((l) => l.level === "error" && l.msg.includes("out of range"))).toBe(true);
      const rejected = posts.filter((p) => p.startsWith("ECB rate rejected"));
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toContain("the last good rate is kept");
      expect(rejected[0]).not.toContain("\u2014");
    }
  });

  test("a rate move above 2% is posted; a smaller one is not", async () => {
    const f = clone();
    cost(f, "gemini-3.8-flash").input = 3;
    const moves = () => posts.filter((p) => p.startsWith("USD to EUR rate moved"));
    posts.length = 0;
    // 1.25 to 1.26 USD per EUR is under 1%.
    await syncPrices(deps(serve(f, "1.2600")));
    expect(moves()).toEqual([]);
    posts.length = 0;
    // 1.26 to 1.30 is about 3.1%.
    await syncPrices(deps(serve(f, "1.3000")));
    expect(moves()).toEqual(["USD to EUR rate moved -3.1%: 1 USD was 0.7937 EUR, now 0.7692 EUR."]);
    // Back to the rate the next tests expect.
    await syncPrices(deps(serve(f, "1.2500")));
  });

  test("a search price in another currency is converted at the stored rate", async () => {
    const base = loadOverrides();
    const overrides: OverrideFile = {
      models: {
        "vertex/eur-model": {
          provider: "vertex",
          prices: {
            currency: "EUR",
            inputPerM: 1,
            cachedInputPerM: null,
            audioInputPerM: null,
            outputPerM: 2,
            longContext: null,
            perAudioSecond: null,
            perSearchQuery: null,
          },
        },
      },
      searchQuery: base.searchQuery,
    };
    // models.dev unreachable: hand prices are still stored, at the stored rate (0.8).
    await syncPrices({ ...deps(offline), overrides });
    const [row] = await sql`
      select per_search_query::float8 as q from ai_price where model = 'eur-model'`;
    expect(row?.q).toBeCloseTo(0.014 * 0.8, 12);
  });

  test("startup with every configured model priced loads them without syncing", async () => {
    const book = priceBook(db.db, logger);
    logs.length = 0;
    posts.length = 0;
    let fetched = 0;
    const counting = async (url: string) => {
      fetched++;
      return serve(fixture)(url);
    };
    const started = await priceStartup(deps(counting), book, ["vertex/gemini-3.8-flash"]);
    expect(book.current().prices.has("vertex/gemini-3.8-flash")).toBe(true);
    await started.settled;
    expect(fetched).toBe(0);
    expect(logs.filter((l) => l.level === "error")).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  test("startup syncs when a configured model has no stored price, then names what is still missing", async () => {
    const book = priceBook(db.db, logger);
    logs.length = 0;
    posts.length = 0;
    let fetched = 0;
    const counting = async (url: string) => {
      fetched++;
      return serve(fixture)(url);
    };
    const started = await priceStartup(deps(counting), book, [
      "vertex/gemini-3.8-flash",
      "vertex/x",
    ]);
    // Loaded before startup returns; the sync and the missing-price check follow in settled.
    expect(book.current().prices.has("vertex/gemini-3.8-flash")).toBe(true);
    await started.settled;
    expect(fetched).toBeGreaterThan(0);
    expect(logs.filter((l) => l.level === "error")).toHaveLength(1);
    // The sync may also post price changes; one post names what is still missing.
    const missing = posts.filter((p) => p.startsWith("No AI price"));
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("vertex/x");
    // vertex/x has no overrides entry: the post asks for one.
    expect(missing[0]).toContain("not in prices/overrides.json, so add an entry there");
    expect(missing[0]).not.toContain("gemini-3.8-flash");
    expect(missing[0]).not.toContain("\u2014");
  });

  test("a model added in a deploy is priced by the startup sync, with no post", async () => {
    // The stored table lacks one configured model, as after a deploy that adds it.
    await sql`delete from ai_price where provider = 'vertex' and model = 'gemini-3.8-flash'`;
    const book = priceBook(db.db, logger);
    logs.length = 0;
    posts.length = 0;
    const started = await priceStartup(deps(serve(fixture)), book, [
      "vertex/gemini-3.8-flash",
      "openai-compatible/glm-5.3",
    ]);
    expect(book.current().prices.has("vertex/gemini-3.8-flash")).toBe(false);
    await started.settled;
    expect(book.current().prices.has("vertex/gemini-3.8-flash")).toBe(true);
    expect(logs.filter((l) => l.level === "error")).toHaveLength(0);
    expect(posts.filter((p) => p.startsWith("No AI price"))).toEqual([]);
  });

  describe("the regional uplift and dated prices", () => {
    const usd = (inputPerM: number, outputPerM: number) => ({
      currency: "USD" as const,
      inputPerM,
      cachedInputPerM: null,
      audioInputPerM: null,
      outputPerM,
      longContext: null,
      perAudioSecond: null,
      perSearchQuery: null,
    });
    const eu = (d: ReturnType<typeof deps>) => ({ ...d, vertexLocation: "eu" });
    const stored = (model: string) =>
      sql`select input_per_m::float8 as input, output_per_m::float8 as output, effective_from, source
        from ai_price where model = ${model} order by effective_from`;
    const base = loadOverrides();

    test("eu prices are 10% above list on synced and hand Vertex prices, and not on other providers", async () => {
      const overrides: OverrideFile = {
        models: {
          "vertex/gemini-5-synced": {
            provider: "vertex",
            modelsDev: "google-vertex/gemini-3.8-flash",
          },
          "vertex/gemini-5-hand": { provider: "vertex", prices: usd(1, 10) },
          "vertex/text-embedding-9": { provider: "vertex", prices: usd(0.1, 0) },
          "openai-compatible/gemini-5-compat": {
            provider: "openai-compatible",
            prices: usd(1, 10),
          },
        },
        searchQuery: base.searchQuery,
      };
      await syncPrices({ ...eu(deps(serve(fixture))), overrides });
      expect((await stored("gemini-5-synced"))[0]).toMatchObject({ input: 0.825, output: 4.125 });
      expect((await stored("gemini-5-hand"))[0]).toMatchObject({ input: 1.1, output: 11 });
      expect((await stored("text-embedding-9"))[0]).toMatchObject({ input: 0.1 });
      expect((await stored("gemini-5-compat"))[0]).toMatchObject({ input: 1, output: 10 });
      // Same prices again: nothing new stored.
      const again = await syncPrices({ ...eu(deps(serve(fixture))), overrides });
      expect(again.changed).toEqual([]);
    });

    test("a dated price is stored ahead at its own time, uplifted, and the price in force stays the old one", async () => {
      const overrides: OverrideFile = {
        models: {
          "vertex/gemini-6-flash": {
            provider: "vertex",
            prices: usd(0.75, 3.75),
            schedule: [{ effectiveFrom: "2999-01-01T00:00:00+01:00", prices: usd(1.5, 7.5) }],
          },
        },
        searchQuery: base.searchQuery,
      };
      await syncPrices({ ...eu(deps(offline)), overrides });
      const rows = await stored("gemini-6-flash");
      expect(rows.map((r) => [r.input, r.output])).toEqual([
        [0.825, 4.125],
        [1.65, 8.25],
      ]);
      expect(new Date(rows[1]?.effective_from).toISOString()).toBe("2998-12-31T23:00:00.000Z");
      const book = priceBook(db.db, logger);
      await book.reload();
      expect(book.current().prices.get("vertex/gemini-6-flash")?.inputPerM).toBe(0.825);
      expect(book.current().history?.get("vertex/gemini-6-flash")).toHaveLength(2);
      // A second sync stores nothing.
      expect((await syncPrices({ ...eu(deps(offline)), overrides })).changed).toEqual([]);
    });

    test("once the date has passed the scheduled price holds against a models.dev price that lags", async () => {
      const overrides: OverrideFile = {
        models: {
          "vertex/gemini-7-flash": {
            provider: "vertex",
            modelsDev: "google-vertex/gemini-3.8-flash",
            schedule: [{ effectiveFrom: "2027-01-01T00:00:00+01:00", prices: usd(1.5, 7.5) }],
          },
        },
        searchQuery: base.searchQuery,
      };
      const at = (iso: string) => ({ ...eu(deps(serve(fixture))), now: () => new Date(iso) });
      // December: models.dev's introductory price, uplifted; January's row is stored ahead.
      await syncPrices({ ...at("2026-12-08T10:00:00Z"), overrides });
      // After the date the stored row is the one in force; the lagging models.dev price adds nothing.
      await syncPrices({ ...at("2027-01-03T10:00:00Z"), overrides });
      await syncPrices({ ...at("2027-01-04T10:00:00Z"), overrides });
      const rows = await stored("gemini-7-flash");
      expect(rows.map((r) => [r.input, new Date(r.effective_from).toISOString()])).toEqual([
        [0.825, "2026-12-08T10:00:00.000Z"],
        [1.65, "2026-12-31T23:00:00.000Z"],
      ]);
    });
  });
});
