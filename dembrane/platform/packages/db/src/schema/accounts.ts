import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
// Circular on purpose: org lives in the baseline file, and the foreign key callbacks run
// only after both modules have loaded.
import {
  app_user,
  conversation,
  org,
  org_invite,
  project,
  training_session,
  workspace,
} from "./index";

// Customer accounts: everything between dembrane and one customer
// organisation. Echo owns these rows; sam reads and writes them through the staff API.
// Money is integer cents everywhere, so no total is ever a float.

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/**
 * The published terms, SLA and DPA (dembrane.com/legal), one row per text that changed.
 * Insert-only (trigger in migration 0008): an offer pins rows by id, so a pinned text can
 * never change underneath a signature.
 */
export const legal_text = pgTable(
  "legal_text",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    /** As the page states it ("2.0", "3.0.1"). */
    version: text("version").notNull(),
    effectiveOn: date("effective_on", { mode: "string" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** SHA-256 hex of the body with all whitespace removed: layout changes are not new texts. */
    sha256: text("sha256").notNull(),
    sourceUrl: text("source_url").notNull(),
    createdAt: created(),
  },
  (t) => [
    unique("legal_text_kind_sha256_unique").on(t.kind, t.sha256),
    index("legal_text_kind_created_at_index").on(t.kind, t.createdAt),
    check("legal_text_kind_check", sql`${t.kind} in ('terms', 'sla', 'dpa')`),
  ],
);

/** When each legal page was last checked, so a push refreshes only when that is stale. */
export const legal_text_source = pgTable("legal_text_source", {
  kind: text("kind").primaryKey(),
  url: text("url").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  lastError: text("last_error"),
});

/**
 * The words of an offer template that staff changed (/admin/accounts/offer-templates), one
 * row per template and language. No row means the built-in words (DEFAULT_TEXT in
 * accounts/offer.ts). A draft copies these when it is made, so a change reaches new drafts
 * only, never one already drafted or sent.
 */
export const offer_template = pgTable(
  "offer_template",
  {
    template: text("template").notNull(),
    language: text("language").notNull(),
    kind: text("kind").notNull(),
    greeting: text("greeting").notNull(),
    /** Paragraphs separated by a blank line; "## " starts a heading. */
    intro: text("intro").notNull(),
    closing: text("closing").notNull(),
    /** Description, quantity, unit price and amount, as the table heads them. */
    columns: json("columns").$type<[string, string, string, string]>().notNull(),
    validDays: integer("valid_days").notNull(),
    updatedAt: updated(),
    /** The staff member who changed it last; null for a staff key. */
    updatedBy: uuid("updated_by"),
  },
  (t) => [
    primaryKey({ columns: [t.template, t.language] }),
    check(
      "offer_template_template_check",
      sql`${t.template} in ('subscription', 'event', 'custom')`,
    ),
    check("offer_template_language_check", sql`${t.language} in ('en', 'nl')`),
  ],
);

export const account_deal = pgTable(
  "account_deal",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("plan"),
    stage: text("stage").notNull().default("prospect"),
    motion: text("motion").notNull().default("new_logo"),
    acquisitionChannel: text("acquisition_channel"),
    /** Time of the first recorded win. Reopening or editing never resets it. */
    wonAt: timestamp("won_at", { withTimezone: true }),
    /** Confirmed increase in annual recurring plan revenue, excluding one-off fees. */
    newArrEurCents: integer("new_arr_eur_cents"),
    firstTouchAt: timestamp("first_touch_at", { withTimezone: true }),
    attributedTrainingSessionId: uuid("attributed_training_session_id"),
    ownerUserId: uuid("owner_user_id"),
    expectedValueCents: integer("expected_value_cents"),
    expectedCloseDate: text("expected_close_date"),
    partnerOrgId: uuid("partner_org_id"),
    lostReason: text("lost_reason"),
    notes: text("notes"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("account_deal_org_id_index").on(t.orgId),
    index("account_deal_stage_index").on(t.stage),
    index("account_deal_partner_org_id_index").on(t.partnerOrgId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_deal_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.partnerOrgId],
      foreignColumns: [org.id],
      name: "account_deal_partner_org_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.attributedTrainingSessionId],
      foreignColumns: [training_session.id],
      name: "account_deal_attributed_training_session_id_foreign",
    }).onDelete("set null"),
    check(
      "account_deal_recurring_revenue_check",
      sql`${t.newArrEurCents} is null or (${t.newArrEurCents} >=0 and ${t.kind}='plan' and ${t.motion}<>'renewal')`,
    ),
    index("account_deal_org_won_at_idx").on(t.orgId, t.wonAt).where(sql`${t.kind}='plan'`),
    check("account_deal_motion_check", sql`${t.motion} IN ('new_logo', 'expansion', 'renewal')`),
  ],
);

