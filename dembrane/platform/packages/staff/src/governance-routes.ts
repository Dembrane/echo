import {
  hasStaffPolicy,
  NEVER_API_KEY_POLICIES,
  requireStaff,
  STAFF_POLICIES,
  type StaffAudit,
  type StaffPolicy,
} from "@dembrane/access";
import {
  BadRequestError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
  UnavailableError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import { reportAccessChange } from "./access-change";
import {
  type AuditEventsFilter,
  type StaffAuditEventItem,
  type StaffGovernanceStorage,
  type StaffKeyStorage,
  staffGovernanceStorage,
  staffKeyStorage,
} from "./governance-storage";
import { EVENTS, type SupportVisitEnd } from "./support";

/**
 * `support` is what an ended visit owes the customer (supportAccessOf): required with the
 * database, so the API cannot be wired without it; a test with its own storage may leave it out.
 */
export type StaffGovernanceRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
  /** Staff API keys; made from `db` when left out. Without either, the key routes answer 503. */
  readonly keys?: StaffKeyStorage;
} & (
  | {
      readonly db: Db;
      readonly storage?: StaffGovernanceStorage;
      readonly support: SupportVisitEnd;
    }
  | {
      readonly db?: Db;
      readonly storage: StaffGovernanceStorage;
      readonly support?: SupportVisitEnd;
    }
);

/** The permissions that end any staff member's support visit, in the order they are audited under. */
const REVOKE_ANY: readonly StaffPolicy[] = ["staff:audit", "staff:grant"];
/** Who reads the list of staff API keys: whoever mints them, or reads the audit log. */
const READ_KEYS: readonly StaffPolicy[] = ["staff:grant", "staff:audit"];

