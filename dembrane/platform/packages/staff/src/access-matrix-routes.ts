import {
  hasStaffPolicy,
  requireStaff,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffAudit,
  type StaffPolicy,
} from "@dembrane/access";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isUuid,
  NotFoundError,
} from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { type Ctx, type Env, requireUser, type Signed } from "@dembrane/http";
import { body, fieldErrors, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import { reportAccessChange } from "./access-change";
import {
  type AccessEvidence,
  accessMatrixStorage,
  type GrantRefusal,
  isOffboardingAlert,
  type RowRefusal,
  systemSlug,
} from "./access-matrix-storage";
import { escapeCsvCell } from "./governance-routes";

export interface StaffAccessMatrixRouteDeps {
  readonly db: Db;
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
}

type Policies = readonly [StaffPolicy, ...StaffPolicy[]];
/** The company permission register is for access administrators and auditors. */
const READ: Policies = ["staff:audit", "staff:grant"];
const REVIEW: Policies = ["staff:grant", "staff:audit"];
/** Who changes what a staff member holds. */
const GRANT: Policies = ["staff:grant"];

const L = schema.COMPANY_STACK_LISTS;
const blankAsNull = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);
const Email = z.string().trim().toLowerCase().email().max(254);
const NullableEmail = z.preprocess(blankAsNull, Email.nullable());
const nullableText = (max: number) =>
  z.preprocess(blankAsNull, z.string().trim().max(max).nullable());
const NullableTime = z.preprocess(
  blankAsNull,
  z.union([z.iso.datetime({ offset: true }), z.iso.date()]).nullable(),
);
/** Why a policy is given or taken: kept on the grant and in the audit log. */
const Reason = z.string().trim().min(8).max(500);

const GrantBody = z.object({
  app_user_id: z.guid(),
  policy: z.enum(STAFF_POLICIES),
  /** Write includes read; read-only counts only on requests that change nothing. */
  access: z.enum(["read", "write"]).default("write"),
  reason: Reason,
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
});
const RevokeBody = z.object({
  app_user_id: z.guid(),
  policy: z.enum(STAFF_POLICIES),
  reason: Reason,
});
const ApplyRoleBody = z.object({
  app_user_id: z.guid(),
  role_key: z.string().trim().min(1).max(64),
  reason: Reason,
});
const ReviewBody = z.object({
  quarter_label: z
    .string()
    .trim()
    .regex(/^\d{4}-Q[1-4]$/, "A quarter such as 2026-Q4"),
  notes: z.string().trim().max(4_000).optional(),
});
const ExportQuery = z.object({ format: z.enum(["csv", "md"]).default("csv") });

const systemFields = {
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters and digits, joined by dashes"),
  category: z.enum(L.category),
  criticality: z.enum(L.criticality),
  owner_email: NullableEmail,
  approver_email: NullableEmail,
  read_levels: z.string().trim().min(1).max(200),
  write_levels: z.string().trim().min(1).max(200),
  status: z.enum(L.status),
  last_reviewed_at: NullableTime,
  notes: nullableText(2_000),
};
const CreateSystemBody = z.object(systemFields).partial().required({ name: true, category: true });
const UpdateSystemBody = z.object(systemFields).partial();

const accessFields = {
  system_id: z.guid(),
  person_name: z.string().trim().min(1).max(120),
  person_email: Email,
  staff_app_user_id: z.guid().nullable(),
  employment_status: z.enum(L.employment),
  access_level: z.string().trim().min(1).max(60),
  can_read: z.boolean(),
  can_write: z.boolean(),
  can_admin: z.boolean(),
  source: z.enum(L.source),
  approved_by_email: NullableEmail,
  approved_at: NullableTime,
  open_question: nullableText(1_000),
  needs_revocation: z.boolean(),
};
const CreateAccessBody = z
  .object(accessFields)
  .partial()
  .required({ system_id: true, person_name: true, person_email: true, access_level: true });
const UpdateAccessBody = z.object(accessFields).partial();

