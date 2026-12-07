import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  setSystemTime,
  test,
} from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { forgetSessionPolicies, NO_SESSION_POLICY, policyFor } from "../src/session-policy";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `session_policy_${process.pid}`;
const PAST = "2020-01-01T00:00:00Z";
const FUTURE = "2999-01-01T00:00:00Z";

run("the policy a person is held to", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const person = async () => {
    const userId = newId();
    const appUserId = newId();
    await database.db.insert(schema.app_user).values({ id: appUserId, directus_user_id: userId });
    return { userId, appUserId };
  };

  const org = async (
    limits: { idle?: number; absolute?: number } | null,
    opts: { deleted?: boolean } = {},
  ) => {
    const id = newId();
    await database.db
      .insert(schema.org)
      .values({ id, name: "An org", deleted_at: opts.deleted ? PAST : null });
    if (limits)
      await database.db.insert(schema.org_session_policy).values({
        org_id: id,
        idle_minutes: limits.idle ?? null,
        absolute_minutes: limits.absolute ?? null,
      });
    return id;
  };

  const member = (orgId: string, appUserId: string, deleted = false) =>
    database.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: orgId,
      user_id: appUserId,
      role: "member",
      deleted_at: deleted ? PAST : null,
    });

  const workspaceMember = async (
    orgId: string,
    appUserId: string,
    opts: { deleted?: boolean; expiresAt?: string; workspaceDeleted?: boolean } = {},
  ) => {
    const account = newId();
    const workspaceId = newId();
    await database.db.insert(schema.billing_account).values({ id: account });
    await database.db.insert(schema.workspace).values({
      id: workspaceId,
      org_id: orgId,
      name: "A workspace",
      billing_account_id: account,
      deleted_at: opts.workspaceDeleted ? PAST : null,
    });
    await database.db.insert(schema.workspace_membership).values({
      id: newId(),
      workspace_id: workspaceId,
      user_id: appUserId,
      role: "member",
      deleted_at: opts.deleted ? PAST : null,
      expires_at: opts.expiresAt ?? null,
    });
  };

  test("nobody's organisation sets a limit: no policy", async () => {
    const who = await person();
    await member(await org(null), who.appUserId);
    expect(await policyFor(database.db, who.userId)).toEqual(NO_SESSION_POLICY);
  });

  test("someone without a profile yet has no policy", async () => {
    expect(await policyFor(database.db, newId())).toEqual(NO_SESSION_POLICY);
  });

  test("the strictest of several organisations wins", async () => {
    const who = await person();
    const loose = await org({ idle: 120, absolute: 1440 });
    const strict = await org({ idle: 15, absolute: 480 });
    await member(loose, who.appUserId);
    await member(strict, who.appUserId);
    await member(await org(null), who.appUserId);
    expect(await policyFor(database.db, who.userId)).toEqual({
      idleMinutes: 15,
      absoluteMinutes: 480,
      orgId: strict,
    });
  });

  test("a membership of one workspace alone brings its organisation's policy", async () => {
    const who = await person();
    const orgId = await org({ idle: 30 });
    await workspaceMember(orgId, who.appUserId, { expiresAt: FUTURE });
    expect(await policyFor(database.db, who.userId)).toEqual({
      idleMinutes: 30,
      absoluteMinutes: null,
      orgId,
    });
  });

  test("ended memberships, and deleted organisations or workspaces, bring nothing", async () => {
    const who = await person();
    await member(await org({ idle: 5 }), who.appUserId, true);
    await member(await org({ idle: 6 }, { deleted: true }), who.appUserId);
    await workspaceMember(await org({ idle: 7 }), who.appUserId, { deleted: true });
    await workspaceMember(await org({ idle: 8 }), who.appUserId, { expiresAt: PAST });
    await workspaceMember(await org({ idle: 9 }), who.appUserId, { workspaceDeleted: true });
    expect(await policyFor(database.db, who.userId)).toEqual(NO_SESSION_POLICY);
  });

  test("a policy is cached until forgotten, and a fresh read skips the cache", async () => {
    const who = await person();
    const orgId = await org({ idle: 60 });
    await member(orgId, who.appUserId);
    expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(60);
    await database.db
      .update(schema.org_session_policy)
      .set({ idle_minutes: 10 })
      .where(eq(schema.org_session_policy.org_id, orgId));
    expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(60);
    expect((await policyFor(database.db, who.userId, { fresh: true })).idleMinutes).toBe(10);
    await database.db
      .update(schema.org_session_policy)
      .set({ idle_minutes: 20 })
      .where(eq(schema.org_session_policy.org_id, orgId));
    forgetSessionPolicies(database.db);
    expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(20);
  });

  test("a process that missed a change reads it again within ten seconds", async () => {
    const who = await person();
    const orgId = await org({ idle: 120 });
    await member(orgId, who.appUserId);
    const start = Date.now();
    setSystemTime(new Date(start));
    try {
      expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(120);
      await database.db
        .update(schema.org_session_policy)
        .set({ idle_minutes: 60 })
        .where(eq(schema.org_session_policy.org_id, orgId));
      setSystemTime(new Date(start + 9_000));
      expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(120);
      setSystemTime(new Date(start + 10_001));
      expect((await policyFor(database.db, who.userId)).idleMinutes).toBe(60);
    } finally {
      setSystemTime();
    }
  });

  test("the database refuses limits outside their bounds", async () => {
    for (const limits of [{ idle: 4 }, { idle: 1441 }, { absolute: 59 }, { absolute: 10081 }])
      expect(org(limits)).rejects.toThrow();
  });
});