/**
 * An offer, DPA, invoice or other document. Once sent, what the customer reads is frozen
 * by a trigger (migration 0008): a change is a new document that supersedes this one.
 */
export const account_document = pgTable(
  "account_document",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    dealId: uuid("deal_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    language: text("language").notNull().default("en"),
    version: integer("version").notNull().default(1),
    supersedesId: uuid("supersedes_id"),
    /** Human reference: the offer id on the letterhead, the invoice number. */
    reference: text("reference"),
    /** Offer template (`subscription`, `event`); null for other documents. */
    template: text("template"),
    /** Structured offer (recipient, greeting, lines with bullets), rendered to body and PDF. */
    content: json("content"),
    /** The document's text, for screen readers and search; the PDF is what is signed. */
    body: text("body").notNull(),
    /**
     * The document as a PDF: rendered by echo for offers and text documents at push time,
     * uploaded for anything else. This is what the viewer shows and what gets signed.
     */
    fileKey: text("file_key"),
    pageCount: integer("page_count"),
    /** SHA-256 hex of the PDF as sent (of the body when there is no PDF): what a signature binds. */
    sha256: text("sha256"),
    requiresSignature: boolean("requires_signature").notNull().default(false),
    status: text("status").notNull().default("draft"),
    termsTextId: uuid("terms_text_id"),
    slaTextId: uuid("sla_text_id"),
    dpaTextId: uuid("dpa_text_id"),
    lines: json("lines"),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }),
    vatCents: bigint("vat_cents", { mode: "number" }),
    totalCents: bigint("total_cents", { mode: "number" }),
    currency: text("currency"),
    validUntil: date("valid_until", { mode: "string" }),
    /** Where the deal lives outside echo (the Attio deal id), echoed in every event. */
    externalRef: text("external_ref"),
    /** Invoice mirrors: Exact's id (sam upserts on it), dates, payment state and link. */
    exactId: text("exact_id"),
    issuedOn: date("issued_on", { mode: "string" }),
    dueOn: date("due_on", { mode: "string" }),
    invoiceStatus: text("invoice_status"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paymentUrl: text("payment_url"),
    paymentReference: text("payment_reference"),
    /**
     * Someone other than the customer's admins, named to sign this one document. Once
     * named, only they may sign it, and signing in with a code reaches only this document.
     */
    signerEmail: text("signer_email"),
    signerName: text("signer_name"),
    signerRole: text("signer_role"),
    signerInvitedAt: timestamp("signer_invited_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    declinedAt: timestamp("declined_at", { withTimezone: true }),
    declineReason: text("decline_reason"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("account_document_org_id_index").on(t.orgId),
    index("account_document_deal_id_index").on(t.dealId),
    index("account_document_signer_email_index").on(t.signerEmail),
    unique("account_document_exact_id_unique").on(t.exactId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_document_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.dealId],
      foreignColumns: [account_deal.id],
      name: "account_document_deal_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.supersedesId],
      foreignColumns: [t.id],
      name: "account_document_supersedes_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.termsTextId],
      foreignColumns: [legal_text.id],
      name: "account_document_terms_text_id_foreign",
    }),
    foreignKey({
      columns: [t.slaTextId],
      foreignColumns: [legal_text.id],
      name: "account_document_sla_text_id_foreign",
    }),
    foreignKey({
      columns: [t.dpaTextId],
      foreignColumns: [legal_text.id],
      name: "account_document_dpa_text_id_foreign",
    }),
    check("account_document_kind_check", sql`${t.kind} in ('offer', 'dpa', 'invoice', 'other')`),
    check(
      "account_document_status_check",
      sql`${t.status} in ('draft', 'sent', 'viewed', 'signed', 'declined', 'void')`,
    ),
    check("account_document_language_check", sql`${t.language} in ('en', 'nl')`),
    check(
      "account_document_invoice_status_check",
      sql`${t.invoiceStatus} is null or ${t.invoiceStatus} in ('open', 'paid', 'overdue', 'void')`,
    ),
    check(
      "account_document_currency_check",
      sql`${t.currency} is null or ${t.currency} ~ '^[A-Z]{3}$'`,
    ),
  ],
);

