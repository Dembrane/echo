import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";
import {
  applyOutsideTransaction,
  ContractArchiveMissing,
  LOCK_ATTEMPTS,
  lockedSession,
  type Migration,
  MigrationLockLost,
  migrate,
  recordContractArchive,
} from "../src/migrate";

// Counted from the journal so a new migration does not require editing this test.
const journal = (await Bun.file(
  new URL("../migrations/meta/_journal.json", import.meta.url),
).json()) as {
  entries: { tag: string; when: number }[];
};
const TOTAL = journal.entries.length;
const BASELINE = 2;
const CONTRACTS = journal.entries.filter((e) => e.tag.includes("_contract_")).map((e) => e.tag);
const CONTRACT = CONTRACTS.length;
// Drizzle records a migration by its journal timestamp.
// Any recent migration that alters a busy table.
const FREE_TIER_MILLIS = journal.entries.find((e) => e.tag === "0028_expand_free_tier_allowance")
  ?.when as number;
// The index migration is the one these tests replay; later migrations are plain column adds.
const INDEX_MIGRATION_MILLIS = journal.entries.find(
  (e) => e.tag === "0071_expand_model_call_indexes_concurrently",
)?.when as number;
const CONTRACT_MILLIS = journal.entries
  .filter((e) => e.tag.includes("_contract_"))
  .map((e) => String(e.when));

// Needs a scratch Postgres with pgvector: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const base = admin?.slice(0, admin.lastIndexOf("/"));
const run = admin ? describe : describe.skip;

