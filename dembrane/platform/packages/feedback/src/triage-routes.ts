import { requireStaff, type StaffAudit } from "@dembrane/access";
import { BadRequestError, isUuid, NotFoundError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { type Env, requireUser, v } from "@dembrane/http";
import { eq, inArray } from "drizzle-orm";
import { Hono } from "hono";

const { model_response_feedback: mrf } = schema;

export const FEEDBACK_TRIAGE_STATUSES = [
  "untriaged",
  "reviewed",
  "ticket_opened",
  "dismissed",
] as const;

export type FeedbackTriageStatus = (typeof FEEDBACK_TRIAGE_STATUSES)[number];

export interface FeedbackTriageState {
  readonly triage_status: FeedbackTriageStatus;
  readonly linked_ticket_id: string | null;
}

export interface FeedbackTriageRecord extends FeedbackTriageState {
  readonly id: string;
  readonly reviewed_by: string | null;
}

export interface UpdateFeedbackTriageInput {
  readonly triage_status: FeedbackTriageStatus;
  readonly linked_ticket_id?: string | null;
  readonly reviewed_by: string | null;
  readonly nowIso: string;
}

export interface FeedbackTriageStorage {
  updateTriage(
    feedbackId: string,
    input: UpdateFeedbackTriageInput,
  ): Promise<FeedbackTriageRecord | null>;
  getTriageStatesBatch(ids: readonly string[]): Promise<Record<string, FeedbackTriageState>>;
}

export type FeedbackTriageRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly now?: () => Date;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: FeedbackTriageStorage }
  | { readonly db?: Db; readonly storage: FeedbackTriageStorage }
);

const MAX_TRIAGE_STATE_IDS = 500;

function normalizeTriageStatus(raw: string | null | undefined): FeedbackTriageStatus {
  const hit = FEEDBACK_TRIAGE_STATUSES.find((s) => s === raw);
  return hit ?? "untriaged";
}

export function feedbackTriageStorage(db: Db): FeedbackTriageStorage {
  return {
    async updateTriage(feedbackId, input) {
      if (!isUuid(feedbackId)) return null;
      const [updated] = await db
        .update(mrf)
        .set({
          triage_status: input.triage_status,
          ...(input.linked_ticket_id !== undefined && {
            linked_ticket_id: input.linked_ticket_id,
          }),
          reviewed_by: input.reviewed_by,
          date_updated: input.nowIso,
        })
        .where(eq(mrf.id, feedbackId))
        .returning({
          id: mrf.id,
          triage_status: mrf.triage_status,
          linked_ticket_id: mrf.linked_ticket_id,
          reviewed_by: mrf.reviewed_by,
        });
      if (!updated) return null;
      return {
        id: updated.id,
        triage_status: normalizeTriageStatus(updated.triage_status),
        linked_ticket_id: updated.linked_ticket_id ?? null,
        reviewed_by: updated.reviewed_by ?? null,
      };
    },

    async getTriageStatesBatch(ids) {
      const validIds = [...new Set(ids.filter(isUuid))];
      if (!validIds.length) return {};
      const rows = await db
        .select({
          id: mrf.id,
          triage_status: mrf.triage_status,
          linked_ticket_id: mrf.linked_ticket_id,
        })
        .from(mrf)
        .where(inArray(mrf.id, validIds));

      const out: Record<string, FeedbackTriageState> = Object.create(null);
      for (const r of rows) {
        out[r.id] = {
          triage_status: normalizeTriageStatus(r.triage_status),
          linked_ticket_id: r.linked_ticket_id ?? null,
        };
      }
      return out;
    },
  };
}

/**
 * Staff response-feedback triage routes under `/api/v2/admin/response-feedback` (`staff:feedback`).
 */
export function createFeedbackTriageRoutes(deps: FeedbackTriageRouteDeps) {
  const storage = deps.storage ?? (deps.db ? feedbackTriageStorage(deps.db) : null);
  if (!storage) {
    throw new Error("createFeedbackTriageRoutes requires db or storage");
  }
  const clock = deps.now ?? deps.clock ?? (() => new Date());

  const app = new Hono<Env>();
  const BASE = "/api/v2/admin/response-feedback";

  app.get(`${BASE}/triage-states`, async (c) => {
    const raw = await v.rawRequest(c.req);
    const who = requireUser(c);
    const { query } = v.validateRaw(raw, {
      query: { ids: v.optional(v.str()) },
    });
    const ids = [
      ...new Set(
        (query.ids ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length > MAX_TRIAGE_STATE_IDS) {
      throw new BadRequestError("feedback.too_many_ids", {
        params: { max: MAX_TRIAGE_STATE_IDS },
      });
    }
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:feedback",
      action: "feedback.responses.triage_states",
      detail: { count: ids.length },
      requestId: c.get("requestId"),
    });
    if (!ids.length) return c.json({});
    const states = await storage.getTriageStatesBatch(ids);
    return c.json(states);
  });

  app.patch(`${BASE}/:feedback_id/triage`, async (c) => {
    const raw = await v.rawRequest(c.req);
    const who = requireUser(c);
    const feedbackId = c.req.param("feedback_id");
    const { body, bodySet } = v.validateRaw(raw, {
      body: {
        triage_status: v.literal(FEEDBACK_TRIAGE_STATUSES),
        linked_ticket_id: v.optional(
          v.refine(v.str(), (s) => (isUuid(s) ? null : "Must be a valid UUID")),
        ),
      },
    });
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:feedback",
      action: "feedback.responses.triage",
      targetType: "model_response_feedback",
      targetId: feedbackId,
      detail: {
        triage_status: body.triage_status,
        ...(bodySet.has("linked_ticket_id") && { linked_ticket_id: body.linked_ticket_id }),
      },
      requestId: c.get("requestId"),
    });
    if (!isUuid(feedbackId)) {
      throw new NotFoundError("request.route_not_found", {
        message: "Response feedback entry not found",
      });
    }

    const updated = await storage.updateTriage(feedbackId, {
      triage_status: body.triage_status,
      ...(bodySet.has("linked_ticket_id") && { linked_ticket_id: body.linked_ticket_id }),
      reviewed_by: body.triage_status === "untriaged" ? null : who.directusUserId,
      nowIso: clock().toISOString(),
    });
    if (!updated) {
      throw new NotFoundError("request.route_not_found", {
        message: "Response feedback entry not found",
      });
    }
    return c.json(updated);
  });

  return app;
}
