import { safeHttpUrl } from "@dembrane/core";
import { type Ticket, type ViewerFacts, visibleMessages } from "@dembrane/support";
import type { Delivery } from "./billing-rules";
import type { Company } from "./deps";
import type { Language, OfferContent } from "./offer";
import type {
  BillingRow,
  DocumentRow,
  EventRow,
  FieldRow,
  LegalRow,
  SignatureRow,
  TaskRow,
} from "./storage";
import { isTaskCode, type TaskCode } from "./task-text";

/** Response shapes: snake_case JSON, ISO timestamps, integer cents. */

/** A timestamp as the API writes it, or null. The one copy in this package. */
export const iso = (d: Date | string | null | undefined) =>
  d ? (d instanceof Date ? d : new Date(d)).toISOString() : null;

/**
 * Bank transfer details: always on an invoice; the Mollie link only when there is one. The
 * link is shown as a button, so a stored value that is not http or https is never served.
 */
export function paymentView(doc: DocumentRow, company: Company) {
  return {
    bank_transfer: {
      iban: company.iban,
      bic: company.bic,
      account_name: company.accountName,
      reference: doc.paymentReference ?? doc.reference,
    },
    payment_url: safeHttpUrl(doc.paymentUrl),
  };
}

/**
 * Where a document's files are served: the customer's account path or the staff path.
 * Relative on purpose: the dashboard reaches /api through its same-origin proxy, so the
 * browser sends the session cookie and no CORS rule is involved.
 */
export const customerBase = (orgId: string) => `/api/v2/orgs/${orgId}/account`;
export const staffBase = (orgId: string) => `/api/v2/admin/accounts/${orgId}`;

export function documentSummary(
  doc: DocumentRow,
  sig: SignatureRow | null,
  company: Company,
  base: string,
  /** When the named signer was last reminded (account_event), if ever. */
  remindedAt: Date | null = null,
  /** A room member reads it: no download until it is signed. */
  readOnly = false,
  /** The caller may name someone to sign: an owner or admin, on the customer side. */
  mayNameSigner = false,
) {
  const signedPdfUrl =
    sig && doc.status !== "sent" && doc.status !== "viewed"
      ? `${base}/documents/${doc.id}/signed.pdf`
      : null;
  return {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    reference: doc.reference,
    language: doc.language,
    version: doc.version,
    status: doc.status,
    requires_signature: doc.requiresSignature,
    currency: doc.currency,
    subtotal_cents: doc.subtotalCents,
    vat_cents: doc.vatCents,
    total_cents: doc.totalCents,
    valid_until: doc.validUntil,
    sent_at: iso(doc.sentAt),
    viewed_at: iso(doc.viewedAt),
    signed_at: iso(doc.signedAt),
    declined_at: iso(doc.declinedAt),
    voided_at: iso(doc.voidedAt),
    signer: doc.signerEmail
      ? {
          email: doc.signerEmail,
          name: doc.signerName,
          named_at: iso(doc.signerInvitedAt),
          reminded_at: iso(remindedAt),
          role: doc.signerRole,
        }
      : null,
    file_url: doc.fileKey ? `${base}/documents/${doc.id}/file` : null,
    // Once every signature it asks for is in: before that the document is still sent.
    signed_pdf_url: signedPdfUrl,
    accepted_outside: sig?.outsideVia
      ? {
          via: sig.outsideVia as "order_letter" | "email" | "paper" | "own_document",
          accepted_on: sig.acceptedOn as string,
        }
      : null,
    may_download: !readOnly || signedPdfUrl !== null,
    may_name_signer: mayNameSigner,
    ...(doc.kind === "invoice" && {
      invoice: {
        number: doc.reference,
        exact_id: doc.exactId,
        issued_on: doc.issuedOn,
        due_on: doc.dueOn,
        status: doc.invoiceStatus,
        paid_at: iso(doc.paidAt),
        ...paymentView(doc, company),
      },
    }),
  };
}

const NOTE: Record<Language, { offer: string; dpa: string; other: string }> = {
  en: {
    offer:
      "Signing makes the agreement complete, so we can invoice and your terms, SLA and data processing are in force.",
    dpa: "Signing puts the data processing agreement in force, which completes the agreement.",
    other: "Signing records that you agree to this document.",
  },
  nl: {
    offer:
      "Met je handtekening is de overeenkomst compleet: wij kunnen factureren, en je voorwaarden, SLA en verwerkersovereenkomst gelden.",
    dpa: "Met je handtekening geldt de verwerkersovereenkomst, en is de overeenkomst compleet.",
    other: "Met je handtekening leg je vast dat je akkoord gaat met dit document.",
  },
};

