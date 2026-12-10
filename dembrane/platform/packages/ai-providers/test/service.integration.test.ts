import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { connect, createDb, type Db, migrate } from "@dembrane/db";
import { type Job, routingPolicyOf } from "@dembrane/llm";
import type postgres from "postgres";
import {
  type AiProvidersDeps,
  chooseOrg,
  readOrg,
  readOrgForStaff,
  readProject,
  setOrg,
  setProject,
  writeFirstRows,
} from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `ai_providers_${process.pid}`;
const policy = routingPolicyOf({
  provider: "openai-compatible",
  providers: ["scaleway", "google"],
});

const MODELS = {
  scaleway: {
    transcription: ["whisper-large-v3"],
    fast: ["deepseek-v4.1-flash-1017", "glm-5.3", "qwen3.5-397b-a17b"],
    smart: ["glm-5.3", "deepseek-v4.1-flash-1017", "qwen3.5-397b-a17b"],
  },
  google: {
    transcription: ["gemini-3.8-flash", "gemini-4-neon"],
    fast: ["gemini-3.8-flash", "gemini-4-neon"],
    smart: ["gemini-3.8-flash", "gemini-4-neon"],
  },
};
const choices = (transcription: string, analysis: string) => ({
  transcription: { provider: transcription, model: null },
  analysis: { provider: analysis, fast: null, smart: null },
});
/** What staff send: both providers allowed and Scaleway doing both jobs, unless a test says otherwise. */
const BOTH = {
  providers: ["scaleway", "google"],
  basis: { google: "DPA annex signed 13 Dec" },
  defaults: choices("scaleway", "scaleway"),
  why: "Call with their DPO",
};
const SCALEWAY_ONLY = { ...BOTH, providers: ["scaleway"], basis: {} };