const APP_SYSTEM = "dembrane app (staff policies)";

const CSV_HEADERS = [
  "record",
  "system",
  "principal_name",
  "principal_email",
  "employment_status",
  "entitlement",
  "held",
  "can_read",
  "can_write",
  "can_admin",
  "basis",
  "approved_by",
  "approved_at",
  "expires_at",
  "reason",
  "open_question",
  "needs_revocation",
  "system_owner",
  "system_approver",
  "system_status",
  "exported_at",
] as const;
type CsvRow = Partial<Record<(typeof CSV_HEADERS)[number], unknown>>;

/**
 * The whole picture as one RFC 4180 table, a row per entitlement: every staff member against
 * every policy (held or not), every scope of every active staff API key, every system, and
 * every person's access to one. Each cell is escaped against spreadsheet formulas.
 */
export function formatAccessCsv(e: AccessEvidence, now: Date): string {
  const rows: CsvRow[] = [];
  for (const p of e.principals)
    for (const { policy } of e.policies) {
      const g = p.grants[policy];
      rows.push({
        record: "staff_policy",
        system: APP_SYSTEM,
        principal_name: p.display_name,
        principal_email: p.email,
        employment_status: "active",
        entitlement: policy,
        held: g.granted,
        basis: p.enforcement_mode,
        approved_by: g.granted_by_email,
        approved_at: g.granted_at,
        expires_at: g.expires_at,
        reason: g.reason,
      });
    }
  for (const k of e.keys)
    for (const scope of k.scopes)
      rows.push({
        record: "staff_api_key",
        system: APP_SYSTEM,
        principal_name: k.token_prefix ? `${k.label} (${k.token_prefix})` : k.label,
        principal_email: k.principal_email,
        entitlement: scope,
        held: k.effective_scopes.includes(scope),
        basis: k.legacy ? "cli_key" : "api_key",
        expires_at: k.expires_at,
      });
  for (const s of e.systems)
    rows.push({
      record: "system",
      system: s.name,
      entitlement: `${s.category}, ${s.criticality}`,
      reason: s.notes,
      system_owner: s.owner_email,
      system_approver: s.approver_email,
      system_status: s.status,
    });
  for (const a of e.entries)
    rows.push({
      record: "system_access",
      system: a.system_name,
      principal_name: a.person_name,
      principal_email: a.person_email,
      employment_status: a.employment_status,
      entitlement: a.access_level,
      held: a.access_level.trim().toLowerCase() !== "none",
      can_read: a.can_read,
      can_write: a.can_write,
      can_admin: a.can_admin,
      basis: a.source,
      approved_by: a.approved_by_email,
      approved_at: a.approved_at,
      open_question: a.open_question,
      needs_revocation: a.needs_revocation,
      system_owner: a.system_owner_email,
      system_approver: a.system_approver_email,
    });
  const at = now.toISOString();
  return [
    CSV_HEADERS.join(","),
    ...rows.map((r) =>
      CSV_HEADERS.map((h) => escapeCsvCell(h === "exported_at" ? at : r[h])).join(","),
    ),
  ].join("\r\n");
}

/** One Markdown table cell: no pipe ends it early and no line break splits its row. */
const cell = (v: unknown) =>
  String(v ?? "")
    .split(/[\r\n\u2028\u2029]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/[\\|<>[\]]/g, "\\$&") || "-";
