import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { AnalysisStore } from "@dembrane/analysis";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import type { Completer, CompletionRequest, Embedder } from "@dembrane/llm";
import { createLogger, initTracing } from "@dembrane/observability";
import { REPORT_PROGRESS_CHANNEL } from "@dembrane/projects";
import { installQueueSchema, Queue } from "@dembrane/queue";
import { type PhraseVectors, phraseVectors } from "@dembrane/verify";
import { Hono } from "hono";
import postgres from "postgres";
import { reportRoutes } from "../src/routes";
import { reportsStorage } from "../src/storage";
import {
  PublicReportV2,
  type ReceiptKind,
  ReportV2Detail,
  ReportV2Readiness,
  ReportV2Spec,
  ReportV2Summary,
} from "../src/v2/contract";
import {
  extendReportV2,
  extendReportV2Workflow,
  generateReportV2,
  generateReportV2Workflow,
} from "../src/v2/jobs";
import { readLiveSnapshot, readSourceSnapshot } from "../src/v2/source";
import { reportV2Storage } from "../src/v2/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `reports_v2_integration_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

interface FrontDoorConv {
  key: string;
  name: string;
  days_ago: number;
  hour: number;
  title: string;
  summary: string;
  popcorns: { kind: ReceiptKind; phrase: string; quote: string }[];
}

const frontDoorConvs = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dir, "../../samples/fixtures/front-door/conversations.json"),
    "utf8",
  ),
) as FrontDoorConv[];

const v1TinyJson = readFileSync(
  path.resolve(import.meta.dir, "../src/v2/fixtures/v1/tiny.json"),
  "utf8",
);

const SECRET_DEMOGRAPHIC_VALUE = "SECRET_DEMOGRAPHIC_DISTRICT_901";
const SECRET_TRANSCRIPT_SENTINEL = "SECRET_RAW_TRANSCRIPT_LINE_802";

const noopLogger = createLogger({
  service: "report-v2-test",
  release: "test",
  env: "test",
  level: "silent",
});
const noopTracer = initTracing({
  service: "report-v2-test",
  release: "test",
  env: "test",
  sampleRatio: 0,
}).tracer;

async function waitUntil(check: () => Promise<boolean>, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for Report v2 condition");
    await Bun.sleep(100);
  }
}

/** Deterministic unit vector from text so real embeddings + clustering work offline. */
function fakeEmbedder(): Embedder {
  const dimensions = 16;
  return {
    model: "fake-embed-16",
    endpoint: "local",
    dimensions,
    async embed(text: string): Promise<number[]> {
      const vec = new Array<number>(dimensions).fill(0);
      const words = text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      for (const w of words) {
        let h = 2166136261;
        for (let i = 0; i < w.length; i++) {
          h = Math.imul(h ^ w.charCodeAt(i), 16777619);
        }
        const idx = Math.abs(h) % dimensions;
        vec[idx] = (vec[idx] ?? 0) + 1;
      }
      const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
      return vec.map((x) => x / norm);
    },
  };
}

/** Parses Popcorn codes listed as `- 01.1 [kind]: phrase` inside a prompt. */
function extractCodesFromPrompt(prompt: string): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/^- ([0-9]{2,3}\.[0-9]{1,3}) \[/gm)) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

/** Builds a deterministic fake Completer that produces realistic valid v2.1 answers. */
function makeHappyCompleter(opts: {
  capturedPrompts: string[];
  failScoreBatchIndex?: number;
}): Completer {
  let scoreCallIndex = 0;
  return {
    modelIdentity: (g) => `fake/${g}`,
    async complete(req: CompletionRequest) {
      const user = Array.isArray(req.user) ? req.user.join("\n") : String(req.user);
      opts.capturedPrompts.push(`${req.system ?? ""}
${user}`);

      if (req.system?.includes("propose ways")) {
        const codes = extractCodesFromPrompt(user);
        return {
          text: JSON.stringify({
            tensions: [
              {
                title: "Speed versus Depth",
                left: "Quick lightweight listening",
                right: "Deep structured facilitation",
                horizon: "Mentions pacing, effort, or depth of listening",
              },
              {
                title: "Open versus Guided",
                left: "Open free-form sharing",
                right: "Guided thematic prompts",
                horizon: "Mentions structure or freedom of conversation",
              },
            ],
            triangle: null,
            categorisations: [
              {
                title: "Focus area",
                buckets: [
                  { label: "Trust", description: "Safety, ownership and transparency" },
                  { label: "Workflow", description: "Recording, setup and daily process" },
                  { label: "Impact", description: "Decisions, reports and follow-through" },
                ],
              },
            ],
            pair_tensions: true,
            matrices: [{ title: "Themes by Focus", x: "theme", y: "category:c1" }],
            spotlights: codes[0]
              ? [{ code: codes[0], why: "Captures the central design trade-off" }]
              : [],
          }),
          finishReason: "stop",
          usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
          sources: [],
        };
      }

      if (req.system?.includes("score verified Popcorns")) {
        const idx = scoreCallIndex++;
        if (opts.failScoreBatchIndex !== undefined && idx === opts.failScoreBatchIndex) {
          throw new Error("simulated score batch failure");
        }
        const codes = extractCodesFromPrompt(user);
        const slotCount = (user.match(/^v[0-3] \[/gm) ?? []).length;
        const scaleVals = ["-2", "-1", "0", "1", "2"];
        const bucketVals = ["b1", "b2", "b3"];
        const isCat = (slot: number) => new RegExp(`^v${slot} [categories]`, "m").test(user);

        const items = codes.map((code, i) => {
          const row: Record<string, string> = { code };
          for (let s = 0; s < slotCount; s++) {
            row[`v${s}`] = isCat(s)
              ? bucketVals[(i + s) % bucketVals.length]!
              : scaleVals[(i + s) % scaleVals.length]!;
          }
          return row;
        });
        return {
          text: JSON.stringify({ items }),
          finishReason: "stop",
          usage: { prompt_tokens: 90, completion_tokens: 60, total_tokens: 150 },
          sources: [],
        };
      }

      if (req.system?.includes("plan the extra story")) {
        // Find the first explored view id in the VIEWS block.
        const match = user.match(/^- ([a-z0-9_]+) \[[^\]]*origin=explored[^\]]*\]/m);
        const exploredViewId = match?.[1];
        return {
          text: JSON.stringify({
            chapters: exploredViewId
              ? [
                  {
                    kind: "view",
                    ref: exploredViewId,
                    entity_mode: "popcorns",
                    color_by: "theme",
                    focus_codes: [],
                    spotlight_codes: [],
                    filter_kinds: [],
                    filter_theme_ids: [],
                    below_horizon: "dim",
                    edge_label: null,
                  },
                ]
              : [],
          }),
          finishReason: "stop",
          usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
          sources: [],
        };
      }

      if (req.system?.includes("for one theme")) {
        const codes = extractCodesFromPrompt(user);
        const cite = codes[0] ? `[[${codes[0]}|key point]]` : "participants";
        return {
          text: JSON.stringify({
            title: "Listening in practice",
            lead: `Participants highlighted ${cite} across conversations.`,
            synthesis: `Across this theme, ${cite} shows how hosts balance speed and trust.`,
          }),
          finishReason: "stop",
          usage: { prompt_tokens: 70, completion_tokens: 50, total_tokens: 120 },
          sources: [],
        };
      }

      // write-chapter
      const codes = extractCodesFromPrompt(user);
      const cite = codes[0] ? `[[${codes[0]}|highlighted point]]` : "the map";
      return {
        text: JSON.stringify({
          title: "Guided view",
          body: `This view brings ${cite} into focus so hosts can compare perspectives.`,
        }),
        finishReason: "stop",
        usage: { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 },
        sources: [],
      };
    },
  };
}

