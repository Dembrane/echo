import { expect, test } from "bun:test";
import { Access, MemoryAccessStore, MemoryStaffAudit } from "@dembrane/access";
import {
  ACTIONS,
  AUDITED_READS,
  BODY_ACTIONS,
  CREATES,
  EXCLUDED_ROUTES,
  MUTATING_METHODS,
  PERSONAL_ROUTES,
  paramKind,
  ROUTE_REFS,
} from "@dembrane/audit";
import { loadConfig, publicValues } from "@dembrane/config";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";

// The audit rules name routes by pattern, so a renamed route would silently lose its name,
// its exclusion or its place in an organisation's trail. These tests fail instead.

const loaded = loadConfig({
  APP_ENV: "test",
  DATABASE_URL: "postgres://u@h/d",
  AUTH_SECRET: "s".repeat(48),
  INVITE_HASH_SECRET: "i".repeat(32),
});

const routes = new Set(
  buildApp({
    config: loaded.values,
    publicConfig: publicValues(loaded),
    logger: createLogger({ service: "t", release: "r", env: "test", level: "silent" }),
    tracer: initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
    auth: { handler: async () => new Response(), api: { getSession: async () => null } },
    access: new Access(new MemoryAccessStore()),
    staffAudit: new MemoryStaffAudit(),
    mailer: new MemoryMailer(),
    limiter: new RateLimiter(new MemoryRateCounter()),
    billing: { service: {}, store: {}, notifier: {}, mollie: {} },
    db: {},
    audit: null,
    hub: null,
  } as unknown as Deps)
    .routes.filter((r) => !r.path.endsWith("*"))
    .map((r) => `${r.method} ${r.path}`),
);

/**
 * Params that name nothing an organisation owns, or that sit beside a param which already
 * says where the request acts. A new param belongs here only when one of those holds;
 * otherwise it needs a kind in the audit package, or its entries reach the wrong trail.
 */
const OTHER_PARAMS = new Set([
  "action",
  "batch_id",
  "block",
  "chunk_id",
  "docId",
  "exactId",
  "filename",
  "grant",
  "id",
  "invoice_id",
  "key",
  "label",
  "language",
  "membership_id",
  "node_id",
  "number",
  "object_id",
  "personId",
  "report_id",
  "req_id",
  "request_id",
  "role_id",
  "target_id",
  "target_type",
  "taskId",
  "template",
  "ticketId",
  "topic_key",
  "training_id",
  "user_id",
  "visitor_id",
  "webhook_id",
]);

test("every audit rule names a route the API has", () => {
  for (const rules of [ACTIONS, EXCLUDED_ROUTES, AUDITED_READS, ROUTE_REFS, CREATES, BODY_ACTIONS])
    expect(Object.keys(rules).filter((key) => !routes.has(key))).toEqual([]);
  expect([...PERSONAL_ROUTES].filter((key) => !routes.has(key))).toEqual([]);
});

test("every param of a recorded route says where it acts, or is known not to", () => {
  const unplaced: string[] = [];
  for (const route of routes) {
    const [method = "", pattern = ""] = route.split(" ");
    const recorded =
      (MUTATING_METHODS.has(method) && !(route in EXCLUDED_ROUTES)) || route in AUDITED_READS;
    if (!recorded) continue;
    for (const m of pattern.matchAll(/:([A-Za-z_]+)/g)) {
      const name = m[1] as string;
      if (!paramKind(pattern, name) && !OTHER_PARAMS.has(name)) unplaced.push(`${route} ${name}`);
    }
  }
  expect(unplaced).toEqual([]);
});
