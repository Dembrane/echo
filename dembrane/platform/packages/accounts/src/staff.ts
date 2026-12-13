import { type EmailTemplate, sendEmail } from "@dembrane/account";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
  ValidationError,
} from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import {
  customerAuthorNames,
  openTicket,
  postMessage,
  resolveTicket,
  STAFF_VIEWER,
  type Ticket,
  type ViewerFacts,
} from "@dembrane/support";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { assertPersonSends, staffOrg } from "./access";
import { renderOffer } from "./annex";
import { type BillToInput, checkBillTo } from "./bill-to";
import {
  documentDetail,
  fileBytes,
  type Person,
  setSigner,
  signedBytes,
  visibleTicket,
} from "./customer";
import { type DealStage, dealMilestones, dealStage } from "./deal-stage";
import { type AccountsDeps, type Conn, isStaffEmail, isUuid, supportEmail } from "./deps";
import {
  changeDraft,
  draftReviewId,
  fieldProblems,
  sha256Hex,
  storePdf,
  storeRendered,
  writeFields,
} from "./documents";
import { accountManagerPayload, documentPayload, emit, orgPayload } from "./events";
import { releaseSignerInvite } from "./invite";
import { customerSignUrl, invoiceWaits, staffDocumentUrl, uninvoicedOffers } from "./invoice";
import { checkInvoicePlan, type InvoicePlan } from "./invoice-plan";
import { legalForPush } from "./legal/store";
import { charged, fitsVatTreatment, requireAmounts, type VatTreatment } from "./money";
import {
  type Amendment,
  type BillingUnit,
  type DembraneSigner,
  type Language,
  type OfferAnnex,
  type OfferContent,
  type OfferItem,
  type OfferTemplate,
  type OfferTemplateText,
  type OfferText,
  offerText,
  offerTitle,
  offerTotals,
  type SecondSigner,
  validUntil,
} from "./offer";
import { type Change, draftText, templateText } from "./offer-template";
import {
  ensureOnboardingTasks,
  isOnboardingCode,
  type OnboardingCode,
  withdrawOnboarding,
} from "./onboarding";
import { type ChooseMode, checkOptions } from "./options";
import { voidAcceptance } from "./outside";
import { type PlacedField, pageCountOf, textPdf } from "./pdf";
import { dembraneSignature, offerSignature, recordDembraneSignature } from "./presign";
import { releaseHeldContacts } from "./prospect";
import { accountRecipients } from "./recipients";
import { openDpa } from "./signing";
import { type DocumentRow, type LegalRow, type OrgRow, store } from "./storage";
import { billingComplete, createTask, ensureBillingTask, settleTask, type TaskKind } from "./tasks";
import {
  billingView,
  documentSummary,
  eventView,
  fieldView,
  staffBase,
  taskView,
  ticketHeader,
  ticketView,
} from "./views";

type Actor = { kind: "staff"; userId: string };
const actorOf = (who: Signed): Actor => ({ kind: "staff", userId: who.directusUserId });

