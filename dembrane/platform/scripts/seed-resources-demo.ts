#!/usr/bin/env bun
/**
 * bun --env-file=.env.local scripts/seed-resources-demo.ts
 *
 * Seeds the resources library and the sales data rooms of the demo organisations on a
 * non-production database: resources of every type and visibility, English and Dutch,
 * several published versions, buyer-committee people, room settings, overrides, "seen by"
 * opens and pinned compliance versions. Public resources are mirrored to the dembrane-site
 * checkout with real git commits (RESOURCE_GIT_MIRROR_DIR, or the local default outside
 * production). Safe to run repeatedly.
 */
import { getGitMirrorInfo, resolveMirrorDir } from "../packages/accounts/src/resources-git-mirror";
import { seedResourcesDemo } from "../packages/accounts/src/resources-seed";
import { createDb } from "../packages/db/src";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
if ((process.env.APP_ENV ?? "local") === "prod")
  throw new Error("seed-resources-demo refuses to run on APP_ENV=prod.");

const database = createDb({ url, poolMax: 4 });
try {
  const log = await seedResourcesDemo(database.db);
  const mirror = getGitMirrorInfo();
  // The API never answers where the checkout is; this script runs beside it and may say.
  log.push(
    mirror.enabled
      ? `git mirror: ${resolveMirrorDir()} (${mirror.branch}), preview ${mirror.preview_base_url}`
      : "git mirror: not configured, nothing committed",
  );
  process.stdout.write(`${log.join("\n")}\n`);
} finally {
  await database.close();
}
