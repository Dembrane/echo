import { madeForDemo, staffGuestTakesNoSeat } from "@dembrane/access";
import { effectiveMembersFromRows, seatUserIds } from "@dembrane/billing";
import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { pyRound } from "@dembrane/legacy-shape";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { billingRollup } from "./rollup";
import { staffStorage } from "./storage";

const {
  account_document,
  account_event,
  app_user,
  billing_account,
  org,
  org_membership,
  workspace,
  workspace_membership,
} = schema;

export type LedgerSource = "invoice_document" | "subscription_payment";
export type LedgerChannel = "mollie" | "peppol" | "manual";
export type LedgerStatus = "draft" | "open" | "paid" | "overdue" | "void";

export interface BillingAccountSnapshot {
  readonly id: string;
  readonly label: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly workspace_id: string | null;
  readonly tier: string;
  readonly status: string | null;
  readonly payment_mode: string;
  readonly billing_period: string | null;
  readonly percent_discount: number | null;
  readonly type_discount: string | null;
  readonly tier_expires_at: string | null;
  readonly provisioned_seats: number | null;
  readonly mollie_customer_id: string | null;
  readonly mollie_subscription_id: string | null;
  readonly peppol_id: string | null;
  readonly invoice_delivery: string | null;
  readonly workspace_count: number;
  readonly billable_seats: number;
  readonly at_or_near_cap?: boolean | undefined;
  readonly forecast_overage_eur?: number | undefined;
}

export interface BillingUsageRollupSnapshot {
  readonly forecast_overage_eur: number;
  readonly at_or_near_cap_count: number;
}

export interface InvoiceDocumentSnapshot {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly deal_id: string | null;
  readonly reference: string | null;
  readonly status: string;
  readonly invoice_status: string | null;
  readonly subtotal_cents: number | null;
  readonly total_cents: number | null;
  readonly currency: string | null;
  readonly issued_on: string | null;
  readonly due_on: string | null;
  readonly paid_at: string | null;
  readonly sent_at: string | null;
  readonly voided_at: string | null;
  readonly created_at: string;
  readonly payment_url: string | null;
  readonly payment_reference: string | null;
  readonly peppol_id: string | null;
  readonly invoice_delivery: string | null;
  readonly reminded_at: string | null;
  readonly reminder_count?: number | undefined;
}

export interface RecordInvoiceReminderInput {
  readonly invoiceId: string;
  readonly orgId: string | null;
  readonly source: LedgerSource;
  readonly invoiceNumber: string | null;
  readonly note: string | null;
  readonly staffUserId: string;
  readonly now: Date;
}