const table = (head: readonly string[], rows: readonly (readonly unknown[])[]) =>
  rows.length
    ? [
        `| ${head.map(cell).join(" | ")} |`,
        `| ${head.map(() => "---").join(" | ")} |`,
        ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`),
      ].join("\n")
    : "None.";
const day = (isoTime: string | null) => isoTime?.slice(0, 10) ?? null;
const yesNo = (v: boolean) => (v ? "yes" : "no");

/**
 * The same picture as a document to file with a review: who holds which policy, the grants
 * behind that, the active keys, the company stack, and what needs attention.
 */
export function formatAccessMarkdown(e: AccessEvidence, now: Date, exportedBy: string): string {
  const review = e.last_review;
  const alerts = e.entries.filter(isOffboardingAlert);
  const unowned = e.systems.filter((s) => !s.owner_email?.trim());
  const questions = e.entries.filter((a) => a.open_question?.trim());
  const list = (items: readonly string[]) =>
    items.length ? items.map((i) => `- ${cell(i)}`).join("\n") : "None.";
  return [
    "# dembrane access rights review",
    `Exported on ${now.toISOString()} by ${cell(exportedBy)}. Evidence for ISO 27001 A.5.18 (access rights) and the quarterly access rights review in Tidal Control (B.07).`,
    review
      ? `Last completed review: ${cell(review.quarter_label)}, signed off by ${cell(review.reviewer_email)} on ${day(review.completed_at)}. Snapshot SHA-256: \`${review.snapshot_sha256}\`.`
      : "No access review has been recorded yet.",
    "## Summary",
    list([
      `Staff members: ${e.summary.total_staff}`,
      `Staff policies: ${e.summary.total_policies}`,
      `Active staff API keys: ${e.keys.length}`,
      `Systems: ${e.summary.total_systems}, of which ${e.summary.unowned_systems} without an owner`,
      `Access to revoke: ${e.summary.offboarding_alerts}`,
      `Open questions: ${e.summary.open_questions}`,
    ]),
    "## Staff policies in the dembrane app",
    table(
      ["Policy", "Domain", ...e.principals.map((p) => p.display_name)],
      e.policies.map((meta) => [
        meta.policy,
        meta.domain,
        ...e.principals.map((p) => {
          const g = p.grants[meta.policy];
          if (!g.granted) return "no";
          const level = g.access === "read" ? "read only" : "yes";
          return g.expires_at ? `${level}, until ${day(g.expires_at)}` : level;
        }),
      ]),
    ),
    "## Grants in force",
    table(
      ["Staff member", "Email", "Policy", "Granted by", "Granted on", "Expires", "Reason"],
      e.principals.flatMap((p) =>
        e.policies
          .filter((meta) => p.grants[meta.policy].granted)
          .map((meta) => {
            const g = p.grants[meta.policy];
            return [
              p.display_name,
              p.email,
              meta.policy,
              g.granted_by_email,
              day(g.granted_at),
              day(g.expires_at),
              g.reason,
            ];
          }),
      ),
    ),
    "## Active staff API keys",
    table(
      ["Key", "Acts as", "Scopes in effect", "Scopes minted", "Expires"],
      e.keys.map((k) => [
        k.token_prefix ? `${k.label} (${k.token_prefix})` : k.label,
        k.principal_email,
        k.effective_scopes.join(", "),
        k.scopes.join(", "),
        day(k.expires_at),
      ]),
    ),
    "## Company stack: systems",
    table(
      [
        "System",
        "Category",
        "Criticality",
        "Owner",
        "Approver",
        "Status",
        "Last reviewed",
        "Notes",
      ],
      e.systems.map((s) => [
        s.name,
        s.category,
        s.criticality,
        s.owner_email?.trim() || "no owner",
        s.approver_email,
        s.status,
        day(s.last_reviewed_at),
        s.notes,
      ]),
    ),
    "## Company stack: access",
    table(
      [
        "System",
        "Person",
        "Email",
        "Employment",
        "Level",
        "Read",
        "Write",
        "Admin",
        "Source",
        "Approved by",
        "Approved on",
        "Open question",
        "Revoke",
      ],
      e.entries.map((a) => [
        a.system_name,
        a.person_name,
        a.person_email,
        a.employment_status,
        a.access_level,
        yesNo(a.can_read),
        yesNo(a.can_write),
        yesNo(a.can_admin),
        a.source,
        a.approved_by_email,
        day(a.approved_at),
        a.open_question,
        yesNo(isOffboardingAlert(a)),
      ]),
    ),
    "## Needs attention",
    "### Access to revoke",
    list(
      alerts.map(
        (a) => `${a.person_name} (${a.employment_status}) on ${a.system_name}: ${a.access_level}`,
      ),
    ),
    "### Systems without an owner",
    list(unowned.map((s) => s.name)),
    "### Open questions",
    list(questions.map((a) => `${a.person_name} on ${a.system_name}: ${a.open_question}`)),
    "",
  ].join("\n\n");
}

