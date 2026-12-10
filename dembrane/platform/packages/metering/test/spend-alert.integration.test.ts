import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Writable } from "node:stream";
import { createDb, migrate } from "@dembrane/db";
import { createModels } from "@dembrane/llm";
import { createLogger, withPayer } from "@dembrane/observability";
import postgres from "postgres";
import { accountSpend, type CostAlertMessage, logAccountSpend, runSpendAlert } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `metering_spend_alert_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

const id = (kind: string, n: number) => `${kind}000000-0000-4000-8000-00000000000${n}`;
const org = (n: number) => id("f1", n);
const account = (n: number) => id("f2", n);
const PRICED = account(1);
const SECOND = account(2);
const UNPRICED = account(3);
const PROJECT = id("f4", 3);

run("account AI spend alerts", () => {
  setDefaultTimeout(90_000);
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof postgres>;
  const lines: Record<string, unknown>[] = [];
  const sent: CostAlertMessage[] = [];
  const logger = createLogger(
    { service: "t", release: "r", env: "test", level: "info" },
    new Writable({
      write(c, _e, cb) {
        lines.push(JSON.parse(c.toString()));
        cb();
      },
    }),
  );
  const prices = new Map<string, number | null>([
    [PRICED, 100],
    [SECOND, 300],
    [UNPRICED, null],
  ]);
  const alert = (at: string, price = async (a: string) => prices.get(a) ?? null) =>
    runSpendAlert({
      db: database.db,
      logger,
      alerts: async (m) => void sent.push(m),
      monthlyPriceEur: price,
      pricePercent: 50,
      fallbackMonthlyEur: 200,
      now: () => new Date(at),
    });
  const spend = (
    who: string,
    euros: number,
    at: string,
    model = "gemini-flash",
    provider = "vertex",
  ) =>
    sql`insert into model_call (started_at, service, model_group, provider, model, kind, status, attempt, ms, billing_account_id, payer, cost_micro_eur)
      values (${at}, 'echo-worker', 'g', ${provider}, ${model}, 'generate', 'ok', 1, 1, ${who}, 'account', ${Math.round(euros * 1_000_000)})`;

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    for (const n of [1, 2, 3]) {
      await sql`insert into org (id, name) values (${org(n)}, ${`Org ${n}`})`;
      // Onboarding labels every organisation's account "Org billing".
      await sql`insert into billing_account (id, org_id, tier, label)
        values (${account(n)}, ${org(n)}, 'changemaker', 'Org billing')`;
      await sql`insert into workspace (id, org_id, name, billing_account_id)
        values (${id("f3", n)}, ${org(n)}, 'W', ${account(n)})`;
    }
    await sql`insert into project (id, name, language, is_conversation_allowed, workspace_id, created_at, updated_at)
      values (${PROJECT}, 'P', 'en', true, ${id("f3", 3)}, now(), now())`;
  });
  beforeEach(async () => {
    lines.length = 0;
    sent.length = 0;
    await sql`delete from model_call`;
    await sql`delete from free_usage`;
  });
  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("nothing is sent below half of the monthly price", async () => {
    await spend(PRICED, 49.99, "2026-12-08T09:00:00Z");
    await spend(PRICED, 80, "2026-11-30T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(0);
    expect(sent).toHaveLength(0);
  });

  test("one alert when the month reaches half of the price, and again next month", async () => {
    await spend(PRICED, 30, "2026-12-02T09:00:00Z");
    await spend(PRICED, 20, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(1);
    expect(sent[0]?.json.text).toBe(
      `AI spend for Org 1 (organisation ${org(1)}, account ${PRICED}): EUR 50.00 in 2026-12, 50% of the EUR 100.00 it pays a month (alert at 50%). By model: vertex/gemini-flash EUR 50.00.`,
    );
    await spend(PRICED, 200, "2026-12-09T09:00:00Z");
    expect(await alert("2026-12-08T12:15:00Z")).toBe(0);
    expect(await alert("2026-12-20T12:00:00Z")).toBe(0);
    await spend(PRICED, 60, "2027-01-03T09:00:00Z");
    expect(await alert("2027-01-03T12:00:00Z")).toBe(1);
    expect(sent).toHaveLength(2);
  });

  test("two runs at once send one alert", async () => {
    await spend(PRICED, 60, "2026-12-08T09:00:00Z");
    const counts = await Promise.all([
      alert("2026-12-08T12:00:00Z"),
      alert("2026-12-08T12:00:00Z"),
    ]);
    expect(counts[0] + counts[1]).toBe(1);
  });

  test("a month that crosses in its last minutes is still reported", async () => {
    await spend(PRICED, 60, "2026-12-31T23:55:00Z");
    expect(await alert("2027-01-01T00:00:00Z")).toBe(1);
    expect(sent[0]?.json.text).toContain("in 2026-12");
  });

  test("spend is broken down by organisation, provider and model", async () => {
    await spend(PRICED, 40, "2026-12-03T09:00:00Z");
    await spend(PRICED, 15, "2026-12-04T09:00:00Z", "glm", "openai-compatible");
    await spend(PRICED, 5, "2026-12-05T09:00:00Z", "gemini-pro");
    await spend(SECOND, 7, "2026-12-05T09:00:00Z");
    const rows = await accountSpend(
      database.db,
      new Date("2026-12-01T00:00:00Z"),
      new Date("2027-01-01T00:00:00Z"),
    );
    expect(rows.map((r) => [r.orgId, r.provider, r.model, r.costMicroEur])).toEqual([
      [org(1), "vertex", "gemini-flash", 40_000_000],
      [org(1), "openai-compatible", "glm", 15_000_000],
      [org(1), "vertex", "gemini-pro", 5_000_000],
      [org(2), "vertex", "gemini-flash", 7_000_000],
    ]);
    await alert("2026-12-08T12:00:00Z");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.json.text).toEndWith(
      "By model: vertex/gemini-flash EUR 40.00, openai-compatible/glm EUR 15.00, vertex/gemini-pro EUR 5.00.",
    );
    await logAccountSpend(database.db, logger, new Date("2026-12-08T00:00:00Z"));
    const report = lines.filter((l) => l.signal === "metering.account_spend");
    expect(report.map((l) => [l.org_id, l.provider, l.model, l.eur, l.month])).toEqual([
      [org(1), "vertex", "gemini-flash", 40, "2026-12"],
      [org(1), "openai-compatible", "glm", 15, "2026-12"],
      [org(1), "vertex", "gemini-pro", 5, "2026-12"],
      [org(2), "vertex", "gemini-flash", 7, "2026-12"],
    ]);
  });

  test("without a monthly price the monthly reference applies, once a month", async () => {
    await spend(UNPRICED, 60, "2026-12-07T09:00:00Z");
    await spend(UNPRICED, 39.99, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(0);
    await spend(UNPRICED, 0.01, "2026-12-08T13:00:00Z");
    expect(await alert("2026-12-08T14:00:00Z")).toBe(1);
    expect(sent[0]?.json.text).toContain(
      "EUR 100.00 in 2026-12, 50% of EUR 200.00, the monthly reference for an account without a monthly price (alert at 50%).",
    );
    await spend(UNPRICED, 40, "2026-12-09T13:00:00Z");
    expect(await alert("2026-12-09T14:00:00Z")).toBe(0);
    await spend(UNPRICED, 100, "2027-01-04T09:00:00Z");
    expect(await alert("2027-01-04T12:00:00Z")).toBe(1);
  });

  test("the alert names the organisation, and the account's label without one", async () => {
    await spend(PRICED, 60, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(1);
    expect(sent[0]?.json.text).toStartWith(`AI spend for Org 1 (organisation ${org(1)},`);
    const LABELLED = account(4);
    await sql`insert into billing_account (id, tier, label) values (${LABELLED}, 'changemaker', 'Studio account')`;
    await spend(LABELLED, 100, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(1);
    expect(sent[1]?.json.text).toStartWith(
      `AI spend for Studio account (organisation none, account ${LABELLED}):`,
    );
  });

  test("an account with a price is not judged by the monthly reference", async () => {
    await spend(SECOND, 149, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(0);
  });

  test("one account whose price cannot be read does not hold back the others", async () => {
    await spend(PRICED, 60, "2026-12-08T09:00:00Z");
    await spend(UNPRICED, 100, "2026-12-08T09:00:00Z");
    const count = await alert("2026-12-08T12:00:00Z", async (a) => {
      if (a === PRICED) throw new Error("read failed");
      return null;
    });
    expect(count).toBe(1);
    expect(sent[0]?.json.text).toContain(UNPRICED);
  });

  test("model, embedding and speech calls go ahead however high the spend", async () => {
    await spend(UNPRICED, 100_000, "2026-12-08T09:00:00Z");
    expect(await alert("2026-12-08T12:00:00Z")).toBe(1);
    const asked: string[] = [];
    const models = createModels({
      provider: "openai-compatible",
      openaiCompatible: {
        baseUrl: "http://fake",
        apiKey: "k",
        transcriptionModel: "w",
        fetch: (async (input: string | URL | Request) => {
          asked.push(new URL(input instanceof Request ? input.url : input).pathname);
          return new Response("{}", { status: 400 });
        }) as unknown as typeof fetch,
      },
      vertexProject: "p",
      vertexLocation: "l",
      groups: { text_fast: ["m"], multi_modal_fast: ["m"], multi_modal_pro: ["m"] },
      embeddingModel: "e",
      embeddingLocation: "l",
      embeddingDimensions: 3,
    });
    // The fake provider refuses everything, so each call fails there, after being sent.
    await withPayer({ ref: "project", id: PROJECT }, async () => {
      await Promise.allSettled([
        models.model("text_fast").doGenerate({ prompt: [] }),
        models.embedding().model.doEmbed({ values: ["x"] }),
        models.speechToText?.transcribe(new Uint8Array([1])),
      ]);
    });
    expect(asked.sort()).toEqual(["/audio/transcriptions", "/chat/completions", "/embeddings"]);
  });
});
