import { TIERS } from "@dembrane/access";
import { ConflictError, isUuid, newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import {
  MESSAGE_VISIBILITIES,
  type MessageVisibility,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  type TicketCategory,
  type TicketStatus,
} from "./model";
import { waitingSinceOf } from "./storage";
import { storedAs } from "./transitions";

const {
  support_ticket: ticket,
  support_label: label,
  support_ticket_label: ticketLabel,
  support_macro: macro,
  app_user: appUser,
  directus_users: directusUsers,
  org,
  workspace,
  org_membership: orgMembership,
  billing_account: billingAccount,
  training_license: trainingLicense,
  model_response_feedback: responseFeedback,
  account_shared_workspace: sharedWorkspace,
} = schema;

export const TICKET_PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const SLA_HOURS_BY_PRIORITY: Readonly<Record<TicketPriority, number>> = {
  urgent: 2,
  high: 4,
  normal: 24,
  low: 72,
};

export function computeDefaultSlaDueAt(priority: TicketPriority, baseIso: string): string {
  const baseMs = new Date(baseIso).getTime();
  const originMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
  return new Date(originMs + SLA_HOURS_BY_PRIORITY[priority] * 3_600_000).toISOString();
}

export interface SupportLabelItem {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
}

export interface SupportLabelRecord extends SupportLabelItem {
  readonly created_at: string;
}

export interface TicketParityMeta {
  readonly priority: TicketPriority;
  readonly snoozed_until: string | null;
  readonly sla_due_at: string | null;
  readonly labels: SupportLabelItem[];
}

export interface TicketTriageTarget {
  readonly id: string;
  readonly priority: TicketPriority;
  readonly snoozed_until: string | null;
  readonly sla_due_at: string | null;
  readonly waiting_since: string | null;
}

export interface UpdateTicketTriagePatch {
  readonly priority?: TicketPriority;
  readonly snoozed_until?: string | null;
  readonly sla_due_at?: string | null;
  readonly label_ids?: readonly string[];
}

export interface BulkUpdateTicketsInput {
  readonly ticket_ids: readonly string[];
  readonly priority?: TicketPriority;
  readonly category?: TicketCategory | null;
  readonly add_label_id?: string;
  readonly snoozed_until?: string | null;
  readonly nowIso: string;
}

export interface SupportMacroRecord {
  readonly id: string;
  readonly shortcut: string;
  readonly title: string;
  readonly body: string;
  readonly visibility: MessageVisibility;
  readonly set_category: TicketCategory | null;
  readonly set_priority: TicketPriority | null;
  readonly set_status: TicketStatus | null;
  readonly created_by: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CreateSupportMacroInput {
  readonly id: string;
  readonly shortcut: string;
  readonly title: string;
  readonly body: string;
  readonly visibility: MessageVisibility;
  readonly set_category: TicketCategory | null;
  readonly set_priority: TicketPriority | null;
  readonly set_status: TicketStatus | null;
  readonly created_by: string | null;
  readonly nowIso: string;
}

export interface UpdateSupportMacroPatch {
  readonly shortcut?: string;
  readonly title?: string;
  readonly body?: string;
  readonly visibility?: MessageVisibility;
  readonly set_category?: TicketCategory | null;
  readonly set_priority?: TicketPriority | null;
  readonly set_status?: TicketStatus | null;
}

export interface DefaultMacroSeedSpec {
  readonly shortcut: string;
  readonly title: string;
  readonly body: string;
  readonly visibility: MessageVisibility;
  readonly set_category: TicketCategory | null;
  readonly set_priority: TicketPriority | null;
  readonly set_status: TicketStatus | null;
}

export const DEFAULT_SUPPORT_MACROS: readonly DefaultMacroSeedSpec[] = [
  {
    shortcut: "/ack",
    title: "Acknowledge request",
    body: "Thanks for reaching out to dembrane support. We have received your message and are looking into this now. We will follow up here shortly.",
    visibility: "public",
    set_category: null,
    set_priority: null,
    set_status: "waiting_on_customer",
  },
  {
    shortcut: "/dpa",
    title: "Send DPA and privacy details",
    body: "You can review and sign the dembrane Data Processing Agreement (DPA) and security documentation in your organisation settings, or at https://dembrane.com/legal. Let us know if your privacy team needs anything else.",
    visibility: "public",
    set_category: "question",
    set_priority: null,
    set_status: "waiting_on_customer",
  },
  {
    shortcut: "/cap",
    title: "Explain free recording cap and upgrade",
    body: "Your workspace has reached the free plan recording allowance. An organisation admin can upgrade the plan from Billing settings, or reply here if you would like us to set up a trial or managed offer.",
    visibility: "public",
    set_category: "billing",
    set_priority: null,
    set_status: "waiting_on_customer",
  },
  {
    shortcut: "/resolved",
    title: "Confirm resolution and close",
    body: "This should now be resolved on your side. We are marking this ticket as resolved, and you can reply here anytime to reopen it if anything else comes up.",
    visibility: "public",
    set_category: null,
    set_priority: null,
    set_status: "resolved",
  },
];

export interface CustomerCardRequester {
  readonly user_id: string;
  /** What Person 360 is keyed on; null when the requester never onboarded. */
  readonly app_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string | null;
  readonly certified: boolean;
  readonly cert_expires_at: string | null;
}

export interface CustomerCardOrganisation {
  readonly org_id: string;
  readonly name: string;
  readonly tier: string;
  readonly is_partner: boolean;
  readonly shared_workspace_id: string | null;
  readonly workspace_count: number;
}

export interface CustomerCardNegativeFeedback {
  readonly id: string;
  readonly created_at: string | null;
  readonly reasons: string[];
  readonly comment: string | null;
}

export interface SupportCustomerCard {
  readonly requester: CustomerCardRequester;
  readonly organisation: CustomerCardOrganisation | null;
  readonly recent_negative_feedback: CustomerCardNegativeFeedback[];
  readonly open_ticket_count: number;
  readonly resolved_ticket_count: number;
}

export interface SupportStaffParityStorage {
  listLabels(): Promise<SupportLabelRecord[]>;
  getLabelsByIds(labelIds: readonly string[]): Promise<SupportLabelItem[]>;
  createLabel(input: {
    id: string;
    slug: string;
    name: string;
    color: string | null;
    nowIso: string;
  }): Promise<SupportLabelRecord>;
  deleteLabel(labelId: string): Promise<boolean>;

  getTicketTriageTarget(ticketId: string): Promise<TicketTriageTarget | null>;
  getTicketMeta(ticketId: string): Promise<TicketParityMeta | null>;
  getTicketsMetaBatch(ticketIds: readonly string[]): Promise<Record<string, TicketParityMeta>>;
  updateTicketTriage(ticketId: string, patch: UpdateTicketTriagePatch): Promise<TicketParityMeta>;

  bulkUpdateTickets(
    input: BulkUpdateTicketsInput,
  ): Promise<{ updated_count: number; ticket_ids: string[] }>;

  listMacrosWithAutoSeed(nowIso: string): Promise<SupportMacroRecord[]>;
  createMacro(input: CreateSupportMacroInput): Promise<SupportMacroRecord>;
  updateMacro(
    macroId: string,
    patch: UpdateSupportMacroPatch,
    nowIso: string,
  ): Promise<SupportMacroRecord | null>;
  deleteMacro(macroId: string): Promise<boolean>;

  getCustomerCard(ticketId: string, now: Date): Promise<SupportCustomerCard | null>;
}

function pgErrorCode(err: unknown): string | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i++) {
    const rec = cur as { code?: unknown; cause?: unknown; error?: unknown };
    if (typeof rec.code === "string") return rec.code;
    cur = rec.cause ?? rec.error;
  }
  return null;
}