const refusedGrant = (why: GrantRefusal) => {
  if (why === "not_staff")
    return new NotFoundError("request.route_not_found", { message: "Staff member not found" });
  if (why === "no_app_user")
    return new BadRequestError("request.invalid", {
      message: "This staff member has not finished onboarding, so their policies cannot be set yet",
    });
  if (why === "not_a_granter")
    return new ForbiddenError("access.staff_only", { message: "Staff-only" });
  if (why === "reason_too_short")
    return fieldErrors([{ field: "reason", code: "field.too_short" }]);
  if (why === "end_date_passed")
    return fieldErrors([{ field: "expires_at", code: "field.invalid_date" }]);
  return new ConflictError("request.invalid", {
    message:
      "staff:grant must stay with at least one staff member who holds it to change, with no end date",
  });
};
const refusedRow = (why: RowRefusal, duplicate: string) =>
  why === "duplicate"
    ? new ConflictError("request.invalid", { message: duplicate })
    : new BadRequestError("request.invalid", { message: "Unknown system or staff member" });
const notFound = (what: string) =>
  new NotFoundError("request.route_not_found", { message: `${what} not found` });

/**
 * The authorisation matrix under `/api/v2/admin/access`: which staff member holds which
 * staff policy (read, grant, revoke, apply a default role), the quarterly access review, the
 * dated export, and the company stack (systems, and who holds what on each).
 *
 * What is granted here is what the API enforces from the next request on (apps/api
 * principals). Grants, revokes, applied roles and review sign-offs are a person's own acts:
 * a staff API key is refused for them whatever it holds.
 */
