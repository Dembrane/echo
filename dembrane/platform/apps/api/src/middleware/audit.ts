import {
  AGENT_PROTOCOL_ROUTE,
  AGENT_TOOL_ACTIONS,
  type AgentCall,
  AUDITED_READS,
  type AuditEntry,
  type AuditResult,
  type AuditTrail,
  actionOf,
  CREATES,
  collectAgentCalls,
  EXCLUDED_ROUTES,
  fieldRefs,
  type Identity,
  isAgentRoute,
  isParticipantRoute,
  isStorableId,
  MUTATING_METHODS,
  paramKind,
  READ_REPEAT_MS,
  type Ref,
  ROUTE_REFS,
  resultOf,
  type Scope,
  SYSTEM_ROUTES,
} from "@dembrane/audit";
import { newId } from "@dembrane/core";
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import type { Deps, Env, Signed } from "../deps";
import { authAudit } from "./audit-auth";

/** The largest body read for the ids in it; larger ones are left to the route alone. */
const BODY_CAP = 64 * 1024;
const MAX_REFS = 25;
const REPEATS_MAX = 20_000;

/** Where an entry lands: an organisation, or none when nothing says which. */
export type Target = Scope | null;

interface Handler {
  readonly pattern: string;
  readonly params: readonly (readonly [string, string])[];
}

/** The route that will answer, with its params in path order; null when none matches. */
function handlerOf(c: Context<Env>): Handler | null {
  const index = matchedRoutes(c).findIndex((r) => !r.path.endsWith("*"));
  const route = matchedRoutes(c)[index];
  if (!route) return null;
  const own = c.req.routeIndex;
  c.req.routeIndex = index;
  try {
    const values = c.req.param() as Record<string, string>;
    const names = [...route.path.matchAll(/:([A-Za-z_]+)/g)].map((m) => m[1] as string);
    return {
      pattern: route.path,
      params: names.flatMap((n) => (values[n] ? [[n, values[n]] as const] : [])),
    };
  } finally {
    c.req.routeIndex = own;
  }
}

