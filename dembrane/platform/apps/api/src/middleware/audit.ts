import {
  AGENT_DETAILED_ACTIONS,
  AGENT_PROTOCOL_ROUTE,
  AGENT_READ_ACTIONS,
  AGENT_TOOL_ACTIONS,
  type AgentCall,
  AUDITED_READS,
  type AuditEntry,
  type AuditResult,
  type AuditTrail,
  actionOf,
  BODY_ACTIONS,
  BODY_OBJECTS,
  bodyAction,
  bodyObject,
  CREATES,
  collectAction,
  collectAgentCalls,
  collectChanges,
  collectProjects,
  collectSetupLinks,
  EXCLUDED_ROUTES,
  FAILED_ANSWERS,
  fieldRefs,
  type Identity,
  isAgentRoute,
  isParticipantRoute,
  isStorableId,
  type KeptName,
  MUTATING_METHODS,
  objectType,
  PERSONAL_ROUTES,
  paramKind,
  READ_REPEAT_MS,
  type Ref,
  ROUTE_REFS,
  resultOf,
  type Scope,
  SETTING_OBJECTS,
  type SettingChange,
  type SetupLinkNote,
  STAFF_ONLY_ACTIONS,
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
const USER_AGENT_MAX = 200;
/** A request id the API generated, or a trace id: nothing a caller can write text into. */
const REQUEST_ID =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,64})$/i;
/** Refused requests recorded per address while nobody is signed in. */
export const ANONYMOUS_REFUSALS = {
  name: "audit_anonymous_refusal",
  capacity: 20,
  windowSeconds: 600,
};

/** Where an entry lands: an organisation, or none when nothing says which. */
export type Target = Scope | null;

interface Handler {
  readonly pattern: string;
  readonly params: readonly (readonly [string, string])[];
}

/** The route that will answer, with its params in path order; null when none matches. */
export function handlerOf(c: Context<Env>): Handler | null {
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
export async function smallJson(
  req: Request,
  { cap = BODY_CAP, anyText = false } = {},
): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  // Routes read JSON whatever the body says it is, unless it is a file.
  const read = anyText
    ? !/multipart|octet-stream|^(audio|video|image)\//.test(type)
    : type.includes("json");
  if (!req.body || !read) return null;
  if (Number(req.headers.get("content-length") ?? 0) > cap) return null;
  const reader = (req.clone().body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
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
  for (const [name, id] of [...h.params].reverse()) {
    if ((only && name !== only) || !isStorableId(id)) continue;
    const type = objectType(h.pattern, name);
    if (type) return { type, id };
  }
  return null;
}

/** The organisation's one setting of a kind, which the entry knows by the organisation's id. */
function settingOf(h: Handler, type: string | undefined): { type: string; id: string } | null {
  const org = type && h.params.find(([name]) => name === "org_id")?.[1];
  return type && org && isStorableId(org) ? { type, id: org } : null;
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
  /** The object's name, for the entry of the organisation that holds it. */
  readonly name?: KeptName | undefined;
  readonly status: number;
  readonly result: AuditResult;
  readonly details?: readonly SettingChange[] | undefined;
}

/** One entry per organisation the action concerns, all sharing an event id. */
function entriesFor(trail: AuditTrail, host: string) {
  return async (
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
      objectName: draft.name && draft.name.orgId === place?.orgId ? draft.name.name : null,
      status: draft.status,
      result: draft.result,
      details: draft.details?.length ? [...draft.details] : null,
      ip: c.get("clientIp") || null,
      userAgent: c.req.header("user-agent")?.slice(0, USER_AGENT_MAX) ?? null,
      requestId: REQUEST_ID.test(c.get("requestId") ?? "") ? c.get("requestId") : null,
      host,
      application,
    }));
  };
}

/**
 * Records a session that dembrane ended while answering a request, with its owner as the
 * actor. No route says this, so the code that ends the session does. Like a sign-out it
 * reaches each of the person's organisations.
 */
