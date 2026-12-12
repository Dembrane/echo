import { hasStaffPolicy, requireStaff, type StaffAudit } from "@dembrane/access";
import { isUuid, NotFoundError, safeHttpUrl } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser, type Signed } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  COMPLIANCE_FRAMEWORKS,
  COMPLIANCE_STATUSES,
  mergeOrgComplianceMatrix,
  type PeopleComplianceStorage,
  type Person360,
  parsePersonId,
  peopleComplianceStorage,
  summarizeCompliance,
} from "./people-compliance-storage";

export type PeopleComplianceRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly now?: () => Date;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: PeopleComplianceStorage }
  | { readonly db?: Db; readonly storage: PeopleComplianceStorage }
);

const PeopleQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(["app_user", "crm_contact"]).optional(),
  org_id: z.string().uuid().optional(),
});

const ComplianceQuerySchema = z.object({
  org_id: z.string().uuid().optional(),
  framework: z.enum(COMPLIANCE_FRAMEWORKS).optional(),
  status: z.enum(COMPLIANCE_STATUSES).optional(),
});

const FrameworkParamSchema = z.object({
  framework: z.enum(COMPLIANCE_FRAMEWORKS),
});

const HttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((u) => safeHttpUrl(u) !== null, {
    message: "URL must use http or https protocol",
  });

const UpsertComplianceBody = z.object({
  status: z.enum(COMPLIANCE_STATUSES),
  document_id: z.string().uuid().nullable().optional(),
  evidence_document_id: z.string().uuid().nullable().optional(),
  external_url: HttpUrlSchema.nullable().optional(),
  evidence_url: HttpUrlSchema.nullable().optional(),
  owner_email: z.string().trim().email().max(255).nullable().optional(),
  effective_at: z.iso.datetime({ offset: true }).nullable().optional(),
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
  notes: z.string().trim().max(10_000).nullable().optional(),
});

/**
 * A person's profile as this caller may read it. staff:accounts opens the page; what
 * another staff permission guards is left out without it: training records
 * (staff:training), feedback on AI answers (staff:feedback) and support tickets
 * (staff:support). The questions a customer asked on their account stay: those are account
 * data for human account managers. Keys see no questions or ticket subjects.
 */
export function person360For(who: Signed, profile: Person360) {
  const { certifications, response_feedback, support_tickets, ...account } = profile;
  return {
    ...account,
    ...(hasStaffPolicy(who, "staff:training") && { certifications }),
    support_tickets:
      !who.isStaff || who.authKind === "staff_api_key"
        ? []
        : hasStaffPolicy(who, "staff:support")
          ? support_tickets
          : support_tickets.filter((t) => t.scope === "account" && t.kind !== "internal"),
    ...(hasStaffPolicy(who, "staff:feedback") && { response_feedback }),
  };
}

function nonEmptyQuery(c: Ctx, key: string): string | undefined {
  const value = c.req.query(key)?.trim();
  return value ? value : undefined;
}

/**
 * Staff Person 360 directory & profile routes plus cross-organisation Compliance & Trust matrix
 * routes under `/api/v2/admin`. Every route is gated by `requireStaff` (`staff:accounts`); a
 * person's profile also leaves out what another staff permission guards (person360For).
 */