/** A small JSON body, read from a copy so the route still reads its own. */
export async function smallJson(req: Request): Promise<unknown> {
  if (!req.body || !(req.headers.get("content-type") ?? "").includes("json")) return null;
  if (Number(req.headers.get("content-length") ?? 0) > BODY_CAP) return null;
  const reader = (req.clone().body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > BODY_CAP) {
      // Not awaited: a tee's cancel settles only when the route's copy is cancelled too.
      void reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** The object an entry names: its type from the param, its id only if it is an id. */
function objectOf(h: Handler, only?: string): { type: string; id: string } | null {
  const found = [...h.params]
    .reverse()
    .find(([name, value]) => (!only || name === only) && isStorableId(value));
  if (!found) return null;
  const [name, id] = found;
  const kind = paramKind(h.pattern, name);
  if (name === "id") {
    const segment = h.pattern.split("/:id")[0]?.split("/").at(-1) ?? "object";
    return { type: kind ?? segment.replace(/s$/, "").replaceAll("-", "_"), id };
  }
  if (name === "report_id" && !kind) return { type: "feedback_report", id };
  if (kind && !["canvas_id", "popcorn_id", "presentation_id"].includes(name))
    return { type: kind, id };
  const base = name.replace(/_id$|Id$/, "").toLowerCase();
  const renamed: Record<string, string> = {
    doc: "document",
    req: "access_request",
    request: "access_request",
    grant: "grant",
  };
  return { type: renamed[base] ?? base, id };
}

/**
 * Where the request acts, looked up before the route runs, since the route may delete or
 * move the thing. An empty list means the request concerns no object: it is the person's
 * own, and goes to their organisations. [null] means it names an object that does not
 * exist or cannot be placed, so no organisation's trail gets it.
 */
async function targetsOf(trail: AuditTrail, h: Handler, extra: readonly Ref[]): Promise<Target[]> {
  const found = new Map<string, Scope>();
  let named = false;
  let personal = false;
  // The first param that resolves is the outermost container the route checks access on.
  for (const [name, id] of h.params) {
    const kind = paramKind(h.pattern, name);
    if (!kind) continue;
    named = true;
    const r = await trail.resolve({ kind, id });
    if (r === "personal") personal = true;
    else if (r) for (const s of r) found.set(s.orgId, s);
    if (r) break;
  }
  const unique = new Map(extra.map((r) => [`${r.kind}:${r.id}`, r]));
  for (const ref of [...unique.values()].slice(0, MAX_REFS)) {
    const r = await trail.resolve(ref);
    if (r && r !== "personal") for (const s of r) if (!found.has(s.orgId)) found.set(s.orgId, s);
  }
  if (found.size) return [...found.values()];
  return named && !personal ? [null] : [];
}

export interface Draft {
  readonly action: string;
  readonly object: { type: string; id: string } | null;
  readonly status: number;
  readonly result: AuditResult;
}

/**
 * The one place requests enter the audit trail: every change, sign-in and listed read of
 * the API, written after the response. Only identifiers are kept; a body is looked at for
 * the ids named in ROUTE_REFS and, on sign-in, for which account it names.
 */
export function auditMiddleware(deps: Deps): MiddlewareHandler<Env> {
  const trail = deps.audit;
  if (!trail) return (_c, next) => next();
  const host = new URL(deps.config.http.publicUrl).host;
  const repeats = new Map<string, number>();

  /** Whether this read repeats one recorded a moment ago. */
  const repeated = (key: string, now: number): boolean => {
    const last = repeats.get(key);
    if (last !== undefined && now - last < READ_REPEAT_MS) return true;
    if (repeats.size >= REPEATS_MAX) repeats.clear();
    repeats.set(key, now);
    return false;
  };

  /** One entry per organisation the action concerns, all sharing an event id. */
  const entries = async (
    c: Context<Env>,
    at: Date,
    who: Identity | null,
    kind: AuditEntry["actorKind"],
    targets: readonly Target[],
    draft: Draft,
    application: string,
  ): Promise<AuditEntry[]> => {
    let places = targets;
    if (!places.length) {
      const orgs = who?.appUserId
        ? await trail.actors.organisationsOf(who.appUserId, who.isStaff)
        : [];
      places = orgs.length
        ? orgs.map((orgId) => ({ orgId, workspaceId: null, projectId: null }))
        : [null];
    }
    const eventId = newId();
    return places.map((place) => ({
      id: newId(),
      eventId,
      occurredAt: at,
      orgId: place?.orgId ?? null,
      workspaceId: place?.workspaceId ?? null,
      projectId: place?.projectId ?? null,
      actorUserId: who?.appUserId ?? null,
      actorAccountId: who?.accountId ?? null,
      actorEmail: who?.email ?? null,
      actorKind: kind,
      action: draft.action,
      objectType: draft.object?.type ?? null,
      objectId: draft.object?.id ?? null,
      status: draft.status,
      result: draft.result,
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent")?.slice(0, 300) ?? null,
      requestId: c.get("requestId")?.slice(0, 100) ?? null,
      host,
      application,
    }));
  };

  /** A lookup that fails costs the entry its detail, never the request. */
  const guard = async <T>(c: Context<Env>, what: string, run: () => Promise<T>, or: T) => {
    try {
      return await run();
    } catch (err) {
      c.get("logger")?.error(
        { signal: "audit.lookup_failed", what, err: { message: (err as Error).message } },
        "audit lookup failed",
      );
      return or;
    }
  };

  const auth = authAudit(deps, trail, { entries, guard });

  const agentEntries = async (
    c: Context<Env>,
    at: Date,
    call: AgentCall,
  ): Promise<AuditEntry[]> => {
    const who = await trail.actors.byAccount(call.accountId);
    const refs: Ref[] = [];
    if (call.conversationId) refs.push({ kind: "conversation", id: call.conversationId });
    if (call.projectId) refs.push({ kind: "project", id: call.projectId });
    if (call.orgId) refs.push({ kind: "org", id: call.orgId });
    let targets: Target[] = refs.length ? [null] : [];
    for (const ref of refs) {
      const r = await trail.resolve(ref);
      if (r && r !== "personal") {
        targets = [...r];
        break;
      }
    }
    const status = { ok: 200, denied: 403, limited: 429 }[call.status] ?? 500;
    const object = refs.find((r) => r.kind !== "org" && isStorableId(r.id));
    return entries(
      c,
      at,
      who,
      "agent",
      targets,
      {
        action: AGENT_TOOL_ACTIONS[call.tool] ?? `agent.${call.tool.replace(/^dembrane_/, "")}`,
        object: object ? { type: object.kind, id: object.id } : null,
        status,
        result: resultOf(status),
      },
      "agent",
    );
  };

  return async (c, next) => {
    const method = c.req.method;
    if (c.req.path.startsWith("/api/auth/")) return auth(c, next);
    const handler = handlerOf(c);
    if (!handler) return next();
    const { pattern } = handler;
    const key = `${method} ${pattern}`;
    const mutating = MUTATING_METHODS.has(method) && !(key in EXCLUDED_ROUTES);
    const rule = method === "GET" ? AUDITED_READS[key] : undefined;
    const read = rule && (!rule.when || rule.when(c.req.query())) ? rule : undefined;
    const agent = isAgentRoute(pattern) && !(key in EXCLUDED_ROUTES);
    if (!mutating && !read && !agent) return next();

    const at = new Date();
    const fields = ROUTE_REFS[key];
    const refs = fields
      ? await guard(
          c,
          "request ids",
          async () =>
            fieldRefs(method === "GET" ? c.req.query() : await smallJson(c.req.raw), fields),
          [],
        )
      : [];
    const targets = await guard(c, "scope", () => targetsOf(trail, handler, refs), [null]);

    const calls = await collectAgentCalls(next);
    const status = c.res.status;
    const principal = c.get("principal") as Signed | null | undefined;
    const context = { action: actionOf(method, pattern), requestId: c.get("requestId"), status };

    if (calls.length) {
      // A read-only agent request is recorded only when it reads what a person's read would.
      const kept = calls.filter(
        (call) => mutating || AGENT_TOOL_ACTIONS[call.tool]?.startsWith("transcript."),
      );
      for (const call of kept)
        trail.writer.record(() => agentEntries(c, at, call), { ...context, tool: call.tool });
      return;
    }
    if (!mutating && !read) return;
    // An agent's protocol messages that ran no tool say nothing, unless they were refused.
    if (key === AGENT_PROTOCOL_ROUTE && status < 400) return;

    const application = pattern.startsWith("/api/participant/")
      ? "portal"
      : agent
        ? "agent"
        : "api";
    const kind = principal
      ? principal.isStaff || principal.staffPolicies
        ? "staff"
        : "user"
      : agent
        ? "agent"
        : isParticipantRoute(pattern)
          ? "participant"
          : SYSTEM_ROUTES.has(pattern)
            ? "system"
            : "user";
    // Audio is one object however many parts the screen plays.
    let object = objectOf(
      handler,
      read?.action === "audio.download" ? "conversation_id" : undefined,
    );
    const first = refs[0];
    if (!object && first) object = { type: first.kind, id: first.id };
    const created = status < 300 ? CREATES[key] : undefined;
    const answer = created ? c.res.clone() : null;
    const address = c.get("clientIp");
    if (
      read?.repeats &&
      status < 400 &&
      repeated(
        `${principal?.directusUserId ?? ""}|${address}|${read.action}|${object?.id ?? ""}`,
        at.getTime(),
      )
    )
      return;

    trail.writer.record(async () => {
      const who = principal ? await trail.actors.byAccount(principal.directusUserId) : null;
      let places = targets;
      let named = object;
      if (answer && created) {
        const body = (await answer.json().catch(() => null)) as { id?: unknown } | null;
        const id = typeof body?.id === "number" ? String(body.id) : body?.id;
        if (isStorableId(id)) {
          named = { type: created, id };
          // A new organisation or workspace is where its own creation belongs.
          if (created === "org" || (created === "workspace" && !places.length)) {
            const r = await trail.resolve({ kind: created, id });
            if (r && r !== "personal") places = [...r];
          }
        }
      }
      return entries(
        c,
        at,
        who,
        kind,
        places,
        {
          action: read?.action ?? actionOf(method, pattern),
          object: named,
          status,
          result: resultOf(status),
        },
        application,
      );
    }, context);
  };
}