run("AI providers: the account's setting and the project's choice", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let db: Db;
  let close: () => Promise<void>;
  let d: AiProvidersDeps;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    sql = connect(url, { max: 2, onnotice: () => {} });
    const made = createDb({ url, poolMax: 2 });
    db = made.db;
    close = made.close;
    d = {
      db,
      access: new Access(new DrizzleAccessStore(db)),
      policy,
      models: MODELS,
      now: () => new Date("2026-12-03T10:00:00Z"),
    };
  });

  afterAll(async () => {
    await sql?.end();
    await close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function person() {
    const id = randomUUID();
    await sql`insert into app_user (id) values (${id})`;
    return { appUserId: id, directusUserId: randomUUID() };
  }

  async function world() {
    const orgId = randomUUID();
    await sql`insert into org (id, name) values (${orgId}, 'Acme')`;
    const accountId = randomUUID();
    await sql`insert into billing_account (id, tier, org_id) values (${accountId}, 'paid', ${orgId})`;
    const workspaceId = randomUUID();
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${workspaceId}, 'w', ${orgId}, ${accountId})`;
    const projectId = randomUUID();
    await sql`insert into project (id, is_conversation_allowed, workspace_id) values (${projectId}, true, ${workspaceId})`;
    const owner = await person();
    const orgAdmin = await person();
    const billing = await person();
    const member = await person();
    const outsider = await person();
    const orgMember = await person();
    await sql`insert into org_membership (id, org_id, user_id, role) values (${randomUUID()}, ${orgId}, ${orgMember.appUserId}, 'member')`;
    await sql`insert into org_membership (id, org_id, user_id, role) values (${randomUUID()}, ${orgId}, ${owner.appUserId}, 'owner')`;
    await sql`insert into org_membership (id, org_id, user_id, role) values (${randomUUID()}, ${orgId}, ${orgAdmin.appUserId}, 'admin')`;
    await sql`insert into org_membership (id, org_id, user_id, role) values (${randomUUID()}, ${orgId}, ${billing.appUserId}, 'billing')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${randomUUID()}, ${workspaceId}, ${member.appUserId}, 'member')`;
    return {
      orgId,
      workspaceId,
      projectId,
      owner,
      orgAdmin,
      billing,
      member,
      orgMember,
      outsider,
    };
  }

  const events = (orgId: string) =>
    sql<{ actor_kind: string; type: string; detail: Record<string, unknown> }[]>`
      select actor_kind, type, detail from account_event where org_id = ${orgId} order by created_at, id`;

  const column = (job: Job) =>
    job === "transcription" ? "ai_transcription_provider" : "ai_analysis_provider";
  const choice = async (projectId: string, job: Job) =>
    (
      await sql`select ai_transcription_provider as t, ai_analysis_provider as a from project where id = ${projectId}`
    )[0]?.[job === "transcription" ? "t" : "a"];

  test("a project's choice waits for staff taking Google away, and is then refused", async () => {
    const w = await world();
    await setOrg(d, randomUUID(), w.orgId, BOTH);
    let result: Promise<unknown> = Promise.resolve();
    // Staff's change is written but not yet committed when the project admin chooses Google.
    await sql.begin(async (tx) => {
      await tx`update org set ai_analysis_providers = ${["scaleway"]}, ai_analysis_default = 'scaleway' where id = ${w.orgId}`;
      result = setProject(d, w.owner, w.projectId, "analysis", "google").then(
        () => "chose",
        (err: unknown) => err,
      );
      await Bun.sleep(500);
    });
    expect(await result).toMatchObject({
      message: expect.stringContaining("has not enabled google for analysis"),
    });
    expect(await choice(w.projectId, "analysis")).toBeNull();
  });

  test("everyone in the organisation reads an account nobody set; only owners and admins may change it", async () => {
    const w = await world();
    const view = await readOrg(d, w.owner, w.orgId);
    expect(view).toMatchObject({
      jobs: ["transcription", "analysis"],
      available: ["scaleway", "google"],
      enabled: { transcription: ["scaleway"], analysis: ["scaleway"] },
      defaults: { transcription: "scaleway", analysis: "scaleway" },
      models: MODELS,
      can_change: true,
      history: [{ kind: "allowed", provider: "scaleway", staff: true, why: "EU hosting" }],
      asked: {},
    });
    // Customers are never sent amounts.
    expect(Object.keys(view)).not.toContain("cost");
    expect(Object.keys(view)).not.toContain("month");
    expect((await readOrg(d, w.orgAdmin, w.orgId)).can_change).toBe(true);
    for (const who of [w.billing, w.orgMember]) {
      expect((await readOrg(d, who, w.orgId)).can_change).toBe(false);
      await expect(
        chooseOrg(d, who, w.orgId, choices("scaleway", "scaleway")),
      ).rejects.toMatchObject({ status: 403 });
    }
    // A workspace member who is not in the organisation, and a stranger.
    for (const who of [w.member, w.outsider])
      await expect(readOrg(d, who, w.orgId)).rejects.toMatchObject({ status: 404 });
  });

  test("staff allow Google, an admin moves analysis to it, and the change log says both", async () => {
    const w = await world();
    const staff = randomUUID();
    await sql`insert into auth_user (id, name, email) values (${w.owner.directusUserId}, 'alex', ${`${w.owner.directusUserId}@example.com`})`;
    await sql`update app_user set directus_user_id = ${w.owner.directusUserId}, display_name = 'Alex Example' where id = ${w.owner.appUserId}`;
    let minute = 0;
    const ticking = { ...d, now: () => new Date(Date.UTC(2026, 11, 14, 10, minute++)) };
    await setOrg(ticking, staff, w.orgId, BOTH);
    const chosen = await chooseOrg(
      ticking,
      w.owner,
      w.orgId,
      {
        transcription: { provider: "scaleway", model: "whisper-large-v3" },
        analysis: { provider: "google", fast: "gemini-3.8-flash", smart: "gemini-3.8-flash" },
      },
      " Pilot ",
    );
    expect(chosen.defaults).toEqual({ transcription: "scaleway", analysis: "google" });
    // Moving analysis to Google changes both tiers, and each tier has its own line.
    const tier = (slot: "fast" | "smart", was: string) => ({
      at: "2026-12-14T10:03:00.000Z",
      kind: "changed",
      slot,
      from: { provider: "scaleway", model: was },
      to: { provider: "google", model: "gemini-3.8-flash" },
      staff: false,
      by: "Alex Example",
      why: "Pilot",
    });
    expect(chosen.history).toEqual([
      tier("fast", "deepseek-v4.1-flash-1017"),
      tier("smart", "glm-5.3"),
      {
        at: "2026-12-14T10:01:00.000Z",
        kind: "allowed",
        provider: "google",
        staff: true,
        by: null,
        why: "Call with their DPO\nDPA annex signed 13 Dec",
      },
      expect.objectContaining({ kind: "allowed", provider: "scaleway", why: "EU hosting" }),
    ]);
    expect(JSON.stringify(chosen.history)).not.toContain("@example.com");
    // The same answer again is no change and writes nothing.
    await chooseOrg(ticking, w.owner, w.orgId, choices("scaleway", "google"));
    expect(await events(w.orgId)).toHaveLength(3);
    expect(await readOrgForStaff(d, w.orgId)).toMatchObject({
      basis: { google: "DPA annex signed 13 Dec" },
      defaults: { analysis: "google" },
      ai_budget_percent: null,
    });
    await setOrg(ticking, staff, w.orgId, SCALEWAY_ONLY);
    const after = await readOrg(d, w.owner, w.orgId);
    expect(after.defaults.analysis).toBe("scaleway");
    // Taking Google away moves both tiers back, one line each, then the provider's own line.
    expect(after.history.slice(0, 3).map((h) => h.kind)).toEqual([
      "changed",
      "changed",
      "disallowed",
    ]);
  });

  test("an admin cannot choose a provider staff did not allow, or a model the provider does not offer", async () => {
    const w = await world();
    await expect(chooseOrg(d, w.owner, w.orgId, choices("scaleway", "google"))).rejects.toThrow(
      /has not enabled google for analysis/,
    );
    await setOrg(d, randomUUID(), w.orgId, BOTH);
    await expect(
      chooseOrg(d, w.owner, w.orgId, {
        transcription: { provider: "scaleway", model: null },
        analysis: { provider: "google", fast: "glm-5.3", smart: null },
      }),
    ).rejects.toThrow(/google does not offer glm-5.3 for fast/);
    await expect(
      chooseOrg(d, w.owner, w.orgId, {
        transcription: { provider: "scaleway", model: null },
        analysis: { provider: "google", fast: null, smart: "glm-5.3" },
      }),
    ).rejects.toThrow(/google does not offer glm-5.3 for smart/);
    await expect(chooseOrg(d, w.owner, w.orgId, choices("orai", "scaleway"))).rejects.toThrow(
      /has not enabled orai/,
    );
    expect((await readOrg(d, w.owner, w.orgId)).defaults.analysis).toBe("scaleway");
    expect(await events(w.orgId)).toHaveLength(2);
  });

  test("staff cannot grant what the deployment lacks, give no reason, or set a job to what is not allowed", async () => {
    const w = await world();
    const staff = randomUUID();
    const only = { ...d, policy: routingPolicyOf({ provider: "openai-compatible" }) };
    await expect(setOrg(only, staff, w.orgId, BOTH)).rejects.toThrow(/no provider google/);
    await expect(
      setOrg(d, staff, w.orgId, { ...SCALEWAY_ONLY, defaults: choices("google", "scaleway") }),
    ).rejects.toThrow(/has not enabled google for transcription/);
    await expect(setOrg(d, staff, w.orgId, { ...BOTH, why: "  " })).rejects.toThrow(/Say why/);
    await expect(setOrg(d, staff, w.orgId, { ...BOTH, providers: ["orai"] })).rejects.toThrow(
      /Not an AI provider/,
    );
    await expect(setOrg(d, staff, w.orgId, { ...BOTH, basis: {} })).rejects.toThrow(
      /on what basis google/,
    );
    expect(await events(w.orgId)).toHaveLength(0);
  });

  test("every account's log starts with Scaleway allowed, once, where Scaleway is the default", async () => {
    const [a, b] = [await world(), await world()];
    const vertex = routingPolicyOf({ provider: "vertex", providers: ["scaleway"] });
    await writeFirstRows({ ...d, policy: vertex });
    expect(await events(a.orgId)).toHaveLength(0);
    await Promise.all([writeFirstRows(d), writeFirstRows(d)]);
    await writeFirstRows(d, a.orgId);
    for (const w of [a, b]) expect(await events(w.orgId)).toHaveLength(1);
    expect((await readOrg(d, a.owner, a.orgId)).history).toEqual([
      {
        at: "2026-12-03T09:59:59.999Z",
        kind: "allowed",
        provider: "scaleway",
        staff: true,
        by: null,
        why: "EU hosting",
      },
    ]);
  });

  test("a question about a provider shows when, until the provider is taken away again", async () => {
    const w = await world();
    const asked = "2026-12-02T08:00:00.000Z";
    await sql`insert into account_event (id, org_id, actor_kind, type, detail, created_at)
      values (${randomUUID()}, ${w.orgId}, 'customer', 'ticket.opened', ${sql.json({ ai_provider: "google" })}, ${asked})`;
    expect((await readOrg(d, w.owner, w.orgId)).asked).toEqual({ google: asked });
    await setOrg(d, randomUUID(), w.orgId, BOTH);
    await setOrg(
      { ...d, now: () => new Date("2026-12-04T10:00:00Z") },
      null,
      w.orgId,
      SCALEWAY_ONLY,
    );
    expect((await readOrg(d, w.owner, w.orgId)).asked).toEqual({});
  });

  test("a job can only be set to a provider that serves it", async () => {
    // A provider that hears audio and reads no text, as Orai will for Basque.
    const { PROVIDERS } = await import("@dembrane/llm");
    const google = PROVIDERS.google as { jobs: readonly Job[] };
    const original = google.jobs;
    google.jobs = ["transcription"];
    try {
      const w = await world();
      await expect(
        setOrg(d, randomUUID(), w.orgId, { ...BOTH, defaults: choices("google", "google") }),
      ).rejects.toThrow(/has not enabled google for analysis/);
      await setOrg(d, randomUUID(), w.orgId, {
        ...BOTH,
        defaults: choices("google", "scaleway"),
      });
      const view = await readProject(d, w.owner, w.projectId);
      expect(view.jobs.analysis.options).toEqual(["scaleway"]);
      expect(view.jobs.transcription.options).toEqual(["scaleway", "google"]);
      await expect(setProject(d, w.owner, w.projectId, "analysis", "google")).rejects.toThrow(
        /has not enabled google for analysis/,
      );
      // A stored setting that names it anyway still never offers it for the job.
      await sql`update org set ai_analysis_providers = array['scaleway','google'] where id = ${w.orgId}`;
      expect((await readOrg(d, w.owner, w.orgId)).enabled.analysis).toEqual(["scaleway"]);
    } finally {
      google.jobs = original;
    }
  });

  test("a project admin chooses per job among what the account enabled; a member sees the field but cannot change it", async () => {
    const w = await world();
    // One provider: the field has one option and the choice is refused.
    expect(await readProject(d, w.owner, w.projectId)).toMatchObject({
      jobs: {
        transcription: { options: ["scaleway"], effective: "scaleway" },
        analysis: { options: ["scaleway"], effective: "scaleway" },
      },
      can_change: true,
      models: MODELS,
    });
    await expect(setProject(d, w.owner, w.projectId, "analysis", "google")).rejects.toThrow(
      /has not enabled google for analysis/,
    );
    await setOrg(d, randomUUID(), w.orgId, BOTH);
    expect(await readProject(d, w.owner, w.projectId)).toMatchObject({
      jobs: {
        transcription: {
          options: ["scaleway", "google"],
          account_default: "scaleway",
          current: null,
        },
        analysis: { options: ["scaleway", "google"], account_default: "scaleway", current: null },
      },
    });
    expect(await readProject(d, w.member, w.projectId)).toMatchObject({ can_change: false });
    await expect(setProject(d, w.member, w.projectId, "analysis", "google")).rejects.toMatchObject({
      status: 403,
    });
    await expect(setProject(d, w.owner, w.projectId, "nothing", "google")).rejects.toThrow(
      /Not a job/,
    );
    // Transcription on Google with analysis left alone, then analysis too, then back.
    const view = await setProject(d, w.owner, w.projectId, "transcription", "google");
    expect(view.jobs.transcription).toMatchObject({ current: "google", effective: "google" });
    expect(view.jobs.analysis).toMatchObject({ current: null, effective: "scaleway" });
    expect(await choice(w.projectId, "transcription")).toBe("google");
    expect(await choice(w.projectId, "analysis")).toBeNull();
    await setProject(d, w.owner, w.projectId, "analysis", "google");
    await setProject(d, w.owner, w.projectId, "transcription", "scaleway");
    expect([
      await choice(w.projectId, "transcription"),
      await choice(w.projectId, "analysis"),
    ]).toEqual(["scaleway", "google"]);
    const changes = (await events(w.orgId)).filter((e) => e.type === "project.ai_provider.changed");
    expect(changes.map((e) => e.detail)).toEqual([
      { job: "transcription", before: null, after: "google" },
      { job: "analysis", before: null, after: "google" },
      { job: "transcription", before: "google", after: "scaleway" },
    ]);
    // The same answer again is no change and writes nothing.
    await setProject(d, w.owner, w.projectId, "transcription", "scaleway");
    expect(
      (await events(w.orgId)).filter((e) => e.type === "project.ai_provider.changed"),
    ).toHaveLength(3);
    expect(column("analysis")).toBe("ai_analysis_provider");
  });

  test("taking Google away clears the project choices, so giving it back does not send projects there again", async () => {
    const w = await world();
    const staff = randomUUID();
    await setOrg(d, staff, w.orgId, { ...BOTH, defaults: choices("scaleway", "google") });
    await setProject(d, w.owner, w.projectId, "analysis", "google");
    await setProject(d, w.owner, w.projectId, "transcription", "google");
    await setOrg(d, staff, w.orgId, SCALEWAY_ONLY);
    expect(await choice(w.projectId, "analysis")).toBeNull();
    expect(await choice(w.projectId, "transcription")).toBeNull();
    const last = (await events(w.orgId)).at(-1);
    expect(last?.detail).toMatchObject({ projects_reset: 2 });
    await setOrg(d, staff, w.orgId, BOTH);
    expect(await readProject(d, w.owner, w.projectId)).toMatchObject({
      jobs: { analysis: { current: null, effective: "scaleway" } },
    });
  });

  const stored = async (orgId: string) =>
    (
      await sql`select ai_transcription_model as t, ai_fast_model as f, ai_smart_model as s from org where id = ${orgId}`
    )[0];

  test("a model change within one provider is stored, logged with the tier it changed, read back, and a repeat is no change", async () => {
    const w = await world();
    let minute = 0;
    const ticking = { ...d, now: () => new Date(Date.UTC(2026, 11, 14, 10, minute++)) };
    await setOrg(ticking, randomUUID(), w.orgId, BOTH);
    expect((await readOrg(d, w.owner, w.orgId)).chosen_models).toEqual({
      transcription: "whisper-large-v3",
      fast: "deepseek-v4.1-flash-1017",
      smart: "glm-5.3",
    });
    const pick = (fast: string | null, smart: string | null) => ({
      transcription: { provider: "scaleway", model: null },
      analysis: { provider: "scaleway", fast, smart },
    });
    const changed = await chooseOrg(ticking, w.owner, w.orgId, pick("qwen3.5-397b-a17b", null));
    expect(changed.chosen_models.fast).toBe("qwen3.5-397b-a17b");
    expect(changed.chosen_models.smart).toBe("glm-5.3");
    expect(await stored(w.orgId)).toEqual({ t: null, f: "qwen3.5-397b-a17b", s: null });
    // Only the fast tier changed, and the log says so on one line.
    expect(changed.history.filter((h) => h.kind === "changed")).toHaveLength(1);
    expect(changed.history[0]).toMatchObject({
      kind: "changed",
      slot: "fast",
      from: { provider: "scaleway", model: "deepseek-v4.1-flash-1017" },
      to: { provider: "scaleway", model: "qwen3.5-397b-a17b" },
      staff: false,
    });
    const rows = (await events(w.orgId)).length;
    await chooseOrg(ticking, w.owner, w.orgId, pick("qwen3.5-397b-a17b", null));
    expect(await events(w.orgId)).toHaveLength(rows);
    // The smart tier on its own is a change of its own tier.
    const smart = await chooseOrg(
      ticking,
      w.owner,
      w.orgId,
      pick("qwen3.5-397b-a17b", "deepseek-v4.1-flash-1017"),
    );
    expect(smart.history[0]).toMatchObject({
      kind: "changed",
      slot: "smart",
      from: { model: "glm-5.3" },
      to: { model: "deepseek-v4.1-flash-1017" },
    });
    // Back to the default models: a change again, and the log says so.
    const back = await chooseOrg(ticking, w.owner, w.orgId, pick(null, null));
    expect(back.chosen_models.fast).toBe("deepseek-v4.1-flash-1017");
    expect(back.chosen_models.smart).toBe("glm-5.3");
    expect(back.history.slice(0, 2).map((h) => (h.kind === "changed" ? h.slot : h.kind))).toEqual([
      "fast",
      "smart",
    ]);
  });

  test("a line from before the split names the one analysis model for both tiers", async () => {
    const w = await world();
    await setOrg(d, randomUUID(), w.orgId, BOTH);
    const setting = { enabled: { transcription: ["scaleway"], analysis: ["scaleway"] } };
    const detail = {
      before: { ...setting, defaults: { transcription: "scaleway", analysis: "scaleway" } },
      after: { ...setting, defaults: { transcription: "scaleway", analysis: "scaleway" } },
      models: {
        before: { transcription: "whisper-large-v3", analysis: "glm-5.3" },
        after: { transcription: "whisper-large-v3", analysis: "qwen3.5-397b-a17b" },
      },
    };
    await sql`insert into account_event (id, org_id, actor_kind, type, subject_type, subject_id, detail, created_at)
      values (${randomUUID()}, ${w.orgId}, 'customer', 'ai_providers.changed', 'org', ${w.orgId}, ${JSON.stringify(detail)}::json, '2026-12-05T10:00:00Z')`;
    const lines = (await readOrg(d, w.owner, w.orgId)).history.filter((h) => h.kind === "changed");
    expect(lines.map((h) => (h.kind === "changed" ? h.slot : null)).sort()).toEqual([
      "fast",
      "smart",
    ]);
  });

  test("the model belongs to its provider: moving the job to another one runs that provider's first, or the one chosen with it", async () => {
    const w = await world();
    let minute = 0;
    const ticking = { ...d, now: () => new Date(Date.UTC(2026, 11, 14, 10, minute++)) };
    await setOrg(ticking, randomUUID(), w.orgId, BOTH);
    await chooseOrg(ticking, w.owner, w.orgId, {
      transcription: { provider: "scaleway", model: null },
      analysis: { provider: "scaleway", fast: "qwen3.5-397b-a17b", smart: "qwen3.5-397b-a17b" },
    });
    const moved = await chooseOrg(ticking, w.owner, w.orgId, choices("scaleway", "google"));
    expect(moved.chosen_models.fast).toBe("gemini-3.8-flash");
    expect(moved.chosen_models.smart).toBe("gemini-3.8-flash");
    expect(await stored(w.orgId)).toEqual({ t: null, f: null, s: null });
    const neon = await chooseOrg(ticking, w.owner, w.orgId, {
      transcription: { provider: "scaleway", model: null },
      analysis: { provider: "google", fast: "gemini-3.8-flash", smart: "gemini-4-neon" },
    });
    expect(neon.chosen_models.fast).toBe("gemini-3.8-flash");
    expect(neon.chosen_models.smart).toBe("gemini-4-neon");
    expect(neon.history[0]).toMatchObject({
      slot: "smart",
      from: { provider: "google", model: "gemini-3.8-flash" },
      to: { provider: "google", model: "gemini-4-neon" },
    });
    // A model the catalog dropped reads as the provider's first.
    await sql`update org set ai_smart_model = 'gemini-retired' where id = ${w.orgId}`;
    expect((await readOrg(d, w.owner, w.orgId)).chosen_models.smart).toBe("gemini-3.8-flash");
    // A model of the other provider is refused.
    await expect(
      chooseOrg(ticking, w.owner, w.orgId, {
        transcription: { provider: "scaleway", model: null },
        analysis: { provider: "google", fast: "qwen3.5-397b-a17b", smart: null },
      }),
    ).rejects.toThrow(/google does not offer qwen3.5-397b-a17b for fast/);
  });

  test("staff set the models with the provider, and the log says it", async () => {
    const w = await world();
    const set = await setOrg(d, randomUUID(), w.orgId, {
      ...BOTH,
      defaults: {
        transcription: { provider: "google", model: "gemini-4-neon" },
        analysis: { provider: "google", fast: "gemini-4-neon", smart: null },
      },
    });
    expect(set.chosen_models).toEqual({
      transcription: "gemini-4-neon",
      fast: "gemini-4-neon",
      smart: "gemini-3.8-flash",
    });
    expect(await stored(w.orgId)).toEqual({ t: "gemini-4-neon", f: "gemini-4-neon", s: null });
    const read = await readOrgForStaff(d, w.orgId);
    expect(read.chosen_models.fast).toBe("gemini-4-neon");
    expect((await readOrg(d, w.owner, w.orgId)).history[0]).toMatchObject({
      kind: "changed",
      to: { provider: "google" },
    });
  });

  describe("what each Google model would cost the account", () => {
    const PRICE = {
      currency: "USD" as const,
      inputPerM: 0.75,
      cachedInputPerM: null,
      audioInputPerM: 1,
      outputPerM: 3.75,
      longContext: null,
      perAudioSecond: null,
      perSearchQuery: null,
    };
    const priced = (model: string) =>
      [
        `vertex/${model}`,
        {
          ...PRICE,
          id: 1,
          provider: "vertex",
          model,
          source: "override" as const,
          effectiveFrom: new Date("2026-12-01T00:00:00Z"),
        },
      ] as const;
    const withPrices = (): AiProvidersDeps => ({
      ...d,
      prices: {
        current: () => ({
          prices: new Map([priced("gemini-3.8-flash"), priced("gemini-4-neon")]),
          usdToEur: 0.9,
        }),
      },
    });
    const NOW = new Date("2026-12-03T10:00:00Z");
    const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

    const conversation = (project: string, seconds: number, at: string) =>
      sql`insert into conversation (id, project_id, source, created_at, duration)
        values (${randomUUID()}, ${project}, 'PORTAL_AUDIO', ${at}::timestamptz, ${seconds})`;
    const call = (
      org: string,
      o: {
        at: string;
        kind: "speech" | "generate";
        model: string;
        input?: number;
        output?: number;
        audioInput?: number;
        status?: string;
        provider?: "vertex" | "openai-compatible";
        job?: Job;
        group?: string;
      },
    ) =>
      sql`insert into model_call (started_at, service, model_group, model, kind, status, attempt, ms,
          provider, routed_provider, routing_job, organisation_id, payer, input_tokens, output_tokens,
          audio_input_tokens, cost_micro_eur)
        values (${o.at}::timestamptz, 'echo-worker', ${o.group ?? (o.kind === "speech" ? "speech" : "text_fast")}, ${o.model}, ${o.kind}, ${o.status ?? "ok"}, 1, 1,
          ${o.provider ?? "vertex"}, ${(o.provider ?? "vertex") === "vertex" ? "google" : "scaleway"},
          ${o.job ?? (o.kind === "speech" ? "transcription" : "analysis")}, ${org}, 'account',
          ${o.input ?? null}, ${o.output ?? null}, ${o.audioInput ?? null}, 1)`;

    test("per hour from the price book and the log's output ratio, and the month from the account's own last 30 days", async () => {
      const w = await world();
      const other = await world();
      const read = { ...withPrices(), now: () => NOW };
      // Two hours of audio started in the window; one 40 days back and one deleted-free old one are outside it.
      await conversation(w.projectId, 3600, daysAgo(2));
      await conversation(w.projectId, 3600, daysAgo(20));
      await conversation(w.projectId, 7200, daysAgo(40));
      // Its fast calls (text_fast and multi_modal_fast) ran on Scaleway: 600k tokens in and
      // 100k out count; a failed one, an old one and another account's do not.
      await call(w.orgId, {
        at: daysAgo(3),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 400_000,
        output: 60_000,
        group: "text_fast",
      });
      await call(w.orgId, {
        at: daysAgo(9),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 200_000,
        output: 40_000,
        group: "multi_modal_fast",
      });
      // Its smart calls (chat and reports ask multi_modal_pro): 100k in and 10k out. A pro call
      // that carried a recording is transcription and counts in neither tier.
      await call(w.orgId, {
        at: daysAgo(6),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 100_000,
        output: 10_000,
        group: "multi_modal_pro",
      });
      await call(w.orgId, {
        at: daysAgo(6),
        kind: "generate",
        model: "gemini-3.8-flash",
        input: 500_000,
        output: 50_000,
        group: "multi_modal_pro",
        job: "transcription",
      });
      await call(w.orgId, {
        at: daysAgo(4),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 900_000,
        output: 900_000,
        status: "error",
      });
      await call(w.orgId, {
        at: daysAgo(45),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 900_000,
        output: 900_000,
      });
      await call(other.orgId, {
        at: daysAgo(3),
        kind: "generate",
        model: "glm-5.3",
        provider: "openai-compatible",
        input: 900_000,
        output: 900_000,
      });
      // The log's speech rows: 20 hours on gemini-4-neon at 6 output tokens a second. The Flash has too little to go on.
      await call(other.orgId, {
        at: daysAgo(5),
        kind: "speech",
        model: "gemini-4-neon",
        audioInput: 20 * 3600 * 32,
        input: 20 * 3600 * 32,
        output: 20 * 3600 * 6,
      });
      await call(other.orgId, {
        at: daysAgo(5),
        kind: "speech",
        model: "gemini-3.8-flash",
        audioInput: 3600 * 32,
        input: 3600 * 32,
        output: 3600 * 9,
      });

      const got = (await readOrg(read, w.orgMember, w.orgId)).model_costs;
      // Neon: 115,200 x 1.00 x 0.9 + 21,600 x 3.75 x 0.9; two hours of audio.
      expect(got.transcription["gemini-4-neon"]).toEqual({
        per_hour_micro_eur: 176_580,
        month_micro_eur: 353_160,
      });
      // Flash has too little in the log: the calibrated 18 tokens a second, 103,680 + 218,700.
      expect(got.transcription["gemini-3.8-flash"]).toEqual({
        per_hour_micro_eur: 322_380,
        month_micro_eur: 644_760,
      });
      // Fast: 600k x 0.75 x 0.9 + 100k x 3.75 x 0.9, on either Gemini.
      expect(got.fast["gemini-4-neon"]?.month_micro_eur).toBe(405_000 + 337_500);
      expect(got.fast["gemini-3.8-flash"]?.month_micro_eur).toBe(742_500);
      // Smart: 100k x 0.75 x 0.9 + 10k x 3.75 x 0.9, from the multi_modal_pro calls alone.
      expect(got.smart["gemini-4-neon"]?.month_micro_eur).toBe(67_500 + 33_750);
      expect(got.smart["gemini-3.8-flash"]?.month_micro_eur).toBe(101_250);
      // Nothing for Scaleway's models: the screen says nothing of them.
      expect(Object.keys(got.fast)).toEqual(["gemini-3.8-flash", "gemini-4-neon"]);
      expect(Object.keys(got.smart)).toEqual(["gemini-3.8-flash", "gemini-4-neon"]);

      // Staff read the same lines; an outsider reads nothing.
      expect((await readOrgForStaff(read, w.orgId)).model_costs).toEqual(got);
      await expect(readOrg(read, w.outsider, w.orgId)).rejects.toThrow();
    });

    test("an account with no use gets the rate and no monthly figure; without prices there are no lines", async () => {
      const w = await world();
      const read = { ...withPrices(), now: () => NOW };
      const got = (await readOrg(read, w.owner, w.orgId)).model_costs;
      expect(got.transcription["gemini-3.8-flash"]).toEqual({
        per_hour_micro_eur: 322_380,
        month_micro_eur: null,
      });
      expect(got.fast["gemini-3.8-flash"]?.month_micro_eur).toBeNull();
      expect(got.smart["gemini-3.8-flash"]?.month_micro_eur).toBeNull();
      expect((await readOrg({ ...d, now: () => NOW }, w.owner, w.orgId)).model_costs).toEqual({
        transcription: {},
        fast: {},
        smart: {},
      });
    });
  });
});
