import { hasStaffPolicy, requireStaff, type StaffAudit } from "@dembrane/access";
import { BadRequestError, ForbiddenError, isUuid, NotFoundError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import { loadNetwork, loadOrgNetwork } from "./gtm-network";
import { decideDomain, ingestTouches, orgSignals, pendingDomains } from "./gtm-signal-storage";
import { IngestTouchesBody, verifyGtmBatch } from "./gtm-signals";
import {
  INTERMEDIARY_MODES,
  ORG_RELATION_KINDS,
  PARTNER_ENABLEMENT_STAGES,
  PARTNER_FINANCING_MODELS,
  RELATION_CONFIDENCES,
  RELATION_PROVENANCES,
  RESOURCE_ASSET_KINDS,
  RESOURCE_EDITORIAL_STAGES,
  type StaffGtmStorage,
  staffGtmStorage,
  type UpdatePartnerPlaybookPatch,
  type UpdateResourceEditorialPatch,
} from "./gtm-storage";

export type StaffGtmRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
  readonly signalSecret?: string | undefined;
} & (
  | { readonly db: Db; readonly storage?: StaffGtmStorage }
  | { readonly db?: Db; readonly storage: StaffGtmStorage }
);

const IsoTimestampInput = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()])
  .transform((val) =>
    /^\d{4}-\d{2}-\d{2}$/.test(val) ? `${val}T00:00:00.000Z` : new Date(val).toISOString(),
  );

const PeriodMonthInput = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}(-\d{2})?$/, "Expected YYYY-MM or YYYY-MM-DD")
  .transform((val) => (val.length === 7 ? `${val}-01` : val));

const CreateRelationBody = z.object({
  source_org_id: z.uuid(),
  target_org_id: z.uuid(),
  relation_kind: z.enum(ORG_RELATION_KINDS),
  intermediary_mode: z.enum(INTERMEDIARY_MODES).nullable().optional(),
  deal_id: z.uuid().nullable().optional(),
  occurred_at: IsoTimestampInput.optional(),
  confidence: z.enum(RELATION_CONFIDENCES).optional(),
  provenance: z.enum(RELATION_PROVENANCES).optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

const CreateCostBody = z.object({
  period_month: PeriodMonthInput,
  cost_category: z.string().trim().min(1).max(120),
  channel: z.string().trim().min(1).max(120),
  cluster: z.string().trim().max(200).nullable().optional(),
  training_session_id: z.uuid().nullable().optional(),
  partner_org_id: z.uuid().nullable().optional(),
  amount_cents: z.number().int().min(0),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/)
    .transform((v) => v.toUpperCase())
    .optional(),
  hours_spent: z.number().finite().min(0).nullable().optional(),
  external_ref: z.string().trim().max(255).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});

const ReviewQuery = z.strictObject({
  state: z.enum(["pending", "prospect"]).optional(),
  after: z
    .string()
    .refine((v) => {
      const parts = v.split("/");
      return (
        parts.length === 2 &&
        z.iso.date().safeParse(parts[0]).success &&
        z.uuid().safeParse(parts[1]).success
      );
    })
    .optional(),
});
const expected_state = z.enum(["pending", "prospect"]).optional();
const DomainDecisionBody = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("match"), org_id: z.uuid(), expected_state }),
  z.strictObject({ action: z.literal("ignore"), expected_state }),
  z.strictObject({
    action: z.literal("prospect"),
    name: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[\p{L}\p{M}\p{N} ()&'’.,-]+$/u),
  }),
]);

const PatchPartnerPlaybookBody = z.object({
  enablement_stage: z.enum(PARTNER_ENABLEMENT_STAGES).optional(),
  financing_model: z.enum(PARTNER_FINANCING_MODELS).optional(),
  default_commission_bps: z.number().int().min(0).max(10_000).optional(),
});