export async function listAccounts(
  d: AccountsDeps,
  q: {
    stage: string | null;
    deal_stage?: DealStage | null;
    q: string | null;
    limit: number;
    offset: number;
  },
) {
  // The deal stage is read, not stored, so filtering on it reads every account and pages
  // after; accounts are the organisations sales works with, a short list.
  const byDeal = Boolean(q.deal_stage);
  const rows = await store.accountList(
    d.db,
    byDeal ? { ...q, limit: 2000, offset: 0, accountsOnly: true } : q,
  );
  const facts = await store.stageFacts(
    d.db,
    rows.map((r) => r.id),
  );
  const accounts = rows.map((r) => {
    // The first billing account is the organisation's, as store.billing reads it.
    const billing = facts.billing.find((b) => b.org_id === r.id) ?? null;
    const stageFacts = {
      isAccount: r.stage !== null,
      documents: facts.documents.filter((x) => x.orgId === r.id),
      billingComplete: billingComplete(billing),
      billingAt:
        facts.billingSaved.find((b) => b.orgId === r.id)?.at ?? billing?.updated_at ?? null,
    };
    return {
      ...r,
      stage: r.stage as "prospect" | "customer" | "churned" | null,
      deal_stage: dealStage(stageFacts),
      milestones: dealMilestones(stageFacts),
      created_at: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
  });
  return {
    accounts: byDeal
      ? accounts.filter((a) => a.deal_stage === q.deal_stage).slice(q.offset, q.offset + q.limit)
      : accounts,
    limit: q.limit,
    offset: q.offset,
  };
}

/** The organisation card: everything staff and sam need about one account. */
export async function accountCard(d: AccountsDeps, who: Signed, orgId: string) {
  const org = await staffOrg(d, orgId);
  const [docs, sigs, tasks, tickets, ticketCounts, billing, members, usage, events] =
    await Promise.all([
      store.documents(d.db, org.id),
      store.signatures(d.db, org.id),
      store.tasks(d.db, org.id),
      who.isStaff && who.authKind !== "staff_api_key" ? store.accountQuestions(d.db, org.id) : [],
      store.ticketCounts(d.db, org.id),
      store.billing(d.db, org.id),
      store.members(d.db, org.id),
      store.usage(d.db, org.id),
      store.events(d.db, org.id, 200),
    ]);
  const asked = await store.eventSubjects(d.db, org.id, "invoice.requested");
  const pricing = org.origin_pricing_configuration_id
    ? await store.pricingById(d.db, org.origin_pricing_configuration_id)
    : null;
  const manager = billing?.account_manager_id
    ? await store.appUser(d.db, billing.account_manager_id)
    : null;
  const invites = await d.db
    .select({
      email: schema.org_invite.email,
      role: schema.org_invite.role,
      expires_at: schema.org_invite.expires_at,
    })
    .from(schema.org_invite)
    .where(
      and(
        eq(schema.org_invite.org_id, org.id),
        eq(schema.org_invite.purpose, "membership"),
        isNull(schema.org_invite.accepted_at),
        isNull(schema.org_invite.deleted_at),
        gt(schema.org_invite.expires_at, d.now().toISOString()),
      ),
    );
  const demo = events.find((e) => e.type === "demo.seeded");
  const staffNames = await store.userNames(
    d.db,
    events.flatMap((e) => (e.actorKind === "staff" && e.actorUserId ? [e.actorUserId] : [])),
  );
  const projectNames = await projectNamesOf(d.db, events);
  const stageFacts = {
    isAccount: org.account_stage !== null,
    documents: docs,
    billingComplete: billingComplete(billing),
    // Events come newest first; the billing row also changes with the plan.
    billingAt:
      events.find((e) => e.type === "billing_details.updated")?.createdAt ??
      billing?.updated_at ??
      null,
  };
  return {
    organisation: {
      id: org.id,
      name: org.name,
      account_stage: org.account_stage as "prospect" | "customer" | "churned" | null,
      deal_stage: dealStage(stageFacts),
      milestones: dealMilestones(stageFacts),
      created_at: org.created_at ? new Date(org.created_at).toISOString() : null,
    },
    account_manager: manager
      ? { id: manager.id, email: manager.email, name: manager.display_name }
      : null,
    billing: billingView(billing),
    needs_form: pricing
      ? {
          id: pricing.id,
          reference: pricing.reference,
          status: pricing.status,
          email: pricing.email,
          answers: pricing.answers_raw,
          config: pricing.config,
          booking_status: pricing.booking_status,
          booking_uid: pricing.booking_uid,
        }
      : null,
    demo: demo ? demo.detail : null,
    members: members.map((m) => ({
      app_user_id: m.appUserId,
      email: m.email,
      name: m.name,
      role: m.role,
      since: m.since ? new Date(m.since).toISOString() : null,
    })),
    pending_invites: invites.map((i) => ({
      ...i,
      expires_at: new Date(i.expires_at).toISOString(),
    })),
    usage,
    documents: docs.map((x) =>
      documentSummary(
        x,
        sigs.find((s) => s.documentId === x.id) ?? null,
        d.settings.company,
        staffBase(org.id),
      ),
    ),
    // Nothing waits where nobody is asked: without sam taking the messages no request goes.
    invoice_waits: d.settings.offerMessages
      ? uninvoicedOffers(docs, asked).flatMap((x) => {
          const sig = sigs.find((s) => s.documentId === x.id);
          const waits = sig ? invoiceWaits(x, sig, billing, docs) : [];
          return waits.length ? [{ document_id: x.id, waits_for: waits }] : [];
        })
      : [],
    tasks: tasks.map((t) => taskView(t, docs)),
    tickets: tickets.map((t) => ({
      ...ticketHeader(t),
      summary_only: true as const,
      messages: [],
    })),
    open_tickets: ticketCounts.open,
    total_tickets: ticketCounts.total,
    timeline: events.map((e) => {
      const view = eventView(e, staffNames);
      const name =
        e.subjectType === "project" && e.subjectId ? projectNames.get(e.subjectId) : null;
      return name
        ? { ...view, detail: { ...(view.detail as object | null), project_name: name } }
        : view;
    }),
    dembrane_signer: await defaultSigner(d),
  };
}

/** The names of the projects the events are about, so a project's change reads with its name. */
async function projectNamesOf(
  db: Conn,
  events: readonly { subjectType: string | null; subjectId: string | null }[],
): Promise<Map<string, string>> {
  const ids = events.flatMap((e) =>
    e.subjectType === "project" && e.subjectId && isUuid(e.subjectId) ? [e.subjectId] : [],
  );
  if (!ids.length) return new Map();
  const rows = await db
    .select({ id: schema.project.id, name: schema.project.name })
    .from(schema.project)
    .where(inArray(schema.project.id, [...new Set(ids)]));
  return new Map(rows.flatMap((r) => (r.name?.trim() ? [[r.id, r.name.trim()] as const] : [])));
}

/** Who signs a new offer for dembrane unless staff choose another: the configured signatory. */
async function defaultSigner(d: AccountsDeps): Promise<DembraneSigner | null> {
  const s = await dembraneSignature(d, d.db, d.now());
  return s && { name: s.name, role: s.role, email: s.email };
}

/**
 * The account side for any organisation (a free-tier signup, a customer who never had a
 * demo): its stage, its own billing account, and for a customer the billing details task,
 * so offers and tasks can be pushed to it like to any prospect.
 */
export async function enableAccount(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: { stage: "prospect" | "customer" | "churned"; language: Language },
) {
  const org = await staffOrg(d, orgId);
  const nowIso = d.now().toISOString();
  await d.db.transaction(async (tx) => {
    await store.updateOrg(tx, org.id, { account_stage: input.stage, updated_at: nowIso });
    if (!(await store.billing(tx, org.id)))
      await store.insertBilling(tx, {
        id: newId(),
        org_id: org.id,
        tier: "free",
        payment_mode: "none",
        created_by: who.appUserId,
        created_at: nowIso,
        updated_at: nowIso,
      });
    // A prospect gets the billing details task with its first offer, not before.
    if (input.stage !== "prospect") await ensureBillingTask(d, tx, org.id, who.directusUserId);
    // Enabling is staff saying the customer may use their account now.
    await releaseHeldContacts(tx, org.id, d.now());
    await emit(d, tx, {
      orgId: org.id,
      actor: actorOf(who),
      type: "account.enabled",
      detail: { stage: input.stage, previous: org.account_stage },
    });
  });
  return accountCard(d, who, org.id);
}

export async function updateAccount(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  patch: {
    account_stage?: string | undefined;
    account_manager_id?: string | null | undefined;
    invoice_delivery?: "peppol" | "email" | null | undefined;
  },
) {
  const org = await staffOrg(d, orgId);
  const now = d.now();
  await d.db.transaction(async (tx) => {
    if (patch.account_stage !== undefined)
      await store.updateOrg(tx, org.id, {
        account_stage: patch.account_stage,
        updated_at: now.toISOString(),
      });
    if (patch.account_manager_id !== undefined) {
      if (patch.account_manager_id !== null) {
        const user = isUuid(patch.account_manager_id)
          ? await store.appUser(tx, patch.account_manager_id)
          : null;
        if (!user) throw new BadRequestError("billing.account_manager_not_found");
        if (!isStaffEmail(user.email))
          throw new BadRequestError("billing.account_manager_not_staff");
      }
      const account = await store.billing(tx, org.id);
      if (!account) throw new ConflictError("billing.no_billing_account");
      await store.updateBilling(tx, account.id, {
        account_manager_id: patch.account_manager_id,
        updated_at: now.toISOString(),
      });
    }
    if (patch.invoice_delivery !== undefined) {
      const account = await store.billing(tx, org.id);
      if (!account) throw new ConflictError("billing.no_billing_account");
      // Email and Peppol are what Exact sends itself, so another way written earlier no longer applies.
      await store.updateBilling(tx, account.id, {
        invoice_delivery: patch.invoice_delivery,
        invoice_portal: null,
        updated_at: now.toISOString(),
      });
    }
    await emit(d, tx, {
      orgId: org.id,
      actor: actorOf(who),
      type: "account.updated",
      detail: patch as Record<string, unknown>,
    });
  });
  return accountCard(d, who, org.id);
}

// ── documents ───────────────────────────────────────────────────────────

export interface PushOfferInput {
  readonly template: OfferTemplate;
  readonly language: Language;
  readonly offer_name: string;
  readonly person_name: string | null;
  readonly attention: string | null;
  readonly reference: string | null;
  readonly title: string | null;
  readonly currency: string;
  readonly date: string | null;
  readonly items: readonly OfferItem[];
  /** Words over the template's; on a change absent keeps the draft's, null the template's. */
  readonly text?: Change<OfferText> | null | undefined;
  /** Absent: the template's; on a change, the draft's. */
  readonly valid_days?: number | null | undefined;
  /** Absent means Dutch VAT on the lines. */
  readonly vat_treatment?: VatTreatment;
  /** Subscription offers: absent means seats. */
  readonly billing_unit?: BillingUnit | undefined;
  /** Custom offers only. */
  readonly amendments?: readonly Amendment[];
  /** The customer's own terms for data processing, in place of our DPA. */
  readonly processing_terms?: string | null | undefined;
  /** The customer's PO or reference for this offer. */
  readonly customer_reference?: string | null | undefined;
  /** Who is invoiced when it is not the customer. */
  readonly bill_to?: BillToInput | null | undefined;
  /** Monthly parts or instalments; absent or null invoices at once. */
  readonly invoice_plan?: InvoicePlan | null | undefined;
  /** An offer of zero on purpose; never invoiced. On a change, absent keeps the draft's. */
  readonly no_charge?: boolean | undefined;
  /** With options on lines: one or any picked at signing. On a change, absent keeps the draft's. */
  readonly choose?: ChooseMode | undefined;
  /** A second signature; on a change absent keeps the draft's, null drops it. */
  readonly second_signer?: SecondSigner | null | undefined;
  /** Who signs for dembrane when it is sent; on a change absent keeps the draft's. */
  readonly dembrane_signer?: DembraneSigner | null | undefined;
  /** dembrane signs the offer itself when it is sent; on a change absent keeps the draft's. */
  readonly dembrane_signs_offer?: boolean | undefined;
  /**
   * Who signs for the customer: named when the offer is sent, as the customer names them.
   * On a change absent keeps the draft's, null drops it.
   */
  readonly customer_signer?: Person | null | undefined;
  readonly external_ref: string | null;
  readonly supersedes_id: string | null;
  /** False keeps a draft; staff send it later. */
  readonly send?: boolean;
  /** With a send: also email the people who run the account. */
  readonly notify?: boolean;
}

const pin = (row: LegalRow) => ({
  version: row.version,
  effective_on: row.effectiveOn,
  url: row.sourceUrl,
});

function offerReference(dateIso: string, id: string): string {
  return `DMB-${dateIso.replace(/-/g, "")}-${id.slice(-4).toUpperCase()}`;
}

/**
 * The document a new one replaces, locked against a signature at the same moment. A signed
 * one cannot be replaced.
 */
async function replaceable(
  tx: Parameters<typeof store.org>[0],
  orgId: string,
  id: string,
  kind: string,
) {
  const prev = isUuid(id) ? await store.documentForUpdate(tx, orgId, id) : null;
  if (!prev || prev.kind !== kind) throw new NotFoundError("document.supersede_not_found");
  // Signed, or signed by some of those it asks to sign: it stands as it is. dembrane's own
  // signature does not hold it: dembrane may withdraw or replace what it signed.
  if (
    prev.status === "signed" ||
    (await store.signaturesOf(tx, prev.id)).some((x) => x.slot !== "dembrane")
  )
    throw new ConflictError("document.signed_cannot_supersede");
  return prev;
}

/** Voids a document that supersedes, withdrawing its signing task; a signed one stays. */
async function supersede(
  d: AccountsDeps,
  tx: Parameters<typeof store.org>[0],
  orgId: string,
  id: string,
  kind: string,
) {
  const prev = await replaceable(tx, orgId, id, kind);
  const now = d.now();
  if (prev.status !== "void")
    await store.updateDocument(tx, prev.id, { status: "void", voidedAt: now, updatedAt: now });
  if (prev.signerEmail) await releaseSignerInvite(tx, orgId, prev.signerEmail, now);
  for (const t of await store.tasks(tx, orgId))
    if (t.documentId === prev.id && !["done", "withdrawn"].includes(t.status))
      await settleTask(d, tx, t.id, "withdrawn");
  return prev;
}

/** What a subscription line counted before lines had units: seats unless billed per month. */
const SUBSCRIPTION_UNIT: Record<BillingUnit, Record<Language, readonly [string, string]>> = {
  seat: { en: ["seat", "seats"], nl: ["seat", "seats"] },
  month: { en: ["month", "months"], nl: ["maand", "maanden"] },
};

/**
 * What an offer says, from what staff or sam gave, the template's words and the legal texts
 * in force. `before` is the draft being changed: its own words and validity stay unless the
 * change gives others, or it moves to another template or language.
 */
function offerContent(
  d: AccountsDeps,
  pinned: Awaited<ReturnType<typeof legalForPush>>,
  o: Pick<
    PushOfferInput,
    | "template"
    | "language"
    | "offer_name"
    | "person_name"
    | "attention"
    | "currency"
    | "items"
    | "text"
    | "valid_days"
    | "vat_treatment"
    | "billing_unit"
    | "amendments"
    | "processing_terms"
    | "customer_reference"
    | "bill_to"
    | "invoice_plan"
    | "no_charge"
    | "choose"
    | "second_signer"
    | "dembrane_signer"
    | "dembrane_signs_offer"
  > & { date: string; reference: string; annexes?: readonly OfferAnnex[] | undefined },
  words: OfferTemplateText,
  before?: OfferContent,
): OfferContent {
  const vatTreatment = o.vat_treatment ?? "standard";
  const noCharge = o.no_charge === true;
  // Every pick the signer may make must leave an offer that asks for money.
  const choose = checkOptions(o.items, o.choose, {
    noCharge,
    plan: Boolean(o.invoice_plan),
    require: (lines) => requireAmounts(lines, noCharge),
  });
  // Nothing is invoiced, so nobody is invoiced and nothing is split.
  if (noCharge && (o.bill_to || o.invoice_plan))
    throw new ValidationError("offer.no_charge_invoiced");
  if (!fitsVatTreatment(vatTreatment, o.items)) throw new ValidationError("document.vat_treatment");
  // Amendments change the standard documents, so they make an offer custom: a subscription
  // or event offer is the standard documents as they are.
  const amendments = o.amendments ?? [];
  if (amendments.length && o.template !== "custom")
    throw new ValidationError("offer.amendments_custom_only");
  const billTo = o.bill_to ? checkBillTo(o.bill_to, vatTreatment) : null;
  const second = o.second_signer ? checkSecondSigner(o.second_signer) : null;
  const signer = o.dembrane_signer ? checkDembraneSigner(o.dembrane_signer) : null;
  const plan = o.invoice_plan ? checkInvoicePlan(o.invoice_plan, o.items) : null;
  const same = before?.template === o.template && before?.language === o.language;
  const unit =
    o.template === "subscription" ? SUBSCRIPTION_UNIT[o.billing_unit ?? "seat"][o.language] : null;
  // Only the seat line counts seats (or months): the first charged line. Onboarding, a
  // discount or an included line counts nothing, so it prints its quantity alone.
  const seatLine = o.items.findIndex(charged);
  const items = o.items.map((i, n) =>
    i.unit || !unit || n !== seatLine ? i : { ...i, unit: unit[i.quantity === 1 ? 0 : 1] },
  );
  return {
    vat_treatment: vatTreatment,
    ...(o.template === "subscription" && o.billing_unit && { billing_unit: o.billing_unit }),
    ...(amendments.length && { amendments }),
    ...(o.processing_terms && { processing_terms: o.processing_terms }),
    ...(o.customer_reference && { customer_reference: o.customer_reference }),
    ...(billTo && { bill_to: billTo }),
    ...(plan && { invoice_plan: plan }),
    ...(noCharge && { no_charge: true as const }),
    ...(choose && { choose }),
    ...(second && { second_signer: second }),
    ...(signer && { dembrane_signer: signer }),
    ...(o.dembrane_signs_offer === true && { dembrane_signs_offer: true as const }),
    ...(o.annexes?.length && { annexes: o.annexes }),
    dpa_separate: true,
    template: o.template,
    language: o.language,
    offer_name: o.offer_name,
    date: o.date,
    reference: o.reference,
    person_name: o.person_name,
    attention: o.attention,
    currency: o.currency,
    text: draftText(words, same ? before?.text : undefined, o.text),
    valid_days:
      o.valid_days ??
      (same && o.valid_days === undefined ? before?.valid_days : undefined) ??
      words.valid_days,
    company: {
      name: d.settings.company.name,
      address: d.settings.company.address,
      vat: d.settings.company.vat,
      kvk: d.settings.company.kvk,
      iban: d.settings.company.iban,
      bic: d.settings.company.bic,
    },
    legal: {
      terms: pin(pinned.terms),
      sla: pin(pinned.sla),
      dpa: pin(pinned.dpa),
    },
    items,
  };
}

/**
 * A second signature as the offer keeps it: dembrane's signatory must be a staff member (they
 * sign from the staff page as themselves); addresses are kept lower case.
 */
function checkSecondSigner(s: SecondSigner): SecondSigner {
  if (s.kind === "customer")
    return { kind: "customer", name: s.name || null, email: s.email?.toLowerCase() || null };
  if (!isStaffEmail(s.email)) throw new ValidationError("offer.second_signer_staff");
  return { kind: "dembrane", name: s.name, email: s.email.toLowerCase(), role: s.role || null };
}

/**
 * Who signs for dembrane as the offer keeps it: a staff member, since the signature is
 * applied in dembrane's name without a step of theirs; the address kept lower case.
 */
function checkDembraneSigner(s: DembraneSigner): DembraneSigner {
  if (!isStaffEmail(s.email)) throw new ValidationError("offer.second_signer_staff");
  return { name: s.name, role: s.role || null, email: s.email.toLowerCase() };
}

/** The columns of an offer that follow from its content. */
function offerColumns(content: OfferContent, pinned: Awaited<ReturnType<typeof legalForPush>>) {
  const totals = offerTotals(content);
  return {
    language: content.language,
    reference: content.reference,
    template: content.template,
    content,
    body: offerText(content),
    termsTextId: pinned.terms.id,
    slaTextId: pinned.sla.id,
    dpaTextId: pinned.dpa.id,
    lines: totals.lines,
    subtotalCents: totals.subtotal_cents,
    vatCents: totals.vat_cents,
    totalCents: totals.total_cents,
    currency: content.currency,
    validUntil: validUntil(content.date, content.valid_days),
  };
}

/**
 * The offer as its PDF is drawn: with dembrane's signature applied at `now` when staff chose
 * that dembrane signs it, else as it is.
 */
async function signedForRender(d: AccountsDeps, now: Date, content: OfferContent) {
  const signature = await offerSignature(d, d.db, now, content);
  return signature ? { ...content, dembrane_signature: signature } : content;
}

/**
 * Pushes an offer from lines and a template: renders it, pins the newest terms, SLA and
 * DPA (refreshed first when the last check is over an hour old; a failed fetch falls back
 * to the stored texts), sends it, and creates "Review and sign the offer" plus the locked
 * billing details task. An offer already sent keeps what it pinned; to pick up newer
 * texts, supersede it with a new push.
 *
 * With `send: false` it stays a draft: only staff see it, and nothing is added to the
 * customer's account until it is sent.
 */
export async function pushOffer(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: PushOfferInput,
  /**
   * For the demo seed; the API never passes them: fixed ids, and `email: false` to leave
   * `customer_email` out of the answer, as the seed runs without the server catalogs.
   */
  ids: { document?: string; task?: string; email?: boolean } = {},
) {
  // Before anything is written: a refused push changes nothing. Naming the customer's
  // signer emails them, so on a send that is a person's to do too.
  if (input.send !== false && (input.notify || input.customer_signer)) assertPersonSends(who);
  const org = await staffOrg(d, orgId);
  const pinned = await legalForPush({
    db: d.db,
    fetchText: d.fetchText,
    logger: d.logger,
    now: d.now,
  });
  const now = d.now();
  const id = ids.document ?? newId();
  const date = input.date ?? now.toISOString().slice(0, 10);
  const reference = input.reference ?? offerReference(date, id);
  const words = await templateText(d.db, input.template, input.language);
  // A revision keeps the annexes of the offer it replaces; their files stay where they are.
  const replaced =
    input.supersedes_id && isUuid(input.supersedes_id)
      ? await store.document(d.db, org.id, input.supersedes_id)
      : null;
  const annexes = (replaced?.content as OfferContent | null)?.annexes;
  const drafted = offerContent(d, pinned, { ...input, date, reference, annexes }, words);
  // Sent now: it carries dembrane's signature when staff chose that. A draft keeps none in
  // its content until it is sent, but its PDF shows the block as the customer will see it.
  const signed = await signedForRender(d, now, drafted);
  const content = input.send === false ? drafted : signed;
  // The PDF rendered now is what the customer sees and what a signature binds.
  const rendered = await renderOffer(d, signed);
  const file = await storeRendered(d, org.id, id, rendered);
  let taskId = "";
  await d.db.transaction(async (tx) => {
    await store.lockOrg(tx, org.id);
    // A draft only names the offer it replaces: that one stays with the customer until the
    // draft is sent, and the send replaces it (sendOfferIn).
    const prev = !input.supersedes_id
      ? null
      : input.send === false
        ? await replaceable(tx, org.id, input.supersedes_id, "offer")
        : await supersede(d, tx, org.id, input.supersedes_id, "offer");
    await store.insertDocument(tx, {
      id,
      orgId: org.id,
      kind: "offer",
      title:
        input.title ??
        (prev?.content
          ? keptTitle(prev.title, prev.content as OfferContent, content)
          : offerTitle(content)),
      version: prev ? prev.version + 1 : 1,
      supersedesId: prev?.id ?? null,
      ...offerColumns(content, pinned),
      ...file,
      requiresSignature: true,
      status: "draft",
      // Kept on the draft; the send names them, with the invitation and the email.
      ...draftSigner(input.customer_signer),
      // A new version belongs to the same deal unless it names another.
      externalRef: input.external_ref ?? prev?.externalRef ?? null,
      createdBy: who.directusUserId,
      createdAt: now,
      updatedAt: now,
    });
    // Fields go in while it is a draft; sending freezes them with the PDF.
    await writeFields(tx, id, rendered.fields);
    if (input.send === false)
      await emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: "document.drafted",
        subject: { type: "document", id },
        detail: { kind: "offer", total_cents: offerTotals(content).total_cents },
      });
    else taskId = await sendOfferIn(d, tx, who, org.id, id, input.notify === true, ids.task);
  });
  const doc = (await store.document(d.db, org.id, id)) as DocumentRow;
  const task = taskId ? await store.task(d.db, org.id, taskId) : null;
  return {
    document: await documentDetail(d, doc, "staff", who, ids.email !== false),
    task: task ? taskView(task, await store.documents(d.db, org.id)) : null,
  };
}