export function signingNote(doc: DocumentRow): string {
  const lang = (doc.language === "nl" ? "nl" : "en") as Language;
  return NOTE[lang][doc.kind === "offer" ? "offer" : doc.kind === "dpa" ? "dpa" : "other"];
}

export interface ConfirmationFields {
  readonly name: string;
  readonly role: string;
  readonly organisation: string;
  readonly dpa_authorised: boolean;
}

/**
 * The sentence the signer confirms, stored verbatim on the signature. The page shows the
 * template with the typed values filled in; the server builds the same sentence and
 * refuses a signature whose text differs, so what is stored is what was shown.
 */
export function confirmationText(doc: DocumentRow, f: ConfirmationFields): string {
  const ref = doc.reference ? ` (${doc.reference})` : "";
  const nl = doc.language === "nl";
  const who = f.role ? `${f.name}, ${f.role}` : f.name;
  const base = nl
    ? `Ik, ${who}, bevestig dat ik namens ${f.organisation} mag tekenen, en ik onderteken "${doc.title}"${ref} zoals aan mij getoond, SHA-256 ${doc.sha256}.`
    : `I, ${who}, confirm that I may sign on behalf of ${f.organisation}, and I sign "${doc.title}"${ref} as shown to me, SHA-256 ${doc.sha256}.`;
  if (doc.kind !== "offer" || (doc.content as OfferContent | null)?.dpa_separate) return base;
  const dpa = f.dpa_authorised
    ? nl
      ? " Ik ben ook bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan."
      : " I am also authorised to agree to data processing on behalf of this organisation."
    : nl
      ? " Ik ben niet bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan; de verwerkersovereenkomst wordt apart ondertekend."
      : " I am not authorised to agree to data processing on behalf of this organisation; the data processing agreement will be signed separately.";
  return base + dpa;
}

export const sameText = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export function legalView(kind: string, row: LegalRow | null, textUrl: string | null = null) {
  return row
    ? {
        kind,
        version: row.version,
        effective_on: row.effectiveOn,
        url: row.sourceUrl,
        text_url: textUrl,
        sha256: row.sha256,
      }
    : null;
}

/** A signature as read back; `evidenceUrl` only for staff, where the evidence is served. */
export function signatureView(s: SignatureRow, evidenceUrl?: string) {
  return {
    id: s.id,
    name: s.typedName,
    role: s.typedRole ?? "",
    email: s.email,
    organisation: s.organisation,
    address: s.address,
    vat_number: s.vatNumber,
    dpa_authorised: s.dpaAuthorised,
    signed_at: iso(s.signedAt),
    sha256: s.sha256,
    method: s.method as "drawn" | "typed" | "uploaded" | "outside",
    image_sha256: s.imageSha256,
    values: (s.fieldValues ?? {}) as Record<string, string | boolean>,
    outside: s.outsideVia
      ? {
          via: s.outsideVia as "order_letter" | "email" | "paper" | "own_document",
          accepted_on: s.acceptedOn as string,
          customer_reference: s.customerReference,
          evidence_name: s.evidenceName as string,
          evidence_sha256: s.evidenceSha256 as string,
          evidence_url: evidenceUrl ?? null,
        }
      : null,
  };
}

export function fieldView(f: FieldRow) {
  return {
    id: f.id,
    page: f.page,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height,
    kind: f.kind as "signature" | "initials" | "name" | "role" | "date" | "text" | "checkbox",
    label: f.label,
    required: f.required,
    signer_role: (f.signerRole ?? "signer") as "signer" | "second" | "dembrane",
    key: f.key,
    sort: f.sort,
  };
}

/**
 * What a locked task waits for: its own document, or, for the billing details task that
 * opens on the first signed offer, the newest offer waiting for a signature that the
 * customer pays for themselves (one another party pays for does not open it).
 */