function makeTestApp(opts: {
  db: ReturnType<typeof createDb>["db"];
  access: Access;
  principal: Signed;
  enableReportV2: boolean;
  queue: Pick<Queue, "enqueue">;
}) {
  const app = new Hono<Env>();
  app.use("*", async (c, next) => {
    c.set("principal", opts.principal);
    c.set("clientIp", "127.0.0.1");
    await next();
  });
  app.onError((err, c) => {
    const status = (err as { status?: number }).status ?? 500;
    const code = (err as { code?: string }).code ?? "internal_error";
    return c.json({ error: code, message: (err as Error).message }, status as never);
  });
  app.route(
    "/",
    reportRoutes({
      db: opts.db,
      access: opts.access,
      enableReportV2: opts.enableReportV2,
      queue: opts.queue,
      now: () => new Date("2026-12-08T12:00:00.000Z"),
    }),
  );
  return app;
}

run("Report v2.1 end-to-end runtime and API", () => {
  setDefaultTimeout(120_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let queue: Queue;
  let access: Access;
  let activeCompleter: Completer;
  let activeVectors: PhraseVectors;
  let activeBudgetLeft: (projectId: string) => Promise<boolean> = async () => true;
  let extendPause: ((stepName: string) => Promise<void>) | undefined;
  let extendRunCount = 0;

  const allCapturedPrompts: string[] = [];
  const allQuotes: string[] = [];

  const owner: Signed = {
    appUserId: newId(),
    directusUserId: newId(),
    isStaff: false,
  };
  let workspaceId: string;
  let frontDoorProjectId: string;
  let firstFrontDoorConvId: string;
  let happyReportId: number;

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    database = createDb({ url, poolMax: 6 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
    access = new Access(new DrizzleAccessStore(database.db));

    const realPhraseVectors = phraseVectors({
      store: new AnalysisStore(sql),
      embedder: fakeEmbedder(),
    });
    activeVectors = realPhraseVectors;
    activeCompleter = makeHappyCompleter({ capturedPrompts: allCapturedPrompts });

    queue = new Queue(url, noopLogger, noopTracer, {
      executorId: `report-v2-test-${process.pid}`,
      pollingIntervalMs: 100,
    });
    await queue.start([generateReportV2, extendReportV2]);

    const sharedDeps = {
      db: database.db,
      store: reportsStorage(database.db),
      completer: {
        modelIdentity: (g: Parameters<Completer["modelIdentity"]>[0]) =>
          activeCompleter.modelIdentity(g),
        complete: (req: CompletionRequest) => activeCompleter.complete(req),
      },
      vectors: {
        embed: (pid: string, texts: readonly string[]) => activeVectors.embed(pid, texts),
        cached: (pid: string, texts: readonly string[]) => activeVectors.cached(pid, texts),
      },
      logger: noopLogger,
      now: () => new Date(),
      budgetLeft: (pid: string) => activeBudgetLeft(pid),
      embedRetry: { maxAttempts: 2, intervalSeconds: 0.05, backoffRate: 1 },
    };

    await queue.workflow(
      generateReportV2,
      { concurrency: 1 },
      generateReportV2Workflow(sharedDeps),
    );
    await queue.workflow(
      extendReportV2,
      { concurrency: 1 },
      extendReportV2Workflow({
        ...sharedDeps,
        pause: async (stepName) => {
          if (stepName === "guard") extendRunCount++;
          if (extendPause) await extendPause(stepName);
        },
      }),
    );
    await queue.run();

    const org = newId();
    const billing = newId();
    workspaceId = newId();
    frontDoorProjectId = newId();

    await sql`insert into app_user (id, email) values (${owner.appUserId}, 'host@example.com')`;
    await sql`insert into directus_users (id, email) values (${owner.directusUserId}, 'host@example.com')`;
    await sql`insert into org (id, name) values (${org}, 'Front Door Org')`;
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'guardian')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspaceId}, 'Front Door WS', ${org}, ${billing})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${workspaceId}, ${owner.appUserId}, 'owner')`;
    await sql`insert into project (id, name, context, language, workspace_id, is_conversation_allowed, is_verify_enabled, created_at, updated_at)
      values (${frontDoorProjectId}, 'Front door to dembrane', 'Listening sessions with civic hosts.', 'en-US', ${workspaceId}, true, true, now(), now())`;

    const tag1 = newId();
    const tag2 = newId();
    await sql`insert into project_tag (id, project_id, text) values (${tag1}, ${frontDoorProjectId}, 'facilitators'), (${tag2}, ${frontDoorProjectId}, 'civic')`;

    // Seed the 12 Front Door conversations (42 approved Popcorns), demographics, tags, and transcript chunks.
    const refMs = Date.parse("2026-12-01T12:00:00.000Z");
    const dayMs = 86_400_000;
    for (let ci = 0; ci < frontDoorConvs.length; ci++) {
      const c = frontDoorConvs[ci]!;
      const cid = newId();
      if (ci === 0) firstFrontDoorConvId = cid;
      const createdAt = new Date(refMs - c.days_ago * dayMs + c.hour * 3_600_000).toISOString();
      await sql`insert into conversation
        (id, project_id, title, summary, participant_name, participant_email, source, is_finished, landscape_status, landscape_entered_at, recording_started_at, created_at, updated_at)
        values (${cid}, ${frontDoorProjectId}, ${c.title}, ${c.summary}, ${c.name}, ${`${c.key}@secret.example`}, 'DASHBOARD_UPLOAD', true, null, null, ${createdAt}, ${createdAt}, ${createdAt})`;

      await sql`insert into conversation_project_tag (conversation_id, project_tag_id)
        values (${cid}, ${ci % 2 === 0 ? tag1 : tag2})`;

      // Seed transcript chunk containing every Popcorn's verbatim quote plus a secret sentinel line.
      const transcriptText = [
        SECRET_TRANSCRIPT_SENTINEL,
        ...c.popcorns.map((p) => `Speaker: Beforehand we discussed this, ${p.quote} and moved on.`),
      ].join("\n\n");
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript)
        values (${newId()}, ${cid}, ${createdAt}, ${transcriptText})`;

      for (const p of c.popcorns) {
        if (p.quote && p.quote.trim().length > 10) allQuotes.push(p.quote.trim());
      }

      const items = [
        { id: "title", block: "title", status: "approved", rev: 1, text: c.title, history: [] },
        {
          id: "summary",
          block: "summary",
          status: "approved",
          rev: 1,
          topic_key: "summary",
          label: "Summary",
          text: c.summary,
          history: [],
        },
        {
          id: "demographics",
          block: "demographics",
          status: "approved",
          rev: 1,
          rows: [
            {
              key: "district",
              label: "District",
              value: ci < 6 ? SECRET_DEMOGRAPHIC_VALUE : "East Quarter",
            },
          ],
          history: [],
        },
        ...c.popcorns.map((p, idx) => ({
          id: `popcorn_${idx + 1}`,
          block: "popcorn",
          status: "approved",
          rev: 1,
          phrase: p.phrase,
          kind: p.kind,
          quote: p.quote,
          importance_rank: idx + 1,
          history: [],
        })),
      ];
      await sql`insert into conversation_artifact
        (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
        values (${newId()}, ${cid}, 'receipt', ${c.summary}, ${createdAt}, ${sql.json({ v: 2, seq: 1, items })}, ${createdAt})`;
    }
  });

  afterAll(async () => {
    await queue?.stop();
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("two hosts requesting a new version together create one draft and one job", async () => {
    const storage = reportV2Storage(database.db);
    let queued = 0;
    const create = () =>
      storage.createDraftAndEnqueue(
        {
          projectId: frontDoorProjectId,
          language: "en",
          userInstructions: null,
          userCreated: owner.directusUserId ?? null,
          nowIso: new Date().toISOString(),
        },
        {
          enqueue: async () => {
            queued++;
            return "test-only";
          },
        },
      );
    try {
      const pair = await Promise.allSettled([create(), create()]);
      expect(pair.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(pair.find((r) => r.status === "rejected")?.reason.code).toBe(
        "report.already_generating",
      );
      expect(queued).toBe(1);
    } finally {
      await sql`delete from project_report where project_id = ${frontDoorProjectId} and kind = 'report_v2' and status = 'draft'`;
    }
  });

  test("with flag off POST /reports-v2 answers 404", async () => {
    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: false,
      queue,
    });
    const res = await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ story_from: "verified" }),
    });
    expect(res.status).toBe(404);
  });

  test("a run with fake answers saves a spec with explored views and ai chapters", async () => {
    activeCompleter = makeHappyCompleter({ capturedPrompts: allCapturedPrompts });
    activeBudgetLeft = async () => true;

    const heardProgress: { report_id: number; event: { type: string; detail: unknown } }[] = [];
    const listener = await sql.listen(REPORT_PROGRESS_CHANNEL, (payload) => {
      try {
        heardProgress.push(JSON.parse(payload));
      } catch {}
    });

    try {
      const app = makeTestApp({
        db: database.db,
        access,
        principal: owner,
        enableReportV2: true,
        queue,
      });

      const createRes = await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          language: "en-US",
          story_from: "verified",
          user_instructions: "Focus on facilitation",
        }),
      });
      expect(createRes.status).toBe(202);
      const created = (await createRes.json()) as { id: number; status: string };
      happyReportId = created.id;

      await waitUntil(async () => {
        const [row] = await sql<{ status: string }[]>`
          select status from project_report where id = ${happyReportId}`;
        return row?.status === "archived";
      });

      const [stored] = await sql<{ content: string }[]>`
        select content from project_report where id = ${happyReportId}`;
      const parsedSpec = ReportV2Spec.parse(JSON.parse(stored!.content));
      expect(parsedSpec.meta.verifyEnabled).toBe(true);
      expect(parsedSpec.meta.vectorSource).toBe("embedding");
      expect(parsedSpec.views.some((v) => v.origin === "explored")).toBe(true);
      expect(parsedSpec.chapters.some((ch) => ch.author === "ai")).toBe(true);
      expect(parsedSpec.host.explore.usage.calls).toBeGreaterThan(0);
      expect(parsedSpec.host.explore.usage.tokens).toBeGreaterThan(0);

      // Check typed progress events were published on REPORT_PROGRESS_CHANNEL.
      const types = heardProgress
        .filter((e) => e.report_id === happyReportId)
        .map((e) => e.event.type);
      expect(types).toContain("collecting");
      expect(types).toContain("mapping");
      expect(types).toContain("proposing");
      expect(types).toContain("scoring");
      expect(types).toContain("checking");
      expect(types).toContain("planning");
      expect(types).toContain("writing");
      expect(types).toContain("completed");

      // Host read returns ReportV2Detail with hydration counters.
      const hostRes = await app.request(
        `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}`,
      );
      expect(hostRes.status).toBe(200);
      const detail = ReportV2Detail.parse(await hostRes.json());
      expect(detail.revoked).toBe(0);
      expect(detail.edited).toBe(0);
      expect(detail.prose_dropped).toBe(0);
      expect(detail.new_popcorns).toBe(0);
      expect(detail.can_add).toBe(true);
      expect(detail.artifact?.popcorns.length).toBe(42);
      expect(detail.artifact?.meta.verifyEnabled).toBe(true);

      // Publish and read public projection.
      await sql`update project_report set status = 'published', show_portal_link = true where id = ${happyReportId}`;
      const pubRes = await app.request(
        `/api/participant/${frontDoorProjectId}/report-v2/${happyReportId}`,
      );
      expect(pubRes.status).toBe(200);
      const pubBody = PublicReportV2.parse(await pubRes.json());
      expect("host" in pubBody.artifact).toBe(false);
      expect(pubBody.artifact.popcorns.length).toBe(42);
      expect(pubBody.artifact.meta.verifyEnabled).toBe(true);

      // List route returns ReportV2Summary array.
      const listRes = await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2`);
      expect(listRes.status).toBe(200);
      const summaries = (await listRes.json()) as unknown[];
      expect(summaries.length).toBeGreaterThanOrEqual(1);
      ReportV2Summary.parse(summaries[0]);
    } finally {
      await listener.unlisten();
    }
  });

  test("a failing completer saves the deterministic report of 4.7", async () => {
    activeCompleter = {
      modelIdentity: (g) => `failing/${g}`,
      async complete(req) {
        const user = Array.isArray(req.user) ? req.user.join("\n") : String(req.user);
        allCapturedPrompts.push(`${req.system ?? ""}