/**
 * One simple electronic signature, or an acceptance the customer gave outside dembrane (their
 * order letter, an email, a signature on paper) that staff recorded with its evidence file.
 * Insert-only: a trigger refuses every update, delete and truncate, so the evidence cannot be
 * edited after the fact. An acceptance outside dembrane is undone only by voiding its
 * document, with a reason on the timeline; the row stays as the record.
 */
export const account_signature = pgTable(
  "account_signature",
  {
    id: uuid("id").primaryKey(),
    documentId: uuid("document_id").notNull(),
    orgId: uuid("org_id").notNull(),
    documentVersion: integer("document_version").notNull(),
    /** Better Auth user id (same as directus_users.id) of the signer; null when accepted outside. */
    signerUserId: uuid("signer_user_id"),
    /** From the document's name and role fields. */
    typedName: text("typed_name").notNull(),
    typedRole: text("typed_role"),
    email: text("email").notNull(),
    organisation: text("organisation").notNull(),
    address: text("address"),
    /** The organisation's VAT number, asked on the Dutch subscription offer. */
    vatNumber: text("vat_number"),
    /** The signer said they may also agree to data processing for the organisation. */
    dpaAuthorised: boolean("dpa_authorised").notNull(),
    sha256: text("sha256").notNull(),
    /** Every field's value as submitted, by field id. */
    fieldValues: json("field_values").notNull(),
    /**
     * `drawn`, `typed` or `uploaded`; `outside` for an acceptance recorded by staff;
     * `presigned` for dembrane's own signature, applied by echo when the document is sent.
     */
    method: text("method").notNull(),
    /**
     * The signature image; null when accepted outside, where the evidence file stands in, and
     * on dembrane's signature applied at sending, which the PDF prints as signed electronically.
     */
    imageKey: text("image_key"),
    imageSha256: text("image_sha256"),
    initialsImageKey: text("initials_image_key"),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    confirmationText: text("confirmation_text").notNull(),
    signedPdfKey: text("signed_pdf_key").notNull(),
    signedPdfSha256: text("signed_pdf_sha256").notNull(),
    /** The language the document was signed in (`en` or `nl`); null on rows from before it was kept. */
    language: text("language"),
    /**
     * Accepted outside dembrane: how (`order_letter`, `email`, `paper`, or for a DPA
     * `own_document`, their own agreement signed). Null for a signature made here.
     */
    outsideVia: text("outside_via"),
    /** The day the customer accepted, as their letter, email or signature dates it. */
    acceptedOn: date("accepted_on", { mode: "string" }),
    /** The evidence as staff uploaded it (PDF, or the email saved as EML) and its SHA-256. */
    evidenceKey: text("evidence_key"),
    evidenceSha256: text("evidence_sha256"),
    evidenceName: text("evidence_name"),
    evidenceType: text("evidence_type"),
    /** Their purchase order or reference for this offer, from their letter or email. */
    customerReference: text("customer_reference"),
    /** The staff member who recorded an acceptance outside dembrane. */
    recordedBy: uuid("recorded_by"),
    /**
     * Whose signature this is on a document that asks for more than one: `customer` (the
     * first, as every document has), `second` (a second signatory of the customer) or
     * `dembrane` (our counter-signature). One row per document and slot.
     */
    slot: text("slot").notNull().default("customer"),
  },
  (t) => [
    unique("account_signature_document_slot_unique").on(t.documentId, t.slot),
    index("account_signature_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.documentId],
      foreignColumns: [account_document.id],
      name: "account_signature_document_id_foreign",
    }),
    check("account_signature_slot_check", sql`${t.slot} in ('customer', 'second', 'dembrane')`),
    check(
      "account_signature_method_check",
      sql`${t.method} in ('drawn', 'typed', 'uploaded', 'outside', 'presigned')`,
    ),
    check(
      "account_signature_outside_check",
      sql`(${t.method} = 'outside') = (${t.outsideVia} is not null) and (${t.outsideVia} is null or (${t.outsideVia} in ('order_letter', 'email', 'paper', 'own_document') and ${t.acceptedOn} is not null and ${t.evidenceKey} is not null and ${t.evidenceSha256} is not null))`,
    ),
    check(
      "account_signature_image_check",
      sql`${t.method} = 'outside' or (${t.method} = 'presigned' and ${t.slot} = 'dembrane') or (${t.signerUserId} is not null and ${t.imageKey} is not null and ${t.imageSha256} is not null)`,
    ),
  ],
);

