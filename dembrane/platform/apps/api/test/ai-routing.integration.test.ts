import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { generateTitle } from "@dembrane/chats";
import {
  buildSpeechKit,
  type SpeechRouter,
  speechKits,
  withTranscriber,
} from "@dembrane/conversations";
import { connect, createDb, type Db, migrate } from "@dembrane/db";
import {
  completerIdentity,
  decide,
  type Job,
  type LlmSettings,
  type ProviderKit,
  profileForProvider,
  STUB_VERTEX_AUTH,
  wireStubs,
} from "@dembrane/llm";
import {
  aiRouting,
  modelCallRecorder,
  modelCallTable,
  type PriceRow,
  priceBook,
  runProviderCheck,
  syncPrices,
} from "@dembrane/metering";
import { createLogger, type Payer, withPayer } from "@dembrane/observability";
import { generateText, streamText } from "ai";
import type postgres from "postgres";
import modelsDev from "../../../packages/metering/test/fixtures/models-dev.json";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `api_ai_routing_${process.pid}`;

const SETTINGS: LlmSettings = {
  provider: "openai-compatible",
  providers: ["scaleway", "google"],
  baseUrl: "https://scaleway.e2e.test/v1",
  apiKey: "k",
  searchGrounding: true,
  textFast: ["gemini-a"],
  multiModalFast: ["gemini-a"],
  multiModalPro: ["gemini-a"],
  compatTextFast: ["glm-5.3"],
  compatMultiModalFast: ["glm-5.3"],
  compatMultiModalPro: ["glm-5.3"],
  vertexProject: "p",
  vertexLocation: "eu",
  embeddingModel: "text-embedding-004",
  compatEmbeddingModel: "qwen3-embedding-8b",
  embeddingLocation: "europe-west4",
  embeddingDimensions: 8,
};
const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00, ...new Array(2000).fill(1)]);

// What every model call of the fakes is priced at; the recorder holds rows until it has prices.
const price = (provider: string, model: string): [string, PriceRow] => [
  `${provider}/${model}`,
  {
    id: 1,
    provider,
    model,
    source: "override",
    effectiveFrom: new Date("2026-01-01T00:00:00Z"),
    currency: "EUR",
    inputPerM: 1,
    cachedInputPerM: null,
    audioInputPerM: null,
    outputPerM: 1,
    longContext: null,
    perAudioSecond: 1,
    perSearchQuery: 1,
  },
];
const prices = {
  current: () => ({
    prices: new Map([
      price("vertex", "gemini-a"),
      price("vertex", "text-embedding-004"),
      price("openai-compatible", "glm-5.3"),
      price("openai-compatible", "whisper-large-v3"),
      price("openai-compatible", "qwen3-embedding-8b"),
    ]),
    usdToEur: 1,
  }),
};