const MintStaffKeyBody = z.object({
  label: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(
      /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u,
      "Letters, digits, spaces, dots, dashes and underscores",
    ),
  /** The staff member the key acts as, by app user id or Directus user id; the caller when left out. */
  principal_app_user_id: z.guid().optional(),
  scopes: z.array(z.enum(STAFF_POLICIES)).min(1).max(STAFF_POLICIES.length),
  expires_in_days: z.number().int().min(1).max(365).default(90),
});

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}(?:[T\s].+)?$/;
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function parseAuditDateBound(raw: string, bound: "from" | "to"): Date | null {
  const trimmed = raw.trim();
  if (!ISO_DATE_PREFIX.test(trimmed)) return null;

  const dateOnlyMatch = ISO_DATE_ONLY.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const iso = bound === "from" ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`;
    const parsed = new Date(iso);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day
    ) {
      return null;
    }
    return parsed;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const isoDateQuery = (bound: "from" | "to") =>
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => parseAuditDateBound(value, bound) !== null, {
      message: "Must be a valid ISO date or timestamp",
    })
    .optional();

const AuditEventsQuerySchema = z.object({
  staff_user_id: z.string().uuid().optional(),
  permission: z.string().trim().min(1).max(64).optional(),
  target_type: z.string().trim().min(1).max(64).optional(),
  action: z.string().trim().min(1).max(200).optional(),
  actor: z.string().trim().min(1).max(200).optional(),
  from: isoDateQuery("from"),
  to: isoDateQuery("to"),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

type ParsedAuditEventsQuery = z.infer<typeof AuditEventsQuerySchema>;

function nonEmptyQuery(c: Ctx, key: string): string | undefined {
  const raw = c.req.query(key)?.trim();
  return raw ? raw : undefined;
}

function parseAuditEventsQuery(c: Ctx): {
  readonly query: ParsedAuditEventsQuery;
  readonly filter: AuditEventsFilter;
} {
  const query = parse(
    AuditEventsQuerySchema,
    {
      staff_user_id: nonEmptyQuery(c, "staff_user_id"),
      permission: nonEmptyQuery(c, "permission"),
      target_type: nonEmptyQuery(c, "target_type"),
      action: nonEmptyQuery(c, "action"),
      actor: nonEmptyQuery(c, "actor"),
      from: nonEmptyQuery(c, "from"),
      to: nonEmptyQuery(c, "to"),
      q: nonEmptyQuery(c, "q"),
      limit: nonEmptyQuery(c, "limit"),
    },
    "query",
  );

  const fromDate = query.from ? (parseAuditDateBound(query.from, "from") ?? undefined) : undefined;
  const toDate = query.to ? (parseAuditDateBound(query.to, "to") ?? undefined) : undefined;

  const filter: AuditEventsFilter = {
    ...(query.staff_user_id !== undefined && { staffUserId: query.staff_user_id }),
    ...(query.permission !== undefined && { permission: query.permission }),
    ...(query.target_type !== undefined && { targetType: query.target_type }),
    ...(query.action !== undefined && { action: query.action }),
    ...(query.actor !== undefined && { actor: query.actor }),
    ...(fromDate !== undefined && { from: fromDate }),
    ...(toDate !== undefined && { to: toDate }),
    ...(query.q !== undefined && { q: query.q }),
    limit: query.limit,
  };

  return { query, filter };
}

/**
 * Escapes one cell per RFC 4180 and neutralizes spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, tab, CR) by prefixing a single quote.
 */
export function escapeCsvCell(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) {
    text = "";
  } else if (typeof value === "string") {
    text = value;
  } else if (typeof value === "number" || typeof value === "boolean") {
    text = String(value);
  } else {
    text = JSON.stringify(value);
  }

  if (
    text.length > 0 &&
    (CSV_FORMULA_PREFIX.test(text) || CSV_FORMULA_PREFIX.test(text.trimStart()))
  ) {
    text = `'${text}`;
  }

  if (text.includes('"') || text.includes(",") || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

const AUDIT_CSV_HEADERS = [
  "id",
  "created_at",
  "staff_user_id",
  "staff_name",
  "staff_email",
  "permission",
  "action",
  "target_type",
  "target_id",
  "request_id",
  "detail",
] as const;

/** Formats staff audit events as an RFC 4180 CSV document with CRLF line endings. */
export function formatAuditEventsCsv(items: readonly StaffAuditEventItem[]): string {
  const lines: string[] = [AUDIT_CSV_HEADERS.join(",")];
  for (const item of items) {
    const row = [
      item.id,
      item.created_at,
      item.staff_user_id,
      item.staff_name ?? "",
      item.staff_email ?? "",
      item.permission,
      item.action,
      item.target_type ?? "",
      item.target_id ?? "",
      item.request_id ?? "",
      item.detail ? JSON.stringify(item.detail) : "",
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }
  return lines.join("\r\n");
}

/**
 * Staff governance, roster, automation key metadata, active support session revocation,
 * and append-only staff audit event explorer under `/api/v2/admin/governance`.
 *
 * Security invariant: no endpoint on this router ever selects or returns raw API tokens,
 * hashes, passwords, or secrets. Audit log routes are strictly read/export only.
 */
export function createStaffGovernanceRoutes(deps: StaffGovernanceRouteDeps) {
  const storage = deps.storage ?? (deps.db ? staffGovernanceStorage(deps.db) : null);
  if (!storage) throw new Error("createStaffGovernanceRoutes requires db or storage");
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    permission: StaffPolicy,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const app = new Hono<Env>();
  const G = "/api/v2/admin/governance";

  // 1. GET /staff-roster
  app.get(`${G}/staff-roster`, async (c) => {
    await staff(c, "staff:audit", "governance.staff_roster.read");
    const roster = await storage.getStaffRoster(clock());
    return c.json(roster);
  });

  // 2. POST /support-sessions/:session_id/revoke
  // Whoever reads the roster here (staff:audit) or grants staff (staff:grant) ends any
  // visit; staff:support_join, which starts a visit, ends only one's own.
  app.post(`${G}/support-sessions/:session_id/revoke`, async (c) => {
    const sessionId = c.req.param("session_id");
    const who = requireUser(c);
    const any = REVOKE_ANY.find((policy) => hasStaffPolicy(who, policy));
    await requireStaff(deps.staffAudit, who, {
      permission: any ?? "staff:support_join",
      action: "governance.support_session.revoke",
      targetType: "workspace_membership",
      targetId: sessionId,
      requestId: c.get("requestId"),
    });

    if (!isUuid(sessionId)) {
      throw new NotFoundError("request.route_not_found", {
        message: "Support session not found",
      });
    }

    const revoked = await storage.revokeSupportSession(
      sessionId,
      who.directusUserId,
      clock(),
      !any,
    );
    if (!revoked) {
      throw new NotFoundError("request.route_not_found", {
        message: "Support session not found",
      });
    }
    if (revoked === "not_own") {
      throw new ForbiddenError("access.staff_only", {
        message: "Only your own support session can be ended without staff:audit",
      });
    }
    // As when staff leave by themselves: with the last visit the standing toggle goes off,
    // so nobody walks back in unasked; otherwise the workspace's admins hear that staff left.
    if (!revoked.already_ended && deps.support) {
      if (!(await deps.support.maybeAutoDisable(revoked.workspace_id)))
        await deps.support.notice(
          revoked.workspace_id,
          EVENTS.staffAutoRevoked,
          null,
          revoked.staff_app_user_id,
          {},
        );
    }
    return c.json(revoked);
  });

  // 3. GET /audit-events
  app.get(`${G}/audit-events`, async (c) => {
    const { query, filter } = parseAuditEventsQuery(c);

    // Record first via requireStaff so unauthorized attempts never pass and authorized reads
    // are durably logged.
    await staff(c, "staff:audit", "governance.audit_events.list", undefined, {
      staff_user_id: query.staff_user_id ?? null,
      permission: query.permission ?? null,
      target_type: query.target_type ?? null,
      action: query.action ?? null,
      has_actor: Boolean(query.actor),
      from: query.from ?? null,
      to: query.to ?? null,
      has_q: Boolean(query.q),
      limit: query.limit,
    });

    const result = await storage.listAuditEvents(filter, clock());
    return c.json(result);
  });

  // 4. GET /audit-events/export.csv
  app.get(`${G}/audit-events/export.csv`, async (c) => {
    const { query, filter } = parseAuditEventsQuery(c);

    await staff(c, "staff:audit", "governance.audit_events.export", undefined, {
      staff_user_id: query.staff_user_id ?? null,
      permission: query.permission ?? null,
      target_type: query.target_type ?? null,
      action: query.action ?? null,
      has_actor: Boolean(query.actor),
      from: query.from ?? null,
      to: query.to ?? null,
      has_q: Boolean(query.q),
      limit: query.limit,
    });

    const result = await storage.listAuditEvents(filter, clock());
    const csvBody = formatAuditEventsCsv(result.items);
    return c.body(csvBody, 200, {
      "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="staff-audit-log.csv"',
      "Content-Type": "text/csv; charset=utf-8",
    });
  });

  // ── staff API keys ──────────────────────────────────────────────────────────
  const keys = deps.keys ?? (deps.db ? staffKeyStorage(deps.db) : null);
  const keyStore = () => {
    if (!keys)
      throw new UnavailableError("internal.unavailable", {
        message: "Staff API keys are not available here",
      });
    return keys;
  };

  // 5. GET /staff-keys: every key with its status. Never a key or a hash.
  app.get(`${G}/staff-keys`, async (c) => {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: READ_KEYS.find((p) => hasStaffPolicy(who, p)) ?? "staff:grant",
      action: "governance.staff_keys.list",
      requestId: c.get("requestId"),
    });
    return c.json({ keys: await keyStore().list(clock()) });
  });

  // 6. POST /staff-keys: mint. The one response that carries the key; it cannot be read again.
  app.post(`${G}/staff-keys`, async (c) => {
    const who = requireUser(c);
    // A person at the dashboard only. A key never holds staff:grant, so it is refused below
    // too; this says why, and holds whatever a key's scopes come to be.
    if (who.apiKey || !who.isStaff)
      throw new ForbiddenError("access.staff_only", {
        message: "Staff API keys are minted from a signed-in staff session, never with a key",
      });
    if (!hasStaffPolicy(who, "staff:grant"))
      throw new ForbiddenError("access.staff_only", { message: "Staff-only" });
    const input = await body(c, MintStaffKeyBody);
    const scopes = [...new Set(input.scopes)];
    if (scopes.includes("staff:gtm_ingest") && scopes.length !== 1)
      throw new BadRequestError("request.invalid", {
        message: "GTM delivery needs a separate key with only staff:gtm_ingest",
      });
    const never = scopes.filter((p) => NEVER_API_KEY_POLICIES.includes(p));
    if (never.length)
      throw new ForbiddenError("access.staff_only", {
        message: `A key never holds ${never.join(" or ")}`,
      });
    // No key reaches further than the person minting it.
    const beyond = scopes.filter((p) => !hasStaffPolicy(who, p));
    if (beyond.length)
      throw new ForbiddenError("access.staff_only", {
        message: `You do not hold ${beyond.join(", ")} yourself`,
      });
    const now = clock();
    const id = newId();
    const expiresAt = new Date(now.getTime() + input.expires_in_days * 86_400_000);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:grant",
      action: "governance.staff_key.mint",
      targetType: "staff_api_key",
      targetId: id,
      detail: {
        label: input.label,
        principal: input.principal_app_user_id ?? who.directusUserId,
        scopes,
        expires_at: expiresAt.toISOString(),
      },
      requestId: c.get("requestId"),
    });
    const principalUserId = await keyStore().staffPrincipal(
      input.principal_app_user_id ?? who.directusUserId,
    );
    if (!principalUserId)
      throw new BadRequestError("request.invalid", {
        message: "A key acts as an active staff member who has signed in before",
      });
    const minted = await keyStore().mint({
      id,
      label: input.label,
      principalUserId,
      scopes,
      expiresAt,
      createdBy: who.directusUserId,
      now,
    });
    c.header("Cache-Control", "no-store");
    c.header("Pragma", "no-cache");
    reportAccessChange(c, who.directusUserId, {
      action: "governance.staff_key.mint",
      key_id: id,
      principal_id: principalUserId,
    });
    return c.json({ key: minted.key, raw_token: minted.rawToken }, 201);
  });

  // 7. POST /staff-keys/:id/revoke: the key stops working with the next request.
  app.post(`${G}/staff-keys/:id/revoke`, async (c) => {
    const id = c.req.param("id");
    await staff(c, "staff:grant", "governance.staff_key.revoke", ["staff_api_key", id]);
    const who = requireUser(c);
    const done = isUuid(id) ? await keyStore().revoke(id, who.directusUserId, clock()) : null;
    if (!done)
      throw new NotFoundError("request.route_not_found", { message: "Staff API key not found" });
    if (done.changed)
      reportAccessChange(c, who.directusUserId, {
        action: "governance.staff_key.revoke",
        key_id: id,
      });
    return c.json({ ok: true, revoked_at: done.revokedAt });
  });

  return app;
}