run("migrate", () => {
  const sql = admin ? postgres(admin, { max: 1, onnotice: () => {} }) : (undefined as never);
  beforeAll(async () => {
    for (const db of [
      "mig_fresh",
      "mig_constraints",
      "mig_adopt",
      "mig_hold",
      "mig_gtm",
      "mig_demo_grant",
      "mig_staff_key",
      "mig_guard",
      "mig_preview",
      "mig_release",
      "mig_release_guard",
      "mig_lock",
      "mig_lock_retry",
      "mig_concurrent",
      "mig_keep",
      "mig_rebuild",
      "mig_build_timeout",
      "mig_optional",
      "mig_untrusted",
      "mig_lost",
    ]) {
      await sql.unsafe(`drop database if exists ${db}`);
      await sql.unsafe(`create database ${db}`);
    }
    // Other test files create and drop databases on the same server at the same time.
  }, 30_000);
  afterAll(() => sql.end());

  // The schema Directus made, without migration history: what prod is before cutover.
  const directusSchema = async (name: string) => {
    const db = postgres(`${base}/${name}`, { max: 1, onnotice: () => {} });
    for (const tag of ["0000_baseline", "0001_baseline_guards"]) {
      const file = await Bun.file(new URL(`../migrations/${tag}.sql`, import.meta.url)).text();
      for (const statement of file.split("--> statement-breakpoint"))
        if (statement.trim()) await db.unsafe(statement);
    }
    await db.end();
  };

  test("builds an empty database from the chain, then does nothing on a second run", async () => {
    const first = await migrate(`${base}/mig_fresh`, { appEnv: "test" });
    expect(first).toEqual({ adoptedBaseline: false, applied: TOTAL });
    const second = await migrate(`${base}/mig_fresh`, { appEnv: "test" });
    expect(second).toEqual({ adoptedBaseline: false, applied: 0 });
    // The whole chain on an empty database takes about half a second alone, and several
    // seconds while the rest of the suite runs in parallel against the same server.
  }, 30_000);

  // Builds its own database, like the tests below: it must not depend on another test having
  // migrated one first.
  test("the provider constraints are added not validated, and still refuse a bad value", async () => {
    const url = `${base}/mig_constraints`;
    // Each step names itself if it stalls, so a slow server is told apart from a slow query.
    const within = <T>(step: string, work: Promise<T>) =>
      Promise.race([
        work,
        Bun.sleep(15_000).then(() => {
          throw new Error(`${step} did not answer in 15 s`);
        }),
      ]);
    await within("the migration", migrate(url, { appEnv: "test" }));
    const db = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 10 });
    try {
      const rows = await within(
        "the constraint listing",
        db<{ conname: string; convalidated: boolean }[]>`
          select conname, convalidated from pg_constraint
          where conname in ('org_ai_transcription_providers_check', 'org_ai_analysis_providers_check',
            'org_ai_transcription_default_check',
            'org_ai_analysis_default_check', 'project_ai_transcription_provider_check',
            'project_ai_analysis_provider_check', 'conversation_ai_transcription_provider_check')`,
      );
      expect(rows.map((r) => r.conname).sort()).toEqual([
        "conversation_ai_transcription_provider_check",
        "org_ai_analysis_default_check",
        "org_ai_analysis_providers_check",
        "org_ai_transcription_default_check",
        "org_ai_transcription_providers_check",
        "project_ai_analysis_provider_check",
        "project_ai_transcription_provider_check",
      ]);
      // Validating scans the table while the release's locks are held: a later migration does it.
      expect(rows.every((r) => !r.convalidated)).toBe(true);
      const bad = await within(
        "the insert of a bad value",
        db`insert into org (id, name, ai_analysis_default) values (gen_random_uuid(), 'x', 'nowhere')`.then(
          () => null,
          (e: unknown) => e as Error,
        ),
      );
      expect(bad?.message).toMatch(/org_ai_analysis_default_check/);
    } finally {
      await db.end({ timeout: 5 });
    }
  }, 30_000);

  test("a migration marked no-transaction builds its indexes concurrently and leaves them valid", async () => {
    const url = `${base}/mig_concurrent`;
    // A concurrent build cannot run in a transaction: it fails if the runner puts it in one.
    expect(await migrate(url, { appEnv: "test" })).toEqual({
      adoptedBaseline: false,
      applied: TOTAL,
    });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const rows = await db<{ name: string; valid: boolean }[]>`
        select c.relname as name, i.indisvalid as valid
        from pg_index i join pg_class c on c.oid = i.indexrelid
        where c.relname in ('model_call_recorded_at_idx', 'model_call_org_started_idx')
        order by c.relname`;
      expect(rows.map((r) => [r.name, r.valid])).toEqual([
        ["model_call_org_started_idx", true],
        ["model_call_recorded_at_idx", true],
      ]);
      // A run that did not finish leaves an invalid index and no history row: running it again heals it.
      await db`delete from drizzle.__drizzle_migrations where created_at = ${INDEX_MIGRATION_MILLIS}`;
      await db`update pg_index set indisvalid = false where indexrelid = 'model_call_org_started_idx'::regclass`;
      expect(await migrate(url, { appEnv: "test" })).toEqual({
        adoptedBaseline: false,
        applied: 1,
      });
      const [again] = await db<{ valid: boolean }[]>`
        select indisvalid as valid from pg_index where indexrelid = 'model_call_org_started_idx'::regclass`;
      expect(again?.valid).toBe(true);
    } finally {
      await db.end({ timeout: 5 });
    }
  }, 30_000);

  const INDEXES = ["model_call_recorded_at_idx", "model_call_org_started_idx"] as const;
  /** Each index's catalog identity and validity: a rebuilt index has a new oid. */
  const indexState = async (db: postgres.Sql) => {
    const rows = await db<{ name: string; oid: number; valid: boolean }[]>`
      select c.relname as name, c.oid::int as oid, i.indisvalid as valid
      from pg_index i join pg_class c on c.oid = i.indexrelid
      where c.relname = any(${[...INDEXES]}) order by c.relname`;
    return Object.fromEntries(rows.map((r) => [r.name, { oid: r.oid, valid: r.valid }]));
  };
  /** Forgets the last migration, as a deploy that did not finish it would leave the history. */
  const forgetLast = async (db: postgres.Sql) => {
    await db`delete from drizzle.__drizzle_migrations where created_at = ${INDEX_MIGRATION_MILLIS}`;
  };

  test("an index that is already built and valid is kept, not dropped and built again", async () => {
    // A build that outlived its job finishes after it; the next deploy runs the migration again.
    const url = `${base}/mig_keep`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const before = await indexState(db);
      await forgetLast(db);
      expect(await migrate(url, { appEnv: "test" })).toEqual({
        adoptedBaseline: false,
        applied: 1,
      });
      expect(await indexState(db)).toEqual(before);
      expect(Object.values(before).every((i) => i.valid)).toBe(true);
    } finally {
      await db.end({ timeout: 5 });
    }
  }, 30_000);

  test("only an invalid index is dropped and built again", async () => {
    const url = `${base}/mig_rebuild`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const before = await indexState(db);
      await forgetLast(db);
      await db`update pg_index set indisvalid = false where indexrelid = 'model_call_org_started_idx'::regclass`;
      await migrate(url, { appEnv: "test" });
      const after = await indexState(db);
      expect(after.model_call_org_started_idx?.valid).toBe(true);
      expect(after.model_call_org_started_idx?.oid).not.toBe(
        before.model_call_org_started_idx?.oid,
      );
      // The other one was valid and stayed as it was.
      expect(after.model_call_recorded_at_idx).toEqual(before.model_call_recorded_at_idx as never);
    } finally {
      await db.end({ timeout: 5 });
    }
  }, 30_000);

  /** A one-statement migration as the runner reads one, to run on its own. */
  const probe = (marker: string): Migration => ({
    tag: "probe",
    folderMillis: 1,
    hash: "probe",
    sql: [
      `${marker}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "probe_idx" ON "model_call" USING btree ("model")`,
    ],
  });
  const journalRows = async (db: postgres.Sql) =>
    Number((await db`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]?.n);

  test("a migration without the optional marker waits for a long-open transaction only as long as the lock timeout, then fails and records nothing", async () => {
    const url = `${base}/mig_build_timeout`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 2, onnotice: () => {} });
    const session = await lockedSession(url);
    try {
      // A transaction that writes model_call and never finishes: the build waits for it.
      const holder = await db.reserve();
      await holder`begin`;
      await holder`lock table model_call in row exclusive mode`;
      const before = await journalRows(db);
      const started = Date.now();
      const outcome = await applyOutsideTransaction(
        session,
        probe("-- migrate: no-transaction"),
        "1s",
        () => {},
      ).then(
        () => "applied",
        (e: unknown) => e,
      );
      const elapsed = Date.now() - started;
      await holder`rollback`;
      holder.release();
      const err = outcome as { code?: string; cause?: { code?: string } };
      expect(err.code ?? err.cause?.code).toBe("55P03");
      // Each attempt gave up after the timeout, and there are LOCK_ATTEMPTS of them.
      expect(elapsed).toBeGreaterThanOrEqual(LOCK_ATTEMPTS * 1_000);
      expect(elapsed).toBeLessThan(20_000);
      expect(await journalRows(db)).toBe(before);
      // Its invalid leftover is dropped by the next try, which builds it once the wait is over.
      expect(
        await applyOutsideTransaction(session, probe("-- migrate: no-transaction"), "1s"),
      ).toBe(true);
    } finally {
      session.close();
      await session.sql.end({ timeout: 5 }).catch(() => {});
      await db.end({ timeout: 5 });
    }
  }, 60_000);

  test("an optional build held up by a long-open transaction on another table does not fail the run: it warns, records nothing, and the next run builds it", async () => {
    const url = `${base}/mig_optional`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 2, onnotice: () => {} });
    try {
      await forgetLast(db);
      await db`drop index concurrently "model_call_recorded_at_idx"`;
      await db`drop index concurrently "model_call_org_started_idx"`;
      const recorded = await journalRows(db);
      // A report on another table: its snapshot is older than the build, which waits for it to end.
      const holder = await db.reserve();
      await holder`begin isolation level repeatable read`;
      await holder`select count(*) from conversation`;
      const warnings: string[] = [];
      const started = Date.now();
      let result: Awaited<ReturnType<typeof migrate>>;
      try {
        result = await migrate(url, {
          appEnv: "test",
          noTransactionLockTimeout: "1s",
          warn: (m) => warnings.push(m),
        });
      } finally {
        await holder`rollback`;
        holder.release();
      }
      // One timeout, not LOCK_ATTEMPTS of them: the next deploy is the retry.
      expect(Date.now() - started).toBeLessThan(LOCK_ATTEMPTS * 1_000 + 3_000);
      expect(result).toEqual({
        adoptedBaseline: false,
        applied: 0,
        deferred: ["0071_expand_model_call_indexes_concurrently"],
      });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("model_call_recorded_at_idx");
      expect(warnings[0]).toContain("0071_expand_model_call_indexes_concurrently");
      expect(await journalRows(db)).toBe(recorded);
      // The build that gave up left nothing invalid behind.
      expect(await indexState(db)).toEqual({});
      expect(await migrate(url, { appEnv: "test" })).toEqual({
        adoptedBaseline: false,
        applied: 1,
      });
      expect(Object.values(await indexState(db)).map((i) => i.valid)).toEqual([true, true]);
      expect(await journalRows(db)).toBe(recorded + 1);
    } finally {
      await db.end({ timeout: 5 });
    }
  }, 60_000);

  test("a connection replaced while a statement runs marks that statement untrusted and the migration is not recorded", async () => {
    const url = `${base}/mig_untrusted`;
    await migrate(url, { appEnv: "test" });
    const session = await lockedSession(url);
    const killer = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const before = await journalRows(killer);
      // The connection dies after the check that precedes the statement: the driver runs the
      // statement on a new connection, which holds no lock.
      let first = true;
      const sql = new Proxy(session.sql, {
        get(target, prop, receiver) {
          if (prop !== "unsafe") return Reflect.get(target, prop, receiver);
          return async (q: string) => {
            if (q.includes("probe_idx") && first) {
              first = false;
              await killer`select pg_terminate_backend(${session.pid})`;
              await Bun.sleep(300);
            }
            return target.unsafe(q);
          };
        },
      });
      const err = await applyOutsideTransaction(
        { ...session, sql },
        probe("-- migrate: no-transaction"),
        "5s",
        () => {},
      ).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(MigrationLockLost);
      expect((err as MigrationLockLost).untrusted).toContain("probe_idx");
      expect(await journalRows(killer)).toBe(before);
    } finally {
      session.close();
      await session.sql.end({ timeout: 5 }).catch(() => {});
      await killer.end({ timeout: 5 });
    }
  }, 30_000);

  test("a dropped connection is an error, not a new connection without the advisory lock", async () => {
    const url = `${base}/mig_lost`;
    const session = await lockedSession(url);
    const killer = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await session.check();
      await killer`select pg_terminate_backend(${session.pid})`;
      await Bun.sleep(300);
      // The driver would reconnect for the next query and run it unlocked; check refuses.
      await expect(session.check()).rejects.toBeInstanceOf(MigrationLockLost);
      await expect(session.check()).rejects.toBeInstanceOf(MigrationLockLost);
    } finally {
      session.close();
      await session.sql.end({ timeout: 5 }).catch(() => {});
      await killer.end({ timeout: 5 });
    }
  }, 30_000);

  test("adopts a database that already has the schema without re-running the baseline", async () => {
    // Running the baseline again would fail on its existing tables, and later migrations
    // need the tables it made.
    await directusSchema("mig_adopt");
    const r = await migrate(`${base}/mig_adopt`, { appEnv: "test" });
    expect(r.adoptedBaseline).toBe(true);
    // The baseline is recorded, not run; later migrations run normally.
    expect(r.applied).toBe(TOTAL - BASELINE);
  }, 30_000);

  test("holds contract migrations back for a database the old stack shares", async () => {
    const r = await migrate(`${base}/mig_hold`, { holdContract: true, appEnv: "prod" });
    expect(r).toEqual({ adoptedBaseline: false, applied: TOTAL - CONTRACT });
    const db = postgres(`${base}/mig_hold`, { max: 1, onnotice: () => {} });
    // A table the contract migration drops is still there for the old stack.
    const [row] = await db`select to_regclass('public.project_analysis_run') is not null as kept`;
    await db.end();
    expect(row?.kept).toBe(true);
  }, 30_000);

  test("binds only original live grants on previously issued hashed keys when the upgrade is replayed", async () => {
    const url = `${base}/mig_staff_key`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const file = await Bun.file(
        new URL("../migrations/0098_expand_staff_key_grants.sql", import.meta.url),
      ).text();
      const user = crypto.randomUUID();
      const member = crypto.randomUUID();
      const original = crypto.randomUUID();
      const issued = crypto.randomUUID();
      await db`INSERT INTO directus_roles(id,name) VALUES (gen_random_uuid(),'Administrator')`;
      await db`INSERT INTO directus_users (id,role,status)
        SELECT ${user},id,'active' FROM directus_roles WHERE name='Administrator' LIMIT 1`;
      await db`INSERT INTO auth_user (id,name,email) VALUES (${user},'Operator','operator@example.test')`;
      await db`INSERT INTO app_user (id,directus_user_id) VALUES (${member},${user})`;
      await db`INSERT INTO staff_policy_grant (id,app_user_id,policy,access,reason,created_at,expires_at)
        VALUES (${original},${member},'staff:accounts','read','original grant',now()-interval '4 days',null),
          (gen_random_uuid(),${member},'staff:billing','write','later grant',now()-interval '1 day',null),
          (gen_random_uuid(),${member},'staff:workspaces','write','expired grant',now()-interval '4 days',now()-interval '1 hour'),
          (gen_random_uuid(),${member},'staff:audit','read','outside scope',now()-interval '4 days',null)`;
      await db`INSERT INTO staff_api_key (id,label,token_prefix,token_hash,principal_user_id,scopes,created_by,expires_at,created_at)
        VALUES (${issued},'current','prefix','hash1',${user},ARRAY['staff:accounts','staff:billing','staff:workspaces'],${user},now()+interval '1 day',now()-interval '2 days'),
          (gen_random_uuid(),'expired','prefix2','hash2',${user},ARRAY['staff:accounts'],${user},now()-interval '1 day',now()-interval '2 days')`;
      await db`INSERT INTO auth_session (id,user_id,token,user_agent,expires_at)
        VALUES (gen_random_uuid(),${user},'test-token','staff-api-key:old-session|scope=staff:accounts',now()+interval '1 day')`;
      const upgrade = async () => {
        for (const statement of file.split("--> statement-breakpoint"))
          if (statement.trim()) await db.unsafe(statement);
      };
      const bindings = async () => [
        ...(await db`SELECT key_id,session_id,grant_id FROM staff_key_grant`),
      ];
      const expected = [{ key_id: issued, session_id: null, grant_id: original }];
      await upgrade();
      expect(await bindings()).toEqual(expected);
      await db`UPDATE staff_policy_grant SET revoked_at=now(),revoked_reason='Access changed' WHERE id=${original}`;
      await db`INSERT INTO staff_policy_grant (id,app_user_id,policy,access,reason)
        VALUES (gen_random_uuid(),${member},'staff:accounts','write','replacement')`;
      await upgrade();
      expect(await bindings()).toEqual(expected);
    } finally {
      await db.end();
    }
  }, 30_000);

  test("binds only proven demo maker rows to their original grant, including on upgrade retries", async () => {
    const url = `${base}/mig_demo_grant`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      const file = await Bun.file(
        new URL("../migrations/0096_expand_demo_workspace_access.sql", import.meta.url),
      ).text();
      const fixture = async (original: boolean, changed = false) => {
        const ids = Array.from({ length: 8 }, () => crypto.randomUUID());
        const [u, p, o, b, w, d, m, g] = ids as [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          string,
        ];
        await db`INSERT INTO directus_users (id,role,status) SELECT ${u},id,'active' FROM directus_roles WHERE name='Administrator' LIMIT 1`;
        await db`INSERT INTO app_user (id,directus_user_id) VALUES (${p},${u})`;
        await db`INSERT INTO org (id,name) VALUES (${o},'Example organisation')`;
        await db`INSERT INTO billing_account (id,org_id,tier) VALUES (${b},${o},'free')`;
        await db`INSERT INTO workspace (id,org_id,billing_account_id,name) VALUES (${w},${o},${b},'Demo')`;
        const seed = { workspace_id: w, contact_user_id: crypto.randomUUID() };
        await db`INSERT INTO account_demo (id,created_by,org_id,steps,input,seed,created_at)
          VALUES (${d},${u},${o},'{}','{}',${db.json(seed)},now()-interval '2 days')`;
        await db`INSERT INTO staff_policy_grant (id,app_user_id,policy,access,reason,created_at)
          VALUES (${g},${p},'staff:accounts','write','demo maker',now()- ${original ? 3 : 1} * interval '1 day')`;
        await db`INSERT INTO workspace_membership (id,workspace_id,user_id,role,source,created_at,updated_at)
          VALUES (${m},${w},${p},'admin','direct',now()-interval '1 day',now()-${changed ? 0 : 1} * interval '1 day')`;
        const detail = { demo_id: d, staff_member_added_to_workspace: p };
        await db`INSERT INTO account_event (id,org_id,actor_kind,actor_user_id,type,detail)
          VALUES (gen_random_uuid(),${o},'staff',${u},'demo.seeded',${db.json(detail)})`;
        return { member: m, grant: g };
      };
      await db`INSERT INTO directus_roles(id,name) VALUES (gen_random_uuid(),'Administrator')`;
      const live = await fixture(true);
      const later = await fixture(false);
      const independent = await fixture(true, true);
      for (let n = 0; n < 2; n++)
        for (const statement of file.split("--> statement-breakpoint"))
          if (statement.trim()) await db.unsafe(statement);
      const state = async (id: string) =>
        (
          await db`SELECT source,deleted_at IS NULL AS live FROM workspace_membership WHERE id=${id}`
        )[0];
      expect(await state(live.member)).toEqual({ source: "staff_demo", live: true });
      expect(await state(later.member)).toEqual({ source: "staff_demo", live: false });
      expect(await state(independent.member)).toEqual({ source: "direct", live: true });
      expect([
        ...(await db`SELECT membership_id,grant_id FROM staff_demo_workspace_access`),
      ]).toEqual([{ membership_id: live.member, grant_id: live.grant }]);
      await db`UPDATE staff_policy_grant SET revoked_at=now(),revoked_reason='Ended demo duties' WHERE id=${live.grant}`;
      expect(await state(live.member)).toEqual({ source: "staff_demo", live: false });
      expect(await state(independent.member)).toEqual({ source: "direct", live: true });
    } finally {
      await db.end();
    }
  }, 30_000);

  test("rolls old GTM signals up once, drains late deliveries and drops the empty event table on release", async () => {
    const url = `${base}/mig_gtm`;
    await migrate(url, { holdContract: true, appEnv: "test" });
    const db = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await db`INSERT INTO gtm_touch(id,source,dedupe_key,occurred_at,external_domains) VALUES
        (gen_random_uuid(),'email','old',now(),ARRAY['Alpha.test','www.alpha.test','beta.test','sub.dembrane.com','gmail.com','proton.me']),
        (gen_random_uuid(),'meeting','future',now()+interval '1 day',ARRAY['future.test']),
        (gen_random_uuid(),'email','ancient',now()-interval '6 years',ARRAY['expired.test'])`;
      await db`SELECT staff_rollup_legacy_gtm()`;
      await db`SELECT staff_rollup_legacy_gtm()`;
      expect([...(await db`SELECT name FROM gtm_domain ORDER BY name`)]).toEqual([
        { name: "alpha.test" },
        { name: "beta.test" },
      ]);
      expect([...(await db`SELECT kind,n FROM gtm_pair_daily`)]).toEqual([
        { kind: "email_unknown", n: 1 },
      ]);
      expect((await db`SELECT * FROM gtm_touch`).length).toBe(0);
      expect((await db`SELECT * FROM gtm_contact_daily`).length).toBe(0);
      await db`INSERT INTO gtm_touch(id,source,dedupe_key,occurred_at,external_domains) VALUES
        (gen_random_uuid(),'meeting','late',now(),ARRAY['alpha.test','beta.test'])`;
      await migrate(url, { appEnv: "test" });
      expect((await migrate(url, { appEnv: "test" })).applied).toBe(0);
      expect((await db`SELECT to_regclass('public.gtm_touch') AS old`)[0]?.old).toBeNull();
      expect([...(await db`SELECT kind,n FROM gtm_pair_daily ORDER BY kind`)]).toEqual([
        { kind: "email_unknown", n: 1 },
        { kind: "meeting_held", n: 1 },
      ]);
      expect([
        ...(await db`SELECT kind,sum(n)::int AS n FROM gtm_activity_daily GROUP BY kind ORDER BY kind`),
      ]).toEqual([
        { kind: "email_unknown", n: 2 },
        { kind: "meeting_held", n: 2 },
      ]);
    } finally {
      await db.end();
    }
  }, 30_000);

  test("refuses a contract migration outside local, test and preview until its archive is recorded", async () => {
    const url = `${base}/mig_guard`;
    // The cutover path: the database the old stack runs on, with every migration after
    // the baseline still to come.
    await directusSchema("mig_guard");
    for (const appEnv of ["prod", "staging", undefined]) {
      const err = await migrate(url, { appEnv }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ContractArchiveMissing);
      expect((err as Error).message).toContain("packages/db/scripts/archive-tables.sh");
      expect((err as ContractArchiveMissing).migrations).toEqual(CONTRACTS);
    }
    const db = postgres(url, { max: 1, onnotice: () => {} });
    const kept = async () =>
      (await db`select to_regclass('public.project_analysis_run') is not null as v`)[0]?.v;
    // Refused before anything ran: the tables it would drop are still there.
    expect(await kept()).toBe(true);

    for (const migration of CONTRACTS)
      await recordContractArchive(url, {
        migration,
        destination: "gs://dembrane-echo-archive/mig_guard/20260928T000000Z",
        manifest: "table\trows\tbytes\tobject\n",
      });
    expect(await migrate(url, { appEnv: "prod" })).toEqual({
      adoptedBaseline: false,
      applied: TOTAL - BASELINE,
    });
    expect(await kept()).toBe(false);
    await db.end();
  }, 30_000);

  const kept = async (url: string) => {
    const db = postgres(url, { max: 1, onnotice: () => {} });
    const [row] = await db`select to_regclass('public.project_analysis_run') is not null as v`;
    const runs = await db`select created_at from drizzle.__drizzle_migrations
      where created_at = any(${CONTRACT_MILLIS}::bigint[])`;
    await db.end();
    return { table: row?.v as boolean, contractRuns: runs.length };
  };

  test("releasing the hold applies a held contract once, even after newer migrations", async () => {
    // The bug this guards: newer migrations applied while the contract was held, then the
    // release finding nothing "newer than the latest" to apply, so the contract never ran.
    const lastContract = journal.entries.findLastIndex((e) => e.tag.includes("_contract_"));
    expect(lastContract).toBeLessThan(TOTAL - 1);
    const url = `${base}/mig_release`;
    expect(await migrate(url, { holdContract: true, appEnv: "test" })).toEqual({
      adoptedBaseline: false,
      applied: TOTAL - CONTRACT,
    });
    expect(await kept(url)).toEqual({ table: true, contractRuns: 0 });
    // Holding again leaves it held.
    expect((await migrate(url, { holdContract: true, appEnv: "test" })).applied).toBe(0);

    expect(await migrate(url, { appEnv: "test" })).toEqual({
      adoptedBaseline: false,
      applied: CONTRACT,
    });
    expect(await kept(url)).toEqual({ table: false, contractRuns: CONTRACT });
    // Releasing twice does nothing more.
    expect((await migrate(url, { appEnv: "test" })).applied).toBe(0);
    expect(await kept(url)).toEqual({ table: false, contractRuns: CONTRACT });
  }, 30_000);

  test("releasing the hold outside local, test and preview still needs the archive", async () => {
    const url = `${base}/mig_release_guard`;
    await migrate(url, { holdContract: true, appEnv: "prod" });
    const err = await migrate(url, { appEnv: "prod" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContractArchiveMissing);
    expect((err as ContractArchiveMissing).migrations).toEqual(CONTRACTS);
    expect(await kept(url)).toEqual({ table: true, contractRuns: 0 });
    for (const migration of CONTRACTS)
      await recordContractArchive(url, {
        migration,
        destination: "gs://dembrane-echo-archive/mig_release_guard/20261003T000000Z",
        manifest: "table\trows\tbytes\tobject\n",
      });
    expect((await migrate(url, { appEnv: "prod" })).applied).toBe(CONTRACT);
    expect(await kept(url)).toEqual({ table: false, contractRuns: CONTRACT });
  }, 30_000);

  test("migrate gives up on a held lock after its bounded retries instead of queueing", async () => {
    const url = `${base}/mig_lock`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 2, onnotice: () => {} });
    await db`delete from drizzle.__drizzle_migrations where created_at >= ${FREE_TIER_MILLIS}`;
    const holder = await db.reserve();
    await holder`begin`;
    await holder`lock table conversation in access exclusive mode`;
    const started = Date.now();
    const run = migrate(url, { appEnv: "test" }).then(
      () => "applied",
      (e: unknown) => e,
    );
    const outcome = await Promise.race([run, Bun.sleep(45_000).then(() => "waiting")]);
    const elapsed = Date.now() - started;
    await holder`rollback`;
    holder.release();
    await run;
    await db.end();
    // Drizzle wraps the Postgres error.
    const err = outcome as { code?: string; cause?: { code?: string } };
    expect(err.code ?? err.cause?.code).toBe("55P03");
    // Each attempt waits 5 s for the lock, then the run gives up.
    expect(elapsed).toBeGreaterThanOrEqual(LOCK_ATTEMPTS * 5_000);
    expect(elapsed).toBeLessThan(40_000);
    // Nothing was recorded: the run rolled back.
    const left = postgres(url, { max: 1, onnotice: () => {} });
    const [row] = await left`select count(*)::int as n from drizzle.__drizzle_migrations
      where created_at >= ${FREE_TIER_MILLIS}`;
    await left.end();
    expect(row?.n).toBe(0);
  }, 90_000);

  test("migrate applies once a held lock is released between attempts", async () => {
    const url = `${base}/mig_lock_retry`;
    await migrate(url, { appEnv: "test" });
    const db = postgres(url, { max: 2, onnotice: () => {} });
    await db`delete from drizzle.__drizzle_migrations where created_at >= ${FREE_TIER_MILLIS}`;
    const holder = await db.reserve();
    await holder`begin`;
    await holder`lock table conversation in access exclusive mode`;
    const run = migrate(url, { appEnv: "test" });
    await Bun.sleep(6_000);
    await holder`rollback`;
    holder.release();
    const r = await run;
    await db.end();
    expect(r.applied).toBeGreaterThan(0);
  }, 90_000);

  test("preview applies contract migrations without an archive", async () => {
    const r = await migrate(`${base}/mig_preview`, { appEnv: "preview" });
    expect(r).toEqual({ adoptedBaseline: false, applied: TOTAL });
  }, 30_000);
});