/**
 * The customer's signer as a draft keeps it: named, not yet invited (no `signerInvitedAt`),
 * so no link exists and no code goes to them until the send names them.
 */
const draftSigner = (s: Person | null | undefined) => ({
  signerEmail: s ? s.email.trim().toLowerCase() : null,
  signerName: s?.name ?? null,
  signerRole: s?.role ?? null,
  signerInvitedAt: null,
});

/** Whether sending this draft names its customer signer, which emails them. */
const namesOnSend = (doc: DocumentRow) => Boolean(doc.signerEmail && !doc.signerInvitedAt);

export type UpdateOfferInput = Omit<PushOfferInput, "supersedes_id" | "send" | "currency"> & {
  readonly expected_draft?: string | undefined;
  /** Absent keeps the draft's. */
  readonly currency?: string | undefined;
};

/**
 * The title a changed or revised offer gets when none is given: one staff or sam set
 * themselves stays, a generated one follows the new content.
 */
const keptTitle = (title: string, before: OfferContent, content: OfferContent) =>
  title === offerTitle(before) ? offerTitle(content) : title;

/**
 * Changes a draft offer in place: the same document, reference and staff link, a new PDF.
 * What is not given (reference, date, the Attio deal) stays as the draft has it. A sent
 * offer is fixed; to change one, push a new offer that supersedes it.
 */