export function createStaffAccessMatrixRoutes(deps: StaffAccessMatrixRouteDeps) {
  const storage = accessMatrixStorage(deps.db);
  const clock = deps.clock ?? (() => new Date());

  /** The first of `policies` the caller holds, or 403 before anything of theirs is read. */
  const holds = (who: Signed, policies: Policies): StaffPolicy => {
    const held = policies.find((p) => hasStaffPolicy(who, p));
    if (!held) throw new ForbiddenError("access.staff_only", { message: "Staff-only" });
    return held;
  };
  /** A signed-in staff member, never a key: refused before any policy is looked at. */
  const inPerson = (c: Ctx, what: string): Signed => {
    const who = requireUser(c);
    if (who.authKind === "staff_api_key" || who.apiKey || !who.isStaff)
      throw new ForbiddenError("access.staff_only", {
        message: `${what} from a signed-in staff session, never with a key`,
      });
    return who;
  };
  const audited = (
    c: Ctx,
    who: Signed,
    permission: StaffPolicy,
    action: string,
    target?: readonly [string, string],
    detail?: Record<string, unknown>,
  ) =>
    requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
  /** A read or a write any holder of one of `policies` may make, recorded under that policy. */
  const staff = async (
    c: Ctx,
    policies: Policies,
    action: string,
    target?: readonly [string, string],
    detail?: Record<string, unknown>,
  ) => {
    const who = requireUser(c);
    await audited(c, who, holds(who, policies), action, target, detail);
    return who;
  };

  const app = new Hono<Env>();
  const X = "/api/v2/admin/access";

  app.get(`${X}/matrix`, async (c) => {
    await staff(c, READ, "access.matrix.read");
    return c.json(await storage.matrix(clock()));
  });

  app.get(`${X}/matrix/export`, async (c) => {
    const who = requireUser(c);
    const permission = holds(who, REVIEW);
    const { format } = parse(ExportQuery, { format: c.req.query("format") }, "query");
    await audited(c, who, permission, "access.matrix.export", undefined, { format });
    const now = clock();
    const evidence = await storage.evidence(now);
    const by = (await storage.staffEmail(who.directusUserId)) ?? who.directusUserId;
    return c.body(
      format === "csv" ? formatAccessCsv(evidence, now) : formatAccessMarkdown(evidence, now, by),
      200,
      {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="dembrane-access-matrix-${now.toISOString().slice(0, 10)}.${format}"`,
        "Content-Type":
          format === "csv" ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8",
      },
    );
  });

  app.post(`${X}/grants`, async (c) => {
    const who = inPerson(c, "Staff policies are granted");
    const permission = holds(who, GRANT);
    const input = await body(c, GrantBody);
    const now = clock();
    const expiresAt = input.expires_at ? new Date(input.expires_at) : null;
    if (expiresAt && expiresAt.getTime() <= now.getTime())
      throw fieldErrors([{ field: "expires_at", code: "field.invalid_date" }]);
    await audited(c, who, permission, "access.policy.grant", ["app_user", input.app_user_id], {
      policy: input.policy,
      access: input.access,
      reason: input.reason,
      expires_at: expiresAt?.toISOString() ?? null,
    });
    const grant = await storage.grant({
      target: input.app_user_id,
      policy: input.policy,
      access: input.access,
      reason: input.reason,
      expiresAt,
      actorDirectusUserId: who.directusUserId,
      now,
    });
    if (typeof grant === "string") throw refusedGrant(grant);
    reportAccessChange(c, who.directusUserId, {
      action: "access.policy.grant",
      app_user_id: input.app_user_id,
      policy: input.policy,
      access: input.access,
    });
    return c.json({ ok: true, grant }, 201);
  });

  app.post(`${X}/grants/revoke`, async (c) => {
    const who = inPerson(c, "Staff policies are revoked");
    const permission = holds(who, GRANT);
    const input = await body(c, RevokeBody);
    await audited(c, who, permission, "access.policy.revoke", ["app_user", input.app_user_id], {
      policy: input.policy,
      reason: input.reason,
    });
    const done = await storage.revoke({
      target: input.app_user_id,
      policy: input.policy,
      reason: input.reason,
      actorDirectusUserId: who.directusUserId,
      now: clock(),
    });
    if (typeof done === "string") throw refusedGrant(done);
    if (done.changed)
      reportAccessChange(c, who.directusUserId, {
        action: "access.policy.revoke",
        app_user_id: input.app_user_id,
        policy: input.policy,
      });
    return c.json({ ok: true });
  });

  // One of the default roles, applied whole: afterwards the staff member holds exactly its
  // policies. Several grants and revokes at once, so it is a person's act like each of them.
  app.post(`${X}/apply-role`, async (c) => {
    const who = inPerson(c, "A staff role is applied");
    const permission = holds(who, GRANT);
    const input = await body(c, ApplyRoleBody);
    const role = STAFF_ROLE_BUNDLES.find((b) => b.key === input.role_key);
    if (!role) throw fieldErrors([{ field: "role_key", code: "field.invalid_choice" }]);
    await audited(c, who, permission, "access.role.apply", ["app_user", input.app_user_id], {
      role_key: role.key,
      policies: role.policies,
      reason: input.reason,
    });
    const done = await storage.applyRole({
      target: input.app_user_id,
      policies: role.policies,
      reason: input.reason,
      actorDirectusUserId: who.directusUserId,
      now: clock(),
    });
    if (typeof done === "string") throw refusedGrant(done);
    if (done.added.length || done.removed.length)
      reportAccessChange(c, who.directusUserId, {
        action: "access.role.apply",
        app_user_id: input.app_user_id,
        role_key: role.key,
      });
    return c.json({ ok: true, role_key: role.key, added: done.added, removed: done.removed });
  });

  app.post(`${X}/reviews`, async (c) => {
    // A review is a person's attestation, so a key cannot make one for the person it acts as.
    const who = inPerson(c, "An access review is signed off");
    const permission = holds(who, REVIEW);
    const input = await body(c, ReviewBody);
    await audited(c, who, permission, "access.review.complete", undefined, {
      quarter_label: input.quarter_label,
    });
    const email = await storage.staffEmail(who.directusUserId);
    if (!email)
      throw new BadRequestError("request.invalid", {
        message: "A review is signed with the reviewer's email address, and yours is not on record",
      });
    const review = await storage.recordReview({
      quarterLabel: input.quarter_label,
      notes: input.notes ?? "",
      reviewerAppUserId: who.appUserId,
      reviewerEmail: email,
      now: clock(),
    });
    return c.json({ review }, 201);
  });

  // ── the company stack ───────────────────────────────────────────────────────
  app.get(`${X}/systems`, async (c) => {
    await staff(c, READ, "access.systems.read");
    return c.json({ systems: await storage.listSystems() });
  });

  app.post(`${X}/systems`, async (c) => {
    const who = requireUser(c);
    const permission = holds(who, REVIEW);
    const input = await body(c, CreateSystemBody);
    const slug = input.slug ?? systemSlug(input.name);
    if (!slug) throw fieldErrors([{ field: "slug", code: "field.required" }]);
    await audited(c, who, permission, "access.system.create", undefined, { ...input, slug });
    const system = await storage.createSystem({ ...input, slug }, clock());
    if (typeof system === "string")
      throw refusedRow(system, "A system with this slug already exists");
    return c.json({ system }, 201);
  });

  app.patch(`${X}/systems/:id`, async (c) => {
    const id = c.req.param("id");
    const who = requireUser(c);
    const permission = holds(who, REVIEW);
    const input = await body(c, UpdateSystemBody);
    if (!Object.keys(input).length) throw new BadRequestError("request.nothing_to_update");
    await audited(c, who, permission, "access.system.update", ["company_system", id], input);
    const system = isUuid(id) ? await storage.updateSystem(id, input, clock()) : null;
    if (!system) throw notFound("System");
    if (typeof system === "string")
      throw refusedRow(system, "A system with this slug already exists");
    return c.json({ system });
  });

  app.get(`${X}/system-access`, async (c) => {
    await staff(c, READ, "access.system_access.read");
    return c.json({ entries: await storage.listSystemAccess() });
  });

  const DUPLICATE_ENTRY = "This person already has an entry for this system";

  app.post(`${X}/system-access`, async (c) => {
    const who = requireUser(c);
    const permission = holds(who, REVIEW);
    const input = await body(c, CreateAccessBody);
    await audited(c, who, permission, "access.system_access.create", undefined, input);
    const entry = await storage.createSystemAccess(input, clock());
    if (typeof entry === "string") throw refusedRow(entry, DUPLICATE_ENTRY);
    return c.json({ entry }, 201);
  });

  app.patch(`${X}/system-access/:id`, async (c) => {
    const id = c.req.param("id");
    const who = requireUser(c);
    const permission = holds(who, REVIEW);
    const input = await body(c, UpdateAccessBody);
    if (!Object.keys(input).length) throw new BadRequestError("request.nothing_to_update");
    await audited(
      c,
      who,
      permission,
      "access.system_access.update",
      ["company_system_access", id],
      input,
    );
    const entry = isUuid(id) ? await storage.updateSystemAccess(id, input, clock()) : null;
    if (!entry) throw notFound("Access entry");
    if (typeof entry === "string") throw refusedRow(entry, DUPLICATE_ENTRY);
    return c.json({ entry });
  });

  app.delete(`${X}/system-access/:id`, async (c) => {
    const id = c.req.param("id");
    await staff(c, REVIEW, "access.system_access.delete", ["company_system_access", id]);
    if (!isUuid(id) || !(await storage.deleteSystemAccess(id))) throw notFound("Access entry");
    return c.json({ ok: true });
  });

  return app;
}