function lockedUntil(t: TaskRow, docs: readonly DocumentRow[]) {
  if (t.status !== "locked") return null;
  if (t.unlockOnDocumentId) return docs.find((x) => x.id === t.unlockOnDocumentId) ?? null;
  return (
    docs
      .filter(
        (x) =>
          x.kind === "offer" &&
          ["sent", "viewed"].includes(x.status) &&
          !(x.content as { bill_to?: unknown } | null)?.bill_to,
      )
      .sort((a, b) => (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0))[0] ?? null
  );
}

/** A task as the API returns it; `docs` are the organisation's documents, for lock titles. */
export function taskView(t: TaskRow, docs: readonly DocumentRow[] = []) {
  const waitsFor = lockedUntil(t, docs);
  return {
    id: t.id,
    code: (isTaskCode(t.code) ? t.code : null) as TaskCode | null,
    params: (t.code ? (t.params ?? {}) : null) as Record<string, string> | null,
    title: t.code ? null : t.title,
    body: t.code ? null : t.body,
    kind: t.kind,
    status: t.status,
    /** Greyed out on the page until the document it waits for is signed. */
    locked: t.status === "locked",
    locked_until_document_id: waitsFor?.id ?? null,
    locked_until_title: waitsFor?.title ?? null,
    document_id: t.documentId,
    due_on: t.dueOn,
    opened_at: iso(t.openedAt),
    response_text: t.responseText,
    response_file_name: t.responseFileName,
    submitted_at: iso(t.submittedAt),
    review_note: t.reviewNote,
    reviewed_at: iso(t.reviewedAt),
    next_reminder_at: iso(t.nextReminderAt),
    reminder_interval_days: t.reminderIntervalDays,
    reminders_sent: t.remindersSent,
  };
}

export function ticketHeader(
  t: Pick<Ticket, "id" | "subject" | "status" | "createdAt" | "updatedAt" | "resolvedAt">,
) {
  return {
    id: t.id,
    subject: t.subject,
    // The previous release's words for resolved, until the contract release (see contract Ticket).
    status: t.status === "resolved" ? ("closed" as const) : t.status,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    resolved_at: t.resolvedAt,
    closed_at: t.resolvedAt,
  };
}

export function ticketView(
  t: Ticket,
  v: ViewerFacts,
  names: ReadonlyMap<string, string> = new Map(),
) {
  return {
    ...ticketHeader(t),
    messages: visibleMessages(v, t.messages).map((m) => ({
      id: m.id,
      body: m.body,
      from: m.fromStaff ? "dembrane" : "customer",
      author_name: m.fromStaff ? null : (names.get(m.authorUserId ?? "") ?? null),
      created_at: m.createdAt,
    })),
  };
}

export function billingView(b: BillingRow | null) {
  return {
    legal_name: b?.billing_legal_name ?? null,
    vat_id: b?.billing_vat_id ?? null,
    no_vat_number: b?.no_vat_number ?? null,
    kvk_number: b?.kvk_number ?? null,
    kbo_number: b?.kbo_number ?? null,
    billing_email: b?.billing_email ?? null,
    po_number: b?.po_number ?? null,
    peppol_id: b?.peppol_id ?? null,
    peppol_match: b?.peppol_id
      ? { participant_id: b.peppol_id, name: b.peppol_name ?? null }
      : null,
    invoice_delivery: (b?.invoice_delivery as Delivery | null | undefined) ?? null,
    invoice_portal: b?.invoice_portal ?? null,
    address_line1: b?.billing_address_line1 ?? null,
    address_line2: b?.billing_address_line2 ?? null,
    postal_code: b?.billing_postal_code ?? null,
    city: b?.billing_city ?? null,
    country: b?.billing_country ?? null,
    country_code: b?.billing_country_code ?? null,
  };
}

/**
 * `names` is the staff members' display names by user id: the staff card shows who acted so
 * the team knows whom to ask. A customer or system row, or a user since deleted, has none.
 */
export function eventView(e: EventRow, names: ReadonlyMap<string, string> = new Map()) {
  return {
    id: e.id,
    type: e.type,
    actor: e.actorKind,
    actor_user_id: e.actorUserId,
    actor_name:
      e.actorKind === "staff" && e.actorUserId ? (names.get(e.actorUserId) ?? null) : null,
    subject_type: e.subjectType,
    subject_id: e.subjectId,
    detail: e.detail,
    created_at: iso(e.createdAt),
  };
}