run("four projects in one process: each provider for both jobs, and each job on its own", () => {
  setDefaultTimeout(120_000);
  let sql: postgres.Sql;
  let db: Db;
  let close: () => Promise<void>;
  let kit: ProviderKit;
  let speech: SpeechRouter;
  let recorder: ReturnType<typeof modelCallRecorder>;

  // Each project's work carries its own marker, so the stubs can tell whose request they see.
  type World = { marker: string; project: string; org: string };
  // S: Scaleway for both jobs. G: Google for both. T: Google hears the audio, Scaleway reads the text.
  // A: Scaleway hears the audio, Google reads the text.
  const S = { marker: "marker-scaleway-project" } as World;
  const G = { marker: "marker-google-project" } as World;
  const T = { marker: "marker-hear-on-google" } as World;
  const A = { marker: "marker-read-on-google" } as World;
  const KEYS = { s: S, g: G, t: T, a: A } as const;
  /** What each world chose for each job. */
  const CHOICE = {
    s: { transcription: null, analysis: null },
    g: { transcription: "google", analysis: "google" },
    t: { transcription: "google", analysis: null },
    a: { transcription: null, analysis: "google" },
  } as const;
  /** The marker one feature carries, so the stubs can tell whose request of which job they see. */
  const markOf = (w: World, job: Job) => `${w.marker}-${job}`;
  const wire = wireStubs({
    text: '{"corrected_transcript":"heard","note":"","verdict":"x"}',
    speech: "heard",
    vertexGuard: (r) => {
      // The Vertex stub throws if it ever sees a request that was not meant for Google.
      for (const bad of [S.marker, markOf(T, "analysis"), markOf(A, "transcription")])
        if (r.body.includes(bad)) throw new Error(`a request for ${bad} reached Vertex`);
    },
  });
  const ids: Record<string, Record<"s" | "g" | "t" | "a", string>> = {};

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    sql = connect(url, { max: 2, onnotice: () => {} });
    const made = createDb({ url, poolMax: 4 });
    db = made.db;
    close = made.close;

    // One organisation that allows both; project S stays on Scaleway, project G chose Google.
    const orgId = randomUUID();
    await sql`insert into org (id, name, ai_transcription_providers, ai_analysis_providers, ai_transcription_default, ai_analysis_default)
      values (${orgId}, 'both', array['scaleway','google'], array['scaleway','google'], 'scaleway', 'scaleway')`;
    // The account's history, which the daily check reads again independently of the call log.
    const both = {
      enabled: { transcription: ["scaleway", "google"], analysis: ["scaleway", "google"] },
      defaults: { transcription: "scaleway", analysis: "scaleway" },
    };
    await sql`insert into account_event (id, org_id, actor_kind, type, subject_type, subject_id, detail, created_at)
      values (${randomUUID()}, ${orgId}, 'staff', 'ai_providers.changed', 'org', ${orgId}, ${sql.json({ before: null, after: both } as never)}, now() - interval '2 hours')`;
    const accountId = randomUUID();
    await sql`insert into billing_account (id, tier, org_id) values (${accountId}, 'paid', ${orgId})`;
    const workspaceId = randomUUID();
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspaceId}, 'w', ${orgId}, ${accountId})`;
    S.org = G.org = T.org = A.org = orgId;
    for (const key of ["s", "g", "t", "a"] as const) {
      const who = KEYS[key];
      const choice = CHOICE[key];
      const project = randomUUID();
      who.project = project;
      await sql`insert into project (id, is_conversation_allowed, workspace_id, ai_transcription_provider, ai_analysis_provider) values (${project}, true, ${workspaceId}, ${choice.transcription}, ${choice.analysis})`;
      for (const job of ["transcription", "analysis"] as const)
        if (choice[job])
          await sql`insert into account_event (id, org_id, actor_kind, type, subject_type, subject_id, detail, created_at)
            values (${randomUUID()}, ${orgId}, 'customer', 'project.ai_provider.changed', 'project', ${project}, ${sql.json({ job, before: null, after: choice[job] } as never)}, now() - interval '1 hour')`;
      const conversation = randomUUID();
      await sql`insert into conversation (id, project_id, ai_transcription_provider) values (${conversation}, ${project}, ${choice.transcription === "google" ? "google" : "scaleway"})`;
      const chat = randomUUID();
      await sql`insert into project_chat (id, project_id) values (${chat}, ${project})`;
      const agent = randomUUID();
      await sql`insert into project_agentic_run (id, project_id) values (${agent}, ${project})`;
      const [report] = await sql<
        { id: string }[]
      >`insert into project_report (project_id) values (${project}) returning id::text as id`;
      const loop = randomUUID();
      await sql`insert into agent_loop (id, project_id, expires_at) values (${loop}, ${project}, now() + interval '1 day')`;
      const artifact = randomUUID();
      await sql`insert into conversation_artifact (id, conversation_id) values (${artifact}, ${conversation})`;
      const scope = randomUUID();
      const analysisRun = randomUUID();
      await sql`insert into analysis_scope (id, project_id, kind, scope_key, recipe_id) values (${scope}, ${project}, 'producer', 'k', 'r')`;
      await sql`insert into analysis_run (id, project_id, scope_id, recipe_id, definition, request_order, idempotency_key, mode, recipe_version, request_fingerprint, status, attempt, epoch, hash_version, writer_fence)
        values (${analysisRun}, ${project}, ${scope}, 'r', '{}'::json, 1, 'k', 'refresh', '1', 'fp', 'queued', 0, 0, 'c14n-v1', 0)`;
      const set = (name: string, id: string) => {
        ids[name] = { ...(ids[name] ?? {}), [key]: id } as Record<"s" | "g" | "t" | "a", string>;
      };
      set("project", project);
      set("conversation", conversation);
      set("chat", chat);
      set("agent_run", agent);
      set("report", report?.id as string);
      set("canvas", loop);
      set("popcorn_loop", loop);
      set("verify_artifact", artifact);
      set("analysis_run", analysisRun);
      set("workspace", workspaceId);
    }

    recorder = modelCallRecorder({
      sink: modelCallTable(db),
      logger,
      service: "echo-worker",
      prices,
      flushMs: 60_000,
    });
    const hooks = {
      observe: recorder.observe,
      attemptsPerDeployment: 1,
      backoffMs: 0,
      sleep: async () => {},
      transport: { vertex: { fetch: wire.vertex, ...STUB_VERTEX_AUTH }, compatFetch: wire.compat },
    };
    const ai = aiRouting({ settings: SETTINGS, db, hooks, resolverOptions: { ttlMs: 0 } });
    kit = ai.kit;
    speech = {
      default: ai.policy.default,
      kits: Object.fromEntries(
        ai.policy.providers.map((id) => [
          id,
          buildSpeechKit({
            settings: SETTINGS,
            profile: profileForProvider(SETTINGS, id),
            hooks,
            logger,
            withFinal: true,
          }),
        ]),
      ),
      decide: (who) => decide(ai.resolver, ai.policy, "transcription", who),
    };
  });

  afterAll(async () => {
    await sql?.end();
    await close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  /** The model entry points of every feature, under the payer scope each one runs in. */
  const features: {
    name: string;
    payer: string;
    /** Which of the account's two choices decides where the call goes. */
    job: Job;
    run: (m: string, kit: ProviderKit, who: Payer) => Promise<unknown>;
  }[] = [
    {
      name: "live transcription of each piece of audio",
      payer: "conversation",
      job: "transcription",
      run: (m, _k, who) =>
        withTranscriber(speech, who, speech.kits.scaleway?.transcriber as never, (t) =>
          t.transcribe({ audio: mp3, language: "en", customGuidancePrompt: m }),
        ),
    },
    {
      name: "conversation summary, title and tags",
      payer: "conversation",
      job: "analysis",
      run: (m, k) =>
        generateText({ model: k.models.model("multi_modal_pro"), prompt: `summary ${m}` }),
    },
    {
      name: "chat title",
      payer: "chat",
      job: "analysis",
      run: (m, k) => generateTitle(k.models, `question ${m}`, "en"),
    },
    {
      name: "chat reply, streamed",
      payer: "chat",
      job: "analysis",
      run: async (m, k) => {
        const s = streamText({ model: k.models.model("multi_modal_pro"), prompt: `reply ${m}` });
        for await (const _ of s.textStream) void _;
      },
    },
    {
      name: "agentic run turn",
      payer: "agent_run",
      job: "analysis",
      run: async (m, k) => {
        const s = streamText({ model: k.models.model("text_fast"), prompt: `turn ${m}` });
        for await (const _ of s.textStream) void _;
      },
    },
    {
      name: "report summary",
      payer: "report",
      job: "analysis",
      run: (m, k) => k.completer.complete({ group: "multi_modal_pro", user: `report ${m}` }),
    },
    {
      name: "map title",
      payer: "project",
      job: "analysis",
      run: (m, k) =>
        k.completer.complete({ group: "multi_modal_fast", user: `title ${m}`, thinkingBudget: 0 }),
    },
    {
      name: "analysis recipe",
      payer: "analysis_run",
      job: "analysis",
      run: (m, k) =>
        k.completer.complete({
          group: "multi_modal_fast",
          user: `recipe ${m}`,
          jsonSchema: { type: "object" },
        }),
    },
    {
      name: "embeddings of analysis objects",
      payer: "analysis_run",
      job: "analysis",
      run: async (m, k) => {
        await k.embedder.embed(`argument ${m}`);
        await k.models.embedding().model.doEmbed({ values: [`argument ${m}`] });
        await k.embedder.identity?.();
      },
    },
    {
      name: "verify",
      payer: "verify_artifact",
      job: "analysis",
      run: (m, k) =>
        generateText({ model: k.models.model("multi_modal_pro"), prompt: `verify ${m}` }),
    },
    {
      name: "canvas tick",
      payer: "canvas",
      job: "analysis",
      run: (m, k) => k.completer.complete({ group: "multi_modal_fast", user: `canvas ${m}` }),
    },
    {
      name: "popcorn tick",
      payer: "popcorn_loop",
      job: "analysis",
      run: (m, k) => k.completer.complete({ group: "multi_modal_fast", user: `popcorn ${m}` }),
    },
    {
      name: "model identity recorded with a run",
      payer: "project",
      job: "analysis",
      run: (_m, k) => completerIdentity(k.completer, "multi_modal_fast"),
    },
  ];

  test("every feature's model path reaches the provider its project chose for that job, and no other", async () => {
    for (const f of features) {
      for (const key of ["s", "g", "t", "a"] as const) {
        const who = KEYS[key];
        const payer = { ref: f.payer, id: ids[f.payer]?.[key] } as Payer;
        await withPayer(payer, () => f.run(markOf(who, f.job), kit, payer));
      }
    }
    await recorder.flush();

    // The wire: Google's endpoints saw only what was meant for Google; Scaleway's only the rest.
    const seenBy = (side: "vertex" | "compat", marker: string) =>
      wire.seen[side].filter((r) => r.body.includes(marker)).length;
    expect(wire.seen.vertex.length).toBeGreaterThan(5);
    expect(wire.seen.compat.length).toBeGreaterThan(5);
    for (const key of ["s", "g", "t", "a"] as const) {
      for (const job of ["transcription", "analysis"] as const) {
        const onGoogle = CHOICE[key][job] === "google";
        const mark = markOf(KEYS[key], job);
        expect([key, job, "vertex", seenBy("vertex", mark) > 0]).toEqual([
          key,
          job,
          "vertex",
          onGoogle,
        ]);
        // Whisper's request carries the audio, not the guidance text: for audio the call log below says.
        if (job === "analysis")
          expect([key, job, "compat", seenBy("compat", mark) > 0]).toEqual([
            key,
            job,
            "compat",
            !onGoogle,
          ]);
      }
    }

    // The database: every row names the job, the provider that answered and the one the policy chose,
    // and no row for a job on Scaleway names Vertex.
    const rows = await sql<
      {
        project_id: string;
        provider: string;
        routed_provider: string;
        routing_job: string;
        routing_reason: string;
        organisation_id: string;
      }[]
    >`select project_id::text, provider, routed_provider, routing_job, routing_reason, organisation_id::text from model_call`;
    for (const key of ["s", "g", "t", "a"] as const) {
      for (const job of ["transcription", "analysis"] as const) {
        const own = rows.filter((r) => r.project_id === KEYS[key].project && r.routing_job === job);
        expect([key, job, own.length > 0]).toEqual([key, job, true]);
        const google = CHOICE[key][job] === "google";
        expect(
          own.every((r) =>
            google
              ? r.provider === "vertex" && r.routed_provider === "google"
              : r.provider === "openai-compatible" && r.routed_provider === "scaleway",
          ),
        ).toBe(true);
        // Why: the project's own choice, or the account's default where it chose nothing.
        expect(new Set(own.map((r) => r.routing_reason))).toEqual(
          new Set([google ? "project" : "account-default"]),
        );
      }
    }
    expect(rows.every((r) => r.organisation_id === S.org)).toBe(true);
    expect(
      rows.every((r) => r.routing_job === "transcription" || r.routing_job === "analysis"),
    ).toBe(true);
    expect(
      await sql`select 1 from model_call where provider = 'vertex' and project_id = ${S.project}`,
    ).toHaveLength(0);
    // The daily check reads the account's history again and finds every Google call of every job meant.
    expect(
      await runProviderCheck({
        db,
        logger,
        alerts: null,
        now: () => new Date(Date.now() + 60_000),
        lagMs: 0,
        defaultProvider: "scaleway",
      }),
    ).toMatchObject({ leaks: 0 });
  });

  test("project setup has no project yet: it follows the account's default, and its search lookup is off for a Scaleway default", async () => {
    const workspace = { ref: "workspace", id: ids.workspace?.s as string } as const;
    const before = wire.seen.vertex.length;
    await withPayer(workspace, () =>
      kit.completer.complete({ group: "multi_modal_fast", user: "setup marker-setup" }),
    );
    expect(wire.seen.vertex.length).toBe(before);
    expect(wire.seen.compat.at(-1)?.body).toContain("marker-setup");
    expect(await withPayer(workspace, () => kit.completer.grounds?.())).toBe(false);
  });

  test("search grounding follows the analysis choice: Google for G and A, refused for S and T", async () => {
    const ground = (who: World, key: "s" | "g" | "t" | "a") =>
      withPayer({ ref: "project", id: ids.project?.[key] as string }, () =>
        kit.completer.complete({
          group: "multi_modal_fast",
          user: `check ${who.marker}`,
          googleSearch: true,
        }),
      );
    const seen = wire.seen.vertex.length;
    await expect(ground(S, "s")).rejects.toThrow(/search grounding/);
    expect(wire.seen.vertex.length).toBe(seen);
    expect((await ground(G, "g")).text).toContain("heard");
    // T hears on Google but reads on Scaleway: its analysis never grounds; A reads on Google.
    await expect(ground(T, "t")).rejects.toThrow(/search grounding/);
    expect((await ground(A, "a")).text).toContain("heard");
    const groundsFor = (key: "s" | "g" | "t" | "a") =>
      withPayer({ ref: "project", id: ids.project?.[key] as string }, () =>
        kit.completer.grounds?.(),
      );
    expect(await groundsFor("s")).toBe(false);
    expect(await groundsFor("g")).toBe(true);
    expect(await groundsFor("t")).toBe(false);
    expect(await groundsFor("a")).toBe(true);
  });

  test("a call with no payer, or an internal one, goes to the default provider", async () => {
    const before = wire.seen.vertex.length;
    await kit.completer.complete({ group: "text_fast", user: "no payer marker-x" });
    await withPayer({ internal: "demo_build" }, () =>
      kit.completer.complete({ group: "text_fast", user: "internal marker-y" }),
    );
    expect(wire.seen.vertex.length).toBe(before);
  });

  test("the Google project moves its analysis back to Scaleway and the very next call goes there; its audio stays", async () => {
    const before = wire.seen.vertex.length;
    await sql`update project set ai_analysis_provider = 'scaleway' where id = ${G.project}`;
    await withPayer({ ref: "project", id: G.project }, () =>
      kit.completer.complete({ group: "text_fast", user: `after the switch ${G.marker}` }),
    );
    expect(wire.seen.vertex.length).toBe(before);
    expect(wire.seen.compat.at(-1)?.body).toContain("after the switch");
    // Its next piece of audio still goes to Google.
    const conversation = { ref: "conversation", id: ids.conversation?.g as string } as Payer;
    await withPayer(conversation, () =>
      withTranscriber(speech, conversation, speech.kits.scaleway?.transcriber as never, (t) =>
        t.transcribe({ audio: mp3, language: "en", customGuidancePrompt: "still-on-google" }),
      ),
    );
    expect(wire.seen.vertex.at(-1)?.body).toContain("still-on-google");
  });
});

// The same two providers with a catalog of models to choose among, priced by the real price
// pipeline: overrides.json and the models.dev fixture are synced into ai_price and read back.
const CATALOG: LlmSettings = {
  ...SETTINGS,
  textFast: ["gemini-3.8-flash"],
  multiModalFast: ["gemini-3.8-flash"],
  multiModalPro: ["gemini-3.8-flash"],
  googleFastModels: ["gemini-3.8-flash", "gemini-4-neon"],
  googleSmartModels: ["gemini-3.8-flash", "gemini-4-neon"],
  googleTranscriptionModels: ["gemini-3.8-flash", "gemini-4-neon"],
  scalewayFastModels: ["deepseek-v4.1-flash-1017", "glm-5.3", "qwen3.5-397b-a17b"],
  scalewaySmartModels: ["glm-5.3", "deepseek-v4.1-flash-1017", "qwen3.5-397b-a17b"],
  scalewayTranscriptionModels: ["whisper-large-v3"],
};
const ECB = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube><Cube time='2026-12-01'><Cube currency='USD' rate='1.25'/></Cube></Cube>
</gesmes:Envelope>`;
// 1 USD = 0.8 EUR at the rate above. The stubs answer every call with 3 tokens in and 2 out.
const USD_TO_EUR = 0.8;
const IN = 3;
const OUT = 2;