export async function updateOffer(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  input: UpdateOfferInput,
) {
  const doc = await staffDocument(d, orgId, docId);
  if (doc.kind !== "offer") throw new NotFoundError("document.not_found");
  if (doc.status !== "draft") throw new ConflictError("document.already_sent");
  if (input.expected_draft && input.expected_draft !== draftReviewId(doc))
    throw new ConflictError("document.changed");
  const before = doc.content as OfferContent;
  const pinned = await legalForPush({
    db: d.db,
    fetchText: d.fetchText,
    logger: d.logger,
    now: d.now,
  });
  const words = await templateText(d.db, input.template, input.language);
  const content = offerContent(
    d,
    pinned,
    {
      ...input,
      currency: input.currency ?? before.currency,
      date: input.date ?? before.date,
      reference: input.reference ?? before.reference,
      processing_terms:
        input.processing_terms === undefined ? before.processing_terms : input.processing_terms,
      customer_reference:
        input.customer_reference === undefined
          ? before.customer_reference
          : input.customer_reference,
      bill_to: input.bill_to === undefined ? before.bill_to : input.bill_to,
      invoice_plan: input.invoice_plan === undefined ? before.invoice_plan : input.invoice_plan,
      no_charge: input.no_charge === undefined ? before.no_charge === true : input.no_charge,
      choose: input.choose === undefined ? before.choose : input.choose,
      second_signer: input.second_signer === undefined ? before.second_signer : input.second_signer,
      dembrane_signer:
        input.dembrane_signer === undefined ? before.dembrane_signer : input.dembrane_signer,
      dembrane_signs_offer:
        input.dembrane_signs_offer === undefined
          ? before.dembrane_signs_offer === true
          : input.dembrane_signs_offer,
      annexes: before.annexes,
    },
    words,
    before,
  );
  // The draft's PDF shows dembrane's block as the customer will see it, dated today.
  const rendered = await renderOffer(d, await signedForRender(d, d.now(), content));
  await changeDraft(d, doc, rendered, async (tx) => {
    await store.updateDocument(tx, doc.id, {
      title: input.title ?? keptTitle(doc.title, before, content),
      ...offerColumns(content, pinned),
      externalRef: input.external_ref ?? doc.externalRef,
      ...(input.customer_signer !== undefined && draftSigner(input.customer_signer)),
      updatedAt: d.now(),
    });
    await emit(d, tx, {
      orgId: doc.orgId,
      actor: actorOf(who),
      type: "document.updated",
      subject: { type: "document", id: doc.id },
      detail: { kind: "offer", total_cents: offerTotals(content).total_cents },
    });
  });
  return documentDetail(
    d,
    (await store.document(d.db, doc.orgId, doc.id)) as DocumentRow,
    "staff",
    who,
  );
}

