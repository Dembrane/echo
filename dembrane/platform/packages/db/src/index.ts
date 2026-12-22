import { drizzle } from "drizzle-orm/postgres-js";
import { connect } from "./connection";
import * as schema from "./schema";
import * as relations from "./schema/relations";

export { connect, type DbFailure, describeDbFailure } from "./connection";
export {
  dropPreviewDatabase,
  ensurePreviewDatabase,
  PREVIEW_DATABASE,
  withDatabase,
} from "./database-name";
export {
  AGGREGATION_LEVEL,
  type DeletionNote,
  type DestroyableType,
  hasLegacySupportRequests,
  LOOSE_RECORDS,
  noteDeletion,
} from "./erasure";
export {
  inLandscapeRoom,
  inRoomSql,
  LANDSCAPE_REVIEWS,
  LANDSCAPE_STATUSES,
  type LandscapeGateRow,
  type LandscapeReview,
  type LandscapeStatus,
  usesAcceptedText,
} from "./landscape";
export { membershipColumns, standingRole } from "./membership";
export {
  APPEND_ONLY_TABLES,
  ARCHIVE_EXEMPT_ENVS,
  ARCHIVE_SCRIPT,
  ContractArchiveMissing,
  grantRuntimeRole,
  MIGRATE_ASSETS,
  type MigrateOptions,
  type MigrateResult,
  migrate,
  recordContractArchive,
} from "./migrate";
export {
  createTestDatabase,
  migrationSchemaHash,
  type TestDatabaseOptions,
} from "./test-database";
export { schema };
export type Db = ReturnType<typeof createDb>["db"];

export interface DbOptions {
  readonly url: string;
  readonly poolMax: number;
  /** Server-side cap so one bad query cannot hold a connection forever. */
  readonly statementTimeoutMs?: number;
}

export function createDb(opts: DbOptions) {
  const client = connect(opts.url, {
    max: opts.poolMax,
    idle_timeout: 30,
    connect_timeout: 10,
    prepare: false, // safe behind a transaction-mode pooler
    connection: { statement_timeout: opts.statementTimeoutMs ?? 30_000, application_name: "echo" },
  });
  const db = drizzle(client, { schema: { ...schema, ...relations } });
  return { db, client, close: () => client.end({ timeout: 5 }), ping: () => client`select 1` };
}
