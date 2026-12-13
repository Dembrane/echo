#!/usr/bin/env bun
/**
 * The database the support round-trip e2e runs against (e2e/support-roundtrip.spec.ts, run by
 * .github/scripts/e2e-support.sh): a throwaway database, migrated, with the queue schema the
 * API enqueues reply emails into, a customer login and a staff login.
 *
 *   E2E_DB_ADMIN_URL=postgres://echo:echo@localhost:5432/postgres E2E_DB_NAME=echo_e2e_support \
 *   E2E_SUPPORT_CUSTOMER_EMAIL=... E2E_SUPPORT_CUSTOMER_PASSWORD=... \
 *   E2E_SUPPORT_STAFF_EMAIL=... E2E_SUPPORT_STAFF_PASSWORD=... \
 *   bun apps/migrate/src/e2e-support-seed.ts up | down
 *
 * Only a database named echo_e2e_<name> is created or dropped, so a mistyped variable can
 * never drop another database on the instance.
 */
import { administratorRole, ensureUser } from "@dembrane/accounts";
import { connect, createDb, migrate, schema, withDatabase } from "@dembrane/db";
import { installQueueSchema } from "@dembrane/queue";
import { accessMatrixStorage, staffGrants } from "@dembrane/staff";
import { and, eq, isNull } from "drizzle-orm";

const E2E_DATABASE = /^echo_e2e_[a-z0-9_]+$/;

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
};

const adminUrl = need("E2E_DB_ADMIN_URL");
const name = need("E2E_DB_NAME");
if (!E2E_DATABASE.test(name)) throw new Error(`${name} is not an e2e database (echo_e2e_<name>)`);
const url = withDatabase(adminUrl, name);
const command = process.argv[2] ?? "up";

/** Creating and dropping run from the maintenance database every instance has. */
async function maintenance(statement: string) {
  const sql = connect(withDatabase(adminUrl, "postgres"), { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(statement);
  } finally {
    await sql.end();
  }
}

if (command === "down") {
  await maintenance(`drop database if exists "${name}" with (force)`);
  process.stdout.write(`dropped ${name}\n`);
  process.exit(0);
}
if (command !== "up") throw new Error(`usage: e2e-support-seed.ts up | down`);

await maintenance(`drop database if exists "${name}" with (force)`);
await maintenance(`create database "${name}"`);
const migrated = await migrate(url, { appEnv: "test" });
await installQueueSchema(url);

const people = [
  {
    email: need("E2E_SUPPORT_CUSTOMER_EMAIL"),
    password: need("E2E_SUPPORT_CUSTOMER_PASSWORD"),
    displayName: "E2E customer",
    staff: false,
  },
  {
    email: need("E2E_SUPPORT_STAFF_EMAIL"),
    password: need("E2E_SUPPORT_STAFF_PASSWORD"),
    displayName: "E2E staff",
    staff: true,
  },
];

const database = createDb({ url, poolMax: 2 });
try {
  const db = database.db;
  const role = await administratorRole(db);
  const nowIso = new Date().toISOString();
  // A separate synthetic approver has no password and never signs in.
  // Use the ordinary bootstrap and grant transitions on the empty database.
  const approverEmail = `e2e-grants-${crypto.randomUUID()}@dembrane.com`;
  const approver = await db.transaction((tx) =>
    ensureUser(tx, {
      email: approverEmail,
      name: "Test grant approver",
      passwordHash: null,
      nowIso,
      directusRoleId: role,
    }),
  );
  await staffGrants(db).bootstrap(approverEmail);
  for (const who of people) {
    const passwordHash = await Bun.password.hash(who.password, { algorithm: "argon2id" });
    const person = await db.transaction((tx) =>
      ensureUser(tx, {
        email: who.email,
        name: who.displayName,
        passwordHash,
        nowIso,
        ...(who.staff && { directusRoleId: role }),
      }),
    );
    // Exercise the same named grant as the support desk. The test enrols
    // this disposable login through the settings API before signing in again.
    if (who.staff) {
      const result = await accessMatrixStorage(db).grant({
        actorDirectusUserId: approver.userId,
        target: person.appUserId,
        now: new Date(),
        expiresAt: null,
        policy: "staff:support",
        access: "write",
        reason: "Disposable support round-trip test",
      });
      if (typeof result === "string") throw new Error(`Could not grant test access: ${result}`);
    }
    // Past the sign-up questionnaire, which the dashboard otherwise opens on every login.
    await db
      .update(schema.app_user)
      .set({ onboarding_answer_json: { version: "17-jun-26", data: [], skipped: true } })
      .where(
        and(
          eq(schema.app_user.id, person.appUserId),
          isNull(schema.app_user.onboarding_answer_json),
        ),
      );
    process.stdout.write(`${who.staff ? "staff" : "customer"}\t${who.email}\n`);
  }
} finally {
  await database.close();
}
process.stdout.write(`${name} ready (${migrated.applied} migrations)\n`);