export function createPeopleComplianceRoutes(deps: PeopleComplianceRouteDeps) {
  const storage = deps.storage ?? (deps.db ? peopleComplianceStorage(deps.db) : null);
  if (!storage) throw new Error("createPeopleComplianceRoutes requires db or storage");
  const clock = deps.now ?? deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:accounts",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const app = new Hono<Env>();
  const A = "/api/v2/admin";

  // ── 1. GET /crm/people ──────────────────────────────────────────────
  app.get(`${A}/crm/people`, async (c) => {
    await staff(c, "staff.crm.people.list");
    const query = parse(
      PeopleQuerySchema,
      {
        q: nonEmptyQuery(c, "q"),
        kind: nonEmptyQuery(c, "kind"),
        org_id: nonEmptyQuery(c, "org_id"),
      },
      "query",
    );
    const people = await storage.listPeople(
      {
        ...(query.q !== undefined && { q: query.q }),
        ...(query.kind !== undefined && { kind: query.kind }),
        ...(query.org_id !== undefined && { orgId: query.org_id }),
      },
      clock(),
    );
    return c.json({ people, total: people.length });
  });

  // ── 2. GET /crm/people/:person_id ───────────────────────────────────
  app.get(`${A}/crm/people/:person_id`, async (c) => {
    const rawPersonId = c.req.param("person_id");
    const who = await staff(c, "staff.crm.people.read", ["person", rawPersonId]);
    const parsed = parsePersonId(rawPersonId);
    if (!parsed) {
      throw new NotFoundError("room.person_not_found", { message: "Person not found" });
    }
    const profile = await storage.getPerson360(parsed);
    if (!profile) {
      throw new NotFoundError("room.person_not_found", { message: "Person not found" });
    }
    return c.json(person360For(who, profile));
  });

  // ── 3. GET /compliance ──────────────────────────────────────────────
  app.get(`${A}/compliance`, async (c) => {
    await staff(c, "staff.compliance.list");
    const query = parse(
      ComplianceQuerySchema,
      {
        org_id: nonEmptyQuery(c, "org_id"),
        framework: nonEmptyQuery(c, "framework"),
        status: nonEmptyQuery(c, "status"),
      },
      "query",
    );
    const records = await storage.listComplianceRecords({
      ...(query.org_id !== undefined && { orgId: query.org_id }),
      ...(query.framework !== undefined && { framework: query.framework }),
      ...(query.status !== undefined && { status: query.status }),
    });
    return c.json({
      records,
      summary: summarizeCompliance(records),
    });
  });

  // ── 4. GET /crm/orgs/:org_id/compliance ─────────────────────────────
  app.get(`${A}/crm/orgs/:org_id/compliance`, async (c) => {
    const orgId = c.req.param("org_id");
    await staff(c, "staff.compliance.org_read", ["organisation", orgId]);
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }

    const [stored, documents] = await Promise.all([
      storage.listOrgComplianceRecords(orgId),
      storage.listOrgDocuments ? storage.listOrgDocuments(orgId) : Promise.resolve([]),
    ]);
    const hasManualDpa = stored.some((r) => r.framework === "dpa");
    const signedDpa = hasManualDpa ? null : await storage.findLatestSignedDpa(orgId);
    const records = mergeOrgComplianceMatrix(orgInfo, stored, signedDpa);

    return c.json({
      org_id: orgInfo.id,
      org_name: orgInfo.name,
      records,
      documents,
      summary: summarizeCompliance(records),
    });
  });

  // ── 5. PUT /crm/orgs/:org_id/compliance/:framework ──────────────────
  app.put(`${A}/crm/orgs/:org_id/compliance/:framework`, async (c) => {
    const orgId = c.req.param("org_id");
    const rawFramework = c.req.param("framework");
    const who = await staff(c, "staff.compliance.upsert", ["organisation", orgId], {
      framework: rawFramework,
    });
    const { framework } = parse(FrameworkParamSchema, { framework: rawFramework }, "path");
    const data = await body(c, UpsertComplianceBody);

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }

    const resolvedDocumentId =
      data.document_id !== undefined ? data.document_id : data.evidence_document_id;
    const resolvedExternalUrl =
      data.external_url !== undefined ? data.external_url : data.evidence_url;

    const saved = await storage.upsertComplianceRecord({
      org_id: orgInfo.id,
      framework,
      status: data.status,
      ...(resolvedDocumentId !== undefined && { document_id: resolvedDocumentId }),
      ...(resolvedExternalUrl !== undefined && { external_url: resolvedExternalUrl }),
      ...(data.owner_email !== undefined && { owner_email: data.owner_email }),
      ...(data.effective_at !== undefined && { effective_at: data.effective_at }),
      ...(data.expires_at !== undefined && { expires_at: data.expires_at }),
      ...(data.notes !== undefined && { notes: data.notes }),
      // Always the signed-in staff member: the body never names who made the change.
      updated_by: who.directusUserId,
      now: clock(),
    });
    return c.json(saved);
  });

  return app;
}