export async function recordSessionEnd(
  deps: Deps,
  c: Context<Env>,
  userId: string,
  action: "auth.session_timeout",
): Promise<void> {
  const trail = deps.audit;
  if (!trail) return;
  const entries = entriesFor(trail, new URL(deps.config.http.publicUrl).host);
  const at = new Date();
  await trail.writer.write(
    async () => {
      const who = await trail.actors.byAccount(userId);
      const draft: Draft = { action, object: null, status: 200, result: "ok" };
      return entries(c, at, who, who?.isStaff ? "staff" : "user", [], draft, "api");
    },
    { action, requestId: c.get("requestId") },
  );
}

/**
 * The one place requests enter the audit trail: every change, sign-in and listed read of
 * the API. A change is written before its response leaves, a read after it. Only
 * identifiers are kept; a body is looked at for the ids named in ROUTE_REFS, on sign-in
 * for which account it names, and on a read for whether it carries a transcript.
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

  const entries = entriesFor(trail, host);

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

  /** A tool's action, which for some depends on the form of the answer asked for. */
  const toolAction = (call: AgentCall): string | undefined =>
    (call.detailed ? AGENT_DETAILED_ACTIONS[call.tool] : undefined) ??
    AGENT_TOOL_ACTIONS[call.tool];

  const nameOf = (c: Context<Env>, object: Draft["object"]) =>
    object
      ? guard(c, "object name", () => trail.names.toKeep(object), null)
      : Promise.resolve(null);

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
    const ref = refs.find((r) => r.kind !== "org" && isStorableId(r.id));
    const object = ref ? { type: ref.kind, id: ref.id } : null;
    return entries(
      c,
      at,
      who,
      // Staff are recorded as staff through an agent too: who reads the entry decides on that.
      who?.isStaff ? "staff" : "agent",
      targets,
      {
        action: toolAction(call) ?? `agent.${call.tool.replace(/^dembrane_/, "")}`,
        object,
        name: await nameOf(c, object),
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
    const second = BODY_ACTIONS[key];
    const item = BODY_OBJECTS[key];
    // Read before the route runs, which consumes the body.
    const sent =
      fields || second || item
        ? await guard(
            c,
            "request ids",
            async () => (method === "GET" ? c.req.query() : await smallJson(c.req.raw)),
            null,
          )
        : null;
    const refs = fields ? fieldRefs(sent, fields) : [];
    const own = second ? bodyAction(sent, second) : null;
    const targets = PERSONAL_ROUTES.has(key)
      ? [null]
      : await guard(c, "scope", () => targetsOf(trail, handler, refs), [null]);

    // Audio is one object however many parts the screen plays.
    let object =
      (item ? bodyObject(sent, item) : null) ??
      settingOf(handler, SETTING_OBJECTS[key]) ??
      objectOf(handler, read?.action === "audio.download" ? "conversation_id" : undefined);
    const first = refs[0];
    if (!object && first) object = { type: first.kind, id: first.id };
    // Before a change runs, which may remove the object and its name with it.
    const before = mutating ? await nameOf(c, object) : null;

    let links: SetupLinkNote[] = [];
    let noted: string | undefined;
    let changed: SettingChange[] = [];
    let worked: string[] = [];
    const calls = await collectAgentCalls(async () => {
      ({ action: noted } = await collectAction(async () => {
        ({ changed } = await collectChanges(async () => {
          ({ links } = await collectSetupLinks(async () => {
            ({ projectIds: worked } = await collectProjects(next));
          }));
        }));
      }));
    });
    const status = c.res.status;
    const principal = c.get("principal") as Signed | null | undefined;
    const context = {
      action: noted ?? own ?? actionOf(method, pattern),
      requestId: c.get("requestId"),
      status,
    };
    /** A change is on record before its response leaves; a read does not wait. */
    const save = async (build: () => Promise<AuditEntry[]>, about = context) => {
      if (mutating) await trail.writer.write(build, about);
      else trail.writer.record(build, about);
    };

    if (calls.length) {
      // A read-only agent request is recorded only when it reads what a person's read would.
      const kept = calls.filter(
        (call) => mutating || AGENT_READ_ACTIONS.has(toolAction(call) ?? ""),
      );
      if (kept.length)
        await save(
          async () => (await Promise.all(kept.map((call) => agentEntries(c, at, call)))).flat(),
          { ...context, action: kept.map((call) => call.tool).join(",") },
        );
      return;
    }
    if (!mutating && !read) return;
    if (read?.signedInOnly && !principal) return;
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
    const created = status < 300 ? CREATES[key] : undefined;
    const query = c.req.query();
    const asked = read?.transcript?.asked(query) ?? false;
    const action = asked ? "transcript.view" : (read?.action ?? context.action);
    // The answer is copied only where something in it is needed.
    const holds = !asked && status < 300 ? read?.transcript?.field : undefined;
    const undone = status < 300 ? FAILED_ANSWERS[key] : undefined;
    const answer = created || holds || undone ? c.res.clone() : null;
    const address = c.get("clientIp");
    // Anyone can send a request that is refused, naming any organisation's objects, so
    // these reach no organisation's trail and each address gets a bounded number.
    const anonymousRefusal = !principal && status >= 400;
    if (
      read?.repeats &&
      status < 400 &&
      repeated(
        [
          principal?.directusUserId,
          address,
          action,
          object?.id,
          ...targets.map((t) => t?.orgId),
        ].join("|"),
        at.getTime(),
      )
    )
      return;

    await save(async () => {
      if (anonymousRefusal && !(await deps.limiter.allow(ANONYMOUS_REFUSALS, address || "unknown")))
        return [];
      const who: Identity | null = principal
        ? {
            accountId: principal.directusUserId,
            appUserId: principal.appUserId,
            email: c.get("sessionEmail"),
            isStaff: kind === "staff",
          }
        : null;
      let places: readonly Target[] =
        anonymousRefusal || STAFF_ONLY_ACTIONS.has(action) ? [null] : targets;
      let named = object;
      // A setup link's own route says which organisation only here; a link ended by another
      // change gets an entry of its own beside that change's.
      const own = links.find((l) => l.action === action);
      if (own) {
        places = [{ orgId: own.orgId, workspaceId: null, projectId: null }];
        named = { type: "sso_connection", id: own.orgId };
      }
      const also = (
        await Promise.all(
          links
            .filter((l) => l !== own)
            .map((l) =>
              entries(
                c,
                at,
                who,
                kind,
                [{ orgId: l.orgId, workspaceId: null, projectId: null }],
                {
                  action: l.action,
                  object: { type: "sso_connection", id: l.orgId },
                  status,
                  result: "ok",
                },
                application,
              ),
            ),
        )
      ).flat();
      let name = action;
      let called: KeptName = before;
      let result = resultOf(status);
      if (answer) {
        const body = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
        if (holds && typeof body?.[holds] === "string" && body[holds]) name = "transcript.view";
        if (undone?.(body)) result = "failed";
        const id = typeof body?.id === "number" ? String(body.id) : body?.id;
        if (created && isStorableId(id)) {
          named = { type: created, id };
          // The name read before the route ran belongs to the object it acted in.
          called = null;
          // A new organisation or workspace is where its own creation belongs, and so is
          // a ticket whose workspace the request did not say (a form with pictures).
          if (
            created === "org" ||
            ((created === "workspace" || created === "ticket") && !places.length)
          ) {
            const r = await trail.resolve({ kind: created, id });
            if (r && r !== "personal") places = [...r];
          }
        }
      }
      // A change the address places only in a workspace still says which projects it was in.
      if (worked.length && result === "ok")
        places = places.flatMap((place) =>
          place && !place.projectId
            ? [...new Set(worked)].map((projectId) => ({ ...place, projectId }))
            : [place],
        );
      // A new object, or one a read returned, is named once the answer has said which.
      if (!called && !anonymousRefusal) called = await nameOf(c, named);
      const main = await entries(
        c,
        at,
        who,
        kind,
        places,
        // A change that was refused or did not happen changed nothing.
        {
          action: name,
          object: named,
          name: called,
          status,
          result,
          details: result === "ok" ? changed : [],
        },
        application,
      );
      return [...main, ...also];
    });
  };
}
