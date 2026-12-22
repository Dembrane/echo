import { expect, test } from "bun:test";
import { Access, MemoryAccessStore, MemoryStaffAudit } from "@dembrane/access";
import {
  ACTIONS,
  AUDITED_READS,
  AUTH_ACTIONS,
  AUTH_EXCLUDED,
  BODY_ACTIONS,
  BODY_OBJECTS,
  CREATES,
  EXCLUDED_ROUTES,
  FAILED_ANSWERS,
  isAgentRoute,
  KINDS,
  MUTATING_METHODS,
  NAMED_ACTIONS,
  NAMED_OBJECTS,
  objectType,
  PERSONAL_ROUTES,
  paramKind,
  ROUTE_REFS,
  SETTING_OBJECTS,
  UNRECORDED_READS,
} from "@dembrane/audit";
import { createAuth } from "@dembrane/auth";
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
    models: {},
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
  "domain_id",
  "exactId",
  "filename",
  "grant",
  "id",
  "index",
  "invoice_id",
  "key",
  "label",
  "language",
  "membership_id",
  "messageId",
  "node_id",
  "number",
  "object_id",
  "personId",
  "provider",
  "report_id",
  "req_id",
  "request_id",
  "revision_id",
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
  for (const rules of [
    ACTIONS,
    EXCLUDED_ROUTES,
    AUDITED_READS,
    ROUTE_REFS,
    CREATES,
    BODY_ACTIONS,
    BODY_OBJECTS,
    SETTING_OBJECTS,
    FAILED_ANSWERS,
  ])
    expect(Object.keys(rules).filter((key) => !routes.has(key))).toEqual([]);
  expect([...PERSONAL_ROUTES].filter((key) => !routes.has(key))).toEqual([]);
});

test("every read is recorded, or named as holding no content", () => {
  const unrecorded = new Set(Object.values(UNRECORDED_READS).flat());
  const reads = [...routes].filter((route) => route.startsWith("GET "));
  // Agent routes are recorded from the tools they run, and sign-in routes by their own check.
  const own = (route: string) => {
    const pattern = route.slice("GET ".length);
    return isAgentRoute(pattern) || pattern.startsWith("/api/auth/");
  };
  const silent = reads.filter(
    (route) => !own(route) && !(route in AUDITED_READS) && !unrecorded.has(route),
  );
  expect(silent).toEqual([]);
  expect([...unrecorded].filter((route) => !routes.has(route))).toEqual([]);
  expect([...unrecorded].filter((route) => route in AUDITED_READS)).toEqual([]);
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

/** The routes the trail records: every change that is not plumbing, and the listed reads. */
const recordedRoutes = () =>
  [...routes].filter((route) => {
    const method = route.split(" ")[0] ?? "";
    return (MUTATING_METHODS.has(method) && !(route in EXCLUDED_ROUTES)) || route in AUDITED_READS;
  });

test("every recorded route has a name with words", () => {
  const unnamed = recordedRoutes().filter((route) => {
    const [, pattern = ""] = route.split(" ");
    // Sign-in routes are named by their path under /api/auth.
    const action = pattern.startsWith("/api/auth/")
      ? AUTH_ACTIONS[pattern.slice("/api/auth".length)]
      : (AUDITED_READS[route]?.action ?? ACTIONS[route]);
    return !action || !NAMED_ACTIONS.has(action);
  });
  expect(unnamed).toEqual([]);
});

test("every change the sign-in library serves has a name", () => {
  const auth = createAuth({
    db: {},
    models: {},
    secret: "s".repeat(48),
    baseURL: "http://localhost",
    trustedOrigins: [],
    sendCode: async () => {},
    google: { clientId: "id", clientSecret: "secret" },
  } as unknown as Parameters<typeof createAuth>[0]);
  const endpoints = Object.values(
    auth.api as unknown as Record<string, { path?: string; options?: { method?: unknown } }>,
  );
  const unnamed = endpoints.flatMap(({ path, options }) =>
    // The social callback is recorded as a sign-in whatever the provider.
    path && !path.startsWith("/callback/") && [options?.method].flat().includes("POST")
      ? AUTH_ACTIONS[path] || path in AUTH_EXCLUDED
        ? []
        : [path]
      : [],
  );
  expect(unnamed).toEqual([]);
});

test("every object an entry can name has words", () => {
  /** Params that are never an id. */
  const words = new Set([
    "action",
    "block",
    "filename",
    "index",
    "key",
    "label",
    "language",
    "number",
    "provider",
    "target_type",
    "template",
    "token",
    "topic_key",
  ]);
  const named = recordedRoutes().flatMap((route) => {
    const [, pattern = ""] = route.split(" ");
    return [...pattern.matchAll(/:([A-Za-z_]+)/g)]
      .map((m) => m[1] as string)
      .filter((name) => !words.has(name))
      .map((name) => objectType(pattern, name) ?? `${route} ${name}`);
  });
  const sent = Object.values(BODY_OBJECTS).flatMap(({ type }) =>
    typeof type === "string" ? [type] : type.of,
  );
  const types = new Set([
    ...named,
    ...sent,
    ...Object.values(CREATES),
    ...Object.values(SETTING_OBJECTS),
    // These two only say where a request acts: no entry names an object of their kind.
    ...KINDS.filter((kind) => kind !== "analysis_snapshot" && kind !== "public_report"),
  ]);
  expect([...types].filter((type) => !NAMED_OBJECTS.has(type))).toEqual([]);
});
