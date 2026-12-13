import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { ConflictError, newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { createStaffOverviewTriageRoutes } from "../src/overview-triage-routes";
import {
  type ActTriageInput,
  assembleTriageResponse,
  type CreateProposalInput,
  type DecideProposalInput,
  lastSixMonthWindow,
  normalizePriority,
  resolveEffectiveTriageState,
  resolveTicketSnoozedUntil,
  type StaffOverviewResponse,
  type StaffOverviewTriageStorage,
  type StaffProposal,
  type StaffTriageItem,
  type StaffTriageQuery,
  type StaffTriageStateRecord,
  sortTriageItems,
  staffOverviewTriageStorage,
  type TriageItemKind,
  type TriageItemState,
} from "../src/overview-triage-storage";

const STAFF_FULL: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const STAFF_SUPPORT_ONLY: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:support"],
};

const STAFF_SUPPORT_OPEN_ONLY: Signed = {
  appUserId: null,
  directusUserId: "d0000000-0000-4000-8000-000000000006",
  isStaff: true,
  staffPolicies: ["staff:support_open"],
};

const STAFF_ACCOUNTS_ONLY: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000007",
  directusUserId: "d0000000-0000-4000-8000-000000000007",
  isStaff: true,
  staffPolicies: ["staff:accounts"],
};

const STAFF_FEEDBACK_ONLY: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000004",
  directusUserId: "d0000000-0000-4000-8000-000000000004",
  isStaff: true,
  staffPolicies: ["staff:feedback"],
};

const STAFF_TRAINING_ONLY: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000005",
  directusUserId: "d0000000-0000-4000-8000-000000000005",
  isStaff: true,
  staffPolicies: ["staff:training"],
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: false,
};

const ORG_1 = "0a000000-0000-4000-8000-000000000001";
const ORG_2 = "0a000000-0000-4000-8000-000000000002";
const DEAL_1 = "de000000-0000-4000-8000-000000000001";
const TICKET_1 = "ba000000-0000-4000-8000-000000000001";
const SIGNAL_1 = "ca000000-0000-4000-8000-000000000001";
const FEEDBACK_1 = "fb000000-0000-4000-8000-000000000001";
const TRAINING_1 = "7b000000-0000-4000-8000-000000000001";
const TASK_1 = "1a000000-0000-4000-8000-000000000001";

interface SeedFeedbackRow {
  id: string;
  rating: "up" | "down";
  triage_status: string;
  reason: string | null;
  comment: string | null;
  org_id: string | null;
  org_name: string | null;
  actor_email: string | null;
  created_at: string;
  reviewed_by: string | null;
  linked_ticket_id: string | null;
}