export interface StaffBillingLedgerStorage {
  listBillingAccounts(): Promise<BillingAccountSnapshot[]>;
  getUsageRollupSummary?(now: Date): Promise<BillingUsageRollupSnapshot>;
  listInvoiceDocuments(opts?: {
    readonly orgId?: string | undefined;
  }): Promise<InvoiceDocumentSnapshot[]>;
  getInvoiceDocument(invoiceId: string): Promise<InvoiceDocumentSnapshot | null>;
  listPaymentReminders(paymentIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  listPaymentReminderCounts?(paymentIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  recordInvoiceReminder(input: RecordInvoiceReminderInput): Promise<void>;
}

/**
 * Drizzle-backed storage for staff billing metrics, unified cross-channel invoice ledger,
 * and dunning reminder audit events.
 */
export function staffBillingLedgerStorage(db: Db): StaffBillingLedgerStorage {
  async function loadOrgDeliveryMap(
    orgIds: readonly string[],
  ): Promise<ReadonlyMap<string, { peppol_id: string | null; invoice_delivery: string | null }>> {
    if (orgIds.length === 0) return new Map();
    const rows = await db
      .select({
        org_id: billing_account.org_id,
        peppol_id: billing_account.peppol_id,
        invoice_delivery: billing_account.invoice_delivery,
      })
      .from(billing_account)
      .where(and(inArray(billing_account.org_id, [...orgIds]), isNull(billing_account.deleted_at)))
      .orderBy(asc(billing_account.id));

    const out = new Map<string, { peppol_id: string | null; invoice_delivery: string | null }>();
    for (const row of rows) {
      if (!row.org_id) continue;
      const prev = out.get(row.org_id);
      if (!prev || row.invoice_delivery === "peppol" || row.peppol_id) {
        out.set(row.org_id, {
          peppol_id: row.peppol_id ?? prev?.peppol_id ?? null,
          invoice_delivery: row.invoice_delivery ?? prev?.invoice_delivery ?? null,
        });
      }
    }
    return out;
  }

  async function loadReminderStats(
    subjectType: "document" | "payment",
    subjectIds: readonly string[],
  ): Promise<ReadonlyMap<string, { reminded_at: string; reminder_count: number }>> {
    if (subjectIds.length === 0) return new Map();
    const rows = await db
      .select({
        subjectId: account_event.subjectId,
        createdAt: account_event.createdAt,
      })
      .from(account_event)
      .where(
        and(
          eq(account_event.type, "invoice.reminded"),
          eq(account_event.subjectType, subjectType),
          inArray(account_event.subjectId, [...subjectIds]),
        ),
      )
      .orderBy(desc(account_event.createdAt), desc(account_event.id));

    const out = new Map<string, { reminded_at: string; reminder_count: number }>();
    for (const row of rows) {
      if (!row.subjectId) continue;
      const existing = out.get(row.subjectId);
      if (!existing) {
        out.set(row.subjectId, {
          reminded_at: row.createdAt.toISOString(),
          reminder_count: 1,
        });
      } else {
        existing.reminder_count += 1;
      }
    }
    return out;
  }

  function mapDocumentRow(
    row: {
      id: string;
      orgId: string;
      orgName: string | null;
      dealId: string | null;
      reference: string | null;
      status: string;
      invoiceStatus: string | null;
      subtotalCents: number | null;
      totalCents: number | null;
      currency: string | null;
      issuedOn: string | null;
      dueOn: string | null;
      paidAt: Date | null;
      sentAt: Date | null;
      voidedAt: Date | null;
      createdAt: Date;
      paymentUrl: string | null;
      paymentReference: string | null;
    },
    delivery: { peppol_id: string | null; invoice_delivery: string | null } | undefined,
    reminder: { reminded_at: string; reminder_count: number } | undefined,
  ): InvoiceDocumentSnapshot {
    return {
      id: row.id,
      org_id: row.orgId,
      org_name: row.orgName ?? "",
      deal_id: row.dealId,
      reference: row.reference,
      status: row.status,
      invoice_status: row.invoiceStatus,
      subtotal_cents: row.subtotalCents,
      total_cents: row.totalCents,
      currency: row.currency,
      issued_on: row.issuedOn,
      due_on: row.dueOn,
      paid_at: row.paidAt ? row.paidAt.toISOString() : null,
      sent_at: row.sentAt ? row.sentAt.toISOString() : null,
      voided_at: row.voidedAt ? row.voidedAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
      payment_url: row.paymentUrl,
      payment_reference: row.paymentReference,
      peppol_id: delivery?.peppol_id ?? null,
      invoice_delivery: delivery?.invoice_delivery ?? null,
      reminded_at: reminder?.reminded_at ?? null,
      reminder_count: reminder?.reminder_count ?? 0,
    };
  }

  return {
    async listBillingAccounts() {
      const [accounts, workspaces] = await Promise.all([
        db
          .select({
            id: billing_account.id,
            label: billing_account.label,
            org_id: billing_account.org_id,
            workspace_id: billing_account.workspace_id,
            tier: billing_account.tier,
            status: billing_account.status,
            payment_mode: billing_account.payment_mode,
            billing_period: billing_account.billing_period,
            percent_discount: billing_account.percent_discount,
            type_discount: billing_account.type_discount,
            tier_expires_at: billing_account.tier_expires_at,
            provisioned_seats: billing_account.provisioned_seats,
            mollie_customer_id: billing_account.mollie_customer_id,
            mollie_subscription_id: billing_account.mollie_subscription_id,
            peppol_id: billing_account.peppol_id,
            invoice_delivery: billing_account.invoice_delivery,
          })
          .from(billing_account)
          .where(isNull(billing_account.deleted_at))
          .orderBy(asc(billing_account.id)),
        db
          .select({
            id: workspace.id,
            org_id: workspace.org_id,
            billing_account_id: workspace.billing_account_id,
            visibility: workspace.visibility,
            settings: workspace.settings,
          })
          .from(workspace)
          .where(isNull(workspace.deleted_at))
          .orderBy(asc(workspace.id)),
      ]);

      const wsIds = workspaces.map((w) => w.id);
      const orgIds = [
        ...new Set(
          [...accounts.map((a) => a.org_id), ...workspaces.map((w) => w.org_id)].filter(
            (id): id is string => Boolean(id),
          ),
        ),
      ];

      const [orgs, wsMembers, orgMembers] = await Promise.all([
        orgIds.length === 0
          ? Promise.resolve([])
          : db
              .select({ id: org.id, name: org.name })
              .from(org)
              .where(inArray(org.id, orgIds))
              .orderBy(asc(org.id)),
        wsIds.length === 0
          ? Promise.resolve([])
          : db
              .select({
                workspace_id: workspace_membership.workspace_id,
                user_id: workspace_membership.user_id,
                role: workspace_membership.role,
                source: workspace_membership.source,
                created_at: workspace_membership.created_at,
                custom_policies: workspace_membership.custom_policies,
              })
              .from(workspace_membership)
              .where(
                and(
                  inArray(workspace_membership.workspace_id, wsIds),
                  isNull(workspace_membership.deleted_at),
                ),
              )
              .orderBy(asc(workspace_membership.id)),
        orgIds.length === 0
          ? Promise.resolve([])
          : db
              .select({
                org_id: org_membership.org_id,
                user_id: org_membership.user_id,
                role: org_membership.role,
                created_at: org_membership.created_at,
                custom_policies: org_membership.custom_policies,
              })
              .from(org_membership)
              .where(and(inArray(org_membership.org_id, orgIds), isNull(org_membership.deleted_at)))
              .orderBy(asc(org_membership.id)),
      ]);

      const userIds = [
        ...new Set(
          [...wsMembers.map((m) => m.user_id), ...orgMembers.map((m) => m.user_id)].filter(Boolean),
        ),
      ];
      const users =
        userIds.length === 0
          ? []
          : await db
              .select({ id: app_user.id, email: app_user.email })
              .from(app_user)
              .where(inArray(app_user.id, userIds));

      const orgNameById = new Map(orgs.map((o) => [o.id, o.name]));
      const emailByUser = new Map(users.map((u) => [u.id, u.email]));

      const directByWs = new Map<string, typeof wsMembers>();
      for (const m of wsMembers) {
        const list = directByWs.get(m.workspace_id) ?? [];
        list.push(m);
        directByWs.set(m.workspace_id, list);
      }

      const orgMembersByOrg = new Map<string, typeof orgMembers>();
      for (const m of orgMembers) {
        const list = orgMembersByOrg.get(m.org_id) ?? [];
        list.push(m);
        orgMembersByOrg.set(m.org_id, list);
      }

      const inOrganisation = new Set(orgMembers.map((m) => `${m.org_id}:${m.user_id}`));
      const wsByAccount = new Map<string, typeof workspaces>();
      for (const ws of workspaces) {
        const list = wsByAccount.get(ws.billing_account_id) ?? [];
        list.push(ws);
        wsByAccount.set(ws.billing_account_id, list);
      }

      return accounts.map((acc) => {
        const accountWorkspaces = wsByAccount.get(acc.id) ?? [];
        const pooledSeats = new Set<string>();
        for (const ws of accountWorkspaces) {
          if (madeForDemo(ws.settings)) continue;
          const effective = effectiveMembersFromRows(
            ws,
            directByWs.get(ws.id) ?? [],
            orgMembersByOrg.get(ws.org_id) ?? [],
          ).filter(
            (m) =>
              m.source !== "direct" ||
              !staffGuestTakesNoSeat(
                emailByUser.get(m.user_id),
                inOrganisation.has(`${ws.org_id}:${m.user_id}`),
              ),
          );
          for (const uid of seatUserIds(effective)) {
            pooledSeats.add(uid);
          }
        }
        const resolvedOrgId = acc.org_id ?? accountWorkspaces[0]?.org_id ?? null;
        const seatCount =
          pooledSeats.size > 0 ? pooledSeats.size : Math.max(acc.provisioned_seats ?? 0, 1);

        return {
          id: acc.id,
          label: acc.label,
          org_id: resolvedOrgId,
          org_name: resolvedOrgId ? (orgNameById.get(resolvedOrgId) ?? null) : null,
          workspace_id: acc.workspace_id,
          tier: acc.tier || "free",
          status: acc.status,
          payment_mode: acc.payment_mode || "none",
          billing_period: acc.billing_period,
          percent_discount: acc.percent_discount,
          type_discount: acc.type_discount,
          tier_expires_at: acc.tier_expires_at,
          provisioned_seats: acc.provisioned_seats,
          mollie_customer_id: acc.mollie_customer_id,
          mollie_subscription_id: acc.mollie_subscription_id,
          peppol_id: acc.peppol_id,
          invoice_delivery: acc.invoice_delivery,
          workspace_count: accountWorkspaces.length,
          billable_seats: seatCount,
        };
      });
    },

    async listInvoiceDocuments(opts) {
      const conditions = [eq(account_document.kind, "invoice")];
      if (opts?.orgId) {
        conditions.push(eq(account_document.orgId, opts.orgId));
      }

      const rows = await db
        .select({
          id: account_document.id,
          orgId: account_document.orgId,
          orgName: org.name,
          dealId: account_document.dealId,
          reference: account_document.reference,
          status: account_document.status,
          invoiceStatus: account_document.invoiceStatus,
          subtotalCents: account_document.subtotalCents,
          totalCents: account_document.totalCents,
          currency: account_document.currency,
          issuedOn: account_document.issuedOn,
          dueOn: account_document.dueOn,
          paidAt: account_document.paidAt,
          sentAt: account_document.sentAt,
          voidedAt: account_document.voidedAt,
          createdAt: account_document.createdAt,
          paymentUrl: account_document.paymentUrl,
          paymentReference: account_document.paymentReference,
        })
        .from(account_document)
        .leftJoin(org, eq(org.id, account_document.orgId))
        .where(and(...conditions))
        .orderBy(desc(account_document.createdAt), asc(account_document.id));

      const orgIds = [...new Set(rows.map((r) => r.orgId))];
      const docIds = rows.map((r) => r.id);
      const [deliveryByOrg, remindersByDoc] = await Promise.all([
        loadOrgDeliveryMap(orgIds),
        loadReminderStats("document", docIds),
      ]);

      return rows.map((row) =>
        mapDocumentRow(row, deliveryByOrg.get(row.orgId), remindersByDoc.get(row.id)),
      );
    },

    async getInvoiceDocument(invoiceId) {
      const [row] = await db
        .select({
          id: account_document.id,
          orgId: account_document.orgId,
          orgName: org.name,
          dealId: account_document.dealId,
          reference: account_document.reference,
          status: account_document.status,
          invoiceStatus: account_document.invoiceStatus,
          subtotalCents: account_document.subtotalCents,
          totalCents: account_document.totalCents,
          currency: account_document.currency,
          issuedOn: account_document.issuedOn,
          dueOn: account_document.dueOn,
          paidAt: account_document.paidAt,
          sentAt: account_document.sentAt,
          voidedAt: account_document.voidedAt,
          createdAt: account_document.createdAt,
          paymentUrl: account_document.paymentUrl,
          paymentReference: account_document.paymentReference,
        })
        .from(account_document)
        .leftJoin(org, eq(org.id, account_document.orgId))
        .where(and(eq(account_document.id, invoiceId), eq(account_document.kind, "invoice")));

      if (!row) return null;
      const [deliveryByOrg, remindersByDoc] = await Promise.all([
        loadOrgDeliveryMap([row.orgId]),
        loadReminderStats("document", [row.id]),
      ]);
      return mapDocumentRow(row, deliveryByOrg.get(row.orgId), remindersByDoc.get(row.id));
    },

    async listPaymentReminders(paymentIds) {
      const stats = await loadReminderStats("payment", paymentIds);
      const out = new Map<string, string>();
      for (const [id, entry] of stats) {
        out.set(id, entry.reminded_at);
      }
      return out;
    },

    async listPaymentReminderCounts(paymentIds) {
      const stats = await loadReminderStats("payment", paymentIds);
      const out = new Map<string, number>();
      for (const [id, entry] of stats) {
        out.set(id, entry.reminder_count);
      }
      return out;
    },

    async getUsageRollupSummary(now) {
      const rollup = await billingRollup(staffStorage(db), now, 0);
      const atOrNearCapCount = rollup.accounts.filter((a) =>
        a.workspaces.some((w) => w.at_cap || w.approaching_cap),
      ).length;
      const rowOverageEur = rollup.rows.reduce(
        (sum, r) => sum + (r.hour_overage_eur ?? 0) + (r.seat_overage_eur ?? 0),
        0,
      );
      return {
        forecast_overage_eur: pyRound(rollup.total_overage_eur || rowOverageEur, 2),
        at_or_near_cap_count: atOrNearCapCount,
      };
    },

    async recordInvoiceReminder(input) {
      await db.transaction(async (tx) => {
        if (input.source === "invoice_document") {
          await tx
            .update(account_document)
            .set({ updatedAt: input.now })
            .where(eq(account_document.id, input.invoiceId));
        }

        if (input.orgId) {
          await tx.insert(account_event).values({
            id: newId(),
            orgId: input.orgId,
            actorKind: "staff",
            actorUserId: input.staffUserId,
            type: "invoice.reminded",
            subjectType: input.source === "invoice_document" ? "document" : "payment",
            subjectId: input.invoiceId,
            detail: {
              invoice_number: input.invoiceNumber,
              reminded_at: input.now.toISOString(),
              ...(input.note ? { note: input.note } : {}),
            },
            createdAt: input.now,
          });
        }
      });
    },
  };
}
