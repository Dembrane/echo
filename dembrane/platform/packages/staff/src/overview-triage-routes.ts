import {
  hasStaffPolicy,
  requireStaff,
  type StaffAudit,
  type StaffPolicy,
  type StaffSubject,
  staffPoliciesOf,
} from "@dembrane/access";
import { BadRequestError, isUuid, NotFoundError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  PROPOSAL_DECISIONS,
  type StaffOverviewTriageStorage,
  staffOverviewTriageStorage,
  TRIAGE_ACTIONS,
  TRIAGE_FILTER_KINDS,
  TRIAGE_FILTER_STATES,
  TRIAGE_ITEM_KINDS,
  type TriageItemKind,
} from "./overview-triage-storage";

export type StaffOverviewTriageRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: StaffOverviewTriageStorage }
  | { readonly db?: Db; readonly storage: StaffOverviewTriageStorage }
);

const TriageQuerySchema = z.object({
  kind: z.enum(TRIAGE_FILTER_KINDS).default("all"),
  state: z.enum(TRIAGE_FILTER_STATES).default("open"),
});

const TriageActParamsSchema = z.object({
  item_kind: z.enum(TRIAGE_ITEM_KINDS),
  item_id: z.string().trim().min(1).max(128),
});

const ActTriageBody = z.object({
  action: z.enum(TRIAGE_ACTIONS),
  snoozed_until: z.string().trim().min(1).max(64).nullable().optional(),
  assigned_staff_user_id: z.string().uuid().nullable().optional(),
  linked_ticket_id: z.string().uuid().nullable().optional(),
});