function createMemoryOverviewTriageStorage() {
  const triageStates = new Map<string, StaffTriageStateRecord>();
  const proposals = new Map<string, StaffProposal>();
  const feedbacks = new Map<string, SeedFeedbackRow>();

  feedbacks.set(FEEDBACK_1, {
    id: FEEDBACK_1,
    rating: "down",
    triage_status: "untriaged",
    reason: "hallucination",
    comment: "Quoted a participant who was not in the transcript.",
    org_id: ORG_1,
    org_name: "Gemeente Utrecht",
    actor_email: "facilitator@utrecht.nl",
    created_at: "2026-12-07T09:00:00.000Z",
    reviewed_by: null,
    linked_ticket_id: null,
  });

  const baseCandidates = (now: Date, includeCompleted: boolean): StaffTriageItem[] => {
    const nowMs = now.getTime();
    const out: StaffTriageItem[] = [];

    for (const p of proposals.values()) {
      const ts = triageStates.get(`proposal:${p.id}`);
      const state = resolveEffectiveTriageState(ts?.state, ts?.snoozed_until ?? null, nowMs);
      if (!includeCompleted && p.status !== "pending") continue;
      if (!includeCompleted && (state === "done" || state === "dismissed")) continue;
      if (includeCompleted && p.status !== "pending" && state !== "done" && state !== "dismissed") {
        continue;
      }
      out.push({
        item_kind: "proposal",
        item_id: p.id,
        title: p.title,
        subtitle: p.person_email ?? p.kind,
        summary: p.summary,
        priority: normalizePriority(p.payload.priority, "high"),
        created_at: p.created_at,
        org_id: p.org_id,
        org_name: p.org_id === ORG_1 ? "Gemeente Utrecht" : null,
        actor_email: p.person_email,
        href: p.deal_id
          ? `/admin/deals/${p.deal_id}`
          : p.org_id
            ? `/admin/accounts/${p.org_id}`
            : "/admin/triage",
        state,
        snoozed_until: ts?.snoozed_until ?? null,
        meta: {
          source: p.source,
          kind: p.kind,
          deal_id: p.deal_id,
          status: p.status,
          payload: p.payload,
          assigned_staff_user_id: ts?.assigned_staff_user_id ?? null,
          linked_ticket_id: ts?.linked_ticket_id ?? null,
        },
      });
    }

    const staticSources: Array<Omit<StaffTriageItem, "state" | "snoozed_until">> = [
      {
        item_kind: "ticket",
        item_id: TICKET_1,
        title: "#42 SSO login loop on Safari",
        subtitle: "Gemeente Utrecht",
        summary: "Users are redirected back to login.",
        priority: "urgent",
        created_at: "2026-12-08T08:30:00.000Z",
        org_id: ORG_1,
        org_name: "Gemeente Utrecht",
        actor_email: "it@utrecht.nl",
        href: `/admin/support/${TICKET_1}`,
        meta: { number: 42, status: "waiting_on_dembrane" },
      },
      {
        item_kind: "signal",
        item_id: SIGNAL_1,
        title: "Pricing calculator (buyer@rotterdam.nl)",
        subtitle: "buyer@rotterdam.nl",
        summary: "Status: submitted, Volume: 100h",
        priority: "high",
        created_at: "2026-12-06T14:00:00.000Z",
        org_id: ORG_2,
        org_name: "Gemeente Rotterdam",
        actor_email: "buyer@rotterdam.nl",
        href: `/admin/accounts/${ORG_2}`,
        meta: { status: "submitted", booking_status: "none" },
      },
      {
        item_kind: "training",
        item_id: TRAINING_1,
        title: "Training request: Gemeente Utrecht",
        subtitle: "Gemeente Utrecht",
        summary: "12 facilitators in January",
        priority: "normal",
        created_at: "2026-12-05T11:00:00.000Z",
        org_id: ORG_1,
        org_name: "Gemeente Utrecht",
        actor_email: "academy@utrecht.nl",
        href: "/admin/training",
        meta: { status: "requested", type: "in_person" },
      },
      {
        item_kind: "task",
        item_id: TASK_1,
        title: "Billing details",
        subtitle: "Gemeente Utrecht",
        summary: "KvK 12345678 submitted for review",
        priority: "high",
        created_at: "2026-12-07T16:00:00.000Z",
        org_id: ORG_1,
        org_name: "Gemeente Utrecht",
        actor_email: "finance@utrecht.nl",
        href: `/admin/accounts/${ORG_1}`,
        meta: { code: "billing_details", kind: "billing_details", status: "submitted" },
      },
    ];

    for (const src of staticSources) {
      const ts = triageStates.get(`${src.item_kind}:${src.item_id}`);
      const state = resolveEffectiveTriageState(ts?.state, ts?.snoozed_until ?? null, nowMs);
      if (!includeCompleted && (state === "done" || state === "dismissed")) continue;
      out.push({
        ...src,
        state,
        snoozed_until: ts?.snoozed_until ?? null,
        meta: {
          ...src.meta,
          assigned_staff_user_id: ts?.assigned_staff_user_id ?? null,
          linked_ticket_id: ts?.linked_ticket_id ?? null,
        },
      });
    }

    for (const f of feedbacks.values()) {
      if (f.rating !== "down") continue;
      const ts = triageStates.get(`feedback:${f.id}`);
      const state = resolveEffectiveTriageState(ts?.state, ts?.snoozed_until ?? null, nowMs);
      if (!includeCompleted) {
        if (f.triage_status !== "untriaged") continue;
        if (state === "done" || state === "dismissed") continue;
      } else if (f.triage_status !== "untriaged" && state !== "done" && state !== "dismissed") {
        continue;
      }
      out.push({
        item_kind: "feedback",
        item_id: f.id,
        title: f.reason ? `Negative AI feedback: ${f.reason}` : "Negative AI response feedback",
        subtitle: f.org_name ?? f.actor_email,
        summary: f.comment,
        priority: "normal",
        created_at: f.created_at,
        org_id: f.org_id,
        org_name: f.org_name,
        actor_email: f.actor_email,
        href: "/admin/response-feedback",
        state,
        snoozed_until: ts?.snoozed_until ?? null,
        meta: {
          reason: f.reason,
          triage_status: f.triage_status,
          assigned_staff_user_id: ts?.assigned_staff_user_id ?? null,
          linked_ticket_id: ts?.linked_ticket_id ?? f.linked_ticket_id ?? null,
        },
      });
    }

    return out;
  };

  const storage: StaffOverviewTriageStorage & {
    triageStates: Map<string, StaffTriageStateRecord>;
    proposals: Map<string, StaffProposal>;
    feedbacks: Map<string, SeedFeedbackRow>;
  } = {
    triageStates,
    proposals,
    feedbacks,

    async getOverview(
      now: Date,
      allowedKinds?: readonly TriageItemKind[],
    ): Promise<StaffOverviewResponse> {
      const { months } = lastSixMonthWindow(now);
      const triage = assembleTriageResponse(
        baseCandidates(now, false).filter(
          (item) => !allowedKinds || allowedKinds.includes(item.item_kind),
        ),
        {
          kind: "all",
          state: "open",
        },
      );
      const pendingProposals = [...proposals.values()].filter((p) => p.status === "pending").length;

      return {
        kpis: {
          active_orgs: 18,
          paid_accounts: 7,
          open_pipeline_cents: 4_250_000,
          open_triage_count: triage.counts.total_open,
          unassigned_tickets: 3,
          active_practitioners: 24,
          expiring_practitioners_60d: 4,
          pending_proposals: pendingProposals,
        },
        tickets_monthly: months.map((month, idx) => ({
          month,
          opened: idx + 2,
          resolved: idx + 1,
        })),
        signups_monthly: months.map((month, idx) => ({
          month,
          orgs_created: idx % 3,
          deals_created: idx % 2,
        })),
        deal_stages: [
          { stage: "prospect", count: 3, value_cents: 1_500_000 },
          { stage: "proposal", count: 2, value_cents: 2_750_000 },
          { stage: "won", count: 4, value_cents: 6_000_000 },
        ],
        tier_breakdown: [
          { tier: "free", count: 11 },
          { tier: "innovator", count: 5 },
          { tier: "changemaker", count: 2 },
        ],
      };
    },

    async listTriage(query: StaffTriageQuery) {
      const allowed = query.allowedKinds ? new Set(query.allowedKinds) : null;
      const candidates = baseCandidates(query.now, query.state === "done").filter(
        (item) => !allowed || allowed.has(item.item_kind),
      );
      return assembleTriageResponse(candidates, {
        kind: query.kind,
        state: query.state,
      });
    },

    async actOnTriageItem(input: ActTriageInput) {
      const key = `${input.item_kind}:${input.item_id}`;
      const prev = triageStates.get(key);

      let nextState: TriageItemState;
      if (input.action === "assign") {
        nextState = prev?.state ?? "open";
      } else if (input.action === "done") {
        nextState = "done";
      } else if (input.action === "dismiss") {
        nextState = "dismissed";
      } else if (input.action === "snooze") {
        nextState = "snoozed";
      } else {
        nextState = "open";
      }

      const nextSnoozedUntil =
        input.action === "snooze"
          ? (input.snoozed_until ?? null)
          : input.action === "done" || input.action === "dismiss" || input.action === "reopen"
            ? null
            : input.snoozed_until !== undefined
              ? input.snoozed_until
              : (prev?.snoozed_until ?? null);

      const record: StaffTriageStateRecord = {
        item_kind: input.item_kind,
        item_id: input.item_id,
        state: nextState,
        snoozed_until: nextSnoozedUntil,
        assigned_staff_user_id:
          input.assigned_staff_user_id !== undefined
            ? input.assigned_staff_user_id
            : (prev?.assigned_staff_user_id ?? null),
        linked_ticket_id:
          input.linked_ticket_id !== undefined
            ? input.linked_ticket_id
            : (prev?.linked_ticket_id ?? null),
        updated_by: input.updated_by,
        updated_at: input.nowIso,
      };
      triageStates.set(key, record);

      if (input.item_kind === "feedback") {
        const fb = feedbacks.get(input.item_id);
        if (fb) {
          if (input.action === "done" || input.action === "dismiss") {
            fb.triage_status = input.action === "done" ? "reviewed" : "dismissed";
            fb.reviewed_by = input.updated_by;
          } else if (input.action === "reopen") {
            fb.triage_status = "untriaged";
          }
          if (input.linked_ticket_id !== undefined) {
            fb.linked_ticket_id = input.linked_ticket_id;
          }
        }
      }

      if (
        input.item_kind === "proposal" &&
        (input.action === "done" || input.action === "dismiss")
      ) {
        const existing = proposals.get(input.item_id);
        if (existing && existing.status === "pending") {
          proposals.set(existing.id, {
            ...existing,
            status: input.action === "done" ? "approved" : "dismissed",
            decided_by: input.updated_by,
            decided_at: input.nowIso,
          });
        }
      }

      return record;
    },

    async createProposal(input: CreateProposalInput) {
      const created: StaffProposal = {
        id: input.id,
        source: input.source,
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        org_id: input.org_id,
        deal_id: input.deal_id,
        person_email: input.person_email,
        payload: input.payload,
        status: "pending",
        decided_by: null,
        decided_at: null,
        created_at: input.nowIso,
      };
      proposals.set(created.id, created);
      return created;
    },

    async decideProposal(input: DecideProposalInput) {
      const existing = proposals.get(input.proposal_id);
      if (!existing) return null;
      if (existing.status !== "pending") {
        throw new ConflictError("request.invalid", {
          message: `Proposal is already ${existing.status}`,
        });
      }

      const updated: StaffProposal = {
        ...existing,
        status: input.decision,
        decided_by: input.decided_by,
        decided_at: input.nowIso,
      };
      proposals.set(updated.id, updated);

      const state: TriageItemState = input.decision === "approved" ? "done" : "dismissed";
      const key = `proposal:${input.proposal_id}`;
      const prev = triageStates.get(key);
      triageStates.set(key, {
        item_kind: "proposal",
        item_id: input.proposal_id,
        state,
        snoozed_until: null,
        assigned_staff_user_id: prev?.assigned_staff_user_id ?? null,
        linked_ticket_id: prev?.linked_ticket_id ?? null,
        updated_by: input.decided_by,
        updated_at: input.nowIso,
      });

      return updated;
    },
  };

  return storage;
}