/**
 * Sends an offer that is still a draft: its PDF and fields freeze, "Review and sign the
 * offer" opens, the onboarding steps not yet taken are withdrawn, the timeline notes the
 * legal versions it carries. With `notify` the people who run the account are told by email.
 */
async function sendOfferIn(
  d: AccountsDeps,
  tx: Conn,
  who: Signed,
  orgId: string,
  docId: string,
  /** Also email the people who run the account; without it the deal owner writes to them. */
  notify: boolean,
  taskId?: string,
): Promise<string> {
  const now = d.now();
  const doc = (await store.document(tx, orgId, docId)) as DocumentRow;
  if (notify || namesOnSend(doc)) assertPersonSends(who);
  // A revision drafted earlier replaces its offer now. One signed meanwhile stops the send,
  // and so does another version sent first: two live versions of one offer never exist.
  if (doc.supersedesId) {
    const prev = await replaceable(tx, orgId, doc.supersedesId, "offer");
    const replaced = (await store.documents(tx, orgId)).some(
      (x) =>
        x.id !== doc.id &&
        x.supersedesId === prev.id &&
        x.status !== "draft" &&
        x.status !== "void",
    );
    if (replaced) throw new ConflictError("document.already_replaced");
    await supersede(d, tx, orgId, prev.id, "offer");
  }
  await sendDraft(tx, docId, now);
  // The customer must sign it, so a contact held by an unpublished demo is let in now.
  await releaseHeldContacts(tx, orgId, now);
  const content = doc.content as OfferContent | null;
  // The PDF as sent prints dembrane's signature; its record goes in with the send.
  if (content?.dembrane_signature)
    await recordDembraneSignature(d, tx, doc, content.dembrane_signature);
  // The task is worded from the kind of offer and its number ("Review and sign event
  // offer 515"); the title stays for older readers and the server's own wording.
  const params = {
    document_title: doc.title,
    ...(content && { offer_template: content.template }),
    ...(doc.reference && { offer_reference: doc.reference }),
  };
  // First who signs: the offer and the DPA may be signed by different people, and the
  // answer says which signing tasks there are and whose they are. With the customer's own
  // processing terms there is only the offer to sign, so nothing to ask.
  if (!content?.processing_terms)
    await createTask(d, tx, {
      orgId,
      code: "who_signs",
      params,
      title: null,
      kind: "generic",
      documentId: docId,
      createdBy: who.directusUserId,
    });
  const task = await createTask(d, tx, {
    ...(taskId && { id: taskId }),
    orgId,
    code: "sign_offer",
    params,
    title: null,
    kind: "sign",
    documentId: docId,
    createdBy: who.directusUserId,
  });
  // Invoiced to another party, or not invoiced at all: the customer is not asked for
  // billing details nobody would use. Their next offer that they pay for asks.
  if (!content?.bill_to && !content?.no_charge)
    await ensureBillingTask(d, tx, orgId, who.directusUserId);
  // The DPA goes out with the offer as its own document, so whoever may agree to data
  // processing can sign it, whether or not that is who signs the offer.
  if (content?.dpa_separate && !content.processing_terms)
    await openDpa(d, tx, orgId, doc, who.directusUserId);
  await withdrawOnboarding(d, tx, orgId, actorOf(who));
  await emit(d, tx, {
    orgId,
    actor: actorOf(who),
    type: "document.sent",
    subject: { type: "document", id: docId },
    detail: {
      kind: "offer",
      title: doc.title,
      total_cents: doc.totalCents,
      pinned: content
        ? {
            terms: content.legal.terms.version,
            sla: content.legal.sla.version,
            dpa: content.legal.dpa.version,
          }
        : null,
    },
    webhook: await sentPayload(d, tx, who, orgId, docId),
  });
  // The signer staff gave is named now, as the customer would name them: invited, emailed.
  if (namesOnSend(doc))
    await setSigner(
      d,
      who,
      (await store.org(tx, orgId)) as OrgRow,
      docId,
      { email: doc.signerEmail as string, name: doc.signerName ?? "", role: doc.signerRole },
      { actor: actorOf(who), tx },
    );
  if (notify) await tellCustomerOfOffer(d, tx, orgId, doc);
  return task.id;
}

/** The subject the job is queued under; the worker words it in the recipient's language. */
const OFFER_SENT_SUBJECT = "Your offer from dembrane is ready to sign";

/**
 * One email to each person who runs the account, in their language, with the link where
 * the offer is read and signed. Queued in the transaction of the send, so it exists only
 * if the offer was sent; the run id is the offer and the person, so one offer reaches one
 * person once. A signer the customer names later gets their own invitation.
 *
 * The job carries the template, its data and the language, and the worker words it from
 * the catalogs. Nothing here reads them: the preview seed sends an offer from the migrate
 * binary, which does not carry them.
 */
async function tellCustomerOfOffer(d: AccountsDeps, tx: Conn, orgId: string, doc: DocumentRow) {
  const recipients = await accountRecipients(tx, orgId);
  if (!recipients.length) {
    d.logger.warn({ document_id: doc.id, org_id: orgId }, "offer sent email has nobody to go to");
    return;
  }
  // An offer without an amount is never sent; the send refuses it before this point.
  if (doc.totalCents == null || !doc.currency)
    throw new Error(`offer ${doc.id} has no total; it cannot be sent`);
  const org = (await store.org(tx, orgId)) as OrgRow;
  // The account's manager signs the email and gets the replies; without one, the team signs.
  const manager = await accountManagerPayload(tx, orgId);
  const email = {
    template: "account_offer_sent",
    data: {
      org_name: org.name,
      document_title: doc.title,
      sign_url: customerSignUrl(d.settings.dashboardUrl, orgId, doc.id),
      ...(doc.reference && { reference: doc.reference }),
      total_cents: String(doc.totalCents),
      currency: doc.currency,
      ...(doc.validUntil && { valid_until: doc.validUntil }),
      ...(manager?.name && { manager_name: manager.name }),
    },
  } satisfies EmailTemplate;
  for (const r of recipients)
    await d.jobs.enqueue(
      sendEmail,
      {
        template: email.template,
        // A new prospect may need this first link to verify their address. Keep the
        // commercial details behind sign-in until they have done so.
        data: r.verified ? email.data : { org_name: org.name, sign_url: email.data.sign_url },
        delivery: {
          kind: r.verified ? "offer_sent" : "offer_notice",
          orgId,
          subjectId: doc.id,
          recipientId: r.appUserId,
        },
        language: r.language,
        to: r.email,
        subject: OFFER_SENT_SUBJECT,
        context: `account offer sent ${doc.id}`,
        ...(manager && { replyTo: manager }),
      },
      { tx, workflowId: `accounts.offer-sent:${doc.id}:${r.appUserId}` },
    );
}

/** `account.document.sent`: what staff sent, to whom it is shown, and who sent it. */
async function sentPayload(d: AccountsDeps, tx: Conn, who: Signed, orgId: string, docId: string) {
  const sent = (await store.document(tx, orgId, docId)) as DocumentRow;
  return {
    event: "account.document.sent" as const,
    org: orgPayload((await store.org(tx, orgId)) as OrgRow),
    document: documentPayload(sent),
    sent_by: (await store.identity(tx, who.directusUserId))?.email ?? null,
    links: {
      /** The document as staff see it. */
      document: staffDocumentUrl(d.settings.dashboardUrl, orgId, docId),
      /** Where the customer reads and signs it, after signing in. */
      customer: sent.requiresSignature
        ? customerSignUrl(d.settings.dashboardUrl, orgId, docId)
        : null,
    },
  };
}

/**
 * A draft offer carries the day it is sent and the texts in force that day: when the
 * draft is from an earlier day, a text changed since, or it predates the DPA being its own
 * document, its PDF, text and fields are rendered again before it freezes. A date set in
 * the future stays. When dembrane signs the offer, it is rendered again with dembrane's
 * signature, applied now, so the sent copy carries the send date and its hash covers it.
 */
