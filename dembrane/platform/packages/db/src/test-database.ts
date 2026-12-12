import { createHash } from "node:crypto";
import { assetPath } from "@dembrane/core";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { connect } from "./connection";
import { withDatabase } from "./database-name";
import { migrate } from "./migrate";

// Fixed advisory lock key so parallel test files serialize template creation and
// `CREATE DATABASE ... TEMPLATE` clones (Postgres rejects concurrent clones from
// the same template with SQLSTATE 55006).
const TEMPLATE_LOCK_KEY = 72_1405_2027;
const SAFE_DB_NAME = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;

let cachedMigrationHash: string | null = null;

/** Deterministic hash of the Drizzle migrations on disk, cached per process. */
export function migrationSchemaHash(): string {
  if (cachedMigrationHash) return cachedMigrationHash;
  const files = readMigrationFiles({ migrationsFolder: assetPath("db", "migrations") });
  const hash = createHash("sha256");
  for (const m of files) {
    hash.update(String(m.folderMillis));
    hash.update("\0");
    hash.update(m.hash);
    hash.update("\0");
  }
  cachedMigrationHash = hash.digest("hex").slice(0, 12);
  return cachedMigrationHash;
}

export interface TestDatabaseOptions {
  /**
   * Optional suffix for a specialised template (e.g. `"queue"` when `prepare` installs
   * additional schemas on top of the Drizzle migrations).
   */
  readonly templateSuffix?: string;
  /** Runs once when building the template database, after `migrate(url, { appEnv: "test" })`. */
  readonly prepare?: (templateUrl: string) => Promise<void>;
}

/**
 * Creates a fresh migrated test database by cloning a cached template database for the
 * current migration schema hash. The template is built once per Postgres instance under an
 * advisory lock; subsequent calls drop any previous database with `dbName` and clone from
 * the template in tens of milliseconds instead of re-running every migration.
 */
export async function createTestDatabase(
  adminUrl: string,
  dbName: string,
  opts: TestDatabaseOptions = {},
): Promise<string> {
  if (!SAFE_DB_NAME.test(dbName)) {
    throw new Error(`Invalid test database name: ${dbName}`);
  }
  const suffix = opts.templateSuffix ? `_${opts.templateSuffix}` : "";
  if (opts.templateSuffix && !/^[a-zA-Z0-9_]+$/.test(opts.templateSuffix)) {
    throw new Error(`Invalid templateSuffix: ${opts.templateSuffix}`);
  }
  const templateName = `echo_test_tpl_${migrationSchemaHash()}${suffix}`;
  const admin = connect(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await admin`select pg_advisory_lock(${TEMPLATE_LOCK_KEY})`;
    try {
      const [existing] = await admin`select 1 from pg_database where datname = ${templateName}`;
      if (!existing) {
        const stagingName = `echo_tpl_b_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
        const stagingUrl = withDatabase(adminUrl, stagingName);
        await admin.unsafe(`drop database if exists "${stagingName}" with (force)`);
        await admin.unsafe(`create database "${stagingName}"`);
        try {
          await migrate(stagingUrl, { appEnv: "test" });
          if (opts.prepare) await opts.prepare(stagingUrl);
          // Ensure no lingering backend blocks ALTER DATABASE RENAME or subsequent TEMPLATE clones.
          await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${stagingName} and pid <> pg_backend_pid()`;
          await admin.unsafe(`alter database "${stagingName}" rename to "${templateName}"`);
        } catch (err) {
          await admin
            .unsafe(`drop database if exists "${stagingName}" with (force)`)
            .catch(() => {});
          throw err;
        }
      }
      await admin.unsafe(`drop database if exists "${dbName}" with (force)`);
      await admin.unsafe(`create database "${dbName}" template "${templateName}"`);
    } finally {
      await admin`select pg_advisory_unlock(${TEMPLATE_LOCK_KEY})`.catch(() => {});
    }
  } finally {
    await admin.end();
  }
  return withDatabase(adminUrl, dbName);
}