function makeHarness(initialIso = "2026-12-08T10:00:00.000Z") {
  let currentNow = new Date(initialIso);
  const storage = createMemoryOverviewTriageStorage();
  const staffAudit = new MemoryStaffAudit();

  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const who = c.req.header("x-as");
    c.set("requestId", "req-overview-triage-1");
    c.set(
      "principal",
      who === "staff"
        ? STAFF_FULL
        : who === "accountsOnly"
          ? STAFF_ACCOUNTS_ONLY
          : who === "supportOnly"
            ? STAFF_SUPPORT_ONLY
            : who === "supportOpenOnly"
              ? STAFF_SUPPORT_OPEN_ONLY
              : who === "feedbackOnly"
                ? STAFF_FEEDBACK_ONLY
                : who === "trainingOnly"
                  ? STAFF_TRAINING_ONLY
                  : who === "customer"
                    ? CUSTOMER
                    : null,
    );
    await next();
  });
  app.route(
    "/",
    createStaffOverviewTriageRoutes({
      staffAudit,
      storage,
      clock: () => currentNow,
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );

  const call = (as: string, method: string, path: string, payload?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(as && { "x-as": as }),
        ...(payload !== undefined && { "content-type": "application/json" }),
      },
      ...(payload !== undefined && { body: JSON.stringify(payload) }),
    });

  return {
    app,
    storage,
    staffAudit,
    call,
    setNow: (iso: string) => {
      currentNow = new Date(iso);
    },
  };
}

