import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { ConflictError, newId, PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import type { TicketCategory, TicketStatus } from "../src/model";
import {
  createSupportStaffParityRoutes,
  normalizeLabelSlug,
  normalizeMacroShortcut,
} from "../src/staff-parity-routes";
import {
  computeDefaultSlaDueAt,
  DEFAULT_SUPPORT_MACROS,
  SLA_HOURS_BY_PRIORITY,
  type SupportCustomerCard,
  type SupportLabelRecord,
  type SupportMacroRecord,
  type SupportStaffParityStorage,
  type TicketParityMeta,
  type TicketPriority,
} from "../src/staff-parity-storage";
import { defaultTicketSlaDueAt, writeClock } from "../src/storage";

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const LIMITED_KEY: Signed = {
  appUserId: null,
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:feedback"],
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: false,
};

const TICKET_1 = "10000000-0000-4000-8000-000000000001";
const TICKET_2 = "10000000-0000-4000-8000-000000000002";
const TICKET_MISSING = "10000000-0000-4000-8000-000000000099";

interface MemTicket {
  id: string;
  priority: TicketPriority;
  snoozed_until: string | null;
  sla_due_at: string | null;
  waiting_since: string | null;
  category: TicketCategory | null;
  assigned_to: string | null;
  status: TicketStatus;
  labelIds: Set<string>;
}

function createMemoryParityStorage() {
  const labels = new Map<string, SupportLabelRecord>();
  const macros = new Map<string, SupportMacroRecord>();
  const tickets = new Map<string, MemTicket>([
    [
      TICKET_1,
      {
        id: TICKET_1,
        priority: "normal",
        snoozed_until: null,
        sla_due_at: null,
        waiting_since: "2026-12-08T08:00:00.000Z",
        category: "question",
        assigned_to: null,
        status: "waiting_on_dembrane",
        labelIds: new Set(),
      },
    ],
    [
      TICKET_2,
      {
        id: TICKET_2,
        priority: "low",
        snoozed_until: null,
        sla_due_at: null,
        waiting_since: null,
        category: null,
        assigned_to: null,
        status: "waiting_on_customer",
        labelIds: new Set(),
      },
    ],
  ]);
  const cards = new Map<string, SupportCustomerCard>([
    [
      TICKET_1,
      {
        requester: {
          user_id: CUSTOMER.directusUserId,
          app_user_id: CUSTOMER.appUserId,
          display_name: "Noor Vermeer",
          email: "noor@municipality.nl",
          certified: true,
          cert_expires_at: "2027-06-01T00:00:00.000Z",
        },
        organisation: {
          org_id: "20000000-0000-4000-8000-000000000001",
          name: "Gemeente Utrecht",
          tier: "organization",
          is_partner: false,
          shared_workspace_id: "30000000-0000-4000-8000-000000000001",
          workspace_count: 3,
        },
        recent_negative_feedback: [
          {
            id: "40000000-0000-4000-8000-000000000001",
            created_at: "2026-12-07T14:20:00.000Z",
            reasons: ["wrong_sources"],
            comment: "Missed the second transcript.",
          },
        ],
        open_ticket_count: 2,
        resolved_ticket_count: 5,
      },
    ],
  ]);

  function metaOf(t: MemTicket): TicketParityMeta {
    const resolvedLabels = [...t.labelIds]
      .map((id) => labels.get(id))
      .filter((l): l is SupportLabelRecord => Boolean(l))
      .map(({ id, slug, name, color }) => ({ id, slug, name, color }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
    return {
      priority: t.priority,
      snoozed_until: t.snoozed_until,
      sla_due_at: t.sla_due_at,
      labels: resolvedLabels,
    };
  }

  const storage: SupportStaffParityStorage = {
    async listLabels() {
      return [...labels.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug),
      );
    },

    async getLabelsByIds(ids) {
      return ids
        .map((id) => labels.get(id))
        .filter((l): l is SupportLabelRecord => Boolean(l))
        .map(({ id, slug, name, color }) => ({ id, slug, name, color }));
    },

    async createLabel(input) {
      for (const existing of labels.values()) {
        if (existing.slug === input.slug) {
          throw new ConflictError("support.duplicate_id", {
            message: "A label with this slug already exists",
          });
        }
      }
      const record: SupportLabelRecord = {
        id: input.id,
        slug: input.slug,
        name: input.name,
        color: input.color,
        created_at: input.nowIso,
      };
      labels.set(record.id, record);
      return record;
    },

    async deleteLabel(labelId) {
      const existed = labels.delete(labelId);
      if (existed) {
        for (const t of tickets.values()) {
          t.labelIds.delete(labelId);
        }
      }
      return existed;
    },

    async getTicketTriageTarget(ticketId) {
      const t = tickets.get(ticketId);
      if (!t) return null;
      return {
        id: t.id,
        priority: t.priority,
        snoozed_until: t.snoozed_until,
        sla_due_at: t.sla_due_at,
        waiting_since: t.waiting_since,
      };
    },

    async getTicketMeta(ticketId) {
      const t = tickets.get(ticketId);
      return t ? metaOf(t) : null;
    },

    async getTicketsMetaBatch(ticketIds) {
      const out: Record<string, TicketParityMeta> = {};
      for (const id of ticketIds) {
        const t = tickets.get(id);
        if (t) out[id] = metaOf(t);
      }
      return out;
    },

    async updateTicketTriage(ticketId, patch) {
      const t = tickets.get(ticketId);
      if (!t) throw new Error("Ticket missing");
      if (patch.priority !== undefined) t.priority = patch.priority;
      if (patch.snoozed_until !== undefined) t.snoozed_until = patch.snoozed_until;
      if (patch.sla_due_at !== undefined) t.sla_due_at = patch.sla_due_at;
      if (patch.label_ids !== undefined) t.labelIds = new Set(patch.label_ids);
      return metaOf(t);
    },

    async bulkUpdateTickets(input) {
      const updatedIds: string[] = [];
      for (const id of input.ticket_ids) {
        const t = tickets.get(id);
        if (!t) continue;
        if (input.priority !== undefined) {
          t.priority = input.priority;
          t.sla_due_at = t.waiting_since
            ? computeDefaultSlaDueAt(input.priority, t.waiting_since)
            : null;
        }
        if (input.category !== undefined) t.category = input.category;
        if (input.snoozed_until !== undefined) t.snoozed_until = input.snoozed_until;
        if (input.add_label_id !== undefined) t.labelIds.add(input.add_label_id);
        updatedIds.push(id);
      }
      return { updated_count: updatedIds.length, ticket_ids: updatedIds };
    },

    async listMacrosWithAutoSeed(nowIso) {
      if (macros.size === 0) {
        for (const spec of DEFAULT_SUPPORT_MACROS) {
          const id = newId();
          macros.set(id, {
            id,
            shortcut: spec.shortcut,
            title: spec.title,
            body: spec.body,
            visibility: spec.visibility,
            set_category: spec.set_category,
            set_priority: spec.set_priority,
            set_status: spec.set_status,
            created_by: null,
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }
      return [...macros.values()].sort((a, b) => a.shortcut.localeCompare(b.shortcut));
    },

    async createMacro(input) {
      for (const m of macros.values()) {
        if (m.shortcut === input.shortcut) {
          throw new ConflictError("support.duplicate_id", {
            message: "A macro with this shortcut already exists",
          });
        }
      }
      const record: SupportMacroRecord = {
        id: input.id,
        shortcut: input.shortcut,
        title: input.title,
        body: input.body,
        visibility: input.visibility,
        set_category: input.set_category,
        set_priority: input.set_priority,
        set_status: input.set_status,
        created_by: input.created_by,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      macros.set(record.id, record);
      return record;
    },

    async updateMacro(macroId, patch, nowIso) {
      const existing = macros.get(macroId);
      if (!existing) return null;
      if (patch.shortcut !== undefined) {
        for (const m of macros.values()) {
          if (m.id !== macroId && m.shortcut === patch.shortcut) {
            throw new ConflictError("support.duplicate_id", {
              message: "A macro with this shortcut already exists",
            });
          }
        }
      }
      const updated: SupportMacroRecord = {
        ...existing,
        ...(patch.shortcut !== undefined && { shortcut: patch.shortcut }),
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.body !== undefined && { body: patch.body }),
        ...(patch.visibility !== undefined && { visibility: patch.visibility }),
        ...(patch.set_category !== undefined && { set_category: patch.set_category }),
        ...(patch.set_priority !== undefined && { set_priority: patch.set_priority }),
        ...(patch.set_status !== undefined && { set_status: patch.set_status }),
        updated_at: nowIso,
      };
      macros.set(macroId, updated);
      return updated;
    },

    async deleteMacro(macroId) {
      return macros.delete(macroId);
    },

    async getCustomerCard(ticketId) {
      return cards.get(ticketId) ?? null;
    },
  };

  return { storage, tickets, labels, macros };
}

function buildApp(
  principal: Signed | null,
  storage: SupportStaffParityStorage,
  now = new Date("2026-12-08T10:00:00.000Z"),
) {
  const audit = new MemoryStaffAudit();
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    c.set("principal", principal);
    c.set("requestId", "req-parity-1");
    await next();
  });
  app.route(
    "/",
    createSupportStaffParityRoutes({
      storage,
      staffAudit: audit,
      limiter: new RateLimiter(new MemoryRateCounter()),
      now: () => now,
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message, code: err.code }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app, audit };
}

describe("support staff parity routes", () => {
  test("enforces staff:support permission and records audit log", async () => {
    const { storage } = createMemoryParityStorage();

    const anon = buildApp(null, storage);
    expect((await anon.app.request("/api/v2/admin/support/labels")).status).toBe(401);

    const cust = buildApp(CUSTOMER, storage);
    expect((await cust.app.request("/api/v2/admin/support/labels")).status).toBe(403);
    expect(cust.audit.entries).toHaveLength(0);

    const wrongScope = buildApp(LIMITED_KEY, storage);
    expect((await wrongScope.app.request("/api/v2/admin/support/labels")).status).toBe(403);
    expect(wrongScope.audit.entries).toHaveLength(0);

    const ok = buildApp(STAFF, storage);
    const res = await ok.app.request("/api/v2/admin/support/labels");
    expect(res.status).toBe(200);
    expect(ok.audit.entries[0]).toMatchObject({
      permission: "staff:support",
      action: "support.labels.list",
      staffUserId: STAFF.directusUserId,
    });
  });

  // Every route here that takes a body, with a body its schema refuses and one that is no JSON.
  const WRITES: [string, string][] = [
    ["POST", "/labels"],
    ["PATCH", `/tickets/${newId()}/triage`],
    ["POST", "/tickets/bulk"],
    ["POST", "/macros"],
    ["PATCH", `/macros/${newId()}`],
    ["POST", `/tickets/${newId()}/translate-thread`],
    ["POST", `/tickets/${newId()}/translate-reply`],
  ];
  const write = (app: Hono<Env>, method: string, path: string, body: string) =>
    app.request(`/api/v2/admin/support${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body,
    });

  test("whoever may not use a route is refused before the body they sent is read", async () => {
    const { storage } = createMemoryParityStorage();
    for (const [method, path] of WRITES)
      for (const body of ['{"priority": 12, "ticket_ids": "all", "force": "yes"}', "{not json"]) {
        const statuses = [];
        for (const who of [null, CUSTOMER, LIMITED_KEY]) {
          const { app, audit } = buildApp(who, storage);
          statuses.push((await write(app, method, path, body)).status);
          expect(audit.entries).toHaveLength(0);
        }
        // 401 and 403, never the 400 or 422 that reading the body would have answered.
        expect([method, path, statuses]).toEqual([method, path, [401, 403, 403]]);
      }
    // Staff are told what is wrong with the same bodies.
    const { app } = buildApp(STAFF, storage);
    expect((await write(app, "POST", "/labels", "{not json")).status).toBe(400);
    expect((await write(app, "POST", "/tickets/bulk", '{"ticket_ids": "all"}')).status).toBe(422);
  });

  test("a body past 64 KB is refused before it is parsed, whoever sends it", async () => {
    const { storage } = createMemoryParityStorage();
    const big = JSON.stringify({ slug: "big", name: "x".repeat(64 * 1024) });
    for (const who of [null, CUSTOMER, STAFF]) {
      const { app } = buildApp(who, storage);
      for (const [method, path] of WRITES) {
        const res = await write(app, method, path, big);
        expect([method, path, res.status]).toEqual([method, path, 413]);
        expect(await res.json()).toMatchObject({ code: "request.too_large" });
      }
    }
    // Just under the limit it is read and judged like any other body.
    const { app } = buildApp(STAFF, storage);
    const fits = JSON.stringify({ slug: "fits", name: "x".repeat(63 * 1024) });
    expect((await write(app, "POST", "/labels", fits)).status).toBe(422);
  });

  test("creates, lists, deduplicates, and deletes support labels", async () => {
    const { storage } = createMemoryParityStorage();
    const { app } = buildApp(STAFF, storage);

    expect(normalizeLabelSlug("  Urgent Escalation! ")).toBe("urgent-escalation");

    const createRes = await app.request("/api/v2/admin/support/labels", {
      method: "POST",
      body: JSON.stringify({ slug: "Security Review", name: "Security Review", color: "#ef4444" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as SupportLabelRecord;
    expect(created.slug).toBe("security-review");
    expect(created.color).toBe("#ef4444");

    // Duplicate slug returns 409
    const dupRes = await app.request("/api/v2/admin/support/labels", {
      method: "POST",
      body: JSON.stringify({ slug: "security-review", name: "Duplicate", color: null }),
    });
    expect(dupRes.status).toBe(409);

    const listRes = await app.request("/api/v2/admin/support/labels");
    const listed = (await listRes.json()) as { labels: SupportLabelRecord[] };
    expect(listed.labels).toHaveLength(1);
    expect(listed.labels[0]?.id).toBe(created.id);

    const delRes = await app.request(`/api/v2/admin/support/labels/${created.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(
      (await app.request(`/api/v2/admin/support/labels/${created.id}`, { method: "DELETE" }))
        .status,
    ).toBe(404);
  });

  test("triages ticket priority, snooze, labels, and computes default SLA targets", async () => {
    const { storage } = createMemoryParityStorage();
    const now = new Date("2026-12-08T10:00:00.000Z");
    const { app } = buildApp(STAFF, storage, now);

    expect(SLA_HOURS_BY_PRIORITY).toEqual({ urgent: 2, high: 4, normal: 24, low: 72 });
    expect(computeDefaultSlaDueAt("urgent", "2026-12-08T08:00:00.000Z")).toBe(
      "2026-12-08T10:00:00.000Z",
    );
    expect(computeDefaultSlaDueAt("high", "2026-12-08T08:00:00.000Z")).toBe(
      "2026-12-08T12:00:00.000Z",
    );
    expect(computeDefaultSlaDueAt("normal", "2026-12-08T08:00:00.000Z")).toBe(
      "2026-12-09T08:00:00.000Z",
    );
    expect(computeDefaultSlaDueAt("low", "2026-12-08T08:00:00.000Z")).toBe(
      "2026-12-11T08:00:00.000Z",
    );

    const l1 = (await (
      await app.request("/api/v2/admin/support/labels", {
        method: "POST",
        body: JSON.stringify({ slug: "dpa", name: "DPA", color: "#3b82f6" }),
      })
    ).json()) as SupportLabelRecord;

    // TICKET_1 has waiting_since = 08:00Z -> high (+4h) => 12:00Z
    const triageRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({
        priority: "high",
        snoozedUntil: "2026-12-09T09:00:00.000Z",
        label_ids: [l1.id],
      }),
    });
    expect(triageRes.status).toBe(200);
    const triaged = (await triageRes.json()) as TicketParityMeta;
    expect(triaged).toEqual({
      priority: "high",
      snoozed_until: "2026-12-09T09:00:00.000Z",
      sla_due_at: "2026-12-08T12:00:00.000Z",
      labels: [{ id: l1.id, slug: "dpa", name: "DPA", color: "#3b82f6" }],
    });

    // TICKET_2 has waiting_since = null -> priority change leaves sla_due_at null (not waiting on dembrane)
    const triage2Res = await app.request(`/api/v2/admin/support/tickets/${TICKET_2}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ priority: "urgent" }),
    });
    expect(triage2Res.status).toBe(200);
    expect(((await triage2Res.json()) as TicketParityMeta).sla_due_at).toBeNull();

    // Explicit slaDueAt: null overrides default computation on TICKET_1 (waiting_since non-null)
    const clearSlaRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ priority: "low", slaDueAt: null }),
    });
    expect(clearSlaRes.status).toBe(200);
    expect(((await clearSlaRes.json()) as TicketParityMeta).sla_due_at).toBeNull();

    // Restore TICKET_1 meta for subsequent single & batch meta hydration checks
    const restoreRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_1}/triage`, {
      method: "PATCH",
      body: JSON.stringify({ priority: "high" }),
    });
    expect(restoreRes.status).toBe(200);

    // Single & batch meta hydration
    const singleMeta = await app.request(`/api/v2/admin/support/tickets/${TICKET_1}/meta`);
    expect(singleMeta.status).toBe(200);
    expect(await singleMeta.json()).toEqual(triaged);

    const batchRes = await app.request(
      `/api/v2/admin/support/tickets-meta?ticket_ids=${TICKET_1},${TICKET_2},${TICKET_MISSING}`,
    );
    expect(batchRes.status).toBe(200);
    const batch = (await batchRes.json()) as { tickets: Record<string, TicketParityMeta> };
    expect(Object.keys(batch.tickets).sort()).toEqual([TICKET_1, TICKET_2]);
    expect(batch.tickets[TICKET_1]?.labels).toHaveLength(1);
  });

  test("bulk updates up to 100 tickets with safe triage fields and rejects status and assigned_to", async () => {
    const { storage, tickets } = createMemoryParityStorage();
    const { app } = buildApp(STAFF, storage);

    const lbl = (await (
      await app.request("/api/v2/admin/support/labels", {
        method: "POST",
        body: JSON.stringify({ slug: "billing", name: "Billing", color: "#f59e0b" }),
      })
    ).json()) as SupportLabelRecord;

    const rejectAssignee = await app.request("/api/v2/admin/support/tickets/bulk", {
      method: "POST",
      body: JSON.stringify({
        ticket_ids: [TICKET_1],
        assigned_to: STAFF.directusUserId,
      }),
    });
    expect(rejectAssignee.status).toBe(422);

    const rejectStatus = await app.request("/api/v2/admin/support/tickets/bulk", {
      method: "POST",
      body: JSON.stringify({
        ticket_ids: [TICKET_1],
        status: "resolved",
      }),
    });
    expect(rejectStatus.status).toBe(422);

    const over100Ids = Array.from(
      { length: 101 },
      (_, i) => `50000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    const overLimit = await app.request("/api/v2/admin/support/tickets/bulk", {
      method: "POST",
      body: JSON.stringify({ ticket_ids: over100Ids, priority: "high" }),
    });
    expect(overLimit.status).toBe(422);

    const snoozeUntil = "2026-12-09T09:00:00.000Z";
    const bulkRes = await app.request("/api/v2/admin/support/tickets/bulk", {
      method: "POST",
      body: JSON.stringify({
        ticket_ids: [TICKET_1, TICKET_2],
        priority: "urgent",
        category: "billing",
        snoozed_until: snoozeUntil,
        add_label_id: lbl.id,
      }),
    });
    expect(bulkRes.status).toBe(200);
    expect(await bulkRes.json()).toEqual({
      updated_count: 2,
      ticket_ids: [TICKET_1, TICKET_2],
    });
    expect(tickets.get(TICKET_1)).toMatchObject({
      priority: "urgent",
      category: "billing",
      snoozed_until: snoozeUntil,
      assigned_to: null,
      status: "waiting_on_dembrane",
    });
    expect(tickets.get(TICKET_1)?.labelIds.has(lbl.id)).toBe(true);
  });

  test("auto-seeds 4 practical dembrane macros on empty table without /access and supports CRUD", async () => {
    const { storage } = createMemoryParityStorage();
    const { app } = buildApp(STAFF, storage);

    expect(normalizeMacroShortcut("followup")).toBe("/followup");
    expect(normalizeMacroShortcut(" /ACK ")).toBe("/ack");

    const listRes = await app.request("/api/v2/admin/support/macros");
    expect(listRes.status).toBe(200);
    const { macros } = (await listRes.json()) as { macros: SupportMacroRecord[] };
    expect(macros.map((m) => m.shortcut)).toEqual(["/ack", "/cap", "/dpa", "/resolved"]);
    expect(macros.some((m) => m.shortcut === "/access")).toBe(false);
    for (const m of macros) {
      expect(m.body).not.toContain("—");
      expect(m.body).not.toContain("Dembrane");
    }

    const createRes = await app.request("/api/v2/admin/support/macros", {
      method: "POST",
      body: JSON.stringify({
        shortcut: "note_esc",
        title: "Escalate to engineering",
        body: "Escalating internally with reproduction steps.",
        visibility: "internal_note",
        set_priority: "urgent",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as SupportMacroRecord;
    expect(created.shortcut).toBe("/note_esc");
    expect(created.visibility).toBe("internal_note");
    expect(created.set_priority).toBe("urgent");
    expect(created.created_by).toBe(STAFF.directusUserId);

    const patchRes = await app.request(`/api/v2/admin/support/macros/${created.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Escalate to platform engineering", set_category: "problem" }),
    });
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()) as SupportMacroRecord).toMatchObject({
      title: "Escalate to platform engineering",
      set_category: "problem",
    });

    const delRes = await app.request(`/api/v2/admin/support/macros/${created.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
  });

  test("returns Customer & Org 360 sidebar card and 404 on unknown ticket", async () => {
    const { storage } = createMemoryParityStorage();
    const { app } = buildApp(STAFF, storage);

    const cardRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_1}/customer-card`);
    expect(cardRes.status).toBe(200);
    const card = (await cardRes.json()) as SupportCustomerCard;
    expect(card.requester.certified).toBe(true);
    expect(card.organisation?.name).toBe("Gemeente Utrecht");
    expect(card.organisation?.workspace_count).toBe(3);
    expect(card.recent_negative_feedback).toHaveLength(1);
    expect(card.open_ticket_count).toBe(2);
    expect(card.resolved_ticket_count).toBe(5);

    const missingRes = await app.request(
      `/api/v2/admin/support/tickets/${TICKET_MISSING}/customer-card`,
    );
    expect(missingRes.status).toBe(404);
  });

  test("sets default +24h SLA deadline on non-internal customer tickets opened waiting on dembrane", () => {
    const createdAt = "2026-12-08T10:00:00.000Z";
    expect(
      defaultTicketSlaDueAt({
        scope: "workspace",
        status: "waiting_on_dembrane",
        createdAt,
      })?.toISOString(),
    ).toBe("2026-12-09T10:00:00.000Z");

    expect(
      defaultTicketSlaDueAt({
        scope: "internal",
        status: "waiting_on_dembrane",
        createdAt,
      }),
    ).toBeNull();

    expect(
      defaultTicketSlaDueAt({
        scope: "workspace",
        status: "waiting_on_customer",
        createdAt,
      }),
    ).toBeNull();

    expect(
      defaultTicketSlaDueAt({
        scope: "workspace",
        status: "waiting_on_dembrane",
        createdAt,
        slaDueAt: "2026-12-08T14:00:00.000Z",
      })?.toISOString(),
    ).toBe("2026-12-08T14:00:00.000Z");
  });

  test("writeClock clears slaDueAt on waiting_on_customer/resolved and preserves existing sla_due_at via coalesce on waiting_on_dembrane", async () => {
    const sets: Record<string, unknown>[] = [];
    const fakeConn = {
      update: () => ({
        set: (values: Record<string, unknown>) => {
          sets.push(values);
          return { where: async () => undefined };
        },
      }),
    } as unknown as Parameters<typeof writeClock>[0];

    const sqlTextOf = (q: unknown): string => {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((ch) => {
          if (typeof ch === "string") return ch;
          if (ch && typeof ch === "object" && "value" in ch) {
            const val = (ch as { value: unknown }).value;
            return Array.isArray(val) ? val.join("") : String(val ?? "");
          }
          if (ch && typeof ch === "object" && "name" in ch) {
            return String((ch as { name: unknown }).name);
          }
          return ch && typeof ch === "object" && "queryChunks" in ch ? sqlTextOf(ch) : "";
        })
        .join(" ");
    };

    await writeClock(
      fakeConn,
      TICKET_1,
      {
        status: "waiting_on_customer",
        firstResponseAt: "2026-12-08T10:30:00.000Z",
        resolvedAt: null,
      },
      "2026-12-08T10:30:00.000Z",
    );
    expect(sets[0]?.slaDueAt).toBeNull();
    expect(sets[0]?.snoozedUntil).toBeUndefined();

    await writeClock(
      fakeConn,
      TICKET_1,
      {
        status: "resolved",
        firstResponseAt: "2026-12-08T10:30:00.000Z",
        resolvedAt: "2026-12-08T11:00:00.000Z",
      },
      "2026-12-08T11:00:00.000Z",
    );
    expect(sets[1]?.slaDueAt).toBeNull();

    await writeClock(
      fakeConn,
      TICKET_1,
      {
        status: "waiting_on_dembrane",
        firstResponseAt: null,
        resolvedAt: null,
      },
      "2026-12-08T12:00:00.000Z",
    );
    expect(sets[2]?.snoozedUntil).toBeNull();
    const slaExpr = sqlTextOf(sets[2]?.slaDueAt);
    expect(slaExpr).toContain("coalesce(");
    expect(slaExpr).toContain("sla_due_at");
  });
});