const CreateProposalBody = z.object({
  source: z.string().trim().min(1).max(64).default("sam"),
  kind: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(4000).nullable().optional(),
  org_id: z.string().uuid().nullable().optional(),
  deal_id: z.string().uuid().nullable().optional(),
  person_email: z.string().trim().email().max(255).nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

const DecideProposalBody = z.object({
  decision: z.enum(PROPOSAL_DECISIONS),
});

const READABLE_TRIAGE_POLICIES: readonly StaffPolicy[] = [
  "staff:accounts",
  "staff:support",
  "staff:feedback",
  "staff:training",
];

function resolveStaffGatePolicy(
  who: StaffSubject,
  preferred: StaffPolicy = "staff:accounts",
  allowed: readonly StaffPolicy[] = READABLE_TRIAGE_POLICIES,
): StaffPolicy {
  const policies = staffPoliciesOf(who);
  if (preferred !== "staff:support_open" && policies.has(preferred)) return preferred;
  for (const policy of allowed) {
    if (policy !== "staff:support_open" && policies.has(policy)) return policy;
  }
  return preferred;
}

function triagePolicyForKind(kind: TriageItemKind): StaffPolicy {
  switch (kind) {
    case "ticket":
      return "staff:support";
    case "feedback":
      return "staff:feedback";
    case "training":
      return "staff:training";
    case "proposal":
    case "signal":
    case "task":
      return "staff:accounts";
  }
}

function allowedTriageKindsFor(who: StaffSubject): TriageItemKind[] {
  return TRIAGE_ITEM_KINDS.filter((kind) => hasStaffPolicy(who, triagePolicyForKind(kind)));
}

export function createStaffOverviewTriageRoutes(deps: StaffOverviewTriageRouteDeps) {
  const storage = deps.storage ?? (deps.db ? staffOverviewTriageStorage(deps.db) : null);
  if (!storage) throw new Error("createStaffOverviewTriageRoutes requires db or storage");
  const clock = deps.clock ?? (() => new Date());

  async function staffRead(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
    preferred: StaffPolicy = "staff:accounts",
    allowed: readonly StaffPolicy[] = READABLE_TRIAGE_POLICIES,
  ) {
    const who = requireUser(c);
    const permission = resolveStaffGatePolicy(who, preferred, allowed);
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  async function staffWrite(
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
  const A = "/api/v2/admin";

  // 1. GET /overview
  app.get(`${A}/overview`, async (c) => {
    const who = await staffRead(c, "staff.overview.read", undefined, undefined, "staff:accounts", [
      "staff:accounts",
    ]);
    const { kpis, ...charts } = await storage.getOverview(clock(), allowedTriageKindsFor(who));
    const billing = hasStaffPolicy(who, "staff:billing");
    const support = hasStaffPolicy(who, "staff:support");
    return c.json({
      kpis: {
        active_orgs: kpis.active_orgs,
        open_pipeline_cents: kpis.open_pipeline_cents,
        open_triage_count: kpis.open_triage_count,
        pending_proposals: kpis.pending_proposals,
        ...(billing && { paid_accounts: kpis.paid_accounts }),
        ...(support && { unassigned_tickets: kpis.unassigned_tickets }),
        ...(hasStaffPolicy(who, "staff:training") && {
          active_practitioners: kpis.active_practitioners,
          expiring_practitioners_60d: kpis.expiring_practitioners_60d,
        }),
      },
      deal_stages: charts.deal_stages,
      signups_monthly: charts.signups_monthly,
      ...(support && { tickets_monthly: charts.tickets_monthly }),
      ...(billing && { tier_breakdown: charts.tier_breakdown }),
    });
  });

  // A sidebar badge needs one count. Keep the queue's grants, audit trail and
  // request budget, but never send item titles, payloads or people to the sidebar.
  app.get(`${A}/triage/count`, async (c) => {
    const who = await staffRead(c, "staff.triage.list", undefined, {
      kind: "all",
      state: "open",
      count_only: true,
    });
    const allowedKinds = allowedTriageKindsFor(who);
    const { counts } = await storage.listTriage({
      kind: "all",
      state: "open",
      now: clock(),
      allowedKinds,
    });
    return c.json({ total_open: allowedKinds.reduce((total, kind) => total + counts[kind], 0) });
  });

  // 2. GET /triage
  app.get(`${A}/triage`, async (c) => {
    const query = parse(
      TriageQuerySchema,
      {
        kind: c.req.query("kind"),
        state: c.req.query("state"),
      },
      "query",
    );
    const preferredPolicy =
      query.kind === "all" ? "staff:accounts" : triagePolicyForKind(query.kind);
    const who = await staffRead(
      c,
      "staff.triage.list",
      undefined,
      {
        kind: query.kind,
        state: query.state,
      },
      preferredPolicy,
      READABLE_TRIAGE_POLICIES,
    );
    const allowedKinds = allowedTriageKindsFor(who);
    const allowedKindSet = new Set<TriageItemKind>(allowedKinds);
    const triage = await storage.listTriage({
      kind: query.kind,
      state: query.state,
      now: clock(),
      allowedKinds,
    });
    const proposal = allowedKindSet.has("proposal") ? triage.counts.proposal : 0;
    const ticket = allowedKindSet.has("ticket") ? triage.counts.ticket : 0;
    const signal = allowedKindSet.has("signal") ? triage.counts.signal : 0;
    const feedback = allowedKindSet.has("feedback") ? triage.counts.feedback : 0;
    const training = allowedKindSet.has("training") ? triage.counts.training : 0;
    const task = allowedKindSet.has("task") ? triage.counts.task : 0;
    return c.json({
      items: triage.items
        .filter((item) => allowedKindSet.has(item.item_kind))
        .map((item) => (item.item_kind === "ticket" ? { ...item, summary: null } : item)),
      counts: {
        total_open: proposal + ticket + signal + feedback + training + task,
        proposal,
        ticket,
        signal,
        feedback,
        training,
        task,
        snoozed: triage.counts.snoozed,
      },
    });
  });

  // 3. POST /triage/:item_kind/:item_id/act
  app.post(`${A}/triage/:item_kind/:item_id/act`, async (c) => {
    const params = parse(
      TriageActParamsSchema,
      {
        item_kind: c.req.param("item_kind"),
        item_id: c.req.param("item_id"),
      },
      "path",
    );
    const data = await body(c, ActTriageBody);

    const now = clock();
    let snoozedUntil: string | null | undefined = data.snoozed_until;
    if (typeof snoozedUntil === "string") {
      const parsedMs = Date.parse(snoozedUntil);
      if (!Number.isFinite(parsedMs)) {
        throw new BadRequestError("request.invalid", {
          message: "snoozed_until must be a valid ISO timestamp",
        });
      }
      snoozedUntil = new Date(parsedMs).toISOString();
    } else if (data.action === "snooze") {
      snoozedUntil = new Date(now.getTime() + 24 * 3_600_000).toISOString();
    }

    const who = await staffWrite(
      c,
      triagePolicyForKind(params.item_kind),
      "staff.triage.act",
      ["staff_triage_state", `${params.item_kind}:${params.item_id}`],
      {
        item_kind: params.item_kind,
        item_id: params.item_id,
        action: data.action,
      },
    );

    const updated = await storage.actOnTriageItem({
      item_kind: params.item_kind,
      item_id: params.item_id,
      action: data.action,
      ...(snoozedUntil !== undefined && { snoozed_until: snoozedUntil }),
      ...(data.assigned_staff_user_id !== undefined && {
        assigned_staff_user_id: data.assigned_staff_user_id,
      }),
      ...(data.linked_ticket_id !== undefined && {
        linked_ticket_id: data.linked_ticket_id,
      }),
      updated_by: who.directusUserId,
      nowIso: now.toISOString(),
    });

    return c.json(updated);
  });

  // 4. POST /proposals
  app.post(`${A}/proposals`, async (c) => {
    const data = await body(c, CreateProposalBody);
    const id = newId();
    await staffWrite(c, "staff:accounts", "staff.proposals.create", ["staff_proposal", id], {
      source: data.source,
      kind: data.kind,
      org_id: data.org_id ?? null,
      deal_id: data.deal_id ?? null,
    });

    const proposal = await storage.createProposal({
      id,
      source: data.source,
      kind: data.kind,
      title: data.title,
      summary: data.summary ?? null,
      org_id: data.org_id ?? null,
      deal_id: data.deal_id ?? null,
      person_email: data.person_email ?? null,
      payload: data.payload,
      nowIso: clock().toISOString(),
    });

    return c.json(proposal, 201);
  });

  // 5. POST /proposals/:proposal_id/decide
  app.post(`${A}/proposals/:proposal_id/decide`, async (c) => {
    const proposalId = c.req.param("proposal_id");
    const data = await body(c, DecideProposalBody);
    const who = await staffWrite(
      c,
      "staff:accounts",
      "staff.proposals.decide",
      ["staff_proposal", proposalId],
      {
        decision: data.decision,
      },
    );

    if (!isUuid(proposalId)) {
      throw new NotFoundError("request.route_not_found", { message: "Proposal not found" });
    }

    const updated = await storage.decideProposal({
      proposal_id: proposalId,
      decision: data.decision,
      decided_by: who.directusUserId,
      nowIso: clock().toISOString(),
    });

    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Proposal not found" });
    }

    return c.json(updated);
  });

  return app;
}