describe("pure helpers", () => {
  test("lastSixMonthWindow computes 6 contiguous UTC months including year rollover", () => {
    const dec = lastSixMonthWindow(new Date("2026-12-08T10:00:00.000Z"));
    expect(dec.months).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(dec.startIso).toBe("2026-07-01T00:00:00.000Z");
    expect(dec.endIso).toBe("2027-01-01T00:00:00.000Z");

    const feb = lastSixMonthWindow(new Date("2026-02-15T23:59:59.000Z"));
    expect(feb.months).toEqual(["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(feb.startIso).toBe("2025-09-01T00:00:00.000Z");
    expect(feb.endIso).toBe("2026-03-01T00:00:00.000Z");
  });

  test("resolveEffectiveTriageState wakes expired snoozes back to open", () => {
    const nowMs = Date.parse("2026-12-08T10:00:00.000Z");
    expect(resolveEffectiveTriageState(null, null, nowMs)).toBe("open");
    expect(resolveEffectiveTriageState("done", "2026-12-10T00:00:00.000Z", nowMs)).toBe("done");
    expect(resolveEffectiveTriageState("dismissed", null, nowMs)).toBe("dismissed");
    expect(resolveEffectiveTriageState("snoozed", "2026-12-09T00:00:00.000Z", nowMs)).toBe(
      "snoozed",
    );
    expect(resolveEffectiveTriageState("snoozed", "2026-12-08T09:59:59.000Z", nowMs)).toBe("open");
  });

  test("sortTriageItems orders by priority rank then newest created_at", () => {
    const base: Omit<StaffTriageItem, "item_id" | "priority" | "created_at"> = {
      item_kind: "ticket",
      title: "Item",
      subtitle: null,
      summary: null,
      org_id: null,
      org_name: null,
      actor_email: null,
      href: "/admin/support",
      state: "open",
      snoozed_until: null,
      meta: {},
    };

    const sorted = sortTriageItems([
      { ...base, item_id: "low-new", priority: "low", created_at: "2026-12-08T10:00:00.000Z" },
      { ...base, item_id: "high-old", priority: "high", created_at: "2026-12-06T10:00:00.000Z" },
      { ...base, item_id: "urgent-1", priority: "urgent", created_at: "2026-12-01T10:00:00.000Z" },
      { ...base, item_id: "high-new", priority: "high", created_at: "2026-12-07T10:00:00.000Z" },
    ]);

    expect(sorted.map((i) => i.item_id)).toEqual(["urgent-1", "high-new", "high-old", "low-new"]);
  });
});

describe("auth and staff policy gate", () => {
  test("rejects unauthenticated (401), customer (403), and write-only staff:support_open (403); requires staff:accounts on GET /overview", async () => {
    const { call, staffAudit } = makeHarness();

    expect((await call("", "GET", "/api/v2/admin/overview")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/overview")).status).toBe(403);
    expect((await call("customer", "GET", "/api/v2/admin/triage")).status).toBe(403);
    expect(
      (
        await call("customer", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("customer", "POST", "/api/v2/admin/proposals", {
          kind: "follow_up",
          title: "Forbidden",
        })
      ).status,
    ).toBe(403);

    // Write-only staff:support_open (sam's ticket opener) MUST read nothing -> 403 on both
    expect((await call("supportOpenOnly", "GET", "/api/v2/admin/overview")).status).toBe(403);
    expect((await call("supportOpenOnly", "GET", "/api/v2/admin/triage")).status).toBe(403);

    // GET /overview requires staff:accounts specifically
    expect((await call("supportOnly", "GET", "/api/v2/admin/overview")).status).toBe(403);
    expect((await call("feedbackOnly", "GET", "/api/v2/admin/overview")).status).toBe(403);
    expect((await call("trainingOnly", "GET", "/api/v2/admin/overview")).status).toBe(403);

    const fullOk = await call("staff", "GET", "/api/v2/admin/overview");
    expect(fullOk.status).toBe(200);

    const accountsOk = await call("accountsOnly", "GET", "/api/v2/admin/overview");
    expect(accountsOk.status).toBe(200);
    const limited = (await accountsOk.json()) as { kpis: Partial<StaffOverviewResponse["kpis"]> };
    expect(limited.kpis).toEqual({
      active_orgs: 18,
      open_pipeline_cents: 4_250_000,
      open_triage_count: 2,
      pending_proposals: 0,
    });
    expect(limited).not.toHaveProperty("tickets_monthly");
    expect(limited).not.toHaveProperty("tier_breakdown");

    expect(staffAudit.entries).toHaveLength(2);
    expect(staffAudit.entries[0]).toMatchObject({
      staffUserId: STAFF_FULL.directusUserId,
      permission: "staff:accounts",
      action: "staff.overview.read",
    });
    expect(staffAudit.entries[1]).toMatchObject({
      staffUserId: STAFF_ACCOUNTS_ONLY.directusUserId,
      permission: "staff:accounts",
      action: "staff.overview.read",
    });
  });

  test("the sidebar receives only the open count for the signed-in viewer's queues", async () => {
    const { call, staffAudit, setNow } = makeHarness();
    const count = (role: string) => call(role, "GET", "/api/v2/admin/triage/count");
    expect((await count("")).status).toBe(401);
    expect((await count("customer")).status).toBe(403);
    expect((await count("supportOpenOnly")).status).toBe(403);
    for (const role of ["supportOnly", "feedbackOnly", "trainingOnly", "accountsOnly", "staff"]) {
      const response = await count(role);
      expect(response.status).toBe(200);
      expect(staffAudit.entries.at(-1)?.action).toBe("staff.triage.list");
      const queue = (await (await call(role, "GET", "/api/v2/admin/triage")).json()) as {
        items: StaffTriageItem[];
      };
      expect(await response.json()).toEqual({ total_open: queue.items.length });
    }
    const snooze = await call(
      "supportOnly",
      "POST",
      `/api/v2/admin/triage/ticket/${TICKET_1}/act`,
      {
        action: "snooze",
        snoozed_until: "2026-12-08T11:00:00.000Z",
      },
    );
    expect(snooze.status).toBe(200);
    expect(await (await count("supportOnly")).json()).toEqual({ total_open: 0 });
    setNow("2026-12-08T12:00:00.000Z");
    expect(await (await count("supportOnly")).json()).toEqual({ total_open: 1 });
  });

  test("filters GET /triage items and counts by caller policy and enforces domain write policies", async () => {
    const { call } = makeHarness();

    // Single-scope staff:feedback can read GET /triage, seeing ONLY feedback items & counts
    const fbTriageRes = await call("feedbackOnly", "GET", "/api/v2/admin/triage");
    expect(fbTriageRes.status).toBe(200);
    const fbTriage = (await fbTriageRes.json()) as {
      items: StaffTriageItem[];
      counts: Record<string, number>;
    };
    expect(fbTriage.items.map((i) => i.item_kind)).toEqual(["feedback"]);
    expect(fbTriage.counts).toEqual({
      total_open: 1,
      proposal: 0,
      ticket: 0,
      signal: 0,
      feedback: 1,
      training: 0,
      task: 0,
      snoozed: 0,
    });

    // Single-scope staff:support sees ONLY ticket items & counts (even when requesting kind=signal)
    const supTriageRes = await call("supportOnly", "GET", "/api/v2/admin/triage");
    expect(supTriageRes.status).toBe(200);
    const supTriage = (await supTriageRes.json()) as {
      items: StaffTriageItem[];
      counts: Record<string, number>;
    };
    expect(supTriage.items.map((i) => i.item_kind)).toEqual(["ticket"]);
    expect(supTriage.counts.total_open).toBe(1);
    expect(supTriage.counts.ticket).toBe(1);
    expect(supTriage.counts.feedback).toBe(0);

    const supSignalRes = await call("supportOnly", "GET", "/api/v2/admin/triage?kind=signal");
    expect(supSignalRes.status).toBe(200);
    const supSignal = (await supSignalRes.json()) as { items: StaffTriageItem[] };
    expect(supSignal.items).toHaveLength(0);

    // Single-scope staff:feedback is denied (403) on POST /proposals and POST /proposals/:id/decide
    expect(
      (
        await call("feedbackOnly", "POST", "/api/v2/admin/proposals", {
          kind: "follow_up",
          title: "Not allowed without staff:accounts",
        })
      ).status,
    ).toBe(403);

    const createdRes = await call("staff", "POST", "/api/v2/admin/proposals", {
      kind: "follow_up",
      title: "Created by staff:accounts",
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as StaffProposal;

    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/proposals/${created.id}/decide`, {
          decision: "approved",
        })
      ).status,
    ).toBe(403);

    // Triage act requires matching domain policy per item_kind
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/feedback/${FEEDBACK_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/training/${TRAINING_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/signal/${SIGNAL_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/task/${TASK_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("feedbackOnly", "POST", `/api/v2/admin/triage/proposal/${created.id}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await call("supportOnly", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("trainingOnly", "POST", `/api/v2/admin/triage/training/${TRAINING_1}/act`, {
          action: "done",
        })
      ).status,
    ).toBe(200);
  });
});

describe("GET /api/v2/admin/overview", () => {
  test("returns KPI aggregates, 6-month series, deal stages, and tier breakdown", async () => {
    const { call } = makeHarness();

    const res = await call("staff", "GET", "/api/v2/admin/overview");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StaffOverviewResponse;

    expect(body.kpis).toEqual({
      active_orgs: 18,
      paid_accounts: 7,
      open_pipeline_cents: 4_250_000,
      open_triage_count: 5,
      unassigned_tickets: 3,
      active_practitioners: 24,
      expiring_practitioners_60d: 4,
      pending_proposals: 0,
    });
    expect(body.tickets_monthly).toHaveLength(6);
    expect(body.tickets_monthly[0]?.month).toBe("2026-07");
    expect(body.tickets_monthly[5]?.month).toBe("2026-12");
    expect(body.signups_monthly).toHaveLength(6);
    expect(body.deal_stages).toHaveLength(3);
    expect(body.tier_breakdown).toEqual([
      { tier: "free", count: 11 },
      { tier: "innovator", count: 5 },
      { tier: "changemaker", count: 2 },
    ]);
  });
});

describe("triage list, actions, feedback sync, and proposals lifecycle", () => {
  test("aggregates all sources, filters by kind/state, snoozes with expiry, syncs feedback, and decides proposals", async () => {
    const { call, storage, setNow } = makeHarness("2026-12-08T10:00:00.000Z");

    // 1. Create a pending proposal via POST /proposals
    const createdRes = await call("staff", "POST", "/api/v2/admin/proposals", {
      kind: "create_deal",
      title: "Open deal for Gemeente Utrecht",
      summary: "Inbound enquiry from municipal innovation lead",
      org_id: ORG_1,
      deal_id: DEAL_1,
      person_email: "lead@utrecht.nl",
      payload: { priority: "urgent", suggested_value_cents: 1_800_000 },
    });
    expect(createdRes.status).toBe(201);
    const proposal = (await createdRes.json()) as StaffProposal;
    expect(proposal.status).toBe("pending");
    expect(proposal.source).toBe("sam");

    // 2. GET /triage returns all 6 open items sorted by priority & recency, with accurate counts
    const listOpenRes = await call("staff", "GET", "/api/v2/admin/triage");
    expect(listOpenRes.status).toBe(200);
    const openTriage = (await listOpenRes.json()) as {
      items: StaffTriageItem[];
      counts: Record<string, number>;
    };
    expect(openTriage.items.find((i) => i.item_kind === "ticket")?.summary).toBeNull();
    expect(openTriage.items.find((i) => i.item_kind === "proposal")?.summary).toEqual(
      proposal.summary,
    );
    expect(openTriage.counts).toEqual({
      total_open: 6,
      proposal: 1,
      ticket: 1,
      signal: 1,
      feedback: 1,
      training: 1,
      task: 1,
      snoozed: 0,
    });
    expect(openTriage.items.map((i) => i.item_kind)).toEqual([
      "proposal", // urgent, 10:00
      "ticket", // urgent, 08:30
      "task", // high, Dec 7
      "signal", // high, Dec 6
      "feedback", // normal, Dec 7
      "training", // normal, Dec 5
    ]);

    // Filter by kind=signal preserves global counts while filtering items
    const onlySignal = (await (
      await call("staff", "GET", "/api/v2/admin/triage?kind=signal&state=open")
    ).json()) as { items: StaffTriageItem[]; counts: Record<string, number> };
    expect(onlySignal.items).toHaveLength(1);
    expect(onlySignal.items[0]?.item_id).toBe(SIGNAL_1);
    expect(onlySignal.counts.total_open).toBe(6);

    // Invalid query rejected with 422
    expect((await call("staff", "GET", "/api/v2/admin/triage?kind=bogus")).status).toBe(422);

    // 3. Snooze ticket -> moves from open to snoozed, then wakes up after snoozed_until passes
    const badSnooze = await call("staff", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
      action: "snooze",
      snoozed_until: "not-a-timestamp",
    });
    expect(badSnooze.status).toBe(400);

    const snoozeRes = await call("staff", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
      action: "snooze",
      snoozed_until: "2026-12-09T10:00:00.000Z",
    });
    expect(snoozeRes.status).toBe(200);
    expect(await snoozeRes.json()).toMatchObject({
      item_kind: "ticket",
      item_id: TICKET_1,
      state: "snoozed",
      snoozed_until: "2026-12-09T10:00:00.000Z",
    });

    // Assign while snoozed preserves snoozed state
    const assignRes = await call("staff", "POST", `/api/v2/admin/triage/ticket/${TICKET_1}/act`, {
      action: "assign",
      assigned_staff_user_id: STAFF_FULL.directusUserId,
    });
    expect(assignRes.status).toBe(200);
    expect(await assignRes.json()).toMatchObject({
      state: "snoozed",
      snoozed_until: "2026-12-09T10:00:00.000Z",
      assigned_staff_user_id: STAFF_FULL.directusUserId,
    });

    const snoozedList = (await (
      await call("staff", "GET", "/api/v2/admin/triage?state=snoozed")
    ).json()) as { items: StaffTriageItem[]; counts: Record<string, number> };
    expect(snoozedList.items.map((i) => i.item_id)).toEqual([TICKET_1]);
    expect(snoozedList.counts.snoozed).toBe(1);
    expect(snoozedList.counts.total_open).toBe(5);

    // Advance clock past snoozed_until -> ticket returns to open automatically
    setNow("2026-12-09T12:00:00.000Z");
    const afterWake = (await (await call("staff", "GET", "/api/v2/admin/triage")).json()) as {
      items: StaffTriageItem[];
      counts: Record<string, number>;
    };
    expect(afterWake.counts.snoozed).toBe(0);
    expect(afterWake.counts.total_open).toBe(6);

    // 4. Act on feedback (dismiss -> updates model_response_feedback.triage_status, reopen -> resets)
    const dismissFb = await call(
      "staff",
      "POST",
      `/api/v2/admin/triage/feedback/${FEEDBACK_1}/act`,
      {
        action: "dismiss",
        linked_ticket_id: TICKET_1,
      },
    );
    expect(dismissFb.status).toBe(200);
    expect(storage.feedbacks.get(FEEDBACK_1)?.triage_status).toBe("dismissed");
    expect(storage.feedbacks.get(FEEDBACK_1)?.linked_ticket_id).toBe(TICKET_1);

    const doneFbList = (await (
      await call("staff", "GET", "/api/v2/admin/triage?kind=feedback&state=done")
    ).json()) as { items: StaffTriageItem[] };
    expect(doneFbList.items).toHaveLength(1);
    expect(doneFbList.items[0]?.state).toBe("dismissed");

    const reopenFb = await call(
      "staff",
      "POST",
      `/api/v2/admin/triage/feedback/${FEEDBACK_1}/act`,
      { action: "reopen" },
    );
    expect(reopenFb.status).toBe(200);
    expect(storage.feedbacks.get(FEEDBACK_1)?.triage_status).toBe("untriaged");

    // Mark feedback done -> sets model_response_feedback.triage_status = 'reviewed'
    await call("staff", "POST", `/api/v2/admin/triage/feedback/${FEEDBACK_1}/act`, {
      action: "done",
    });
    expect(storage.feedbacks.get(FEEDBACK_1)?.triage_status).toBe("reviewed");

    // 5. Decide proposal -> updates proposal status + marks triage state done/dismissed
    expect(
      (
        await call("staff", "POST", "/api/v2/admin/proposals/not-a-uuid/decide", {
          decision: "approved",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/proposals/${newId()}/decide`, {
          decision: "approved",
        })
      ).status,
    ).toBe(404);

    const decideRes = await call("staff", "POST", `/api/v2/admin/proposals/${proposal.id}/decide`, {
      decision: "approved",
    });
    expect(decideRes.status).toBe(200);
    const decided = (await decideRes.json()) as StaffProposal;
    expect(decided.status).toBe("approved");
    expect(decided.decided_by).toBe(STAFF_FULL.directusUserId);
    expect(decided.decided_at).toBe("2026-12-09T12:00:00.000Z");
    expect(storage.triageStates.get(`proposal:${proposal.id}`)?.state).toBe("done");

    // Deciding an already-approved proposal a second time returns 409 Conflict
    expect(
      (
        await call("staff", "POST", `/api/v2/admin/proposals/${proposal.id}/decide`, {
          decision: "dismissed",
        })
      ).status,
    ).toBe(409);

    // Overview reflects updated pending_proposals and open_triage_count
    const overviewAfter = (await (
      await call("staff", "GET", "/api/v2/admin/overview")
    ).json()) as StaffOverviewResponse;
    expect(overviewAfter.kpis.pending_proposals).toBe(0);
    expect(overviewAfter.kpis.open_triage_count).toBe(4);
  });
});

describe("staffOverviewTriageStorage SQL adapter unit coverage", () => {
  function sqlTextOf(query: unknown): string {
    const chunks = (query as { queryChunks?: unknown[] })?.queryChunks ?? [];
    return chunks
      .map((ch) => {
        if (typeof ch === "string") return ch;
        if (ch && typeof ch === "object" && "value" in ch) {
          const val = (ch as { value: unknown }).value;
          return Array.isArray(val) ? val.join("") : String(val ?? "");
        }
        return ch && typeof ch === "object" && "queryChunks" in ch ? sqlTextOf(ch) : "";
      })
      .join(" ");
  }

  test("maps multi-source SQL rows, orders deal funnel stages, handles 42P01, and syncs feedback/proposals in transactions", async () => {
    const executedSql: string[] = [];

    const execute = async (query: unknown): Promise<Record<string, unknown>[]> => {
      const text = sqlTextOf(query);
      executedSql.push(text);

      if (text.includes("FROM org") && text.includes("COUNT(*)")) {
        if (text.includes("to_char")) return [{ month: "2026-12", n: 4 }];
        return [{ n: 12 }];
      }
      if (text.includes("FROM billing_account")) {
        if (text.includes("GROUP BY tier")) {
          return [
            { tier: "free", count: 8 },
            { tier: "pioneer", count: 4 },
          ];
        }
        return [{ n: 4 }];
      }
      if (text.includes("FROM account_deal")) {
        if (text.includes("to_char")) return [{ month: "2026-11", n: 2 }];
        return [
          { stage: "won", count: 1, value_cents: "900000" },
          { stage: "prospect", count: 2, value_cents: "300000" },
          { stage: "lost", count: 1, value_cents: "500000" },
          { stage: "parked", count: 2, value_cents: "120000" },
          { stage: "proposal", count: 1, value_cents: "450000" },
        ];
      }
      if (text.includes("FROM support_ticket") && text.includes("COUNT(*)")) {
        if (text.includes("resolved_at")) return [{ month: "2026-12", n: 5 }];
        if (text.includes("to_char")) return [{ month: "2026-12", n: 7 }];
        return [{ n: 2 }];
      }
      if (text.includes("FROM training_license")) {
        const missingTableErr = Object.assign(new Error("relation does not exist"), {
          code: "42P01",
        });
        throw missingTableErr;
      }
      if (text.includes("FROM staff_proposal") && text.includes("COUNT(*)")) {
        return [{ n: 1 }];
      }
      if (text.includes("FROM staff_proposal sp")) {
        return [
          {
            id: "11111111-1111-4111-8111-111111111111",
            source: "sam",
            kind: "follow_up",
            title: "Follow up on tender",
            summary: "Procurement deadline next week",
            org_id: ORG_1,
            org_name: "Gemeente Utrecht",
            deal_id: DEAL_1,
            person_email: "tender@utrecht.nl",
            payload: JSON.stringify({ priority: "high" }),
            status: "pending",
            created_at: "2026-12-08T09:00:00.000Z",
            ts_state: null,
            ts_snoozed_until: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("FROM support_ticket st")) {
        return [
          {
            id: TICKET_1,
            number: 99,
            subject: "Overdue SLA ticket",
            status: "open",
            category: "problem",
            scope: "account",
            priority: "normal",
            sla_due_at: "2026-12-08T08:00:00.000Z",
            ticket_snoozed_until: null,
            ticket_updated_at: "2026-12-08T07:00:00.000Z",
            org_id: ORG_1,
            org_name: "Gemeente Utrecht",
            actor_email: "ops@utrecht.nl",
            snippet: "Urgent outage report",
            created_at: "2026-12-08T07:00:00.000Z",
            ts_state: null,
            ts_snoozed_until: null,
            ts_updated_at: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("FROM pricing_configuration pc")) {
        return [
          {
            id: SIGNAL_1,
            reference: "PC-2026-001",
            status: "submitted",
            email: "lead@amsterdam.nl",
            org_id: "not-a-uuid",
            resolved_org_id: null,
            org_name: null,
            volume_bucket: "250h",
            concurrency_bucket: "10",
            booking_status: "none",
            created_at: "2026-12-07T10:00:00.000Z",
            submitted_at: "2026-12-07T10:05:00.000Z",
            ts_state: null,
            ts_snoozed_until: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("FROM model_response_feedback mrf")) {
        return [
          {
            id: FEEDBACK_1,
            reason: "wrong_language",
            comment: "Answered in English instead of Dutch",
            chat_mode: "ask",
            target_type: "chat_message",
            target_id: "msg-42",
            response_snapshot: null,
            triage_status: "untriaged",
            linked_ticket_id: null,
            date_created: "2026-12-06T12:00:00.000Z",
            org_id: ORG_1,
            org_name: "Gemeente Utrecht",
            actor_email: "user@utrecht.nl",
            ts_state: null,
            ts_snoozed_until: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("FROM training tr")) {
        return [
          {
            id: TRAINING_1,
            type: "online",
            status: "requested",
            notes: "5 participants",
            scheduled_at: null,
            included_participants: 5,
            extra_participants: 0,
            org_id: null,
            org_name: null,
            actor_email: "trainer@org.nl",
            created_at: "2026-12-05T12:00:00.000Z",
            ts_state: null,
            ts_snoozed_until: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("FROM account_task at")) {
        return [
          {
            id: TASK_1,
            org_id: ORG_1,
            org_name: "Gemeente Utrecht",
            code: "sign_dpa",
            title: null,
            body: null,
            kind: "sign",
            status: "open",
            due_on: "2026-12-01",
            response_text: null,
            opened_at: "2026-12-02T10:00:00.000Z",
            submitted_at: null,
            created_at: "2026-12-01T10:00:00.000Z",
            actor_email: null,
            ts_state: null,
            ts_snoozed_until: null,
            ts_assigned: null,
            ts_linked_ticket: null,
          },
        ];
      }
      if (text.includes("INSERT INTO staff_triage_state") && text.includes("RETURNING *")) {
        return [
          {
            item_kind: "feedback",
            item_id: FEEDBACK_1,
            state: "done",
            snoozed_until: null,
            assigned_staff_user_id: null,
            linked_ticket_id: TICKET_1,
            updated_by: STAFF_FULL.directusUserId,
            updated_at: "2026-12-08T10:00:00.000Z",
          },
        ];
      }
      if (text.includes("INSERT INTO staff_proposal")) {
        return [
          {
            id: "22222222-2222-4222-8222-222222222222",
            source: "sam",
            kind: "upsell",
            title: "Upgrade tier",
            summary: null,
            org_id: ORG_1,
            deal_id: null,
            person_email: null,
            payload: { seats: 25 },
            status: "pending",
            decided_by: null,
            decided_at: null,
            created_at: "2026-12-08T10:00:00.000Z",
          },
        ];
      }
      if (text.includes("UPDATE staff_proposal")) {
        return [
          {
            id: "22222222-2222-4222-8222-222222222222",
            source: "sam",
            kind: "upsell",
            title: "Upgrade tier",
            summary: null,
            org_id: ORG_1,
            deal_id: null,
            person_email: null,
            payload: { seats: 25 },
            status: "approved",
            decided_by: STAFF_FULL.directusUserId,
            decided_at: "2026-12-08T10:05:00.000Z",
            created_at: "2026-12-08T10:00:00.000Z",
          },
        ];
      }
      return [];
    };

    const fakeDb = {
      execute,
      transaction: async <T>(fn: (tx: { execute: typeof execute }) => Promise<T>) =>
        fn({ execute }),
    } as unknown as Parameters<typeof staffOverviewTriageStorage>[0];

    const adapter = staffOverviewTriageStorage(fakeDb);
    const now = new Date("2026-12-08T10:00:00.000Z");

    const overview = await adapter.getOverview(now);
    // Won (900k), lost (500k) and parked (120k) excluded from open_pipeline_cents
    // -> 300k + 450k = 750k
    expect(overview.kpis.open_pipeline_cents).toBe(750_000);
    // Funnel order: prospect -> proposal -> parked -> won -> lost
    expect(overview.deal_stages.map((s) => s.stage)).toEqual([
      "prospect",
      "proposal",
      "parked",
      "won",
      "lost",
    ]);
    expect(overview.deal_stages.find((s) => s.stage === "parked")).toEqual({
      stage: "parked",
      count: 2,
      value_cents: 120_000,
    });
    // 42P01 on training_license gracefully degrades to 0
    expect(overview.kpis.active_practitioners).toBe(0);
    expect(overview.kpis.open_triage_count).toBe(6);
    expect(overview.tickets_monthly[5]).toEqual({ month: "2026-12", opened: 7, resolved: 5 });
    expect(overview.signups_monthly[4]).toEqual({
      month: "2026-11",
      orgs_created: 0,
      deals_created: 2,
    });

    const triage = await adapter.listTriage({ kind: "all", state: "open", now });
    expect(triage.items).toHaveLength(6);
    expect(
      executedSql.some((s) => s.includes("st.status IN ('waiting_on_dembrane', 'open')")),
    ).toBe(true);
    expect(executedSql.some((s) => s.includes("support_ticket_message"))).toBe(false);
    // Overdue SLA ticket with priority='normal' still escalates to urgent -> sorted first!
    expect(triage.items[0]).toMatchObject({
      item_kind: "ticket",
      item_id: TICKET_1,
      priority: "urgent",
      summary: null,
      href: `/admin/support/${TICKET_1}`,
    });
    // Non-UUID org_id on pricing_configuration falls back to null and /admin/quotes
    const sig = triage.items.find((i) => i.item_kind === "signal");
    expect(sig?.org_id).toBeNull();
    expect(sig?.href).toBe("/admin/quotes");
    expect(sig?.title).toBe("Pricing calculator PC-2026-001");
    // Past-due sign_dpa task formatted cleanly with high priority
    const task = triage.items.find((i) => i.item_kind === "task");
    expect(task?.title).toBe("Sign DPA");
    expect(task?.priority).toBe("high");

    // Act on feedback executes both staff_triage_state upsert AND model_response_feedback update with 'reviewed'
    executedSql.length = 0;
    const stateRow = await adapter.actOnTriageItem({
      item_kind: "feedback",
      item_id: FEEDBACK_1,
      action: "done",
      linked_ticket_id: TICKET_1,
      updated_by: STAFF_FULL.directusUserId,
      nowIso: now.toISOString(),
    });
    expect(stateRow.state).toBe("done");
    expect(
      executedSql.some(
        (s) => s.includes("UPDATE model_response_feedback") && s.includes("reviewed"),
      ),
    ).toBe(true);

    // Act on proposal (done / dismiss) also updates staff_proposal status where status = 'pending'
    executedSql.length = 0;
    await adapter.actOnTriageItem({
      item_kind: "proposal",
      item_id: "11111111-1111-4111-8111-111111111111",
      action: "done",
      updated_by: STAFF_FULL.directusUserId,
      nowIso: now.toISOString(),
    });
    expect(
      executedSql.some(
        (s) =>
          s.includes("UPDATE staff_proposal") &&
          s.includes("approved") &&
          s.includes("AND status = 'pending'"),
      ),
    ).toBe(true);

    // Act on ticket (snooze / reopen) syncs support_ticket.snoozed_until
    executedSql.length = 0;
    await adapter.actOnTriageItem({
      item_kind: "ticket",
      item_id: TICKET_1,
      action: "snooze",
      snoozed_until: "2026-12-09T10:00:00.000Z",
      updated_by: STAFF_FULL.directusUserId,
      nowIso: now.toISOString(),
    });
    expect(
      executedSql.some(
        (s) => s.includes("UPDATE support_ticket") && s.includes("SET snoozed_until"),
      ),
    ).toBe(true);

    executedSql.length = 0;
    await adapter.actOnTriageItem({
      item_kind: "ticket",
      item_id: TICKET_1,
      action: "reopen",
      updated_by: STAFF_FULL.directusUserId,
      nowIso: now.toISOString(),
    });
    expect(
      executedSql.some(
        (s) => s.includes("UPDATE support_ticket") && s.includes("SET snoozed_until"),
      ),
    ).toBe(true);

    // resolveTicketSnoozedUntil picks active/newer snooze and wakes when customer replies
    const nowMs = now.getTime();
    expect(
      resolveTicketSnoozedUntil(
        "2026-12-08T09:00:00.000Z", // expired ts snooze
        "2026-12-09T10:00:00.000Z", // active ticket snooze
        nowMs,
      ),
    ).toBe("2026-12-09T10:00:00.000Z");
    expect(
      resolveTicketSnoozedUntil("2026-12-09T08:00:00.000Z", "2026-12-09T14:00:00.000Z", nowMs),
    ).toBe("2026-12-09T14:00:00.000Z");
    expect(
      resolveTicketSnoozedUntil(
        "2026-12-09T14:00:00.000Z",
        null,
        nowMs,
        "2026-12-08T08:00:00.000Z",
        "2026-12-08T09:30:00.000Z", // customer replied after triage snooze
      ),
    ).toBeNull();

    // Create and decide proposal
    const created = await adapter.createProposal({
      id: "22222222-2222-4222-8222-222222222222",
      source: "sam",
      kind: "upsell",
      title: "Upgrade tier",
      summary: null,
      org_id: ORG_1,
      deal_id: null,
      person_email: null,
      payload: { seats: 25 },
      nowIso: now.toISOString(),
    });
    expect(created.status).toBe("pending");

    executedSql.length = 0;
    const decided = await adapter.decideProposal({
      proposal_id: created.id,
      decision: "approved",
      decided_by: STAFF_FULL.directusUserId,
      nowIso: "2026-12-08T10:05:00.000Z",
    });
    expect(decided?.status).toBe("approved");
    expect(executedSql[0]).toContain("AND status = 'pending'");
    expect(executedSql.some((s) => s.includes("INSERT INTO staff_triage_state"))).toBe(true);

    // Second decide on non-pending row throws ConflictError (409)
    const alreadyDecidedExecute = async (query: unknown): Promise<Record<string, unknown>[]> => {
      const text = sqlTextOf(query);
      if (text.includes("UPDATE staff_proposal")) return [];
      if (text.includes("SELECT id, status")) {
        return [{ id: created.id, status: "approved" }];
      }
      return [];
    };
    const alreadyDecidedAdapter = staffOverviewTriageStorage({
      execute: alreadyDecidedExecute,
      transaction: async <T>(fn: (tx: { execute: typeof alreadyDecidedExecute }) => Promise<T>) =>
        fn({ execute: alreadyDecidedExecute }),
    } as unknown as Parameters<typeof staffOverviewTriageStorage>[0]);

    await expect(
      alreadyDecidedAdapter.decideProposal({
        proposal_id: created.id,
        decision: "dismissed",
        decided_by: STAFF_FULL.directusUserId,
        nowIso: "2026-12-08T10:06:00.000Z",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

// Optional live Postgres verification when TEST_DATABASE_ADMIN_URL is set.
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runPg = adminUrl ? describe : describe.skip;
const pgDbName = `staff_overview_triage_${process.pid}`;

runPg("staffOverviewTriageStorage against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  const now = new Date("2026-12-08T10:00:00.000Z");

  beforeAll(async () => {
    const a = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${pgDbName} with (force)`);
    await a.unsafe(`create database ${pgDbName}`);
    await a.end();
    const url = `${(adminUrl as string).slice(0, (adminUrl as string).lastIndexOf("/"))}/${pgDbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });

    const pg = connect(url, { max: 1, onnotice: () => {} });
    await pg`insert into org (id, name, created_at) values (${ORG_1}, 'Gemeente Test', '2026-12-01T10:00:00Z')`;
    await pg`insert into billing_account (id, org_id, tier) values (${newId()}, ${ORG_1}, 'innovator')`;
    await pg`insert into account_deal (id, org_id, name, stage, expected_value_cents, created_at) values (${DEAL_1}, ${ORG_1}, 'Renewal 2027', 'proposal', 250000, '2026-12-02T10:00:00Z')`;
    await pg`insert into support_ticket (id, org_id, subject, status, priority, created_at) values (${TICKET_1}, ${ORG_1}, 'Need invoice PDF', 'waiting_on_dembrane', 'high', '2026-12-07T10:00:00Z')`;
    await pg`insert into pricing_configuration (id, config_session_id, email, org_id, status, booking_status, is_internal, created_at) values (${SIGNAL_1}, 'sess-1', 'buyer@test.nl', ${ORG_1}, 'submitted', 'none', false, '2026-12-06T10:00:00Z')`;
    await pg`insert into model_response_feedback (id, target_type, target_id, rating, triage_status, reason, comment, date_created) values (${FEEDBACK_1}, 'chat_message', 'msg-1', 'down', 'untriaged', 'inaccurate', 'Wrong date', '2026-12-07T11:00:00Z')`;
    await pg`insert into training (id, org_id, status, type, notes, created_at) values (${TRAINING_1}, ${ORG_1}, 'requested', 'online', 'Cohort A', '2026-12-05T10:00:00Z')`;
    await pg`insert into account_task (id, org_id, code, kind, status, created_at) values (${TASK_1}, ${ORG_1}, 'sign_offer', 'sign', 'open', '2026-12-04T10:00:00Z')`;
    await pg.end();

    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-pg-overview");
      c.set("principal", STAFF_FULL);
      await next();
    });
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    app.route(
      "/",
      createStaffOverviewTriageRoutes({
        db: database.db,
        staffAudit: new MemoryStaffAudit(),
        clock: () => now,
      }),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${pgDbName} with (force)`);
    await a.end();
  });

  test("executes live SQL overview, triage aggregation, feedback status sync, and proposal decision", async () => {
    const propRes = await app.request("/api/v2/admin/proposals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "send_quote",
        title: "Send quote to Gemeente Test",
        org_id: ORG_1,
        deal_id: DEAL_1,
      }),
    });
    expect(propRes.status).toBe(201);
    const createdProp = (await propRes.json()) as StaffProposal;

    const ovRes = await app.request("/api/v2/admin/overview");
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as StaffOverviewResponse;
    expect(ov.kpis.active_orgs).toBe(1);
    expect(ov.kpis.paid_accounts).toBe(1);
    expect(ov.kpis.open_pipeline_cents).toBe(250_000);
    expect(ov.kpis.open_triage_count).toBe(6);
    expect(ov.kpis.unassigned_tickets).toBe(1);
    expect(ov.kpis.pending_proposals).toBe(1);

    const actFb = await app.request(`/api/v2/admin/triage/feedback/${FEEDBACK_1}/act`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "done" }),
    });
    expect(actFb.status).toBe(200);

    const decideRes = await app.request(`/api/v2/admin/proposals/${createdProp.id}/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "dismissed" }),
    });
    expect(decideRes.status).toBe(200);

    const triageAfter = (await (await app.request("/api/v2/admin/triage")).json()) as {
      counts: Record<string, number>;
    };
    expect(triageAfter.counts.total_open).toBe(4);
    expect(triageAfter.counts.feedback).toBe(0);
    expect(triageAfter.counts.proposal).toBe(0);

    // Ensure staffOverviewTriageStorage export is directly callable too.
    expect(typeof staffOverviewTriageStorage).toBe("function");
  });
});