${user}`);
        throw new Error("all models down");
      },
    };

    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: true,
      queue,
    });
    const createRes = await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ story_from: "verified" }),
    });
    expect(createRes.status).toBe(202);
    const { id } = (await createRes.json()) as { id: number };

    await waitUntil(async () => {
      const [row] = await sql<{ status: string }[]>`
        select status from project_report where id = ${id}`;
      return row?.status === "archived";
    });

    const [stored] = await sql<{ content: string }[]>`
      select content from project_report where id = ${id}`;
    const spec = ReportV2Spec.parse(JSON.parse(stored!.content));
    const viewIds = spec.views.map((v) => v.id);
    expect(viewIds).toContain("mst");
    expect(viewIds).toContain("themes");
    expect(viewIds).toContain("kinds");
    expect(viewIds).toContain("conversations");
    expect(spec.chapters.every((ch) => ch.author === "template")).toBe(true);
    expect(spec.host.explore.usage).toEqual({ calls: 0, tokens: 0 });
  });

  test("a failed score batch does not fail the run", async () => {
    activeCompleter = makeHappyCompleter({
      capturedPrompts: allCapturedPrompts,
      failScoreBatchIndex: 1,
    });

    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: true,
      queue,
    });
    const createRes = await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ story_from: "verified" }),
    });
    expect(createRes.status).toBe(202);
    const { id } = (await createRes.json()) as { id: number };

    await waitUntil(async () => {
      const [row] = await sql<{ status: string }[]>`
        select status from project_report where id = ${id}`;
      return row?.status === "archived";
    });

    const [stored] = await sql<{ content: string }[]>`
      select content from project_report where id = ${id}`;
    const spec = ReportV2Spec.parse(JSON.parse(stored!.content));
    expect(spec.popcorns.length).toBe(42);
    expect(spec.chapters.some((ch) => ch.author === "ai")).toBe(true);
  });

  test("un-approving one Popcorn drops only its blocks on the next host and public read", async () => {
    const [artifactRow] = await sql<{ id: string; receipt: postgres.JSONValue }[]>`
      select id::text as id, receipt from conversation_artifact
       where conversation_id = ${firstFrontDoorConvId} and key = 'receipt' limit 1`;
    const originalReceipt = structuredClone(artifactRow!.receipt);
    const modifiedReceipt = structuredClone(originalReceipt) as {
      items: { id: string; status: string }[];
    };
    for (const item of modifiedReceipt.items) {
      if (item.id === "popcorn_1") item.status = "removed";
    }

    try {
      await sql`update conversation_artifact set receipt = ${sql.json(modifiedReceipt)} where id = ${artifactRow!.id}`;

      const app = makeTestApp({
        db: database.db,
        access,
        principal: owner,
        enableReportV2: true,
        queue,
      });

      const hostRes = await app.request(
        `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}`,
      );
      expect(hostRes.status).toBe(200);
      const hostDetail = ReportV2Detail.parse(await hostRes.json());
      expect(hostDetail.revoked).toBe(1);
      expect(hostDetail.prose_dropped).toBeGreaterThanOrEqual(1);
      expect(hostDetail.artifact?.popcorns.length).toBe(41);
      expect(hostDetail.artifact?.themes.some((t) => t.author === "template")).toBe(true);
      expect(hostDetail.artifact?.themes.some((t) => t.author === "ai")).toBe(true);

      const pubRes = await app.request(
        `/api/participant/${frontDoorProjectId}/report-v2/${happyReportId}`,
      );
      expect(pubRes.status).toBe(200);
      const pubBody = PublicReportV2.parse(await pubRes.json());
      expect(pubBody.artifact.popcorns.length).toBe(41);
      expect(pubBody.artifact.themes.some((t) => t.author === "template")).toBe(true);
      expect(pubBody.artifact.themes.some((t) => t.author === "ai")).toBe(true);
    } finally {
      await sql`update conversation_artifact set receipt = ${sql.json(originalReceipt)} where id = ${artifactRow!.id}`;
    }
  });

  test("dropping the last approval cannot substitute an earlier summary on the next read", async () => {
    const [before] = await sql`
      select a.id, a.receipt, a.approved_at, c.summary from conversation_artifact a
        join conversation c on c.id = a.conversation_id
       where c.id = ${firstFrontDoorConvId} and a.key = 'receipt'`;
    const receipt = structuredClone(before!.receipt);
    for (const item of receipt.items) item.status = "dropped";
    const old = "Earlier draft outside the receipt";
    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: true,
      queue,
    });
    try {
      await sql`update conversation set summary = ${old} where id = ${firstFrontDoorConvId}`;
      await sql`update conversation_artifact set approved_at = null, receipt = ${sql.json(receipt)} where id = ${before!.id}`;
      const source = await readSourceSnapshot(database.db, frontDoorProjectId);
      expect(source?.conversations.some((c) => c.conversationId === firstFrontDoorConvId)).toBe(
        false,
      );
      for (const path of [
        `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}`,
        `/api/participant/${frontDoorProjectId}/report-v2/${happyReportId}`,
      ]) {
        const res = await app.request(path);
        expect(res.status).toBe(200);
        expect(await res.text()).not.toContain(old);
      }
    } finally {
      await sql`update conversation_artifact set approved_at = ${before!.approved_at}, receipt = ${sql.json(before!.receipt)} where id = ${before!.id}`;
      await sql`update conversation set summary = ${before!.summary} where id = ${firstFrontDoorConvId}`;
    }
  });

  test("a stored v2.0 row (version 1) is served by both host and public read routes", async () => {
    const [inserted] = await sql<{ id: number }[]>`
      insert into project_report (project_id, kind, status, content, show_portal_link, language, date_created)
      values (${frontDoorProjectId}, 'report_v2', 'published', ${v1TinyJson}, true, 'en', now())
      returning id::int as id`;
    const v1ReportId = inserted!.id;

    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: true,
      queue,
    });

    const hostRes = await app.request(
      `/api/v2/projects/${frontDoorProjectId}/reports-v2/${v1ReportId}`,
    );
    expect(hostRes.status).toBe(200);
    const hostBody = ReportV2Detail.parse(await hostRes.json());
    expect(hostBody.artifact).not.toBeNull();

    const pubRes = await app.request(
      `/api/participant/${frontDoorProjectId}/report-v2/${v1ReportId}`,
    );
    expect(pubRes.status).toBe(200);
    const pubBody = PublicReportV2.parse(await pubRes.json());
    expect(pubBody.artifact.version).toBe(2);
    expect(pubBody.artifact.meta.verifyEnabled).toBe(true);
    await sql`update project_report set status = 'archived' where id = ${v1ReportId}`;
    const embed = await app.request(
      `/api/participant/${frontDoorProjectId}/report-v2/${v1ReportId}`,
    );
    expect(embed.status).toBe(404);
    const history = await app.request(
      `/api/v2/projects/${frontDoorProjectId}/reports-v2/${v1ReportId}`,
    );
    expect(history.status).toBe(200);
  });

  test("a report cannot claim verification for a project that had Verify off", async () => {
    const disabled = newId();
    await sql`insert into project (id, name, language, workspace_id, is_verify_enabled, is_conversation_allowed, created_at, updated_at)
      values (${disabled}, 'Verify off', 'en', ${workspaceId}, false, true, now(), now())`;
    const db = database.db;
    expect((await readSourceSnapshot(db, disabled))?.verifyEnabled).toBe(false);
    expect((await readLiveSnapshot(db, disabled)).verifyEnabled).toBe(false);
    const mixed = await readSourceSnapshot(db, frontDoorProjectId, null, [disabled]);
    expect(mixed?.verifyEnabled).toBe(false);
    expect((await readLiveSnapshot(db, frontDoorProjectId, [disabled])).verifyEnabled).toBe(false);
  });

  test("readiness counts a recording, an unverified, and a pending conversation", async () => {
    const projId = newId();
    await sql`insert into project (id, name, language, workspace_id, is_verify_enabled, is_conversation_allowed, created_at, updated_at)
      values (${projId}, 'Readiness check', 'en', ${workspaceId}, true, true, now(), now())`;

    const cDone = newId();
    const cRec = newId();
    const cUnv = newId();
    const cPend = newId();

    await sql`insert into conversation (id, project_id, title, is_finished, landscape_status, created_at, updated_at)
      values
        (${cDone}, ${projId}, 'Done', true, null, now(), now()),
        (${cRec}, ${projId}, 'Still recording', false, null, now(), now()),
        (${cUnv}, ${projId}, 'Needs verify', true, null, now(), now()),
        (${cPend}, ${projId}, 'Awaiting gate', true, 'pending', now(), now())`;

    const receiptItems = {
      v: 2,
      seq: 1,
      items: [
        { id: "title", block: "title", status: "approved", rev: 1, text: "Done", history: [] },
        {
          id: "p1",
          block: "popcorn",
          status: "approved",
          rev: 1,
          kind: "need",
          phrase: "One",
          quote: null,
          importance_rank: 1,
          history: [],
        },
        {
          id: "p2",
          block: "popcorn",
          status: "approved",
          rev: 1,
          kind: "idea",
          phrase: "Two",
          quote: null,
          importance_rank: 2,
          history: [],
        },
        {
          id: "p3",
          block: "popcorn",
          status: "approved",
          rev: 1,
          kind: "idea",
          phrase: "Three",
          quote: null,
          importance_rank: 3,
          history: [],
        },
      ],
    };
    await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values
        (${newId()}, ${cDone}, 'receipt', 'Done', now(), ${sql.json(receiptItems)}, now()),
        (${newId()}, ${cPend}, 'receipt', 'Pending', now(), ${sql.json(receiptItems)}, now())`;

    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: false, // readiness has no flag check
      queue,
    });
    const res = await app.request(`/api/v2/projects/${projId}/reports-v2/readiness`);
    expect(res.status).toBe(200);
    const body = ReportV2Readiness.parse(await res.json());
    expect(body).toEqual({
      eligible_popcorns: 3,
      conversations: {
        total: 4,
        recording: 1,
        unverified: 1,
        upgrading: 0,
        awaiting_gate: 1,
        unfinished: 3,
      },
    });
  });

  test("an extension cannot overwrite a version published or withdrawn while it was generating", async () => {
    const store = reportV2Storage(database.db);
    const [row] = await sql`
      insert into project_report(project_id,status,language,kind,content,date_created)
      values (${frontDoorProjectId}, 'archived', 'en', 'report_v2', '{}', now()) returning id::int`;
    const id = Number(row!.id);
    const now = new Date().toISOString();
    try {
      expect(await store.saveExtended(id, "bad", now, "published")).toBe(false);
      await sql`update project_report set status='published' where id=${id}`;
      expect(await store.saveExtended(id, "bad", now, "archived")).toBe(false);
      const [current] = await sql`select content from project_report where id=${id}`;
      expect(current?.content).toBe("{}");
    } finally {
      await sql`delete from project_report where id=${id}`;
    }
  });

  test("add-popcorns places a new Popcorn, keeps date_created, answers 409 when nothing to add, and deduplicates concurrent clicks", async () => {
    activeCompleter = makeHappyCompleter({ capturedPrompts: allCapturedPrompts });

    const app = makeTestApp({
      db: database.db,
      access,
      principal: owner,
      enableReportV2: true,
      queue,
    });

    // Nothing to add -> 409 report.v2_nothing_to_add.
    const emptyRes = await app.request(
      `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}/add-popcorns`,
      { method: "POST" },
    );
    expect(emptyRes.status).toBe(409);
    expect(((await emptyRes.json()) as { error: string }).error).toBe("report.v2_nothing_to_add");

    // Record original date_created.
    const [beforeRow] = await sql<{ date_created: Date; date_updated: Date | null }[]>`
      select date_created, date_updated from project_report where id = ${happyReportId}`;

    // Add a new conversation with 2 approved Popcorns.
    const newConvId = newId();
    const nowIso = new Date("2026-12-07T10:00:00.000Z").toISOString();
    await sql`insert into conversation
      (id, project_id, title, summary, source, is_finished, landscape_status, recording_started_at, created_at, updated_at)
      values (${newConvId}, ${frontDoorProjectId}, 'Latecomer session', 'Latecomer summary', 'DASHBOARD_UPLOAD', true, null, ${nowIso}, ${nowIso}, ${nowIso})`;
    const newReceipt = {
      v: 2,
      seq: 1,
      items: [
        {
          id: "title",
          block: "title",
          status: "approved",
          rev: 1,
          text: "Latecomer session",
          history: [],
        },
        {
          id: "summary",
          block: "summary",
          status: "approved",
          rev: 1,
          topic_key: "summary",
          label: "Summary",
          text: "Latecomer summary",
          history: [],
        },
        {
          id: "popcorn_new_1",
          block: "popcorn",
          status: "approved",
          rev: 1,
          kind: "idea",
          phrase: "Host monthly follow-up calls",
          quote: null,
          importance_rank: 1,
          history: [],
        },
        {
          id: "popcorn_new_2",
          block: "popcorn",
          status: "approved",
          rev: 1,
          kind: "need",
          phrase: "Share simple facilitation guides",
          quote: null,
          importance_rank: 2,
          history: [],
        },
      ],
    };
    await sql`insert into conversation_artifact
      (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
      values (${newId()}, ${newConvId}, 'receipt', 'Latecomer summary', ${nowIso}, ${sql.json(newReceipt)}, ${nowIso})`;

    // Host detail now sees 2 new Popcorns and 1 new conversation.
    const detailBefore = ReportV2Detail.parse(
      await (
        await app.request(`/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}`)
      ).json(),
    );
    expect(detailBefore.new_popcorns).toBe(2);
    expect(detailBefore.new_conversations).toBe(1);
    expect(detailBefore.can_add).toBe(true);

    // Pause extend workflow inside "place" so a second click arrives while the first is active.
    extendRunCount = 0;
    let enteredPlace!: () => void;
    const placeEntered = new Promise<void>((r) => {
      enteredPlace = r;
    });
    let releasePlace!: () => void;
    const placeReleased = new Promise<void>((r) => {
      releasePlace = r;
    });
    extendPause = async (stepName) => {
      if (stepName === "place") {
        enteredPlace();
        await placeReleased;
      }
    };

    try {
      const firstClick = await app.request(
        `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}/add-popcorns`,
        { method: "POST" },
      );
      expect(firstClick.status).toBe(202);
      expect(await firstClick.json()).toEqual({ id: happyReportId });

      await placeEntered;

      // Second click while the first runs enqueues nothing extra (singletonKey).
      const secondClick = await app.request(
        `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}/add-popcorns`,
        { method: "POST" },
      );
      expect(secondClick.status).toBe(202);

      releasePlace();

      await waitUntil(async () => {
        const [row] = await sql<{ content: string }[]>`
          select content from project_report where id = ${happyReportId}`;
        const spec = JSON.parse(row!.content) as { popcorns: unknown[] };
        return spec.popcorns.length === 44;
      });
      // Give the queue a moment to ensure no second run starts.
      await Bun.sleep(400);
      expect(extendRunCount).toBe(1);
    } finally {
      extendPause = undefined;
    }

    const [afterRow] = await sql<{ date_created: Date; date_updated: Date | null }[]>`
      select date_created, date_updated from project_report where id = ${happyReportId}`;
    expect(afterRow!.date_created.toISOString()).toBe(beforeRow!.date_created.toISOString());
    expect(afterRow!.date_updated).not.toBeNull();

    // Another add-popcorns now answers 409 report.v2_nothing_to_add.
    const afterEmpty = await app.request(
      `/api/v2/projects/${frontDoorProjectId}/reports-v2/${happyReportId}/add-popcorns`,
      { method: "POST" },
    );
    expect(afterEmpty.status).toBe(409);
    expect(((await afterEmpty.json()) as { error: string }).error).toBe("report.v2_nothing_to_add");
  });

  test("killing the worker inside an AI_CONCURRENCY=4 wave repeats no completed call", async () => {
    const recDb = `reports_v2_wave_recovery_${process.pid}`;
    const recUrl = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${recDb}`;
    const traceFile = path.join(tmpdir(), `report-v2-wave-trace-${process.pid}-${Date.now()}.log`);
    const readyFile = path.join(tmpdir(), `report-v2-wave-ready-${process.pid}-${Date.now()}.flag`);
    const workerScript = path.join(
      tmpdir(),
      `report-v2-wave-worker-${process.pid}-${Date.now()}.ts`,
    );

    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${recDb} with (force)`);
    await a.unsafe(`create database ${recDb}`);
    await a.end();

    const pkgRoot = path.resolve(import.meta.dir, "..");
    let recSql: postgres.Sql | null = null;
    try {
      await migrate(recUrl, { appEnv: "test" });
      recSql = postgres(recUrl, { max: 2, onnotice: () => {} });

      // Seed a minimal project with 12 Front Door conversations so we have multiple themes in wave 1.
      const org = newId();
      const billing = newId();
      const ws = newId();
      const proj = newId();
      await recSql`insert into org (id, name) values (${org}, 'Recovery Org')`;
      await recSql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'guardian')`;
      await recSql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'Recovery WS', ${org}, ${billing})`;
      await recSql`insert into project (id, name, language, workspace_id, is_conversation_allowed, created_at, updated_at)
        values (${proj}, 'Recovery project', 'en', ${ws}, true, now(), now())`;

      const refMs = Date.parse("2026-12-01T12:00:00.000Z");
      for (let ci = 0; ci < frontDoorConvs.length; ci++) {
        const c = frontDoorConvs[ci]!;
        const cid = newId();
        const createdAt = new Date(refMs - c.days_ago * 86_400_000).toISOString();
        await recSql`insert into conversation (id, project_id, title, summary, source, is_finished, created_at, updated_at)
          values (${cid}, ${proj}, ${c.title}, ${c.summary}, 'DASHBOARD_UPLOAD', true, ${createdAt}, ${createdAt})`;
        const items = [
          { id: "title", block: "title", status: "approved", rev: 1, text: c.title, history: [] },
          {
            id: "summary",
            block: "summary",
            status: "approved",
            rev: 1,
            topic_key: "summary",
            label: "Summary",
            text: c.summary,
            history: [],
          },
          ...c.popcorns.map((p, idx) => ({
            id: `popcorn_${idx + 1}`,
            block: "popcorn",
            status: "approved",
            rev: 1,
            phrase: p.phrase,
            kind: p.kind,
            quote: p.quote,
            importance_rank: idx + 1,
            history: [],
          })),
        ];
        await recSql`insert into conversation_artifact (id, conversation_id, key, content, approved_at, receipt, last_updated_at)
          values (${newId()}, ${cid}, 'receipt', ${c.summary}, ${createdAt}, ${recSql.json({ v: 2, seq: 1, items })}, ${createdAt})`;
      }

      const [draft] = await recSql<{ id: number }[]>`
        insert into project_report (project_id, kind, status, content, show_portal_link, language, date_created)
        values (${proj}, 'report_v2', 'draft', '', false, 'en', now())
        returning id::int as id`;
      const recReportId = draft!.id;

      writeFileSync(traceFile, "");
      const workerCode = [
        'import { appendFileSync, writeFileSync } from "node:fs";',
        'import { createDb } from "@dembrane/db";',
        'import { createLogger, initTracing } from "@dembrane/observability";',
        'import { installQueueSchema, Queue } from "@dembrane/queue";',
        `import { reportsStorage } from ${JSON.stringify(path.join(pkgRoot, "src/storage.ts"))};`,
        `import { generateReportV2, generateReportV2Workflow } from ${JSON.stringify(path.join(pkgRoot, "src/v2/jobs.ts"))};`,
        "",
        "const url = process.env.REC_URL!;",
        'const mode = process.env.MODE || "worker";',
        "const who = process.env.WHO!;",
        "const trace = process.env.TRACE!;",
        "const ready = process.env.READY!;",
        'const hangStep = process.env.HANG_STEP || "";',
        'const logger = createLogger({ service: "rec", release: "t", env: "test", level: "silent" });',
        'const tracer = initTracing({ service: "rec", release: "t", env: "test", sampleRatio: 0 }).tracer;',
        "",
        'if (mode === "setup") {',
        "  await installQueueSchema(url);",
        '  const enqueuer = new Queue(url, logger, tracer, { executorId: "setup-" + process.pid, pollingIntervalMs: 100 });',
        "  await enqueuer.start([generateReportV2]);",
        "  await enqueuer.enqueue(generateReportV2, {",
        "    projectId: process.env.PROJ_ID!,",
        "    reportId: Number(process.env.REPORT_ID!),",
        '    language: "en",',
        '    userInstructions: "",',
        '    storyFrom: "verified",',
        "  });",
        "  await enqueuer.stop();",
        "  process.exit(0);",
        "}",
        "",
        "const database = createDb({ url, poolMax: 4 });",
        "",
        "function extractCodes(prompt: string): string[] {",
        "  const out: string[] = [];",
        "  for (const m of prompt.matchAll(/^- ([0-9]{2,3}\\.[0-9]{1,3}) \\[/gm)) {",
        "    if (m[1]) out.push(m[1]);",
        "  }",
        "  return out;",
        "}",
        "",
        "const completer = {",
        '  modelIdentity: (g: string) => "fake/" + g,',
        "  async complete(req: { system?: string; user: string | readonly string[] }) {",
        '    const user = Array.isArray(req.user) ? req.user.join("\\n") : String(req.user);',
        '    if (req.system?.includes("propose ways")) {',
        '      appendFileSync(trace, who + " propose\\n");',
        "      return {",
        '        text: JSON.stringify({ tensions: [{ title: "Speed vs Depth", left: "Fast", right: "Deep", horizon: "Pacing" }], triangle: null, categorisations: [], pair_tensions: false, matrices: [], spotlights: [] }),',
        '        finishReason: "stop",',
        "        usage: { total_tokens: 50 },",
        "        sources: [],",
        "      };",
        "    }",
        '    if (req.system?.includes("score verified Popcorns")) {',
        "      const codes = extractCodes(user);",
        '      appendFileSync(trace, who + " score:" + (codes[0] || "none") + "\\n");',
        "      return {",
        '        text: JSON.stringify({ items: codes.map((c, i) => ({ code: c, v0: i % 2 === 0 ? "-1" : "1" })) }),',
        '        finishReason: "stop",',
        "        usage: { total_tokens: 40 },",
        "        sources: [],",
        "      };",
        "    }",
        '    if (req.system?.includes("plan the extra story")) {',
        '      appendFileSync(trace, who + " plan\\n");',
        '      return { text: JSON.stringify({ chapters: [] }), finishReason: "stop", usage: { total_tokens: 30 }, sources: [] };',
        "    }",
        '    if (req.system?.includes("for one theme")) {',
        "      const m = user.match(/THEME_ID START\\n([^\\n]+)/);",
        '      const tid = m ? m[1] : "unknown";',
        '      appendFileSync(trace, who + " write:theme:" + tid + "\\n");',
        "      return {",
        '        text: JSON.stringify({ title: "Theme " + tid, lead: "Lead.", synthesis: "Synthesis." }),',
        '        finishReason: "stop",',
        "        usage: { total_tokens: 30 },",
        "        sources: [],",
        "      };",
        "    }",
        "    const cm = user.match(/id: ([^\\n]+)/);",
        // Kind summaries and theme design do not have a chapter id. Identify each
        // by its input so the replay assertion catches any duplicate call too.
        "    const cid = cm ? cm[1] : Bun.hash(JSON.stringify([req.system, user])).toString();",
        '    appendFileSync(trace, who + " write:chapter:" + cid + "\\n");',
        "    return {",
        '      text: JSON.stringify({ title: "Chapter " + cid, body: "Body." }),',
        '      finishReason: "stop",',
        "      usage: { total_tokens: 20 },",
        "      sources: [],",
        "    };",
        "  },",
        "};",
        "",
        "const vectors = {",
        "  async embed() {},",
        "  async cached(_pid: string, texts: readonly string[]) {",
        "    return new Map(texts.map((t, i) => [t, [1, (i % 7) * 0.1, 0.2]]));",
        "  },",
        "};",
        "",
        "const queue = new Queue(url, logger, tracer, {",
        "  executorId: who,",
        "  pollingIntervalMs: 100,",
        "  recovery: { beatMs: 500, deadAfterS: 2 },",
        "});",
        "await queue.start([generateReportV2]);",
        "await queue.workflow(",
        "  generateReportV2,",
        "  { concurrency: 1 },",
        "  generateReportV2Workflow({",
        "    db: database.db,",
        "    store: reportsStorage(database.db),",
        "    completer,",
        "    vectors,",
        "    logger,",
        "    now: () => new Date(),",
        "    budgetLeft: async () => true,",
        "    pause: async (stepName) => {",
        "      if (hangStep && stepName === hangStep) {",
        "        await Bun.sleep(400);",
        '        writeFileSync(ready, "ready");',
        "        await new Promise(() => {});",
        "      }",
        "    },",
        "  }),",
        ");",
        "await queue.run();",
        "await new Promise(() => {});",
      ].join("\n");

      const setupRes = Bun.spawnSync(["bun", "-e", workerCode], {
        cwd: pkgRoot,
        env: {
          ...process.env,
          MODE: "setup",
          REC_URL: recUrl,
          WHO: "setup",
          TRACE: traceFile,
          READY: readyFile,
          PROJ_ID: proj,
          REPORT_ID: String(recReportId),
        },
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(setupRes.exitCode).toBe(0);

      const w1 = Bun.spawn(["bun", "-e", workerCode], {
        cwd: pkgRoot,
        env: {
          ...process.env,
          REC_URL: recUrl,
          WHO: "w1",
          TRACE: traceFile,
          READY: readyFile,
          HANG_STEP: "write:theme:t2",
        },
        stdout: "inherit",
        stderr: "inherit",
      });

      try {
        await waitUntil(async () => existsSync(readyFile), 30_000);
        // Ensure write:theme:t1 has flushed its DBOS checkpoint before killing w1.
        await Bun.sleep(400);
      } finally {
        w1.kill(9);
        await w1.exited;
      }

      const w2 = Bun.spawn(["bun", "-e", workerCode], {
        cwd: pkgRoot,
        env: {
          ...process.env,
          REC_URL: recUrl,
          WHO: "w2",
          TRACE: traceFile,
          READY: readyFile,
          HANG_STEP: "",
        },
        stdout: "inherit",
        stderr: "inherit",
      });

      try {
        await waitUntil(async () => {
          const [row] = await recSql!<{ status: string }[]>`
            select status from project_report where id = ${recReportId}`;
          return row?.status === "archived";
        }, 45_000);
      } finally {
        w2.kill(9);
        await w2.exited;
      }

      const lines = readFileSync(traceFile, "utf8")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);

      // Every call completed before the kill must appear exactly once (no repeats on replay).
      const counts = new Map<string, number>();
      for (const line of lines) {
        const [, callKey] = line.split(" ");
        if (!callKey) continue;
        counts.set(callKey, (counts.get(callKey) ?? 0) + 1);
      }
      expect(counts.get("propose")).toBe(1);
      expect(counts.get("plan")).toBe(1);
      expect(counts.get("write:theme:t1")).toBe(1);
      // Every score call and completed write call ran once.
      for (const [key, count] of counts.entries()) {
        if (key !== "write:theme:t2") {
          expect(count).toBe(1);
        }
      }
      // Verify w1 did the earlier steps and w2 finished the rest.
      expect(lines.some((l) => l.startsWith("w1 write:theme:t1"))).toBe(true);
      expect(lines.some((l) => l.startsWith("w2 write:theme:t2"))).toBe(true);
    } finally {
      await recSql?.end();
      for (const f of [traceFile, readyFile, workerScript]) {
        try {
          if (existsSync(f)) unlinkSync(f);
        } catch {}
      }
      const drop = postgres(admin as string, { max: 1, onnotice: () => {} });
      await drop.unsafe(`drop database if exists ${recDb} with (force)`);
      await drop.end();
    }
  });

  test("a verified-only run sends no quote, demographic value or transcript line to any writer", () => {
    expect(allCapturedPrompts.length).toBeGreaterThan(0);
    expect(allQuotes.length).toBeGreaterThan(0);
    for (const prompt of allCapturedPrompts) {
      expect(prompt).not.toContain(SECRET_DEMOGRAPHIC_VALUE);
      expect(prompt).not.toContain(SECRET_TRANSCRIPT_SENTINEL);
      expect(prompt).not.toContain("demographic:");
      for (const quote of allQuotes) {
        expect(prompt).not.toContain(quote);
      }
    }
  });
});
