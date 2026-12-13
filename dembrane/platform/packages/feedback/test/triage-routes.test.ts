import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import {
  createFeedbackTriageRoutes,
  type FeedbackTriageRecord,
  type FeedbackTriageState,
  type FeedbackTriageStorage,
} from "../src/triage-routes";

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const SUPPORT_ONLY_KEY: Signed = {
  appUserId: null,
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:support"],
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: false,
};

const FB_1 = "11111111-1111-4111-8111-111111111111";
const FB_2 = "22222222-2222-4222-8222-222222222222";
const FB_MISSING = "99999999-9999-4999-8999-999999999999";
const LINKED_TICKET = "33333333-3333-4333-8333-333333333333";

function createMemoryFeedbackTriageStorage() {
  const rows = new Map<string, FeedbackTriageRecord>([
    [
      FB_1,
      {
        id: FB_1,
        triage_status: "untriaged",
        linked_ticket_id: null,
        reviewed_by: null,
      },
    ],
    [
      FB_2,
      {
        id: FB_2,
        triage_status: "reviewed",
        linked_ticket_id: null,
        reviewed_by: STAFF.directusUserId,
      },
    ],
  ]);

  const storage: FeedbackTriageStorage = {
    async updateTriage(feedbackId, input) {
      const existing = rows.get(feedbackId);
      if (!existing) return null;
      const updated: FeedbackTriageRecord = {
        id: existing.id,
        triage_status: input.triage_status,
        linked_ticket_id:
          input.linked_ticket_id !== undefined ? input.linked_ticket_id : existing.linked_ticket_id,
        reviewed_by: input.reviewed_by,
      };
      rows.set(feedbackId, updated);
      return updated;
    },

    async getTriageStatesBatch(ids) {
      const out: Record<string, FeedbackTriageState> = {};
      for (const id of ids) {
        const hit = rows.get(id);
        if (hit) {
          out[id] = {
            triage_status: hit.triage_status,
            linked_ticket_id: hit.linked_ticket_id,
          };
        }
      }
      return out;
    },
  };

  return { storage, rows };
}

function buildApp(principal: Signed | null, storage: FeedbackTriageStorage) {
  const audit = new MemoryStaffAudit();
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    c.set("principal", principal);
    c.set("requestId", "req-fb-triage-1");
    await next();
  });
  app.route(
    "/",
    createFeedbackTriageRoutes({
      storage,
      staffAudit: audit,
      now: () => new Date("2026-12-08T10:00:00.000Z"),
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message, code: err.code }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app, audit };
}

describe("feedback triage routes", () => {
  test("requires staff:feedback permission and audits access", async () => {
    const { storage } = createMemoryFeedbackTriageStorage();

    expect(
      (await buildApp(null, storage).app.request("/api/v2/admin/response-feedback/triage-states"))
        .status,
    ).toBe(401);

    const cust = buildApp(CUSTOMER, storage);
    expect((await cust.app.request("/api/v2/admin/response-feedback/triage-states")).status).toBe(
      403,
    );
    expect(cust.audit.entries).toHaveLength(0);

    const wrongScope = buildApp(SUPPORT_ONLY_KEY, storage);
    expect(
      (await wrongScope.app.request("/api/v2/admin/response-feedback/triage-states")).status,
    ).toBe(403);
    expect(wrongScope.audit.entries).toHaveLength(0);
  });

  test("updates triage_status, linked_ticket_id, and reviewed_by", async () => {
    const { storage } = createMemoryFeedbackTriageStorage();
    const { app, audit } = buildApp(STAFF, storage);

    const openTicketRes = await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({
        triage_status: "ticket_opened",
        linked_ticket_id: LINKED_TICKET,
      }),
    });
    expect(openTicketRes.status).toBe(200);
    expect(await openTicketRes.json()).toEqual({
      id: FB_1,
      triage_status: "ticket_opened",
      linked_ticket_id: LINKED_TICKET,
      reviewed_by: STAFF.directusUserId,
    });
    expect(audit.entries[0]).toMatchObject({
      permission: "staff:feedback",
      action: "feedback.responses.triage",
      targetType: "model_response_feedback",
      targetId: FB_1,
      staffUserId: STAFF.directusUserId,
    });

    // Omitting linked_ticket_id preserves existing linked_ticket_id
    const reviewedRes = await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ triage_status: "reviewed" }),
    });
    expect(reviewedRes.status).toBe(200);
    expect(await reviewedRes.json()).toEqual({
      id: FB_1,
      triage_status: "reviewed",
      linked_ticket_id: LINKED_TICKET,
      reviewed_by: STAFF.directusUserId,
    });

    // Resetting to untriaged with linked_ticket_id: null clears reviewed_by & linked_ticket_id
    const resetRes = await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ triage_status: "untriaged", linked_ticket_id: null }),
    });
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toEqual({
      id: FB_1,
      triage_status: "untriaged",
      linked_ticket_id: null,
      reviewed_by: null,
    });

    // Invalid status or UUID returns 422, missing feedback returns 404
    const badStatus = await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ triage_status: "archived" }),
    });
    expect(badStatus.status).toBe(422);

    const badTicketUuid = await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ triage_status: "ticket_opened", linked_ticket_id: "not-a-uuid" }),
    });
    expect(badTicketUuid.status).toBe(422);

    const missingRes = await app.request(`/api/v2/admin/response-feedback/${FB_MISSING}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ triage_status: "dismissed" }),
    });
    expect(missingRes.status).toBe(404);
  });

  test("batch hydrates triage-states by ids", async () => {
    const { storage } = createMemoryFeedbackTriageStorage();
    const { app } = buildApp(STAFF, storage);

    await app.request(`/api/v2/admin/response-feedback/${FB_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({
        triage_status: "ticket_opened",
        linked_ticket_id: LINKED_TICKET,
      }),
    });

    const batchRes = await app.request(
      `/api/v2/admin/response-feedback/triage-states?ids=${FB_1},${FB_2},${FB_MISSING}`,
    );
    expect(batchRes.status).toBe(200);
    expect(await batchRes.json()).toEqual({
      [FB_1]: {
        triage_status: "ticket_opened",
        linked_ticket_id: LINKED_TICKET,
      },
      [FB_2]: {
        triage_status: "reviewed",
        linked_ticket_id: null,
      },
    });

    const emptyRes = await app.request("/api/v2/admin/response-feedback/triage-states?ids=");
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({});
  });
});
