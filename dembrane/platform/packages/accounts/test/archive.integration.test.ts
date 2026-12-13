import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID as id } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { createDb, grantRuntimeRole, schema } from "@dembrane/db";
import { localStorageHandler } from "@dembrane/storage";
import { eq } from "drizzle-orm";
import { archiveFile } from "../src/archive/customer";
import { destinationOptions } from "../src/archive/destination";
import { dryRun, publish, stage, withdraw } from "../src/archive/filing";
import { digest, sourceKey } from "../src/archive/model";
import { reconcile } from "../src/archive/reconcile";
import { ArchiveDocuments, TasksSummary } from "../src/contract";
import { tasksSummary } from "../src/customer";
import { accountsRoutes } from "../src/routes";
import { keys, packet } from "./archive-fixture";
import { admin, call, dropDatabase, type World, world } from "./helpers";

const run = admin ? describe : describe.skip;
const database = `archive_it_${process.pid}`;
const {
  account_archive_entry: entry,
  account_archive_workspace: link,
  account_archive_original: original,
  account_archive_source: source,
  workspace,
  org,
  org_membership: members,
  billing_account: billing,
} = schema;

run("A client reads verified historical documents in the right workspace", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const first = { id: id(), billingAccountId: id() };
  const second = { id: id(), billingAccountId: first.billingAccountId };
  const operators = keys();
  const op = () => ({ db: w.db, files: w.files, trust: operators.trust });
  const sample = () => packet(w.orgId, w.people.admin.appUserId as string, first);
  const route = (fileId?: string, ws?: string, orgId = w.orgId) =>
    "/api/v2/orgs/" +
    orgId +
    "/account/archive" +
    (fileId ? `/${fileId}/file` : "") +
    (ws ? `?workspace_id=${ws}` : "");
  const list = async (ws?: string, as: keyof World["people"] = "admin") => {
    const response = await call(w, "GET", route(undefined, ws), as);
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    return ArchiveDocuments.parse(response.data).documents;
  };
  const publishSample = async () => {
    const p = await sample();
    const batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    await stage(op(), batch, p.load, sig.prepare);
    await publish(op(), batch, sig.prepare, sig.publish);
    return p;
  };

  beforeAll(async () => {
    w = await world(database, accountsRoutes);
    await w.db.insert(billing).values({ id: first.billingAccountId, org_id: w.orgId });
    await w.db.insert(workspace).values(
      [first, second].map((s) => ({
        id: s.id,
        name: `Example ${s.id}`,
        org_id: w.orgId,
        billing_account_id: s.billingAccountId,
      })),
    );
  });
  afterAll(async () => {
    if (w) await w.close();
    await dropDatabase(database);
  });

  test("Dry run writes nothing, staging hides the files and a second approval releases them exactly once", async () => {
    const p = await sample(),
      batch = p.build();
    const sig = operators.sign(batch.batchDigest);
    const dry = await dryRun(w.db, batch, p.load);
    expect(dry.results.map((r) => r.state)).toEqual(["new", "new", "new"]);
    const coverage = () => reconcile(w.db, p.fx.config, p.inventory);
    expect((await coverage()).totals.revisions.new).toBe(4);
    expect(await w.db.select().from(original)).toHaveLength(0);
    expect(await w.db.select().from(entry)).toHaveLength(0);
    await expect(publish(op(), batch, sig.prepare, sig.publish)).rejects.toThrow("Stage");
    await stage(op(), batch, p.load, sig.prepare);
    await stage(op(), batch, p.load, sig.prepare);
    expect(await w.db.select().from(entry)).toHaveLength(3);
    expect(await w.db.select().from(source)).toHaveLength(4);
    expect((await coverage()).totals.originals.staged).toBe(3);
    expect(await w.db.select().from(original)).toHaveLength(3);
    expect(await w.db.select().from(link)).toHaveLength(2);
    expect(await list(first.id)).toEqual([]);
    const invoice = p.decision("invoice");
    const file = route(invoice.id, first.id);
    expect((await call(w, "GET", file, "admin")).status).toBe(404);
    await expect(publish(op(), batch, sig.prepare, sig.prepare)).rejects.toThrow();
    const counts = await Promise.all([
      publish(op(), batch, sig.prepare, sig.publish),
      publish(op(), batch, sig.prepare, sig.publish),
    ]);
    expect(counts.sort()).toEqual([0, 3]);
    expect(await publish(op(), batch, sig.prepare, sig.publish)).toBe(0);
    const report = await coverage();
    expect(report.totals).toEqual({
      revisions: { new: 0, held: 0, unchanged: 4, changed: 0, absent: 0 },
      originals: { staged: 0, published: 3, withdrawn: 0 },
      gaps: 3,
    });
    const later = structuredClone(p.inventory);
    later.candidates.pop();
    later.candidates[0]!.holds.push("partner");
    expect((await reconcile(w.db, p.fx.config, later)).totals.revisions).toEqual({
      new: 0,
      held: 0,
      unchanged: 2,
      changed: 1,
      absent: 1,
    });
    await expect(reconcile(w.db, { ...p.fx.config, drive: [] }, later)).rejects.toThrow("roots");
    const history = await list(first.id);
    expect(history).toHaveLength(3);
    expect(history[0]).toEqual({
      id: invoice.id,
      kind: "invoice",
      reference: invoice.reference,
      document_date: invoice.documentDate,
      scope: "workspaces",
    });
    expect((await list()).map((d) => d.kind)).toEqual(["dpa"]);
    expect((await list(undefined, "billing")).map((d) => d.kind)).toEqual(["dpa"]);
    expect((await list(second.id)).map((d) => d.kind)).toEqual(["dpa"]);
    const res = await w.app.request(file, { headers: { "x-as": "admin" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("location")).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(p.fx.bill));
    const listing = await w.app.request(route(undefined, first.id), {
      headers: { "x-as": "admin" },
    });
    expect(listing.headers.get("cache-control")).toBe("private, no-store");
    expect(
      Object.keys(((await listing.json()) as { documents: object[] }).documents[0] ?? {}).sort(),
    ).toEqual(["document_date", "id", "kind", "reference", "scope"]);
    expect(await w.db.select().from(schema.account_document)).toHaveLength(0);
    expect(await w.db.select().from(schema.account_signature)).toHaveLength(0);
    expect(await w.db.select().from(schema.account_task)).toHaveLength(0);
    expect(await w.db.select().from(members)).toHaveLength(4);
    expect(w.jobs.jobs).toEqual([]);
    const [company] = await w.db.select().from(org).where(eq(org.id, w.orgId));
    expect(company?.account_stage).toBe("prospect");
    expect((await call(w, "GET", route(invoice.id), "admin")).status).toBe(404);
    expect((await call(w, "GET", route(invoice.id, second.id), "admin")).status).toBe(404);
    expect(
      (await call(w, "GET", route(invoice.id, first.id, w.otherOrgId), "outsider")).status,
    ).toBe(404);
    for (const as of ["member", "signer", "staff", "key", "scoped", "outsider", null] as const) {
      expect([401, 403, 404]).toContain((await call(w, "GET", file, as)).status);
      expect([401, 403, 404]).toContain(
        (await call(w, "GET", route(undefined, first.id), as)).status,
      );
    }
    const originalRows = await w.db.select().from(original);
    const local = localStorageHandler(w.files);
    for (const row of originalRows) {
      const key = `private-archive/${row.objectId}.pdf`;
      const url = w.files.presignDownload(key, { expiresInSeconds: 10 });
      expect((await local(new Request(url))).status).toBe(404);
      expect((await local(new Request(url, { method: "PUT", body: "forged" }))).status).toBe(404);
      expect(
        (await local(new Request(url.replace("/private-archive", "//private-archive")))).status,
      ).toBe(404);
    }
  });

  test("A client with only filed history sees Documents without a sales stage or tasks", async () => {
    const summary = async (as: "admin" | "member") =>
      TasksSummary.parse((await call(w, "GET", "/api/v2/account/tasks-summary", as)).data);
    await w.db.update(org).set({ account_stage: null }).where(eq(org.id, w.orgId));
    expect((await summary("admin")).find((item) => item.org_id === w.orgId)).toMatchObject({
      tasks_waiting: 0,
      tasks_total: 0,
      account_stage: null,
      access: "account",
    });
    expect(await summary("member")).toEqual([]);
    await w.db.update(org).set({ is_partner: true }).where(eq(org.id, w.orgId));
    expect(await summary("admin")).toEqual([]);
    await w.db
      .update(org)
      .set({ is_partner: false, account_stage: "prospect" })
      .where(eq(org.id, w.orgId));
  });

  test("Matching shows active administrator IDs and eligible workspaces only", async () => {
    await w.db
      .update(workspace)
      .set({ usage_context: "external" })
      .where(eq(workspace.id, second.id));
    const result = await destinationOptions(w.db, w.orgId);
    expect(result).toMatchObject({
      eligible: true,
      administrators: [{ id: w.people.admin.appUserId, role: "admin" }],
      workspaces: [{ id: first.id, billingAccountId: first.billingAccountId }],
      excludedWorkspaces: 1,
    });
    expect(JSON.stringify(result)).not.toContain("@");
    await w.db
      .update(workspace)
      .set({ usage_context: "internal" })
      .where(eq(workspace.id, second.id));
  });

  test("A changed target invalidates the signed packet before any database operation", async () => {
    const p = await sample(),
      batch = p.build();
    const sig = operators.sign(batch.batchDigest);
    batch.filings[0]!.decision.reference = "DIFFERENT";
    await expect(stage(op(), batch, p.load, sig.prepare)).rejects.toThrow("signed plan changed");
  });
  test("A later batch cannot point the same source organisation at a different client", async () => {
    const originalPacket = await publishSample();
    const prior = originalPacket.inventory.candidates.find((row) => row.notionOrgIds.length);
    const next = await packet(w.otherOrgId, w.people.outsider.appUserId as string);
    if (!prior) throw new Error("Missing organisation");
    for (const candidate of next.inventory.candidates) candidate.notionOrgIds = prior.notionOrgIds;
    for (const row of next.review.decisions) {
      row.entity.registration = "00987654";
      row.scope = { type: "organisation" };
    }
    next.evidence.inventory = digest(next.inventory);
    next.review.evidenceDigest = digest(next.evidence);
    const batch = next.build();
    await expect(dryRun(w.db, batch, next.load)).rejects.toThrow("source is already mapped");
  });

  test("Access is checked again after a slow file read, and a withdrawn link never reopens on replay", async () => {
    const p = await publishSample();
    const batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    const d = p.decision("agreement");
    const files = Object.create(w.files) as World["files"];
    files.get = async (key: string) => {
      const result = await w.files.get(key);
      await withdraw(w.db, d.id, batch.batchDigest, "reviewer", "wrong-scope");
      return result;
    };
    await expect(
      archiveFile({ ...w.deps, files }, w.people.admin, w.orgId, d.id, first.id),
    ).rejects.toThrow();
    expect((await list(first.id)).some((item) => item.id === d.id)).toBe(false);
    expect(await withdraw(w.db, d.id, batch.batchDigest, "reviewer", "second-try")).toBe(false);
    await expect(publish(op(), batch, sig.prepare, sig.publish)).rejects.toThrow();
    await expect(stage(op(), batch, p.load, sig.prepare)).rejects.toThrow();
    const [row] = await w.db.select().from(entry).where(eq(entry.id, d.id));
    expect(row?.withdrawalReason).toBe("wrong-scope");
    expect(row?.publishedBy).toBe("two");
    expect((await call(w, "GET", route(d.id, first.id), "admin")).status).toBe(404);
  });

  test("A change of payer, workspace, administrator or partner status blocks a staged batch", async () => {
    const p = await sample(),
      batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    const attempt = () => publish(op(), batch, sig.prepare, sig.publish);
    await stage(op(), batch, p.load, sig.prepare);
    const update = (patch: Partial<typeof workspace.$inferInsert>) =>
      w.db.update(workspace).set(patch).where(eq(workspace.id, first.id));
    await update({ org_id: w.otherOrgId });
    await expect(attempt()).rejects.toThrow();
    await update({ org_id: w.orgId, handoff_status: "pending" });
    await expect(attempt()).rejects.toThrow();
    await update({ handoff_status: null });
    await w.db
      .update(billing)
      .set({ org_id: w.otherOrgId })
      .where(eq(billing.id, first.billingAccountId));
    await expect(attempt()).rejects.toThrow();
    await w.db
      .update(billing)
      .set({ org_id: w.orgId })
      .where(eq(billing.id, first.billingAccountId));
    await w.db.update(org).set({ is_partner: true }).where(eq(org.id, w.orgId));
    await expect(attempt()).rejects.toThrow();
    await w.db.update(org).set({ is_partner: false }).where(eq(org.id, w.orgId));
    const adminId = w.people.admin.appUserId as string;
    await w.db.update(members).set({ role: "member" }).where(eq(members.user_id, adminId));
    await expect(attempt()).rejects.toThrow();
    await w.db.update(members).set({ role: "admin" }).where(eq(members.user_id, adminId));
    expect(
      (await w.db.select().from(entry).where(eq(entry.batchDigest, batch.batchDigest))).every(
        (r) => !r.publishedAt,
      ),
    ).toBe(true);
    expect(await attempt()).toBe(3);
    const url = route(p.decision("invoice").id, first.id);
    await update({ handoff_status: "pending" });
    expect((await call(w, "GET", url, "admin")).status).toBe(404);
    await update({ handoff_status: null });
    expect((await call(w, "GET", url, "admin")).status).toBe(200);
    await w.db
      .update(members)
      .set({ deleted_at: new Date().toISOString() })
      .where(eq(members.user_id, adminId));
    expect((await call(w, "GET", url, "admin")).status).toBe(404);
    await w.db.update(members).set({ deleted_at: null }).where(eq(members.user_id, adminId));
  });

  test("A damaged original never reaches the client or gets overwritten on retry", async () => {
    const p = await publishSample(),
      batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    const d = p.decision("invoice");
    const [row] = await w.db.select().from(original).where(eq(original.sha256, d.sha256));
    if (!row) throw new Error("Missing original");
    const bad = new Uint8Array(row.byteCount);
    const key = `private-archive/${row.objectId}.pdf`;
    await w.files.put(key, bad);
    expect((await call(w, "GET", route(d.id, first.id), "admin")).status).toBe(404);
    await expect(stage(op(), batch, p.load, sig.prepare)).rejects.toThrow();
    expect(new Uint8Array(await (await w.files.get(key))!.arrayBuffer())).toEqual(bad);
    await w.files.delete(key);
    await expect(stage(op(), batch, p.load, sig.prepare)).rejects.toThrow("missing");
    expect(await w.files.exists(key)).toBe(false);
    await expect(publish(op(), batch, sig.prepare, sig.publish)).rejects.toThrow();
  });

  test("A missing original prevents the entire batch from publishing until a safe retry", async () => {
    const p = await sample(),
      batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    const files = Object.create(w.files) as World["files"];
    files.put = async () => {
      throw new Error("Interrupted");
    };
    await expect(stage({ ...op(), files }, batch, p.load, sig.prepare)).rejects.toThrow(
      "Interrupted",
    );
    await expect(publish(op(), batch, sig.prepare, sig.publish)).rejects.toThrow();
    const ids = batch.filings.map((f) => f.decision.id);
    expect((await list(first.id)).some((r) => ids.includes(r.id))).toBe(false);
    await stage(op(), batch, p.load, sig.prepare);
    expect(await publish(op(), batch, sig.prepare, sig.publish)).toBe(3);
    expect((await list(first.id)).filter((r) => ids.includes(r.id))).toHaveLength(3);
  });

  test("A signed live record or a changed invoice reference stops import before reserving any new links", async () => {
    const p = await sample(),
      batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    const d = p.decision("invoice");
    await w.db.insert(schema.account_document).values({
      id: id(),
      orgId: w.orgId,
      kind: "invoice",
      title: "Live invoice",
      body: "",
      reference: d.reference.toLowerCase(),
      status: "sent",
    });
    await expect(stage(op(), batch, p.load, sig.prepare)).rejects.toThrow("live records");
    expect(
      await w.db.select().from(entry).where(eq(entry.batchDigest, batch.batchDigest)),
    ).toHaveLength(0);
  });

  test("One Drive revision cannot supply two different PDFs", async () => {
    const firstPacket = await publishSample();
    const next = await sample();
    const previous = firstPacket.inventory.candidates.find(
      (c) => c.source.system === "drive",
    )?.source;
    const candidate = next.inventory.candidates.find((c) => c.source.system === "drive")?.source;
    if (previous?.system !== "drive" || candidate?.system !== "drive")
      throw new Error("Missing Drive fixture");
    const oldKey = sourceKey(candidate);
    candidate.file = previous.file;
    const newKey = sourceKey(candidate);
    const record = next.evidence.files.find((f) => f.sourceKeys.includes(oldKey));
    if (!record) throw new Error("Missing invoice");
    record.sourceKeys = record.sourceKeys.map((k) => (k === oldKey ? newKey : k));
    next.decision("invoice").sourceKeys = record.sourceKeys;
    next.evidence.inventory = digest(next.inventory);
    next.review.evidenceDigest = digest(next.evidence);
    const batch = next.build();
    await expect(
      stage(op(), batch, next.load, operators.sign(batch.batchDigest).prepare),
    ).rejects.toThrow("Source revision");
    expect(
      await w.db.select().from(entry).where(eq(entry.batchDigest, batch.batchDigest)),
    ).toHaveLength(0);
  });

  test("One credit note can cover two named workspaces without becoming a payment or an organisation-wide invoice", async () => {
    const p = await sample();
    const d = p.decision("invoice");
    d.kind = "credit_note";
    d.scope = { type: "workspaces", workspaces: [first, second] };
    const batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    await stage(op(), batch, p.load, sig.prepare);
    await publish(op(), batch, sig.prepare, sig.publish);
    for (const ws of [first, second]) {
      expect((await list(ws.id)).find((item) => item.id === d.id)?.kind).toBe("credit_note");
      expect((await call(w, "GET", route(d.id, ws.id), "admin")).status).toBe(200);
    }
    expect((await list()).some((item) => item.id === d.id)).toBe(false);
    expect(w.jobs.jobs).toEqual([]);
  });

  test("An organisation billing user needs live workspace rights to open a scoped PDF", async () => {
    const p = await publishSample();
    const url = route(p.decision("invoice").id, first.id);
    const get = async () => (await call(w, "GET", url, "billing")).status;
    expect(await get()).toBe(404);
    const memberId = id();
    await w.db.insert(schema.workspace_membership).values({
      id: memberId,
      role: "billing",
      user_id: w.people.billing.appUserId as string,
      workspace_id: first.id,
    });
    expect(await get()).toBe(200);
    await w.db
      .update(schema.workspace_membership)
      .set({ expires_at: "2020-01-01T00:00:00.000Z" })
      .where(eq(schema.workspace_membership.id, memberId));
    expect(await get()).toBe(404);
    await w.db
      .update(schema.directus_users)
      .set({ status: "suspended" })
      .where(eq(schema.directus_users.id, w.people.billing.directusUserId));
    expect((await call(w, "GET", route(p.decision("dpa").id), "billing")).status).toBe(404);
    await w.db
      .update(schema.directus_users)
      .set({ status: "active" })
      .where(eq(schema.directus_users.id, w.people.billing.directusUserId));
  });

  test("A correction keeps the original and withdrawn record but needs a new signed filing", async () => {
    const p = await publishSample();
    const old = p.decision("agreement"),
      previous = p.build();
    await withdraw(w.db, old.id, previous.batchDigest, "reviewer", "incorrect-workspace");
    const status = async () =>
      (await reconcile(w.db, p.fx.config, p.inventory)).revisions.find(
        (row) => row.key === old.sourceKeys[0],
      )?.filing;
    expect(await status()).toMatchObject({ state: "withdrawn", id: old.id });
    const replacement = {
      ...old,
      id: id(),
      replaces: old.id,
      scope: { type: "workspaces" as const, workspaces: [second] },
    };
    p.review.decisions = [replacement];
    p.review.held = previous.filings
      .filter((f) => f.decision.id !== old.id)
      .map((f) => ({ sha256: f.decision.sha256, reason: "already-filed" }));
    const batch = p.build(),
      sig = operators.sign(batch.batchDigest);
    await stage(op(), batch, p.load, sig.prepare);
    expect(await publish(op(), batch, sig.prepare, sig.publish)).toBe(1);
    expect((await call(w, "GET", route(old.id, first.id), "admin")).status).toBe(404);
    expect((await call(w, "GET", route(replacement.id, first.id), "admin")).status).toBe(404);
    expect((await call(w, "GET", route(replacement.id, second.id), "admin")).status).toBe(200);
    expect(await status()).toMatchObject({ state: "published", id: replacement.id });
    expect(await w.db.select().from(original).where(eq(original.sha256, old.sha256))).toHaveLength(
      1,
    );
    expect(await w.db.select().from(entry).where(eq(entry.sha256, old.sha256))).toHaveLength(2);
  });

  test("Two operators can rehearse the commands without sharing keys or giving the reviewer database access", async () => {
    const p = await sample();
    const root = mkdtempSync(join(tmpdir(), "echo-archive-test-"));
    const dir = join(root, "packet");
    const save = (path: string, value: unknown) =>
      writeFileSync(
        path,
        value instanceof Uint8Array || typeof value === "string" ? value : JSON.stringify(value),
        { mode: 0o600, flag: "wx" },
      );
    const command = (args: string[], extra: Record<string, string> = {}, error?: string) => {
      const result = Bun.spawnSync(
        [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "../src/archive-cli.ts"),
          ...args,
        ],
        {
          env: {
            APP_ENV: "test",
            ARCHIVE_TARGET: "test",
            ARCHIVE_DIR: dir,
            ARCHIVE_TRUST_FILE: join(root, "trusted.json"),
            FILES_LOCAL_ROOT: join(root, "bucket"),
            ...extra,
          },
        },
      );
      const reason = result.stderr.toString();
      if (error) {
        expect(result.exitCode).toBe(1);
        expect(reason).toContain(error);
        expect(result.stdout.byteLength).toBe(0);
        return;
      }
      expect(result.exitCode, reason).toBe(0);
      return JSON.parse(result.stdout.toString()) as unknown;
    };
    try {
      mkdirSync(dir, { mode: 0o700 });
      const checkout = join(root, "another-project");
      const nested = join(checkout, "incoming");
      mkdirSync(nested, { recursive: true, mode: 0o700 });
      save(join(checkout, ".git"), "gitdir: ../somewhere");
      command(["inspect"], { ARCHIVE_DIR: nested }, "outside the checkout");
      const wrongKey = join(checkout, "reviewer.key");
      save(wrongKey, operators.a.privateKey);
      const database = { ARCHIVE_DATABASE_URL: w.url };
      const one = { ARCHIVE_ACTOR: "one", ARCHIVE_SIGNING_KEY: join(root, "one.key") };
      const two = { ARCHIVE_ACTOR: "two", ARCHIVE_SIGNING_KEY: join(root, "two.key") };
      const { batchDigest } = p.build();
      save(join(root, "trusted.json"), operators.trust);
      save(one.ARCHIVE_SIGNING_KEY, operators.a.privateKey);
      save(two.ARCHIVE_SIGNING_KEY, operators.b.privateKey);
      for (const [name, value] of Object.entries({
        sources: p.fx.config,
        inventory: p.inventory,
        evidence: p.evidence,
        review: p.review,
        lookup: [w.orgId],
      }))
        save(join(dir, `${name}.json`), value);
      for (const [sha, bytes] of p.files) save(join(dir, `${sha}.pdf`), bytes);
      save(join(dir, "selection.json"), {
        inventory: digest(p.inventory),
        sourceKeys: p.evidence.files.flatMap((f) => f.sourceKeys),
      });
      expect(command(["fetch", "check"])).toMatchObject({ selected: 4, drive: 1, notion: 3 });
      expect(command(["match"], database)).toEqual({ checked: 1, eligible: 1 });
      command(["match"], database, "Output already exists");
      command(["dry-run"], { DATABASE_URL: w.url }, "Missing ARCHIVE_DATABASE_URL");
      command(["dry-run"], { ...database, APP_ENV: "prod" }, "target does not match");
      expect(command(["inspect"])).toMatchObject({ batchDigest, originals: 3, sourceRevisions: 4 });
      expect(command(["dry-run"], database)).toMatchObject({ batchDigest, held: 0 });
      command(["sign", "prepare", "0".repeat(64)], one, "Confirm the reviewed batch");
      command(
        ["sign", "prepare", batchDigest],
        { ...one, ARCHIVE_SIGNING_KEY: join(dir, "review.json") },
        "outside the transfer directory",
      );
      command(
        ["sign", "prepare", batchDigest],
        { ...one, ARCHIVE_SIGNING_KEY: wrongKey },
        "outside the transfer directory",
      );
      command(["sign", "prepare", batchDigest], one);
      expect(command(["stage", batchDigest], database)).toEqual({ staged: 3 });
      command(["sign", "publish", batchDigest], two, "Missing fresh-inventory.json");
      save(join(dir, "fresh-inventory.json"), {
        ...p.inventory,
        capturedAt: new Date().toISOString(),
      });
      expect(command(["compare"])).toMatchObject({ checked: 4 });
      command(["sign", "publish", batchDigest], two);
      expect(command(["publish", batchDigest], database)).toEqual({ published: 3 });
      expect(command(["publish", batchDigest], database)).toEqual({ published: 0 });
      expect(command(["reconcile"], database)).toMatchObject({ revisions: { unchanged: 4 } });
      for (const decision of p.review.decisions) {
        const withdraw = ["withdraw", decision.id, batchDigest, "practice"];
        const env = { ...database, ARCHIVE_ACTOR: "incident-team", ARCHIVE_DIR: "" };
        expect(command(withdraw, env)).toEqual({ withdrawn: true });
        expect(command(withdraw, env)).toEqual({ withdrawn: false });
      }
      command(["publish", batchDigest], database, "withdrawn");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("The deployed API role can serve an original but cannot change a filing or read the transfer record", async () => {
    const p = await publishSample();
    const d = p.decision("invoice");
    const role = `archive_test_${id().replaceAll("-", "")}`;
    const owner = createDb({ url: w.url, poolMax: 1 });
    const runtime = createDb({ url: w.url, poolMax: 1 });
    try {
      await owner.client.unsafe(`create role ${role} nologin`);
      for (let run = 0; run < 2; run++) {
        await grantRuntimeRole(w.url, role, ["public"]);
        const rights = await owner.client`select table_name, privilege_type
          from information_schema.table_privileges where grantee=${role}
          and table_schema='public' and table_name like 'account_archive_%'
          order by table_name,privilege_type`;
        expect([...rights]).toEqual([
          { table_name: "account_archive_original", privilege_type: "SELECT" },
          { table_name: "account_archive_workspace", privilege_type: "SELECT" },
        ]);
      }
      await runtime.client.unsafe(`set role ${role}`);
      const deps = {
        ...w.deps,
        db: runtime.db,
        access: new Access(new DrizzleAccessStore(runtime.db)),
      };
      expect(await archiveFile(deps, w.people.admin, w.orgId, d.id, first.id)).toEqual(
        new Uint8Array(p.fx.bill),
      );
      await tasksSummary(deps, w.people.admin);
      const query = async (statement: string) => await runtime.client.unsafe(statement);
      for (const sql of [
        "select pointer from account_archive_source limit 1",
        "select batch_digest from account_archive_entry limit 1",
        "update account_archive_entry set withdrawn_at = now() where false",
        "delete from account_archive_workspace where false",
        "insert into account_archive_original default values",
      ])
        await expect(query(sql)).rejects.toThrow(/permission denied/);
      expect(
        await query(
          "select has_table_privilege(current_user, 'account_document', 'UPDATE') as allowed",
        ),
      ).toMatchObject([{ allowed: true }]);
    } finally {
      await runtime.close();
      try {
        await owner.client.unsafe(`drop owned by ${role}`);
        await owner.client.unsafe(`drop role ${role}`);
      } finally {
        await owner.close();
      }
    }
  });

  test("The transfer login can file and withdraw without editing client accounts or live documents", async () => {
    const p = await sample();
    const batch = p.build();
    const sig = operators.sign(batch.batchDigest);
    const role = `transfer_test_${id().replaceAll("-", "")}`;
    const owner = createDb({ url: w.url, poolMax: 1 });
    const transfer = createDb({ url: w.url, poolMax: 1 });
    try {
      await owner.client.unsafe(`create role ${role} nologin`);
      const grants = await Bun.file(join(import.meta.dir, "../archive-role.sql")).text();
      await owner.client.unsafe(grants.replaceAll(':"archive_role"', role));
      await transfer.client.unsafe(`set role ${role}`);
      const db = transfer.db;
      const operator = { ...op(), db };
      expect((await destinationOptions(db, w.orgId)).eligible).toBe(true);
      expect((await dryRun(db, batch, p.load)).results).toHaveLength(3);
      expect(await stage(operator, batch, p.load, sig.prepare)).toBe(3);
      expect(await publish(operator, batch, sig.prepare, sig.publish)).toBe(3);
      const inv = p.decision("invoice");
      expect(await withdraw(db, inv.id, batch.batchDigest, "reviewer", "practice")).toBe(true);
      const report = await reconcile(db, p.fx.config, p.inventory);
      expect(report.revisions.find((row) => row.key === inv.sourceKeys[0])?.filing?.state).toBe(
        "withdrawn",
      );
      const query = async (statement: string) => await transfer.client.unsafe(statement);
      for (const sql of [
        "select email from auth_user where false",
        "select token from auth_session where false",
        "select body from account_document where false",
        "update org_membership set role = 'owner' where false",
        "update billing_account set tier='free' where false",
        "update account_document set reference=null where false",
        "update account_archive_entry set scope='organisation' where false",
        "delete from account_archive_entry where false",
      ])
        await expect(query(sql)).rejects.toThrow(/permission denied/);
    } finally {
      await transfer.close();
      try {
        await owner.client.unsafe(`drop owned by ${role}`);
        await owner.client.unsafe(`drop role ${role}`);
      } finally {
        await owner.close();
      }
    }
  });

  test("A lost workspace link cannot turn a scoped agreement into an organisation-wide one", async () => {
    const p = await publishSample();
    const d = p.decision("agreement");
    await w.db.delete(link).where(eq(link.entryId, d.id));
    expect((await list()).some((doc) => doc.id === d.id)).toBe(false);
    expect((await list(first.id)).some((doc) => doc.id === d.id)).toBe(false);
  });
});