async function freshenDraftOffer(d: AccountsDeps, doc: DocumentRow) {
  const pinned = await legalForPush({
    db: d.db,
    fetchText: d.fetchText,
    logger: d.logger,
    now: d.now,
  });
  const before = doc.content as OfferContent;
  const today = d.now().toISOString().slice(0, 10);
  const date = before.date < today ? today : before.date;
  const signature = await offerSignature(d, d.db, d.now(), before);
  if (
    !signature &&
    !before.dembrane_signature &&
    before.dpa_separate &&
    date === before.date &&
    doc.termsTextId === pinned.terms.id &&
    doc.slaTextId === pinned.sla.id &&
    doc.dpaTextId === pinned.dpa.id
  )
    return;
  // A signature from a send that did not go through is applied again, or dropped.
  const { dembrane_signature: _stale, ...unsigned } = before;
  const content: OfferContent = {
    ...unsigned,
    ...(signature && { dembrane_signature: signature }),
    date,
    legal: { terms: pin(pinned.terms), sla: pin(pinned.sla), dpa: pin(pinned.dpa) },
    // A draft from before the DPA was its own document is sent as one that names it so.
    dpa_separate: true,
  };
  return { rendered: await renderOffer(d, content), columns: offerColumns(content, pinned) };
}

export interface PushDocumentInput {
  readonly kind: "dpa" | "other";
  readonly title: string | null;
  readonly language: Language;
  /** Markdown. For a DPA without a body or PDF, the pinned DPA text is used. */
  readonly body: string | null;
  readonly pdf: Uint8Array | null;
  readonly requires_signature: boolean;
  readonly reference: string | null;
  readonly external_ref: string | null;
  readonly supersedes_id: string | null;
  /** A task for it once it is sent (a signing task when it needs a signature). */
  readonly task: { title: string; body: string | null } | null;
  /** Fields of an uploaded PDF; echo places them itself on documents it renders. */
  readonly fields: readonly PlacedField[] | null;
  readonly send: boolean;
}

/**
 * Pushes any document: a DPA for separate signing, a workshop plan, a customer's own PDF.
 * A text document is rendered to a PDF with a signing block when it needs a signature; an
 * uploaded PDF that needs one stays a draft until it has fields (given here, or placed
 * later with PUT .../fields) and is sent.
 */
export async function pushDocument(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: PushDocumentInput,
) {
  const org = await staffOrg(d, orgId);
  let body = input.body;
  let title = input.title;
  let dpaTextId: string | null = null;
  if (input.kind === "dpa" && !body && !input.pdf) {
    const pinned = await legalForPush({
      db: d.db,
      fetchText: d.fetchText,
      logger: d.logger,
      now: d.now,
    });
    body = pinned.dpa.body;
    title = title ?? `${pinned.dpa.title} ${pinned.dpa.version}`;
    dpaTextId = pinned.dpa.id;
  }
  if (!title) throw new ValidationError("document.title_required");
  if (!body && !input.pdf) throw new ValidationError("document.content_required");
  const id = newId();
  let file: { fileKey: string; sha256: string; pageCount: number };
  let fields: readonly PlacedField[] = [];
  if (input.pdf) {
    let pages: number;
    try {
      pages = await pageCountOf(input.pdf);
    } catch {
      throw new ValidationError("document.pdf_unreadable");
    }
    file = await storePdf(d, org.id, id, input.pdf, pages);
    fields = input.fields ?? [];
  } else {
    const rendered = await textPdf(title, body as string, {
      signing: input.requires_signature,
      language: input.language,
    });
    file = await storeRendered(d, org.id, id, rendered);
    fields = rendered.fields;
  }
  const problem = fields.length
    ? fieldProblems(fields, file.pageCount, input.requires_signature)
    : null;
  if (problem) throw new ValidationError("document.fields_invalid", { params: { problem } });
  // Sent now unless asked not to, or unless it needs a signature and has no fields yet.
  const send = input.send && !(input.requires_signature && !fields.length);
  const now = d.now();
  let taskId: string | null = null;
  await d.db.transaction(async (tx) => {
    await store.lockOrg(tx, org.id);
    const prev = input.supersedes_id
      ? await supersede(d, tx, org.id, input.supersedes_id, input.kind)
      : null;
    await store.insertDocument(tx, {
      id,
      orgId: org.id,
      kind: input.kind,
      title: title as string,
      language: input.language,
      version: prev ? prev.version + 1 : 1,
      supersedesId: prev?.id ?? null,
      reference: input.reference,
      body: body ?? (title as string),
      ...file,
      requiresSignature: input.requires_signature,
      status: "draft",
      dpaTextId,
      externalRef: input.external_ref,
      createdBy: who.directusUserId,
      createdAt: now,
      updatedAt: now,
    });
    await writeFields(tx, id, fields);
    if (send) taskId = await markSent(d, tx, who, org.id, id, input.task);
  });
  const doc = (await store.document(d.db, org.id, id)) as DocumentRow;
  const task = taskId ? await store.task(d.db, org.id, taskId) : null;
  return {
    document: await documentDetail(d, doc, "staff", who),
    task: task ? taskView(task, await store.documents(d.db, org.id)) : null,
  };
}

/** Only a draft goes out: one voided or sent meanwhile stops the send. */
async function sendDraft(tx: Conn, docId: string, now: Date) {
  const patch = { status: "sent" as const, sentAt: now, updatedAt: now };
  if (!(await store.moveDocument(tx, docId, ["draft"], patch)))
    throw new ConflictError("document.already_sent");
}

/** Draft to sent: the PDF and fields freeze, the timeline notes it, and its task opens. */
async function markSent(
  d: AccountsDeps,
  tx: Conn,
  who: Signed,
  orgId: string,
  docId: string,
  task: { title: string; body: string | null } | null,
): Promise<string | null> {
  const now = d.now();
  const doc = (await store.document(tx, orgId, docId)) as DocumentRow;
  await sendDraft(tx, docId, now);
  // A document to sign needs the customer to act, so a held contact is let in now.
  if (doc.requiresSignature) await releaseHeldContacts(tx, orgId, now);
  let taskId: string | null = null;
  if (task)
    taskId = (
      await createTask(d, tx, {
        orgId,
        title: task.title,
        body: task.body,
        kind: doc.requiresSignature ? "sign" : "generic",
        documentId: docId,
        createdBy: who.directusUserId,
      })
    ).id;
  await emit(d, tx, {
    orgId,
    actor: actorOf(who),
    type: "document.sent",
    subject: { type: "document", id: docId },
    detail: { kind: doc.kind, title: doc.title },
    webhook: await sentPayload(d, tx, who, orgId, docId),
  });
  return taskId;
}

export async function documentFields(d: AccountsDeps, orgId: string, docId: string) {
  const doc = await staffDocument(d, orgId, docId);
  return {
    document_id: doc.id,
    status: doc.status,
    page_count: doc.pageCount,
    fields: (await store.fields(d.db, doc.id)).map(fieldView),
  };
}

/** Staff place fields on a draft (the field editor); a sent document's fields are fixed. */
export async function setDocumentFields(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  fields: readonly PlacedField[],
) {
  const doc = await staffDocument(d, orgId, docId);
  if (doc.status !== "draft") throw new ConflictError("document.fields_fixed");
  const problem = fieldProblems(fields, doc.pageCount, false);
  if (problem) throw new ValidationError("document.fields_invalid", { params: { problem } });
  await d.db.transaction(async (tx) => {
    await writeFields(tx, doc.id, fields);
    await emit(d, tx, {
      orgId: doc.orgId,
      actor: actorOf(who),
      type: "document.fields_set",
      subject: { type: "document", id: doc.id },
      detail: { count: fields.length },
    });
  });
  return documentFields(d, orgId, docId);
}