/**
 * Where the signer fills in and signs, on the document's pages. Position and size are
 * fractions of the page from its top-left corner. Fixed once the document is sent
 * (trigger in migration 0008), so the fields signed are the fields that were shown.
 */
export const account_document_field = pgTable(
  "account_document_field",
  {
    id: uuid("id").primaryKey(),
    documentId: uuid("document_id").notNull(),
    page: integer("page").notNull(),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    width: doublePrecision("width").notNull(),
    height: doublePrecision("height").notNull(),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    required: boolean("required").notNull().default(true),
    signerRole: text("signer_role").notNull().default("signer"),
    /** What a text field asks for (`organisation`, `address`, `vat_number`, `po_number`). */
    key: text("key"),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    index("account_document_field_document_id_index").on(t.documentId),
    foreignKey({
      columns: [t.documentId],
      foreignColumns: [account_document.id],
      name: "account_document_field_document_id_foreign",
    }).onDelete("cascade"),
    check(
      "account_document_field_kind_check",
      sql`${t.kind} in ('signature', 'initials', 'name', 'role', 'date', 'text', 'checkbox')`,
    ),
    check(
      "account_document_field_box_check",
      sql`${t.page} >= 1 and ${t.x} between 0 and 1 and ${t.y} between 0 and 1 and ${t.width} between 0 and 1 and ${t.height} between 0 and 1`,
    ),
  ],
);

export const account_task = pgTable(
  "account_task",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    /**
     * Tasks echo creates carry a code (`sign_offer`, `billing_details`, `sign_dpa`) and its
     * params instead of text, so each reader gets them in their own language. Staff tasks
     * have no code and their own title.
     */
    code: text("code"),
    params: json("params"),
    title: text("title"),
    body: text("body"),
    kind: text("kind").notNull().default("generic"),
    documentId: uuid("document_id"),
    /**
     * A locked task opens when this document is signed; a locked task without one opens
     * when any offer of the organisation is signed (the billing details task).
     */
    unlockOnDocumentId: uuid("unlock_on_document_id"),
    dueOn: date("due_on", { mode: "string" }),
    status: text("status").notNull().default("open"),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    responseText: text("response_text"),
    responseFileKey: text("response_file_key"),
    responseFileName: text("response_file_name"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedBy: uuid("submitted_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by"),
    reviewNote: text("review_note"),
    /**
     * Days this task may wait on the customer before the account's owner is asked to check
     * in, and between later asks; null uses accounts.reminderIntervalDays.
     */
    reminderIntervalDays: integer("reminder_interval_days"),
    nextReminderAt: timestamp("next_reminder_at", { withTimezone: true }),
    remindersSent: integer("reminders_sent").notNull().default(0),
    createdBy: uuid("created_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("account_task_org_id_index").on(t.orgId),
    // The tasks summary counts per organisation by status on every dashboard load.
    index("account_task_org_id_status_index").on(t.orgId, t.status),
    index("account_task_next_reminder_at_index").on(t.nextReminderAt),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_task_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.documentId],
      foreignColumns: [account_document.id],
      name: "account_task_document_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.unlockOnDocumentId],
      foreignColumns: [account_document.id],
      name: "account_task_unlock_on_document_id_foreign",
    }).onDelete("set null"),
    check("account_task_code_or_title_check", sql`${t.code} is not null or ${t.title} is not null`),
    check(
      "account_task_kind_check",
      sql`${t.kind} in ('sign', 'billing_details', 'upload', 'generic')`,
    ),
    check(
      "account_task_status_check",
      sql`${t.status} in ('locked', 'open', 'submitted', 'done', 'changes_requested', 'withdrawn')`,
    ),
    check(
      "account_task_reminder_interval_check",
      sql`${t.reminderIntervalDays} is null or ${t.reminderIntervalDays} between 1 and 365`,
    ),
  ],
);

/** The organisation's timeline: who did what, when. Shown on the staff card. */
export const account_event = pgTable(
  "account_event",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    /** `customer`, `staff` or `system`. */
    actorKind: text("actor_kind").notNull(),
    actorUserId: uuid("actor_user_id"),
    type: text("type").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    detail: json("detail"),
    createdAt: created(),
  },
  (t) => [
    index("account_event_org_id_created_at_index").on(t.orgId, t.createdAt),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_event_org_id_foreign",
    }).onDelete("cascade"),
  ],
);