const PatchResourceEditorialBody = z.object({
  asset_kind: z.enum(RESOURCE_ASSET_KINDS).optional(),
  editorial_stage: z.enum(RESOURCE_EDITORIAL_STAGES).optional(),
  external_url: z
    .string()
    .trim()
    .max(2048)
    .transform((v) => (v === "" ? null : v))
    .refine((v) => v === null || /^https?:\/\//i.test(v), "external_url must be http(s)")
    .nullable()
    .optional(),
  partner_kit_eligible: z.boolean().optional(),
});

/**
 * CRM tools, the activity map, domain decisions and machine intake have
 * independent grants. None queries customer workspace content tables.
 */
export function createStaffGtmRoutes(deps: StaffGtmRouteDeps) {
  const maybeStorage = deps.storage ?? (deps.db ? staffGtmStorage(deps.db) : null);
  if (!maybeStorage) throw new Error("createStaffGtmRoutes requires db or storage");
  const storage: StaffGtmStorage = maybeStorage;
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
    permission:
      | "staff:accounts"
      | "staff:gtm_ingest"
      | "staff:gtm_signals"
      | "staff:gtm_match" = "staff:accounts",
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
  const P = "/api/v2/admin/gtm";

  // ── 1. GET /api/v2/admin/gtm/overview ─────────────────────────────────
  app.get(`${P}/overview`, async (c) => {
    await staff(c, "gtm.overview.read");
    const overview = await storage.getOverview(clock().toISOString());
    return c.json(overview);
  });

  // ── 1b. GET /api/v2/admin/gtm/network?weeks=52 ───────────────────────
  app.get(`${P}/network`, async (c) => {
    const weeks = Number(c.req.query("weeks") ?? 52);
    if (!Number.isInteger(weeks) || weeks < 8 || weeks > 260) {
      throw new BadRequestError("request.invalid", { message: "weeks must be 8 to 260" });
    }
    human(c);
    await staff(c, "gtm.network.read", undefined, undefined, "staff:gtm_signals");
    if (!deps.db) throw new Error("the network needs db");
    return c.json(await loadNetwork(deps.db, clock().toISOString(), weeks));
  });

  // ── 1b2. GET /api/v2/admin/gtm/orgs/:id ─────────────────────────────
  app.get(`${P}/orgs/:id`, async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) throw new BadRequestError("request.invalid", { message: "Invalid org id" });
    // Account detail also includes evidence and notes from manual CRM relations.
    human(c);
    if (!hasStaffPolicy(requireUser(c), "staff:accounts"))
      throw new ForbiddenError("access.staff_only");
    await staff(c, "gtm.network.read", ["org", id], undefined, "staff:gtm_signals");
    if (!deps.db) throw new Error("the network needs db");
    return c.json(await loadOrgNetwork(deps.db, clock().toISOString(), id));
  });

  // This is a one-way delivery from a server. A dashboard session cannot send a batch.
  app.post(`${P}/touches`, async (c) => {
    const who = requireUser(c);
    if (
      who.authKind !== "staff_api_key" ||
      who.apiKey?.kind !== "staff_api_key" ||
      who.staffPolicies?.length !== 1 ||
      who.staffPolicies[0] !== "staff:gtm_ingest" ||
      who.staffReadOnly?.length ||
      !deps.signalSecret
    )
      throw new ForbiddenError("access.staff_only");
    const payload = await c.req.text();
    if (
      payload.length > 2_000_000 ||
      !verifyGtmBatch(deps.signalSecret, payload, c.req.header("x-gtm-signature"))
    )
      throw new ForbiddenError("access.staff_only");
    let raw: unknown;
    try {
      raw = JSON.parse(payload);
    } catch {
      throw new BadRequestError("request.invalid_json");
    }
    const data = IngestTouchesBody.safeParse(raw);
    if (!data.success)
      throw new BadRequestError("request.invalid", { message: "Invalid daily signal batch" });
    await staff(
      c,
      "gtm.touches.ingest",
      undefined,
      { count: data.data.touches.length },
      "staff:gtm_ingest",
    );
    if (!deps.db) throw new Error("touches need db");
    return c.json(await ingestTouches(deps.db, data.data.touches, clock()));
  });

  function human(c: Ctx) {
    const who = requireUser(c);
    if (!who.isStaff || who.apiKey || who.authKind === "staff_api_key")
      throw new ForbiddenError("access.staff_only");
    c.header("Cache-Control", "private, no-store");
  }
  app.get(`${P}/domains`, async (c) => {
    human(c);
    await staff(c, "gtm.domains.review", undefined, undefined, "staff:gtm_match");
    if (!deps.db) throw new Error("domain matching needs db");
    const query = ReviewQuery.safeParse(c.req.query());
    if (!query.success) throw new BadRequestError("request.invalid");
    return c.json(await pendingDomains(deps.db, clock(), query.data.state, query.data.after));
  });
  app.post(`${P}/domains/:id/decision`, async (c) => {
    human(c);
    const id = c.req.param("id");
    if (!isUuid(id)) throw new BadRequestError("request.invalid");
    const decision = await body(c, DomainDecisionBody);
    await staff(
      c,
      "gtm.domains.decide",
      ["gtm_domain", id],
      decision.action === "prospect" ? { action: decision.action } : { ...decision },
      "staff:gtm_match",
    );
    if (!deps.db) throw new Error("domain matching needs db");
    return c.json(await decideDomain(deps.db, id, decision, clock()));
  });
  app.get(`${P}/orgs/:id/signals`, async (c) => {
    human(c);
    const id = c.req.param("id");
    if (!isUuid(id)) throw new BadRequestError("request.invalid");
    await staff(c, "gtm.org.signals", ["org", id], undefined, "staff:gtm_signals");
    if (!deps.db) throw new Error("signals need db");
    return c.json(await orgSignals(deps.db, id, deps.signalSecret, clock()));
  });

  // ── 2. POST /api/v2/admin/gtm/relations ───────────────────────────────
  app.post(`${P}/relations`, async (c) => {
    const data = await body(c, CreateRelationBody);
    if (data.source_org_id === data.target_org_id) {
      throw new BadRequestError("request.invalid", {
        message: "source_org_id and target_org_id must be different organisations",
      });
    }
    const id = newId();
    const who = await staff(c, "gtm.relations.create", ["org_relation", id], {
      source_org_id: data.source_org_id,
      target_org_id: data.target_org_id,
      relation_kind: data.relation_kind,
    });

    const [sourceExists, targetExists] = await Promise.all([
      storage.orgExists(data.source_org_id),
      storage.orgExists(data.target_org_id),
    ]);
    if (!sourceExists || !targetExists) {
      throw new NotFoundError("organisation.not_found");
    }
    if (data.deal_id && !(await storage.dealExists(data.deal_id))) {
      throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
    }

    const relation = await storage.createRelation(
      {
        id,
        source_org_id: data.source_org_id,
        target_org_id: data.target_org_id,
        relation_kind: data.relation_kind,
        ...(data.intermediary_mode !== undefined && { intermediary_mode: data.intermediary_mode }),
        ...(data.deal_id !== undefined && { deal_id: data.deal_id }),
        ...(data.occurred_at !== undefined && { occurred_at: data.occurred_at }),
        ...(data.confidence !== undefined && { confidence: data.confidence }),
        ...(data.provenance !== undefined && { provenance: data.provenance }),
        ...(data.notes !== undefined && { notes: data.notes }),
        created_by: who.appUserId ?? null,
      },
      clock().toISOString(),
    );
    return c.json({ relation }, 201);
  });

  // ── 3. DELETE /api/v2/admin/gtm/relations/:id ─────────────────────────
  app.delete(`${P}/relations/:id`, async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) {
      throw new BadRequestError("request.invalid", { message: "Invalid relation id" });
    }
    await staff(c, "gtm.relations.delete", ["org_relation", id]);
    const deleted = await storage.deleteRelation(id);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Relation not found" });
    }
    return c.json({ deleted: true, id });
  });

  // ── 4. POST /api/v2/admin/gtm/costs ───────────────────────────────────
  app.post(`${P}/costs`, async (c) => {
    const data = await body(c, CreateCostBody);
    const id = newId();
    const who = await staff(c, "gtm.costs.create", ["gtm_acquisition_cost", id], {
      period_month: data.period_month,
      cost_category: data.cost_category,
      channel: data.channel,
      amount_cents: data.amount_cents,
    });

    if (data.partner_org_id && !(await storage.orgExists(data.partner_org_id))) {
      throw new NotFoundError("organisation.not_found");
    }
    if (
      data.training_session_id &&
      !(await storage.trainingSessionExists(data.training_session_id))
    ) {
      throw new NotFoundError("request.route_not_found", { message: "Training session not found" });
    }

    const cost = await storage.createCost(
      {
        id,
        period_month: data.period_month,
        cost_category: data.cost_category,
        channel: data.channel,
        ...(data.cluster !== undefined && { cluster: data.cluster }),
        ...(data.training_session_id !== undefined && {
          training_session_id: data.training_session_id,
        }),
        ...(data.partner_org_id !== undefined && { partner_org_id: data.partner_org_id }),
        amount_cents: data.amount_cents,
        ...(data.currency !== undefined && { currency: data.currency }),
        ...(data.hours_spent !== undefined && { hours_spent: data.hours_spent }),
        ...(data.external_ref !== undefined && { external_ref: data.external_ref }),
        ...(data.notes !== undefined && { notes: data.notes }),
        created_by: who.appUserId ?? null,
      },
      clock().toISOString(),
    );
    return c.json({ cost }, 201);
  });

  // ── 5. DELETE /api/v2/admin/gtm/costs/:id ─────────────────────────────
  app.delete(`${P}/costs/:id`, async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) {
      throw new BadRequestError("request.invalid", { message: "Invalid cost id" });
    }
    await staff(c, "gtm.costs.delete", ["gtm_acquisition_cost", id]);
    const deleted = await storage.deleteCost(id);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Cost entry not found" });
    }
    return c.json({ deleted: true, id });
  });

  // ── 6. PATCH /api/v2/admin/gtm/partners/:org_id/playbook ──────────────
  app.patch(`${P}/partners/:org_id/playbook`, async (c) => {
    const orgId = c.req.param("org_id");
    if (!isUuid(orgId)) {
      throw new BadRequestError("request.invalid", { message: "Invalid partner org_id" });
    }
    const data = await body(c, PatchPartnerPlaybookBody);
    const patch: UpdatePartnerPlaybookPatch = {
      ...(data.enablement_stage !== undefined && { enablement_stage: data.enablement_stage }),
      ...(data.financing_model !== undefined && { financing_model: data.financing_model }),
      ...(data.default_commission_bps !== undefined && {
        default_commission_bps: data.default_commission_bps,
      }),
    };
    if (
      patch.enablement_stage === undefined &&
      patch.financing_model === undefined &&
      patch.default_commission_bps === undefined
    ) {
      throw new BadRequestError("request.invalid", {
        message: "Provide enablement_stage, financing_model, or default_commission_bps",
      });
    }
    await staff(c, "gtm.partners.playbook.update", ["partner_profile", orgId], { ...patch });
    const partner = await storage.updatePartnerPlaybook(orgId, patch, clock().toISOString());
    if (!partner) {
      throw new NotFoundError("request.route_not_found", { message: "Partner profile not found" });
    }
    return c.json({ partner });
  });

  // ── 7. PATCH /api/v2/admin/gtm/resources/:id/editorial ────────────────
  app.patch(`${P}/resources/:id/editorial`, async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) {
      throw new BadRequestError("request.invalid", { message: "Invalid resource id" });
    }
    const data = await body(c, PatchResourceEditorialBody);
    const patch: UpdateResourceEditorialPatch = {
      ...(data.asset_kind !== undefined && { asset_kind: data.asset_kind }),
      ...(data.editorial_stage !== undefined && { editorial_stage: data.editorial_stage }),
      ...(data.external_url !== undefined && { external_url: data.external_url }),
      ...(data.partner_kit_eligible !== undefined && {
        partner_kit_eligible: data.partner_kit_eligible,
      }),
    };
    if (
      patch.asset_kind === undefined &&
      patch.editorial_stage === undefined &&
      patch.external_url === undefined &&
      patch.partner_kit_eligible === undefined
    ) {
      throw new BadRequestError("request.invalid", {
        message: "Provide at least one editorial field to update",
      });
    }
    await staff(c, "gtm.resources.editorial.update", ["resource_item", id], { ...patch });
    const asset = await storage.updateResourceEditorial(id, patch, clock().toISOString());
    if (!asset) {
      throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
    }
    return c.json({ asset });
  });

  return app;
}