export async function sendDocument(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  task: { title: string; body: string | null } | null,
  notify = false,
  expectedDraft?: string,
) {
  const doc = await staffDocument(d, orgId, docId);
  if (doc.status !== "draft") throw new ConflictError("document.already_sent");
  if (doc.kind === "offer") {
    // Before the draft is drawn again: a refused send changes nothing.
    if (notify || namesOnSend(doc)) assertPersonSends(who);
    if (expectedDraft && expectedDraft !== draftReviewId(doc))
      throw new ConflictError("document.changed");
    const fresh = await freshenDraftOffer(d, doc);
    await changeDraft(d, doc, fresh?.rendered, async (tx) => {
      if (fresh) await store.updateDocument(tx, doc.id, { ...fresh.columns, updatedAt: d.now() });
      await sendOfferIn(d, tx, who, doc.orgId, doc.id, notify);
    });
    return documentDetail(
      d,
      (await store.document(d.db, doc.orgId, doc.id)) as DocumentRow,
      "staff",
      who,
    );
  }
  const fields = await store.fields(d.db, doc.id);
  const problem = fieldProblems(fields, doc.pageCount, doc.requiresSignature);
  if (problem) throw new ValidationError("document.fields_invalid", { params: { problem } });
  await d.db.transaction(async (tx) => {
    await store.lockOrg(tx, doc.orgId);
    await markSent(d, tx, who, doc.orgId, doc.id, task);
  });
  return documentDetail(
    d,
    (await store.document(d.db, doc.orgId, doc.id)) as DocumentRow,
    "staff",
    who,
  );
}

export async function voidDocument(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  reason: string | null,
) {
  const org = await staffOrg(d, orgId);
  const doc = isUuid(docId) ? await store.document(d.db, org.id, docId) : null;
  if (!doc) throw new NotFoundError("document.not_found");
  if (doc.status === "signed") {
    // A signature made here is final; an acceptance staff recorded may be voided, with a reason.
    const sig = await store.signatureOf(d.db, doc.id);
    if (sig?.method !== "outside") throw new ConflictError("document.signed_cannot_void");
    await voidAcceptance(d, who, org, doc, sig, reason);
    return documentDetail(
      d,
      (await store.document(d.db, org.id, doc.id)) as DocumentRow,
      "staff",
      who,
    );
  }
  if (doc.status === "void") return documentDetail(d, doc, "staff", who);
  await d.db.transaction(async (tx) => {
    await store.lockOrg(tx, org.id);
    await supersede(d, tx, org.id, doc.id, doc.kind);
    await emit(d, tx, {
      orgId: org.id,
      actor: actorOf(who),
      type: "document.voided",
      subject: { type: "document", id: doc.id },
      detail: { reason },
      webhook: {
        event: "account.document.voided",
        org: orgPayload(org),
        document: documentPayload(doc),
        /** What it was when staff withdrew it: a draft the customer never saw, or sent. */
        was: doc.status,
        reason,
        voided_by: (await store.identity(tx, who.directusUserId))?.email ?? null,
      },
    });
  });
  return documentDetail(
    d,
    (await store.document(d.db, org.id, doc.id)) as DocumentRow,
    "staff",
    who,
  );
}

/**
 * Staff name who signs for the customer on an offer or a DPA still waiting, or change who
 * it is: the same naming as the customer's (setSigner), recorded as staff's. It does not
 * count against the organisation's own namings: that limit keeps a customer account from
 * sending invitations in bulk, and a staff call is a person of ours, audited per call. The
 * route refuses a staff key before this (naming emails the signer).
 */
export async function staffNameSigner(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  signer: Person,
) {
  const org = await staffOrg(d, orgId);
  return setSigner(d, who, org, docId, signer, { actor: actorOf(who) });
}

export async function staffDocument(d: AccountsDeps, orgId: string, docId: string) {
  const org = await staffOrg(d, orgId);
  const doc = isUuid(docId) ? await store.document(d.db, org.id, docId) : null;
  if (!doc) throw new NotFoundError("document.not_found");
  return doc;
}

export async function staffFile(
  d: AccountsDeps,
  orgId: string,
  docId: string,
  which: "file" | { checkEvidence: () => Promise<unknown> },
) {
  const doc = await staffDocument(d, orgId, docId);
  return {
    doc,
    bytes: which === "file" ? await fileBytes(d, doc) : await signedBytes(d, doc, which),
  };
}

// ── invoices (sam) ──────────────────────────────────────────────────────

export interface InvoiceInput {
  readonly number: string;
  readonly issued_on: string;
  readonly due_on: string;
  readonly subtotal_cents: number;
  readonly vat_cents: number;
  readonly total_cents: number;
  readonly currency: string;
  readonly status: "open" | "paid" | "overdue" | "void";
  readonly paid_at: string | null;
  readonly payment_url: string | null;
  readonly payment_reference: string | null;
  readonly offer_id: string | null;
  readonly pdf: Uint8Array | null;
}

/**
 * sam's mirror of an Exact invoice, keyed on Exact's id. Number, amounts and the uploaded PDF are fixed once
 * written (Exact never changes a numbered invoice); status, payment link and reference
 * follow Exact. Bank transfer details are always shown with it.
 */