run("the models an account chose are the models called, recorded and priced, per tier", () => {
  setDefaultTimeout(120_000);
  let sql: postgres.Sql;
  let db: Db;
  let close: () => Promise<void>;
  let kit: ProviderKit;
  let speech: SpeechRouter;
  let recorder: ReturnType<typeof modelCallRecorder>;
  const name = `${dbName}_models`;
  const wire = wireStubs({
    text: '{"corrected_transcript":"heard","note":"","verdict":"x","ok":true}',
    // Neon is down in the fallback test: the group's own model answers in its place.
    vertexStatusFor: (r) => (down.neon && r.url.includes("gemini-4-neon") ? 503 : undefined),
    compatStatusFor: (r) =>
      down.deepseek && r.body.includes('"model":"deepseek-v4.1-flash-1017"') ? 503 : undefined,
  });
  const down = { neon: false, deepseek: false };

  const WORLD = {} as Record<
    "google" | "scaleway",
    { org: string; project: string; conversation: string }
  >;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.unsafe(`create database ${name}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${name}`;
    await migrate(url, { appEnv: "test" });
    sql = connect(url, { max: 2, onnotice: () => {} });
    const made = createDb({ url, poolMax: 4 });
    db = made.db;
    close = made.close;

    for (const provider of ["google", "scaleway"] as const) {
      const org = randomUUID();
      await sql`insert into org (id, name, ai_transcription_providers, ai_analysis_providers, ai_transcription_default, ai_analysis_default)
        values (${org}, ${provider}, array['scaleway','google'], array['scaleway','google'], ${provider}, ${provider})`;
      const account = randomUUID();
      await sql`insert into billing_account (id, tier, org_id) values (${account}, 'paid', ${org})`;
      const workspace = randomUUID();
      await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspace}, 'w', ${org}, ${account})`;
      const project = randomUUID();
      await sql`insert into project (id, is_conversation_allowed, workspace_id) values (${project}, true, ${workspace})`;
      const conversation = randomUUID();
      await sql`insert into conversation (id, project_id, ai_transcription_provider) values (${conversation}, ${project}, ${provider})`;
      WORLD[provider] = { org, project, conversation };
    }

    // The real price pipeline: overrides.json and models.dev (the fixture), then read back.
    await syncPrices({
      db,
      fetchText: async (u) => (u.includes("ecb") ? ECB : JSON.stringify(modelsDev)),
      logger,
      alerts: async () => {},
      modelsDevUrl: "https://models.dev.test/api.json",
      vertexLocation: "global",
      ecbUrl: "https://ecb.test/daily.xml",
      now: () => new Date(),
    });
    const book = priceBook(db, logger);
    await book.reload();
    recorder = modelCallRecorder({
      sink: modelCallTable(db),
      logger,
      service: "echo-worker",
      prices: book,
      flushMs: 60_000,
    });
    const hooks = {
      observe: recorder.observe,
      attemptsPerDeployment: 1,
      backoffMs: 0,
      sleep: async () => {},
      transport: { vertex: { fetch: wire.vertex, ...STUB_VERTEX_AUTH }, compatFetch: wire.compat },
    };
    // The default resolver cache: a saved model applies to the next call all the same.
    const ai = aiRouting({ settings: CATALOG, db, hooks });
    kit = ai.kit;
    const built = speechKits({
      providers: ai.policy.providers,
      profileOf: ai.profileOf,
      build: (profile) =>
        buildSpeechKit({ settings: CATALOG, profile, hooks, logger, withFinal: false }),
    });
    speech = {
      default: ai.policy.default,
      kits: built.kits,
      kitFor: built.kitFor,
      decide: (who) => decide(ai.resolver, ai.policy, "transcription", who),
    };
  });

  afterAll(async () => {
    await sql?.end();
    await close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.end();
  });

  type Slot = "transcription" | "fast" | "smart";
  const choose = (provider: "google" | "scaleway", slot: Slot, model: string | null) => {
    const org = WORLD[provider].org;
    return slot === "fast"
      ? sql`update org set ai_fast_model = ${model} where id = ${org}`
      : slot === "smart"
        ? sql`update org set ai_smart_model = ${model} where id = ${org}`
        : sql`update org set ai_transcription_model = ${model} where id = ${org}`;
  };
  const projectPayer = (p: "google" | "scaleway"): Payer => ({
    ref: "project",
    id: WORLD[p].project,
  });
  /** What popcorn, summaries, the map, canvas and suggestions ask for: the two fast groups. */
  const fastCalls = async (p: "google" | "scaleway", marker: string) => {
    const who = projectPayer(p);
    await withPayer(who, () =>
      kit.completer.complete({
        group: "multi_modal_fast",
        user: `popcorn ${marker}`,
        jsonSchema: { type: "object" },
      }),
    );
    await withPayer(who, () =>
      generateText({ model: kit.models.model("text_fast"), prompt: `final edit ${marker}` }),
    );
    await recorder.flush();
  };
  /** What a chat reply and a report ask for: the pro group, as a model and as a completer. */
  const smartCalls = async (p: "google" | "scaleway", marker: string) => {
    const who = projectPayer(p);
    await withPayer(who, () =>
      generateText({ model: kit.models.model("multi_modal_pro"), prompt: `chat ${marker}` }),
    );
    await withPayer(who, () =>
      kit.completer.complete({ group: "multi_modal_pro", user: `report ${marker}` }),
    );
    await recorder.flush();
  };
  const transcribe = async (p: "google" | "scaleway", marker: string) => {
    const who: Payer = { ref: "conversation", id: WORLD[p].conversation };
    await withPayer(who, () =>
      withTranscriber(speech, who, speech.kits.scaleway?.transcriber as never, (t) =>
        t.transcribe({ audio: mp3, language: "en", customGuidancePrompt: marker }),
      ),
    );
    await recorder.flush();
  };
  type Row = {
    model_group: string;
    model: string;
    routing_model: string | null;
    routed_provider: string;
    provider: string;
    status: string;
    price_missing: boolean;
    price_id: number | null;
    cost_micro_eur: number;
    fallback: boolean;
  };
  const FAST = ["text_fast", "multi_modal_fast"];
  const SMART = ["multi_modal_pro"];
  const rowsOf = async (p: "google" | "scaleway", job: Job, groups?: string[]) =>
    (
      await sql<
        Row[]
      >`select model_group, model, routing_model, routed_provider, provider, status, price_missing, price_id::int,
      cost_micro_eur::int, fallback from model_call
      where project_id = ${WORLD[p].project} and routing_job = ${job} and kind <> 'embed' order by started_at, id`
    ).filter((r) => !groups || groups.includes(r.model_group));
  const priceId = async (provider: string, model: string): Promise<number | null> =>
    (
      await sql<
        { id: number }[]
      >`select id::int from ai_price where provider = ${provider} and model = ${model} and effective_from <= now() order by effective_from desc limit 1`
    )[0]?.id ?? null;

  test("the catalog's models are all priced before anyone chooses them", async () => {
    for (const [provider, model] of [
      ["vertex", "gemini-3.8-flash"],
      ["vertex", "gemini-4-neon"],
      ["openai-compatible", "glm-5.3"],
      ["openai-compatible", "deepseek-v4.1-flash-1017"],
      ["openai-compatible", "qwen3.5-397b-a17b"],
      ["openai-compatible", "whisper-large-v3"],
    ] as const)
      expect([model, typeof (await priceId(provider, model))]).toEqual([model, "number"]);
  });

  test("on Google the fast calls run on the fast model and the chat and report calls on the smart one, each recorded and priced on its own", async () => {
    await choose("google", "fast", "gemini-4-neon");
    await choose("google", "smart", null);
    await fastCalls("google", "fast-marker");
    await smartCalls("google", "smart-marker");
    const neon = await priceId("vertex", "gemini-4-neon");
    const flash = await priceId("vertex", "gemini-3.8-flash");
    const fast = await rowsOf("google", "analysis", FAST);
    expect(fast.map((r) => r.model_group).sort()).toEqual(["multi_modal_fast", "text_fast"]);
    for (const r of fast)
      expect(r).toMatchObject({
        model: "gemini-4-neon",
        routing_model: "gemini-4-neon",
        provider: "vertex",
        routed_provider: "google",
        status: "ok",
        price_missing: false,
        price_id: neon,
        // USD 3 in and 15 out per million, at 0.8 EUR to the dollar, rounded up.
        cost_micro_eur: Math.ceil((IN * 3 + OUT * 15) * USD_TO_EUR),
      });
    const smart = await rowsOf("google", "analysis", SMART);
    expect(smart).toHaveLength(2);
    for (const r of smart)
      expect(r).toMatchObject({
        model: "gemini-3.8-flash",
        routing_model: "gemini-3.8-flash",
        price_missing: false,
        price_id: flash,
        cost_micro_eur: Math.ceil((IN * 0.75 + OUT * 3.75) * USD_TO_EUR),
      });
    // On the wire: the fast prompts went to Neon, the chat and report prompts to Flash.
    const sent = (marker: string) =>
      wire.seen.vertex.filter((r) => r.body.includes(marker)).map((r) => r.url);
    expect(sent("popcorn fast-marker").every((u) => u.includes("gemini-4-neon"))).toBe(true);
    expect(sent("final edit fast-marker").every((u) => u.includes("gemini-4-neon"))).toBe(true);
    expect(sent("chat smart-marker").every((u) => u.includes("gemini-3.8-flash"))).toBe(true);
    expect(sent("report smart-marker").every((u) => u.includes("gemini-3.8-flash"))).toBe(true);
  });

  test("the smart model is its own choice: Neon for chat and reports leaves the fast calls on Flash", async () => {
    await choose("google", "fast", null);
    await choose("google", "smart", "gemini-4-neon");
    const before = (await rowsOf("google", "analysis")).length;
    await fastCalls("google", "swap-fast");
    await smartCalls("google", "swap-smart");
    const rows = (await rowsOf("google", "analysis")).slice(before);
    expect(
      rows
        .map((r) => [
          r.model_group === "multi_modal_pro" ? "smart" : "fast",
          r.model,
          r.routing_model,
        ])
        .sort(),
    ).toEqual([
      ["fast", "gemini-3.8-flash", "gemini-3.8-flash"],
      ["fast", "gemini-3.8-flash", "gemini-3.8-flash"],
      ["smart", "gemini-4-neon", "gemini-4-neon"],
      ["smart", "gemini-4-neon", "gemini-4-neon"],
    ]);
  });

  test("a model saved in the account applies to the very next call, back to the default and on", async () => {
    await choose("google", "fast", null);
    await choose("google", "smart", null);
    const before = (await rowsOf("google", "analysis")).length;
    await fastCalls("google", "default-marker");
    await smartCalls("google", "default-marker");
    const after = (await rowsOf("google", "analysis")).slice(before);
    const flash = await priceId("vertex", "gemini-3.8-flash");
    expect(after.map((r) => [r.model, r.routing_model, r.price_id])).toEqual(
      Array(4).fill(["gemini-3.8-flash", "gemini-3.8-flash", flash]),
    );
    expect(
      after.every((r) => r.cost_micro_eur === Math.ceil((IN * 0.75 + OUT * 3.75) * USD_TO_EUR)),
    ).toBe(true);
  });

  test("on Scaleway the defaults are DeepSeek for the fast calls and GLM for chat and reports, priced in euros from their own prices", async () => {
    await choose("scaleway", "fast", null);
    await choose("scaleway", "smart", null);
    await fastCalls("scaleway", "scw-fast");
    await smartCalls("scaleway", "scw-smart");
    const deepseek = await priceId("openai-compatible", "deepseek-v4.1-flash-1017");
    const glm = await priceId("openai-compatible", "glm-5.3");
    const fast = await rowsOf("scaleway", "analysis", FAST);
    expect(fast).toHaveLength(2);
    for (const r of fast)
      expect(r).toMatchObject({
        model: "deepseek-v4.1-flash-1017",
        routing_model: "deepseek-v4.1-flash-1017",
        provider: "openai-compatible",
        routed_provider: "scaleway",
        price_missing: false,
        price_id: deepseek,
        // EUR 0.6 in and 1.8 out per million.
        cost_micro_eur: Math.ceil(IN * 0.6 + OUT * 1.8),
      });
    const smart = await rowsOf("scaleway", "analysis", SMART);
    expect(smart).toHaveLength(2);
    for (const r of smart)
      expect(r).toMatchObject({
        model: "glm-5.3",
        routing_model: "glm-5.3",
        price_missing: false,
        price_id: glm,
        // EUR 1.8 in and 5.5 out per million.
        cost_micro_eur: Math.ceil(IN * 1.8 + OUT * 5.5),
      });
  });

  test("a Scaleway account that chose models: each tier runs its own, the very next call", async () => {
    await choose("scaleway", "fast", "qwen3.5-397b-a17b");
    await choose("scaleway", "smart", "deepseek-v4.1-flash-1017");
    const before = (await rowsOf("scaleway", "analysis")).length;
    await fastCalls("scaleway", "qwen-fast");
    await smartCalls("scaleway", "deepseek-smart");
    const rows = (await rowsOf("scaleway", "analysis")).slice(before);
    const qwen = await priceId("openai-compatible", "qwen3.5-397b-a17b");
    const deepseek = await priceId("openai-compatible", "deepseek-v4.1-flash-1017");
    for (const r of rows) {
      const tier = FAST.includes(r.model_group) ? "fast" : "smart";
      expect([tier, r.model, r.routing_model, r.price_id]).toEqual(
        tier === "fast"
          ? [tier, "qwen3.5-397b-a17b", "qwen3.5-397b-a17b", qwen]
          : [tier, "deepseek-v4.1-flash-1017", "deepseek-v4.1-flash-1017", deepseek],
      );
    }
    expect(rows).toHaveLength(4);
    await choose("scaleway", "fast", null);
    await choose("scaleway", "smart", null);
  });

  test("a recording asked for through a fast group is transcription and never reaches the fast model", async () => {
    await choose("scaleway", "fast", null);
    const seen = wire.seen.compat.length;
    await withPayer(projectPayer("scaleway"), () =>
      generateText({
        model: kit.models.model("multi_modal_fast"),
        messages: [
          {
            role: "user",
            content: [{ type: "file", data: mp3, mediaType: "audio/mpeg" }],
          },
        ],
        maxRetries: 0,
      }),
    ).catch(() => {});
    await recorder.flush();
    const models = wire.seen.compat.slice(seen).flatMap((r) => {
      try {
        return [(JSON.parse(r.body) as { model: string }).model];
      } catch {
        return [];
      }
    });
    expect(models).not.toContain("deepseek-v4.1-flash-1017");
    const audio = await rowsOf("scaleway", "transcription", FAST);
    expect(audio.length).toBeGreaterThan(0);
    expect(audio.every((r) => r.routing_model !== "deepseek-v4.1-flash-1017")).toBe(true);
  });

  test("transcription on Google: the chosen Gemini hears the audio and is the one priced", async () => {
    await choose("google", "transcription", "gemini-4-neon");
    await transcribe("google", "neon-audio");
    const rows = await rowsOf("google", "transcription");
    expect(rows.length).toBeGreaterThan(0);
    const neon = await priceId("vertex", "gemini-4-neon");
    for (const r of rows)
      expect(r).toMatchObject({
        model: "gemini-4-neon",
        routing_model: "gemini-4-neon",
        provider: "vertex",
        price_missing: false,
        price_id: neon,
      });
    expect(wire.seen.vertex.at(-1)?.url).toContain("gemini-4-neon");
    expect(wire.seen.vertex.at(-1)?.body).toContain("neon-audio");
    // Back to the default: the next piece of audio is on it.
    await choose("google", "transcription", null);
    await transcribe("google", "flash-audio");
    expect(wire.seen.vertex.at(-1)?.url).toContain("gemini-3.8-flash");
    const last = (await rowsOf("google", "transcription")).at(-1);
    expect(last).toMatchObject({ model: "gemini-3.8-flash", price_missing: false });
  });

  test("transcription on Scaleway: Whisper, the one model, is recorded and priced per audio second", async () => {
    await transcribe("scaleway", "whisper-audio");
    const rows = await rowsOf("scaleway", "transcription");
    const whisper = await priceId("openai-compatible", "whisper-large-v3");
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows.filter((r) => r.model === "whisper-large-v3"))
      expect(r).toMatchObject({
        routing_model: "whisper-large-v3",
        provider: "openai-compatible",
        price_missing: false,
        price_id: whisper,
      });
  });

  test("when the chosen fast model fails the group's own answers: the row names what answered and what was chosen", async () => {
    await choose("google", "fast", "gemini-4-neon");
    await choose("google", "smart", null);
    down.neon = true;
    try {
      const before = (await rowsOf("google", "analysis")).length;
      await fastCalls("google", "fallback-marker");
      const rows = (await rowsOf("google", "analysis")).slice(before);
      const answered = rows.filter((r) => r.status === "ok");
      expect(answered.length).toBeGreaterThan(0);
      const flash = await priceId("vertex", "gemini-3.8-flash");
      for (const r of answered)
        expect(r).toMatchObject({
          model: "gemini-3.8-flash",
          routing_model: "gemini-4-neon",
          price_missing: false,
          price_id: flash,
        });
    } finally {
      down.neon = false;
    }
  });

  test("when DeepSeek is down the fast calls fall back to GLM, priced as GLM, with DeepSeek kept as the routing model", async () => {
    await choose("scaleway", "fast", null);
    down.deepseek = true;
    try {
      const before = (await rowsOf("scaleway", "analysis")).length;
      await fastCalls("scaleway", "deepseek-down");
      const answered = (await rowsOf("scaleway", "analysis"))
        .slice(before)
        .filter((r) => r.status === "ok");
      expect(answered.length).toBe(2);
      const glm = await priceId("openai-compatible", "glm-5.3");
      for (const r of answered)
        expect(r).toMatchObject({
          model: "glm-5.3",
          routing_model: "deepseek-v4.1-flash-1017",
          price_id: glm,
          cost_micro_eur: Math.ceil(IN * 1.8 + OUT * 5.5),
        });
    } finally {
      down.deepseek = false;
    }
  });
});