/**
 * A synthetic demo staff asked echo to make: the input, each step's
 * progress and output, so a retry resumes at the failed step and the status page shows
 * where it is. The research and corpus are kept for review; website text is stored only as
 * the few pages fetched, as evidence.
 */
export const account_demo = pgTable(
  "account_demo",
  {
    id: uuid("id").primaryKey(),
    /** Set by the seed step. */
    orgId: uuid("org_id"),
    status: text("status").notNull().default("queued"),
    input: json("input").notNull(),
    slug: text("slug"),
    /** Per step: status, started and finished times, error. */
    steps: json("steps").notNull(),
    /** Step outputs: pages, research, corpus, seed result, extraction outcome. */
    pages: json("pages"),
    research: json("research"),
    researchMarkdown: text("research_markdown"),
    corpus: json("corpus"),
    seed: json("seed"),
    offerDocumentId: uuid("offer_document_id"),
    /** Increases with each retry; part of the workflow id, so a retry is a new run. */
    attempt: integer("attempt").notNull().default(1),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("account_demo_created_at_index").on(t.createdAt),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_demo_org_id_foreign",
    }).onDelete("set null"),
    check(
      "account_demo_status_check",
      sql`${t.status} in ('queued', 'running', 'draft', 'failed', 'published')`,
    ),
  ],
);

/**
 * The data room's people: one row per person the room knows something about, by address.
 * `accessGrantedAt` set: they read the offer and the DPA, while they also hold an active
 * org_membership, so leaving the organisation ends it with no write here. Null: only
 * labels, for someone in by their role (owner, admin, billing). `orgInviteId`: the
 * invitation this row made, if it made one, withdrawn when the row goes before acceptance.
 */
export const account_room_person = pgTable(
  "account_room_person",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    /** Lowercased. */
    email: text("email").notNull(),
    /** Set when the person has an account, else at acceptance. */
    appUserId: uuid("app_user_id"),
    /** As the inviter typed it; the person's own name wins once they have one. */
    name: text("name").notNull(),
    labels: text("labels").array().notNull().default(sql`'{}'::text[]`),
    other: text("other"),
    accessGrantedAt: timestamp("access_granted_at", { withTimezone: true }),
    invitedBy: uuid("invited_by"),
    orgInviteId: uuid("org_invite_id"),
    labelsAnsweredAt: timestamp("labels_answered_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    unique("account_room_person_org_id_email_unique").on(t.orgId, t.email),
    index("account_room_person_org_id_app_user_id_index").on(t.orgId, t.appUserId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_room_person_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appUserId],
      foreignColumns: [app_user.id],
      name: "account_room_person_app_user_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.invitedBy],
      foreignColumns: [app_user.id],
      name: "account_room_person_invited_by_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.orgInviteId],
      foreignColumns: [org_invite.id],
      name: "account_room_person_org_invite_id_foreign",
    }).onDelete("set null"),
    check(
      "account_room_person_labels_check",
      sql`${t.labels} <@ array['go_ahead', 'rollout', 'it_security', 'privacy_ai', 'contract_purchasing', 'staff_stakeholders']::text[]`,
    ),
    check(
      "account_room_person_other_check",
      sql`${t.other} is null or char_length(${t.other}) <= 80`,
    ),
  ],
);

/** A hint about a label nobody in the room holds yet, waved away for the organisation. */
export const account_room_hint = pgTable(
  "account_room_hint",
  {
    orgId: uuid("org_id").notNull(),
    label: text("label").notNull(),
    dismissedBy: uuid("dismissed_by"),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.label] }),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_room_hint_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.dismissedBy],
      foreignColumns: [app_user.id],
      name: "account_room_hint_dismissed_by_foreign",
    }).onDelete("set null"),
    check(
      "account_room_hint_label_check",
      sql`${t.label} in ('go_ahead', 'it_security', 'privacy_ai', 'contract_purchasing')`,
    ),
  ],
);

export const account_shared_workspace = pgTable(
  "account_shared_workspace",
  {
    orgId: uuid("org_id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    createdBy: uuid("created_by"),
    createdAt: created(),
  },
  (t) => [
    unique("account_shared_workspace_workspace_id_unique").on(t.workspaceId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_shared_workspace_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId],
      foreignColumns: [workspace.id],
      name: "account_shared_workspace_workspace_id_foreign",
    }).onDelete("cascade"),
  ],
);

