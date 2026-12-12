import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
// Circular on purpose: org lives in the baseline file, and the foreign key callbacks run
// only after both modules have loaded.
import { org } from "./index";

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const partner_profile = pgTable(
  "partner_profile",
  {
    orgId: uuid("org_id")
      .primaryKey()
      .references(() => org.id, { onDelete: "cascade" }),
    tier: text("tier").notNull().default("registered"),
    status: text("status").notNull().default("active"),
    agreementSignedAt: timestamp("agreement_signed_at", { withTimezone: true }),
    defaultCommissionBps: integer("default_commission_bps").notNull().default(0),
    enablementStage: text("enablement_stage").notNull().default("identified"),
    financingModel: text("financing_model").notNull().default("infra_split"),
    referralCode: text("referral_code").unique(),
    partnerManagerUserId: uuid("partner_manager_user_id"),
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    check(
      "partner_profile_enablement_stage_check",
      sql`${t.enablementStage} IN ('identified', 'signed', 'training', 'first_codelivery', 'repeatable')`,
    ),
    check(
      "partner_profile_financing_model_check",
      sql`${t.financingModel} IN ('infra_split', 'free_training_grant', 'year1_referral', 'reseller_bundle')`,
    ),
  ],
);

export const partner_referral = pgTable(
  "partner_referral",
  {
    id: uuid("id").primaryKey(),
    partnerOrgId: uuid("partner_org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    clientOrgId: uuid("client_org_id").references(() => org.id, { onDelete: "set null" }),
    clientOrgName: text("client_org_name"),
    dealId: uuid("deal_id"),
    kind: text("kind").notNull().default("referral"),
    status: text("status").notNull().default("submitted"),
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("partner_referral_partner_org_id_index").on(t.partnerOrgId)],
);

export const partner_commission_entry = pgTable(
  "partner_commission_entry",
  {
    id: uuid("id").primaryKey(),
    partnerOrgId: uuid("partner_org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    clientOrgId: uuid("client_org_id").references(() => org.id, { onDelete: "set null" }),
    dealId: uuid("deal_id"),
    documentId: uuid("document_id"),
    description: text("description").notNull(),
    grossCents: integer("gross_cents").notNull().default(0),
    rateBps: integer("rate_bps").notNull().default(1500),
    commissionCents: integer("commission_cents").notNull().default(0),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").notNull().default("accrued"),
    payoutReference: text("payout_reference"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [index("partner_commission_entry_partner_org_id_index").on(t.partnerOrgId)],
);
