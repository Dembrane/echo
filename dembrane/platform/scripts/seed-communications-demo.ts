#!/usr/bin/env bun
/**
 * bun run seed:communications-demo
 *
 * Seeds the staff communications console on a non-production database: consent wordings,
 * four campaigns (a draft legal update, one waiting for approval, one scheduled, one sent
 * with its delivery results), the automated flows with enrolments and a send log, consent
 * history and a suppression list. It adds rows to the email tables for the organisations,
 * people and resources already there (run seed:staff-demo and seed-resources-demo first),
 * and sends no email. Safe to run repeatedly.
 */
import { createDb } from "../packages/db/src";
import { communicationsSecrets } from "../packages/staff/src/communications-engine";
import { seedCommunicationsDemo } from "../packages/staff/src/communications-seed";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const appEnv = process.env.APP_ENV ?? "local";
if (appEnv === "prod") throw new Error("seed-communications-demo refuses to run on APP_ENV=prod.");

// The same key the API hashes addresses with, so the seeded suppressions match its lookups.
const secrets = communicationsSecrets(appEnv, {
  suppressionHmacKey: process.env.EMAIL_SUPPRESSION_HMAC_KEY,
  unsubscribeSecret: process.env.MAIL_UNSUBSCRIBE_SECRET,
});
if (!secrets) throw new Error("EMAIL_SUPPRESSION_HMAC_KEY is required outside local and test.");

const database = createDb({ url, poolMax: 4 });
try {
  const log = await seedCommunicationsDemo(database.db, {
    hmacKey: secrets.suppressionHmacKey,
  });
  process.stdout.write(`${log.join("\n")}\n`);
} finally {
  await database.close();
}