/**
 * Live read-only shortcut placing one canonical conversation into another project (for example
 * sharing a single internal dembrane sales recording into a client's shared workspace without
 * exposing any sibling recordings from the internal sales project).
 */
export const project_conversation_link = pgTable(
  "project_conversation_link",
  {
    id: uuid("id").primaryKey(),
    projectId: uuid("project_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    linkedBy: uuid("linked_by"),
    createdAt: created(),
  },
  (t) => [
    unique("project_conversation_link_project_conversation_unique").on(
      t.projectId,
      t.conversationId,
    ),
    index("project_conversation_link_project_id_index").on(t.projectId),
    index("project_conversation_link_conversation_id_index").on(t.conversationId),
    foreignKey({
      columns: [t.projectId],
      foreignColumns: [project.id],
      name: "project_conversation_link_project_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.conversationId],
      foreignColumns: [conversation.id],
      name: "project_conversation_link_conversation_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.linkedBy],
      foreignColumns: [app_user.id],
      name: "project_conversation_link_linked_by_foreign",
    }).onDelete("set null"),
  ],
);

export const account_room_item = pgTable(
  "account_room_item",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    dealId: uuid("deal_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    targetId: uuid("target_id"),
    externalUrl: text("external_url"),
    visibleToClient: boolean("visible_to_client").notNull().default(true),
    pinned: boolean("pinned").notNull().default(false),
    position: integer("position").notNull().default(0),
    viewCount: integer("view_count").notNull().default(0),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
    lastViewedByEmail: text("last_viewed_by_email"),
    createdBy: uuid("created_by"),
    createdAt: created(),
  },
  (t) => [
    index("account_room_item_org_id_index").on(t.orgId),
    index("account_room_item_deal_id_index").on(t.dealId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_room_item_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.dealId],
      foreignColumns: [account_deal.id],
      name: "account_room_item_deal_id_foreign",
    }).onDelete("set null"),
  ],
);

export const account_room_view_event = pgTable(
  "account_room_view_event",
  {
    id: uuid("id").primaryKey(),
    roomItemId: uuid("room_item_id").notNull(),
    orgId: uuid("org_id"),
    viewerEmail: text("viewer_email"),
    viewerUserId: uuid("viewer_user_id"),
    durationSeconds: integer("duration_seconds"),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("account_room_view_event_room_item_id_index").on(t.roomItemId),
    index("account_room_view_event_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.roomItemId],
      foreignColumns: [account_room_item.id],
      name: "account_room_view_event_room_item_id_foreign",
    }).onDelete("cascade"),
  ],
);

export const account_compliance_record = pgTable(
  "account_compliance_record",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    framework: text("framework").notNull(),
    status: text("status").notNull().default("not_started"),
    documentId: uuid("document_id"),
    resourceId: uuid("resource_id"),
    pinnedVersionId: uuid("pinned_version_id"),
    pinnedSha256: text("pinned_sha256"),
    pinnedGitCommitSha: text("pinned_git_commit_sha"),
    externalUrl: text("external_url"),
    ownerEmail: text("owner_email"),
    effectiveAt: timestamp("effective_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    notes: text("notes"),
    updatedBy: uuid("updated_by"),
    updatedAt: updated(),
  },
  (t) => [
    index("account_compliance_record_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_compliance_record_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.documentId],
      foreignColumns: [account_document.id],
      name: "account_compliance_record_document_id_foreign",
    }).onDelete("set null"),
  ],
);