function normalizePriority(raw: string | null | undefined): TicketPriority {
  const hit = TICKET_PRIORITIES.find((p) => p === raw);
  return hit ?? "normal";
}

function normalizeVisibility(raw: string | null | undefined): MessageVisibility {
  const hit = MESSAGE_VISIBILITIES.find((v) => v === raw);
  return hit ?? "public";
}

function normalizeCategory(raw: string | null | undefined): TicketCategory | null {
  if (!raw) return null;
  return TICKET_CATEGORIES.find((c) => c === raw) ?? null;
}

function normalizeTicketStatus(raw: string | null | undefined): TicketStatus | null {
  if (!raw) return null;
  return TICKET_STATUSES.find((s) => s === raw) ?? null;
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function mapMacroRow(r: typeof macro.$inferSelect): SupportMacroRecord {
  return {
    id: r.id,
    shortcut: r.shortcut,
    title: r.title,
    body: r.body,
    visibility: normalizeVisibility(r.visibility),
    set_category: normalizeCategory(r.setCategory),
    set_priority: r.setPriority ? normalizePriority(r.setPriority) : null,
    set_status: normalizeTicketStatus(r.setStatus),
    created_by: r.createdBy ?? null,
    created_at: r.createdAt.toISOString(),
    updated_at: r.updatedAt.toISOString(),
  };
}

/** The highest of an org's billing tiers, by the canonical tier order; unknown tiers rank lowest. */
function bestOrgTier(tiers: readonly string[]): string {
  const rank = (t: string) => (TIERS as readonly string[]).indexOf(t);
  return tiers.reduce((best, t) => (rank(t) > rank(best) ? t : best), "free");
}

const waitingSinceSql = waitingSinceOf("support_ticket");

export function supportStaffParityStorage(db: Db): SupportStaffParityStorage {
  async function labelsByTicketIds(
    c: Db | Parameters<Parameters<Db["transaction"]>[0]>[0],
    ids: readonly string[],
  ): Promise<Map<string, SupportLabelItem[]>> {
    const result = new Map<string, SupportLabelItem[]>();
    if (!ids.length) return result;
    const rows = await c
      .select({
        ticketId: ticketLabel.ticketId,
        id: label.id,
        slug: label.slug,
        name: label.name,
        color: label.color,
      })
      .from(ticketLabel)
      .innerJoin(label, eq(label.id, ticketLabel.labelId))
      .where(inArray(ticketLabel.ticketId, [...ids]))
      .orderBy(asc(label.name), asc(label.slug));

    for (const r of rows) {
      let list = result.get(r.ticketId);
      if (!list) {
        list = [];
        result.set(r.ticketId, list);
      }
      list.push({
        id: r.id,
        slug: r.slug,
        name: r.name,
        color: r.color ?? null,
      });
    }
    return result;
  }

  return {
    async listLabels() {
      const rows = await db
        .select()
        .from(label)
        .orderBy(asc(label.name), asc(label.slug), asc(label.id));
      return rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        color: r.color ?? null,
        created_at: r.createdAt.toISOString(),
      }));
    },

    async getLabelsByIds(labelIds) {
      const validIds = [...new Set(labelIds.filter(isUuid))];
      if (!validIds.length) return [];
      const rows = await db
        .select({
          id: label.id,
          slug: label.slug,
          name: label.name,
          color: label.color,
        })
        .from(label)
        .where(inArray(label.id, validIds))
        .orderBy(asc(label.name), asc(label.slug));
      return rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        color: r.color ?? null,
      }));
    },

    async createLabel(input) {
      try {
        const [created] = await db
          .insert(label)
          .values({
            id: input.id,
            slug: input.slug,
            name: input.name,
            color: input.color,
            createdAt: new Date(input.nowIso),
          })
          .returning();
        if (!created) throw new Error("Failed to insert support_label");
        return {
          id: created.id,
          slug: created.slug,
          name: created.name,
          color: created.color ?? null,
          created_at: created.createdAt.toISOString(),
        };
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("support.duplicate_id", {
            message: "A label with this slug already exists",
          });
        }
        throw err;
      }
    },

    async deleteLabel(labelId) {
      const deleted = await db
        .delete(label)
        .where(eq(label.id, labelId))
        .returning({ id: label.id });
      return deleted.length > 0;
    },

    async getTicketTriageTarget(ticketId) {
      if (!isUuid(ticketId)) return null;
      const [row] = await db
        .select({
          id: ticket.id,
          priority: ticket.priority,
          snoozedUntil: ticket.snoozedUntil,
          slaDueAt: ticket.slaDueAt,
          waitingSince: sql<Date | string | null>`${waitingSinceSql}`,
        })
        .from(ticket)
        .where(eq(ticket.id, ticketId));
      if (!row) return null;
      return {
        id: row.id,
        priority: normalizePriority(row.priority),
        snoozed_until: toIsoOrNull(row.snoozedUntil),
        sla_due_at: toIsoOrNull(row.slaDueAt),
        waiting_since: toIsoOrNull(row.waitingSince),
      };
    },

    async getTicketMeta(ticketId) {
      if (!isUuid(ticketId)) return null;
      const [row] = await db
        .select({
          id: ticket.id,
          priority: ticket.priority,
          snoozedUntil: ticket.snoozedUntil,
          slaDueAt: ticket.slaDueAt,
        })
        .from(ticket)
        .where(eq(ticket.id, ticketId));
      if (!row) return null;
      const labelsMap = await labelsByTicketIds(db, [row.id]);
      return {
        priority: normalizePriority(row.priority),
        snoozed_until: toIsoOrNull(row.snoozedUntil),
        sla_due_at: toIsoOrNull(row.slaDueAt),
        labels: labelsMap.get(row.id) ?? [],
      };
    },

    async getTicketsMetaBatch(ticketIds) {
      const validIds = [...new Set(ticketIds.filter(isUuid))];
      if (!validIds.length) return {};
      const [rows, labelsMap] = await Promise.all([
        db
          .select({
            id: ticket.id,
            priority: ticket.priority,
            snoozedUntil: ticket.snoozedUntil,
            slaDueAt: ticket.slaDueAt,
          })
          .from(ticket)
          .where(inArray(ticket.id, validIds)),
        labelsByTicketIds(db, validIds),
      ]);
      const out: Record<string, TicketParityMeta> = Object.create(null);
      for (const r of rows) {
        out[r.id] = {
          priority: normalizePriority(r.priority),
          snoozed_until: toIsoOrNull(r.snoozedUntil),
          sla_due_at: toIsoOrNull(r.slaDueAt),
          labels: labelsMap.get(r.id) ?? [],
        };
      }
      return out;
    },

    async updateTicketTriage(ticketId, patch) {
      return db.transaction(async (tx) => {
        const hasColumnChanges =
          patch.priority !== undefined ||
          patch.snoozed_until !== undefined ||
          patch.sla_due_at !== undefined;

        // Triage is not part of the versioned ticket: a reply sent right after keeps its version.
        if (hasColumnChanges) {
          await tx
            .update(ticket)
            .set({
              ...(patch.priority !== undefined && { priority: patch.priority }),
              ...(patch.snoozed_until !== undefined && {
                snoozedUntil: patch.snoozed_until ? new Date(patch.snoozed_until) : null,
              }),
              ...(patch.sla_due_at !== undefined && {
                slaDueAt: patch.sla_due_at ? new Date(patch.sla_due_at) : null,
              }),
            })
            .where(eq(ticket.id, ticketId));
        }

        if (patch.label_ids !== undefined) {
          await tx.delete(ticketLabel).where(eq(ticketLabel.ticketId, ticketId));
          const uniqueLabelIds = [...new Set(patch.label_ids)];
          if (uniqueLabelIds.length > 0) {
            await tx
              .insert(ticketLabel)
              .values(uniqueLabelIds.map((labelId) => ({ ticketId, labelId })))
              .onConflictDoNothing();
          }
        }

        const [updated] = await tx
          .select({
            id: ticket.id,
            priority: ticket.priority,
            snoozedUntil: ticket.snoozedUntil,
            slaDueAt: ticket.slaDueAt,
          })
          .from(ticket)
          .where(eq(ticket.id, ticketId));
        if (!updated) throw new Error(`Ticket ${ticketId} disappeared during triage update`);
        const labelsMap = await labelsByTicketIds(tx, [ticketId]);
        return {
          priority: normalizePriority(updated.priority),
          snoozed_until: toIsoOrNull(updated.snoozedUntil),
          sla_due_at: toIsoOrNull(updated.slaDueAt),
          labels: labelsMap.get(ticketId) ?? [],
        };
      });
    },

    async bulkUpdateTickets(input) {
      const validIds = [...new Set(input.ticket_ids.filter(isUuid))];
      if (!validIds.length) return { updated_count: 0, ticket_ids: [] };

      return db.transaction(async (tx) => {
        const existingRows = await tx
          .select({ id: ticket.id })
          .from(ticket)
          .where(inArray(ticket.id, validIds));
        const targetIds = existingRows.map((r) => r.id);
        if (!targetIds.length) return { updated_count: 0, ticket_ids: [] };

        // Category is on the versioned ticket; priority and snooze are triage and are not.
        const versioned = {
          ...(input.category !== undefined && { category: input.category }),
        };
        const hasVersioned = Object.keys(versioned).length > 0;
        if (input.priority !== undefined || input.snoozed_until !== undefined || hasVersioned) {
          await tx
            .update(ticket)
            .set({
              ...(input.priority !== undefined && {
                priority: input.priority,
                slaDueAt: sql`(${waitingSinceSql}) + make_interval(hours => ${SLA_HOURS_BY_PRIORITY[input.priority]})`,
              }),
              ...(input.snoozed_until !== undefined && {
                snoozedUntil: input.snoozed_until ? new Date(input.snoozed_until) : null,
              }),
              ...versioned,
              ...(hasVersioned && { version: sql`${ticket.version} + 1` }),
            })
            .where(inArray(ticket.id, targetIds));
        }

        if (input.add_label_id) {
          const labelId = input.add_label_id;
          await tx
            .insert(ticketLabel)
            .values(targetIds.map((ticketId) => ({ ticketId, labelId })))
            .onConflictDoNothing();
        }

        return { updated_count: targetIds.length, ticket_ids: targetIds };
      });
    },

    async listMacrosWithAutoSeed(nowIso) {
      let rows = await db.select().from(macro).orderBy(asc(macro.shortcut), asc(macro.id));
      if (rows.length === 0) {
        const nowDate = new Date(nowIso);
        await db
          .insert(macro)
          .values(
            DEFAULT_SUPPORT_MACROS.map((spec) => ({
              id: newId(),
              shortcut: spec.shortcut,
              title: spec.title,
              body: spec.body,
              visibility: spec.visibility,
              setCategory: spec.set_category,
              setPriority: spec.set_priority,
              setStatus: spec.set_status,
              createdBy: null,
              createdAt: nowDate,
              updatedAt: nowDate,
            })),
          )
          .onConflictDoNothing({ target: macro.shortcut });
        rows = await db.select().from(macro).orderBy(asc(macro.shortcut), asc(macro.id));
      }
      return rows.map(mapMacroRow);
    },

    async createMacro(input) {
      try {
        const nowDate = new Date(input.nowIso);
        const [created] = await db
          .insert(macro)
          .values({
            id: input.id,
            shortcut: input.shortcut,
            title: input.title,
            body: input.body,
            visibility: input.visibility,
            setCategory: input.set_category,
            setPriority: input.set_priority,
            setStatus: input.set_status,
            createdBy: input.created_by,
            createdAt: nowDate,
            updatedAt: nowDate,
          })
          .returning();
        if (!created) throw new Error("Failed to insert support_macro");
        return mapMacroRow(created);
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("support.duplicate_id", {
            message: "A macro with this shortcut already exists",
          });
        }
        throw err;
      }
    },

    async updateMacro(macroId, patch, nowIso) {
      try {
        const [updated] = await db
          .update(macro)
          .set({
            ...(patch.shortcut !== undefined && { shortcut: patch.shortcut }),
            ...(patch.title !== undefined && { title: patch.title }),
            ...(patch.body !== undefined && { body: patch.body }),
            ...(patch.visibility !== undefined && { visibility: patch.visibility }),
            ...(patch.set_category !== undefined && { setCategory: patch.set_category }),
            ...(patch.set_priority !== undefined && { setPriority: patch.set_priority }),
            ...(patch.set_status !== undefined && { setStatus: patch.set_status }),
            updatedAt: new Date(nowIso),
          })
          .where(eq(macro.id, macroId))
          .returning();
        return updated ? mapMacroRow(updated) : null;
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("support.duplicate_id", {
            message: "A macro with this shortcut already exists",
          });
        }
        throw err;
      }
    },

    async deleteMacro(macroId) {
      const deleted = await db
        .delete(macro)
        .where(eq(macro.id, macroId))
        .returning({ id: macro.id });
      return deleted.length > 0;
    },

    async getCustomerCard(ticketId, now) {
      if (!isUuid(ticketId)) return null;
      const [t] = await db
        .select({
          id: ticket.id,
          orgId: ticket.orgId,
          workspaceId: ticket.workspaceId,
          requesterUserId: ticket.requesterUserId,
          openedBy: ticket.openedBy,
        })
        .from(ticket)
        .where(eq(ticket.id, ticketId));
      if (!t) return null;

      const rawUserId = t.requesterUserId ?? t.openedBy;

      let directusRow: {
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
      } | null = null;
      let appUserRow: {
        id: string;
        directus_user_id: string | null;
        display_name: string | null;
        email: string | null;
      } | null = null;

      if (rawUserId && isUuid(rawUserId)) {
        const [[du], [auByDirectus]] = await Promise.all([
          db
            .select({
              id: directusUsers.id,
              first_name: directusUsers.first_name,
              last_name: directusUsers.last_name,
              email: directusUsers.email,
            })
            .from(directusUsers)
            .where(eq(directusUsers.id, rawUserId)),
          db
            .select({
              id: appUser.id,
              directus_user_id: appUser.directus_user_id,
              display_name: appUser.display_name,
              email: appUser.email,
            })
            .from(appUser)
            .where(eq(appUser.directus_user_id, rawUserId)),
        ]);
        directusRow = du ?? null;
        appUserRow = auByDirectus ?? null;

        if (!appUserRow) {
          const [auById] = await db
            .select({
              id: appUser.id,
              directus_user_id: appUser.directus_user_id,
              display_name: appUser.display_name,
              email: appUser.email,
            })
            .from(appUser)
            .where(eq(appUser.id, rawUserId));
          appUserRow = auById ?? null;
          if (!directusRow && appUserRow?.directus_user_id) {
            const [du2] = await db
              .select({
                id: directusUsers.id,
                first_name: directusUsers.first_name,
                last_name: directusUsers.last_name,
                email: directusUsers.email,
              })
              .from(directusUsers)
              .where(eq(directusUsers.id, appUserRow.directus_user_id));
            directusRow = du2 ?? null;
          }
        }
      }

      const directusUserId = directusRow?.id ?? appUserRow?.directus_user_id ?? rawUserId;
      const appUserId = appUserRow?.id ?? null;

      // Certification lookup via training_license
      let certified = false;
      let certExpiresAt: string | null = null;
      if (appUserId) {
        const licenses = await db
          .select({
            status: trainingLicense.status,
            expires_at: trainingLicense.expires_at,
            completed_at: trainingLicense.completed_at,
          })
          .from(trainingLicense)
          .where(eq(trainingLicense.app_user_id, appUserId))
          .orderBy(desc(trainingLicense.expires_at), desc(trainingLicense.completed_at));

        const nowMs = now.getTime();
        for (const lic of licenses) {
          if ((lic.status ?? "active") !== "active") continue;
          const expIso = toIsoOrNull(lic.expires_at);
          if (!expIso) {
            certified = true;
            certExpiresAt = null;
            break;
          }
          if (new Date(expIso).getTime() > nowMs) {
            certified = true;
            certExpiresAt = expIso;
            break;
          }
          if (!certExpiresAt) certExpiresAt = expIso;
        }
      }

      const fullDirectusName = [directusRow?.first_name, directusRow?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();
      const email = appUserRow?.email ?? directusRow?.email ?? null;
      const displayName =
        appUserRow?.display_name?.trim() || fullDirectusName || email?.split("@")[0] || null;

      const requester: CustomerCardRequester = {
        user_id: directusUserId ?? appUserId ?? "",
        app_user_id: appUserId,
        display_name: displayName,
        email,
        certified,
        cert_expires_at: certExpiresAt,
      };

      // Resolve organisation (from ticket.orgId, else workspace.org_id, else primary org_membership)
      let resolvedOrgId = t.orgId;
      if (!resolvedOrgId && t.workspaceId) {
        const [ws] = await db
          .select({ orgId: workspace.org_id })
          .from(workspace)
          .where(and(eq(workspace.id, t.workspaceId), isNull(workspace.deleted_at)));
        resolvedOrgId = ws?.orgId ?? null;
      }
      if (!resolvedOrgId && appUserId) {
        const [mem] = await db
          .select({ orgId: orgMembership.org_id })
          .from(orgMembership)
          .innerJoin(org, and(eq(org.id, orgMembership.org_id), isNull(org.deleted_at)))
          .where(and(eq(orgMembership.user_id, appUserId), isNull(orgMembership.deleted_at)))
          .orderBy(asc(orgMembership.created_at))
          .limit(1);
        resolvedOrgId = mem?.orgId ?? null;
      }

      let organisation: CustomerCardOrganisation | null = null;
      if (resolvedOrgId) {
        const [orgRow] = await db
          .select({
            id: org.id,
            name: org.name,
            is_partner: org.is_partner,
          })
          .from(org)
          .where(and(eq(org.id, resolvedOrgId), isNull(org.deleted_at)));

        if (orgRow) {
          const [accounts, [sharedWs], [wsCountRow]] = await Promise.all([
            db
              .select({ tier: billingAccount.tier })
              .from(billingAccount)
              .where(and(eq(billingAccount.org_id, orgRow.id), isNull(billingAccount.deleted_at))),
            db
              .select({ workspaceId: sharedWorkspace.workspaceId })
              .from(sharedWorkspace)
              .where(eq(sharedWorkspace.orgId, orgRow.id)),
            db
              .select({ count: sql<number>`count(*)::int` })
              .from(workspace)
              .where(and(eq(workspace.org_id, orgRow.id), isNull(workspace.deleted_at))),
          ]);

          organisation = {
            org_id: orgRow.id,
            name: orgRow.name,
            tier: bestOrgTier(accounts.map((a) => a.tier)),
            is_partner: Boolean(orgRow.is_partner),
            shared_workspace_id: sharedWs?.workspaceId ?? null,
            workspace_count: wsCountRow?.count ?? 0,
          };
        }
      }

      // Recent negative model_response_feedback
      let recentNegativeFeedback: CustomerCardNegativeFeedback[] = [];
      if (directusUserId && isUuid(directusUserId)) {
        const fbRows = await db
          .select({
            id: responseFeedback.id,
            date_created: responseFeedback.date_created,
            reasons: responseFeedback.reasons,
            reason: responseFeedback.reason,
            comment: responseFeedback.comment,
          })
          .from(responseFeedback)
          .where(
            and(eq(responseFeedback.user_id, directusUserId), eq(responseFeedback.rating, "down")),
          )
          .orderBy(desc(responseFeedback.date_created))
          .limit(5);

        recentNegativeFeedback = fbRows.map((r) => ({
          id: r.id,
          created_at: toIsoOrNull(r.date_created),
          reasons: Array.isArray(r.reasons)
            ? r.reasons.map(String)
            : r.reason
              ? [String(r.reason)]
              : [],
          comment: r.comment ?? null,
        }));
      }

      // Open & resolved ticket counts for requester (or org fallback when internal/unassigned requester)
      const resolvedStatuses = storedAs("resolved");
      let openTicketCount = 0;
      let resolvedTicketCount = 0;

      const ownerPredicate =
        directusUserId && isUuid(directusUserId)
          ? eq(ticket.requesterUserId, directusUserId)
          : resolvedOrgId
            ? eq(ticket.orgId, resolvedOrgId)
            : null;

      if (ownerPredicate) {
        const [counts] = await db
          .select({
            openCount: sql<number>`count(*) filter (where ${notInArray(ticket.status, resolvedStatuses)})::int`,
            resolvedCount: sql<number>`count(*) filter (where ${inArray(ticket.status, resolvedStatuses)})::int`,
          })
          .from(ticket)
          .where(and(ownerPredicate, ne(ticket.kind, "internal"), ne(ticket.scope, "internal")));
        openTicketCount = counts?.openCount ?? 0;
        resolvedTicketCount = counts?.resolvedCount ?? 0;
      }

      return {
        requester,
        organisation,
        recent_negative_feedback: recentNegativeFeedback,
        open_ticket_count: openTicketCount,
        resolved_ticket_count: resolvedTicketCount,
      };
    },
  };
}