export async function upsertInvoice(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  exactId: string,
  input: InvoiceInput,
) {
  const org = await staffOrg(d, orgId);
  if (input.subtotal_cents + input.vat_cents !== input.total_cents)
    throw new ValidationError("billing.invoice_total_mismatch");
  const body = [
    `Invoice ${input.number}`,
    `Issued ${input.issued_on}, due ${input.due_on}`,
    `Subtotal ${input.subtotal_cents} cents, VAT ${input.vat_cents} cents, total ${input.total_cents} cents ${input.currency}`,
  ].join("\n");
  // A retry or a simultaneous first upload must never replace a file a customer can open.
  // Lock the Exact id even before the first row exists. Never overwrite an existing key.
  let uploaded: string | null = null;
  let id: string;
  try {
    id = await d.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${"accounts.invoice:" + exactId},0))`,
      );
      const existing = await store.documentByExactId(tx, exactId);
      if (existing && existing.orgId !== org.id)
        throw new ConflictError("billing.invoice_other_organisation");
      if (existing && (existing.kind !== "invoice" || existing.body !== body))
        throw new ConflictError("billing.invoice_immutable");
      const now = d.now();
      const id = existing?.id ?? newId();
      let fileKey = existing?.fileKey ?? null;
      if (input.pdf && existing?.fileKey) {
        const original = await fileBytes(d, existing);
        if (sha256Hex(original) !== sha256Hex(input.pdf))
          throw new ConflictError("billing.invoice_immutable");
      } else if (input.pdf) {
        // The invoice row already binds the original terms. Bind the attachment's
        // digest in its own unique object key, even if it arrives after issue.
        fileKey = `accounts/${org.id}/invoices/${id}/${newId()}/${sha256Hex(input.pdf)}.pdf`;
      }
      const payment = {
        invoiceStatus: input.status,
        paidAt: input.paid_at ? new Date(input.paid_at) : input.status === "paid" ? now : null,
        paymentUrl: input.payment_url,
        paymentReference: input.payment_reference,
        dueOn: input.due_on,
        fileKey,
        updatedAt: now,
      };
      if (existing) {
        await store.updateDocument(tx, existing.id, payment);
      } else {
        const offer =
          input.offer_id && isUuid(input.offer_id)
            ? await store.document(tx, org.id, input.offer_id)
            : null;
        await store.insertDocument(tx, {
          id,
          orgId: org.id,
          kind: "invoice",
          title: `Invoice ${input.number}`,
          language: offer?.language ?? "en",
          reference: input.number,
          body,
          sha256: sha256Hex(body),
          requiresSignature: false,
          status: "sent",
          subtotalCents: input.subtotal_cents,
          vatCents: input.vat_cents,
          totalCents: input.total_cents,
          currency: input.currency,
          exactId,
          issuedOn: input.issued_on,
          externalRef: offer?.externalRef ?? null,
          supersedesId: null,
          sentAt: now,
          createdBy: who.directusUserId,
          createdAt: now,
          ...payment,
        });
      }
      await emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: existing ? "invoice.updated" : "invoice.created",
        subject: { type: "document", id },
        detail: { number: input.number, status: input.status, total_cents: input.total_cents },
      });
      if (input.pdf && fileKey && !existing?.fileKey) {
        uploaded = fileKey;
        await d.files.put(fileKey, input.pdf, "application/pdf");
      }
      return id;
    });
  } catch (error) {
    // A lost connection can leave the outcome of COMMIT unknown. Verify the reference
    // before removing this attempt's new object, never the existing customer's file.
    if (uploaded) {
      try {
        const saved = await store.documentByExactId(d.db, exactId);
        if (saved?.fileKey !== uploaded) await d.files.delete(uploaded);
      } catch {
        d.logger.warn(
          { signal: "accounts.invoice_cleanup_failed", org_id: org.id },
          "check invoice object after a failed upload",
        );
      }
    }
    throw error;
  }
  return documentDetail(d, (await store.document(d.db, org.id, id)) as DocumentRow, "staff", who);
}

// ── tasks ───────────────────────────────────────────────────────────────

export interface CreateTaskInput {
  readonly title: string;
  readonly body: string | null;
  readonly kind: TaskKind;
  readonly document_id: string | null;
  readonly due_on: string | null;
  readonly locked_until_document_id: string | null;
  readonly reminder_interval_days: number | null;
}

export async function staffCreateTask(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: CreateTaskInput,
) {
  const org = await staffOrg(d, orgId);
  for (const ref of [input.document_id, input.locked_until_document_id])
    if (ref && !(isUuid(ref) && (await store.document(d.db, org.id, ref))))
      throw new NotFoundError("document.not_found");
  let id = "";
  await d.db.transaction(async (tx) => {
    const task = await createTask(d, tx, {
      orgId: org.id,
      title: input.title,
      body: input.body,
      kind: input.kind,
      documentId: input.document_id,
      dueOn: input.due_on,
      locked: Boolean(input.locked_until_document_id),
      unlockOnDocumentId: input.locked_until_document_id,
      reminderIntervalDays: input.reminder_interval_days,
      createdBy: who.directusUserId,
    });
    id = task.id;
    await emit(d, tx, {
      orgId: org.id,
      actor: actorOf(who),
      type: "task.created",
      subject: { type: "task", id },
      detail: { title: input.title, kind: input.kind },
    });
  });
  return taskView(
    (await store.task(d.db, org.id, id)) as NonNullable<Awaited<ReturnType<typeof store.task>>>,
    await store.documents(d.db, org.id),
  );
}

/**
 * Adds the onboarding tasks to an organisation: for someone who signed up on their own,
 * sam calls this once the team agrees, so a self-serve signup gets them only by decision.
 * Twice adds nothing new. Returns what it added and the organisation's onboarding tasks.
 */
export async function addOnboarding(d: AccountsDeps, who: Signed, orgId: string) {
  const org = await staffOrg(d, orgId);
  const demo = await store.demoProject(d.db, org.id);
  let added: OnboardingCode[] = [];
  await d.db.transaction(async (tx) => {
    added = await ensureOnboardingTasks(d, tx, org.id, {
      demo,
      createdBy: who.directusUserId,
    });
    if (added.length)
      await emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: "onboarding.added",
        detail: { codes: added },
      });
  });
  const [tasks, docs] = await Promise.all([
    store.tasks(d.db, org.id),
    store.documents(d.db, org.id),
  ]);
  return {
    added,
    tasks: tasks.filter((t) => isOnboardingCode(t.code)).map((t) => taskView(t, docs)),
  };
}

/** Approve (done), send back (open again, with check-ins), or withdraw (no longer asked). */
export async function reviewTask(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  taskId: string,
  decision: "approve" | "send_back" | "withdraw",
  note: string | null,
) {
  const org = await staffOrg(d, orgId);
  const task = isUuid(taskId) ? await store.task(d.db, org.id, taskId) : null;
  if (!task) throw new NotFoundError("task.not_found");
  if (["done", "withdrawn"].includes(task.status)) throw new ConflictError("task.already_closed");
  if (decision !== "withdraw" && task.status !== "submitted")
    throw new ConflictError("task.not_submitted");
  if (decision === "send_back" && !note) throw new ValidationError("task.note_required");
  const now = d.now();
  await d.db.transaction(async (tx) => {
    const review = { reviewedAt: now, reviewedBy: who.directusUserId, reviewNote: note };
    if (decision === "approve") await settleTask(d, tx, task.id, "done", review);
    else if (decision === "withdraw") await settleTask(d, tx, task.id, "withdrawn", review);
    else
      await store.updateTask(tx, task.id, {
        ...review,
        status: "changes_requested",
        nextReminderAt: new Date(
          now.getTime() +
            (task.reminderIntervalDays ?? d.settings.reminderIntervalDays) * 86_400_000,
        ),
        updatedAt: now,
      });
    await emit(d, tx, {
      orgId: org.id,
      actor: actorOf(who),
      type: `task.${decision === "approve" ? "approved" : decision === "withdraw" ? "withdrawn" : "sent_back"}`,
      subject: { type: "task", id: task.id },
      detail: note ? { note } : {},
    });
  });
  return taskView(
    (await store.task(d.db, org.id, task.id)) as NonNullable<
      Awaited<ReturnType<typeof store.task>>
    >,
    await store.documents(d.db, org.id),
  );
}

// ── questions ───────────────────────────────────────────────────────────

// Account staff see the public conversation. Internal notes stay in the support inbox.
const asCard = (who: Signed): ViewerFacts => ({
  ...STAFF_VIEWER(who.directusUserId),
  staff: false,
});
const cardTicket = async (d: AccountsDeps, who: Signed, t: Ticket) =>
  ticketView(t, asCard(who), await customerAuthorNames(d.db, [t]));

export async function staffOpenTicket(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: { subject: string; body: string },
) {
  assertPersonSends(who);
  const org = await staffOrg(d, orgId);
  return cardTicket(
    d,
    who,
    await d.db.transaction(async (tx) => {
      const opened = await openTicket(tx, {
        orgId: org.id,
        scope: "account",
        kind: "request",
        source: "staff",
        subject: input.subject,
        body: input.body,
        openedBy: who.directusUserId,
        by: "staff",
        requesterUserId: null,
        now: d.now().toISOString(),
        notices: supportEmail(d),
      });
      await emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: "ticket.opened",
        subject: { type: "ticket", id: opened.id },
      });
      return opened;
    }),
  );
}

/** The account card answers account questions; support tickets are the inbox's. */
async function accountQuestion(d: AccountsDeps, orgId: string, ticketId: string, who: Signed) {
  const ticket = await visibleTicket(d, orgId, ticketId, {
    ...asCard(who),
    accountOrgIds: new Set([orgId]),
  });
  if (ticket.scope !== "account") throw new NotFoundError("question.not_found");
  return ticket;
}

export async function staffReadTicket(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  ticketId: string,
) {
  if (!who.isStaff || who.authKind === "staff_api_key")
    throw new ForbiddenError("access.staff_only");
  const org = await staffOrg(d, orgId);
  return cardTicket(d, who, await accountQuestion(d, org.id, ticketId, who));
}

export async function staffReply(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  ticketId: string,
  input: { body: string; close: boolean; id?: string | undefined },
) {
  assertPersonSends(who);
  const org = await staffOrg(d, orgId);
  const ticket = await accountQuestion(d, org.id, ticketId, who);
  const replied = await postMessage(d.db, {
    ticketId: ticket.id,
    authorUserId: who.directusUserId,
    fromStaff: true,
    body: input.body,
    resolve: input.close,
    id: input.id,
    now: d.now().toISOString(),
    replyEmail: supportEmail(d),
    // A replayed reply is told to nobody again.
    onWritten: (tx) =>
      emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: input.close ? "ticket.closed" : "ticket.replied",
        subject: { type: "ticket", id: ticket.id },
      }),
  });
  return cardTicket(d, who, replied);
}

export async function closeTicket(d: AccountsDeps, who: Signed, orgId: string, ticketId: string) {
  assertPersonSends(who);
  const org = await staffOrg(d, orgId);
  const ticket = await accountQuestion(d, org.id, ticketId, who);
  return cardTicket(
    d,
    who,
    await d.db.transaction(async (tx) => {
      const resolved = await resolveTicket(tx, {
        ticketId: ticket.id,
        now: d.now().toISOString(),
        email: { email: supportEmail(d), by: who.directusUserId },
      });
      await emit(d, tx, {
        orgId: org.id,
        actor: actorOf(who),
        type: "ticket.closed",
        subject: { type: "ticket", id: ticket.id },
      });
      return resolved;
    }),
  );
}