export const resource_item = pgTable(
  "resource_item",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull(),
    resourceType: text("resource_type").notNull(),
    visibility: text("visibility").notNull().default("room_member"),
    orgId: uuid("org_id"),
    audiences: text("audiences").array().notNull().default(sql`'{}'::text[]`),
    complianceFrameworks: text("compliance_frameworks")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ownerEmail: text("owner_email").notNull(),
    contractSignable: boolean("contract_signable").notNull().default(false),
    defaultInRoom: boolean("default_in_room").notNull().default(true),
    publishToTrustPage: boolean("publish_to_trust_page").notNull().default(false),
    publicSection: text("public_section").notNull().default("assessments"),
    assetKind: text("asset_kind").notNull().default("document"),
    editorialStage: text("editorial_stage").notNull().default("published"),
    externalUrl: text("external_url"),
    partnerKitEligible: boolean("partner_kit_eligible").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(100),
    archived: boolean("archived").notNull().default(false),
    createdBy: uuid("created_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    unique("resource_item_slug_unique").on(t.slug),
    index("resource_item_visibility_index").on(t.visibility),
    index("resource_item_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "resource_item_org_id_foreign",
    }).onDelete("cascade"),
    check(
      "resource_item_type_check",
      sql`${t.resourceType} in ('legal', 'assessment', 'checklist', 'security', 'commercial', 'template')`,
    ),
    check(
      "resource_item_visibility_check",
      sql`${t.visibility} in ('public', 'room_member', 'org_specific', 'staff_only')`,
    ),
    check(
      "resource_item_org_scope_check",
      sql`(${t.visibility} <> 'org_specific') OR (${t.orgId} IS NOT NULL)`,
    ),
    check(
      "resource_item_public_section_check",
      sql`${t.publicSection} in ('legal', 'assessments', 'security', 'templates')`,
    ),
    check(
      "resource_item_asset_kind_check",
      sql`${t.assetKind} IN ('document', 'video', 'article', 'deck', 'training_pack')`,
    ),
    check(
      "resource_item_editorial_stage_check",
      sql`${t.editorialStage} IN ('idea', 'draft', 'review', 'published', 'distributed')`,
    ),
  ],
);

export const resource_draft = pgTable(
  "resource_draft",
  {
    resourceId: uuid("resource_id").notNull(),
    locale: text("locale").notNull().default("en"),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    bodyMarkdown: text("body_markdown").notNull(),
    attachmentFileKey: text("attachment_file_key"),
    attachmentMime: text("attachment_mime"),
    attachmentName: text("attachment_name"),
    plannedVersion: text("planned_version").notNull().default("1.0"),
    plannedEffectiveDate: date("planned_effective_date"),
    releaseNotes: text("release_notes").notNull().default(""),
    updatedBy: uuid("updated_by"),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.resourceId, t.locale], name: "resource_draft_resource_id_locale_pk" }),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "resource_draft_resource_id_foreign",
    }).onDelete("cascade"),
    check("resource_draft_locale_check", sql`${t.locale} in ('en', 'nl', 'de', 'fr')`),
  ],
);

export const resource_version = pgTable(
  "resource_version",
  {
    id: uuid("id").primaryKey(),
    resourceId: uuid("resource_id").notNull(),
    locale: text("locale").notNull().default("en"),
    version: text("version").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    bodyMarkdown: text("body_markdown").notNull(),
    renderedHtml: text("rendered_html").notNull(),
    sha256: text("sha256").notNull(),
    attachmentFileKey: text("attachment_file_key"),
    attachmentMime: text("attachment_mime"),
    attachmentName: text("attachment_name"),
    effectiveDate: date("effective_date"),
    releaseNotes: text("release_notes").notNull().default(""),
    publishedBy: uuid("published_by"),
    publishedByEmail: text("published_by_email"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    gitMirrorRepo: text("git_mirror_repo"),
    gitMirrorBranch: text("git_mirror_branch"),
    gitMirrorPath: text("git_mirror_path"),
    gitCommitSha: text("git_commit_sha"),
    gitCommitMessage: text("git_commit_message"),
  },
  (t) => [
    unique("resource_version_resource_locale_version_unique").on(t.resourceId, t.locale, t.version),
    index("resource_version_resource_locale_published_index").on(
      t.resourceId,
      t.locale,
      t.publishedAt,
    ),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "resource_version_resource_id_foreign",
    }).onDelete("restrict"),
    check("resource_version_locale_check", sql`${t.locale} in ('en', 'nl', 'de', 'fr')`),
  ],
);

export const resource_active_pointer = pgTable(
  "resource_active_pointer",
  {
    resourceId: uuid("resource_id").notNull(),
    locale: text("locale").notNull(),
    currentVersionId: uuid("current_version_id").notNull(),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({
      columns: [t.resourceId, t.locale],
      name: "resource_active_pointer_resource_id_locale_pk",
    }),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "resource_active_pointer_resource_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.currentVersionId],
      foreignColumns: [resource_version.id],
      name: "resource_active_pointer_current_version_id_foreign",
    }).onDelete("restrict"),
    check("resource_active_pointer_locale_check", sql`${t.locale} in ('en', 'nl', 'de', 'fr')`),
  ],
);

export const account_room_resource_override = pgTable(
  "account_room_resource_override",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    resourceId: uuid("resource_id").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    pinned: boolean("pinned").notNull().default(false),
    position: integer("position"),
    pinnedVersionId: uuid("pinned_version_id"),
    audienceOverride: text("audience_override").array(),
    staffNote: text("staff_note"),
    updatedBy: uuid("updated_by"),
    updatedAt: updated(),
  },
  (t) => [
    unique("account_room_resource_override_org_resource_unique").on(t.orgId, t.resourceId),
    index("account_room_resource_override_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_room_resource_override_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "account_room_resource_override_resource_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.pinnedVersionId],
      foreignColumns: [resource_version.id],
      name: "account_room_resource_override_pinned_version_id_foreign",
    }).onDelete("restrict"),
  ],
);

export const account_resource_share_link = pgTable(
  "account_resource_share_link",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    resourceId: uuid("resource_id").notNull(),
    pinnedVersionId: uuid("pinned_version_id"),
    locale: text("locale").notNull().default("en"),
    tokenHash: text("token_hash").notNull(),
    recipientHintEmail: text("recipient_hint_email"),
    createdBy: uuid("created_by"),
    createdByEmail: text("created_by_email"),
    allowDownload: boolean("allow_download").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    viewCount: integer("view_count").notNull().default(0),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [
    unique("account_resource_share_link_token_hash_unique").on(t.tokenHash),
    index("account_resource_share_link_org_id_index").on(t.orgId),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_resource_share_link_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "account_resource_share_link_resource_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.pinnedVersionId],
      foreignColumns: [resource_version.id],
      name: "account_resource_share_link_pinned_version_id_foreign",
    }).onDelete("restrict"),
  ],
);

export const account_resource_open = pgTable(
  "account_resource_open",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    resourceId: uuid("resource_id"),
    documentId: uuid("document_id"),
    versionId: uuid("version_id"),
    viewerUserId: uuid("viewer_user_id"),
    viewerEmail: text("viewer_email").notNull(),
    viewerName: text("viewer_name"),
    viewerLabels: text("viewer_labels").array().notNull().default(sql`'{}'::text[]`),
    shareLinkId: uuid("share_link_id"),
    openCount: integer("open_count").notNull().default(1),
    totalDurationSeconds: integer("total_duration_seconds").notNull().default(0),
    firstOpenedAt: timestamp("first_opened_at", { withTimezone: true }).notNull().defaultNow(),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("account_resource_open_org_id_index").on(t.orgId),
    index("account_resource_open_resource_id_index").on(t.resourceId),
    index("account_resource_open_document_id_index").on(t.documentId),
    index("account_resource_open_last_opened_at_index").on(t.lastOpenedAt),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_resource_open_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.resourceId],
      foreignColumns: [resource_item.id],
      name: "account_resource_open_resource_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.documentId],
      foreignColumns: [account_document.id],
      name: "account_resource_open_document_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.versionId],
      foreignColumns: [resource_version.id],
      name: "account_resource_open_version_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.viewerUserId],
      foreignColumns: [app_user.id],
      name: "account_resource_open_viewer_user_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.shareLinkId],
      foreignColumns: [account_resource_share_link.id],
      name: "account_resource_open_share_link_id_foreign",
    }).onDelete("set null"),
  ],
);

export const account_room_config = pgTable(
  "account_room_config",
  {
    orgId: uuid("org_id").primaryKey(),
    headline: text("headline"),
    welcomeNote: text("welcome_note"),
    dealId: uuid("deal_id"),
    showComplianceStrip: boolean("show_compliance_strip").notNull().default(true),
    accountLeadUserId: uuid("account_lead_user_id"),
    accountLeadName: text("account_lead_name"),
    accountLeadEmail: text("account_lead_email"),
    bookingUrl: text("booking_url"),
    updatedBy: uuid("updated_by"),
    updatedAt: updated(),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "account_room_config_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.dealId],
      foreignColumns: [account_deal.id],
      name: "account_room_config_deal_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.accountLeadUserId],
      foreignColumns: [app_user.id],
      name: "account_room_config_account_lead_user_id_fkey",
    }).onDelete("set null"),
    index("account_room_config_account_lead_user_id_index").on(t.accountLeadUserId),
  ],
);
