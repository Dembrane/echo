import { z } from "zod";
import { DELIVERIES } from "./billing-rules";

/**
 * The accounts API contract: every request and response body of the customer routes
 * (/api/v2/orgs/:orgId/account) and the staff and sam routes (/api/v2/admin/accounts),
 * and the route table naming each route's permission and shapes. routes.ts parses with
 * these schemas and the UI is built against them and against fixtures.ts, so a change
 * here is a change to both and lands in one commit with the fixtures.
 *
 * Conventions: snake_case keys, ISO 8601 timestamps (`...Z`), ISO dates (`YYYY-MM-DD`),
 * money in integer cents with an ISO 4217 currency, VAT rates in basis points (2100 = 21%).
 * Errors are `{ detail: string }`, or `{ detail: Issue[] }` with status 422 for validation.
 */

// ── shared pieces ───────────────────────────────────────────────────────

const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional text: absent, null and "" all mean "not given" and parse to null. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const nullish = <T extends z.ZodType>(s: T) => s.nullish().transform((v) => v ?? null);
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
export const IsoTime = z.iso.datetime({ offset: true });
const Cents = z.number().int().refine(Number.isSafeInteger, "Too large");
const Currency = z.string().regex(/^[A-Z]{3}$/, "Use an ISO 4217 code like EUR");
const Uuid = z.uuid();
/**
 * A link a person follows: http or https only, so never `javascript:` or `data:`. The same
 * rule as safeHttpUrl in @dembrane/core, written here because this file is copied into the
 * frontend and may import nothing but zod.
 */
const HttpUrl = z
  .url({ protocol: /^https?$/, error: "Use a link that starts with http:// or https://" })
  .max(2000)
  .refine((u) => !/[<>|\s]/.test(u), "Use a link that starts with http:// or https://");

export const AccountStage = z.enum(["prospect", "customer", "churned"]);
/**
 * Where the account's deal stands, under the names the team uses in Attio and in sam's
 * notices: In progress (call booked), Offer drafted, Offer sent, Offer accepted (signed,
 * billing and invoice details saved, every required document in), Invoice sent, Paid,
 * Lost, Parked. Read from the account's own documents, billing details and invoices on
 * every answer; nothing sets it. `parked` is never derived. Null: not an account yet.
 */
export const DealStage = z.enum([
  "in_progress",
  "offer_drafted",
  "offer_sent",
  "offer_accepted",
  "invoice_sent",
  "paid",
  "lost",
  "parked",
]);
export const Language = z.enum(["en", "nl"]);
/** A yearly licence, a single event, or a custom offer (the only kind with amendments). */
export const OfferTemplate = z.enum(["subscription", "event", "custom"]);
/** What a subscription offer's quantity counts: seats (default) or months of a flat price. */
export const BillingUnit = z.enum(["seat", "month"]);
export const DocumentKind = z.enum(["offer", "dpa", "invoice", "other"]);
export const DocumentStatus = z.enum(["draft", "sent", "viewed", "signed", "declined", "void"]);
export const InvoiceStatus = z.enum(["open", "paid", "overdue", "void"]);
export const TaskKind = z.enum(["sign", "billing_details", "upload", "generic"]);
export const TaskStatus = z.enum([
  "locked",
  "open",
  "submitted",
  "done",
  "changes_requested",
  "withdrawn",
]);
export const TicketStatus = z.enum(["waiting_on_customer", "waiting_on_dembrane", "resolved"]);
export const LegalKind = z.enum(["terms", "sla", "dpa"]);
export const FieldKind = z.enum([
  "signature",
  "initials",
  "name",
  "role",
  "date",
  "text",
  "checkbox",
]);
/** How a signature image was made on the signing screen. */
export const SignatureImageMethod = z.enum(["drawn", "typed", "uploaded"]);
/** `outside`: accepted outside dembrane and recorded by staff, with no signature image. */
export const SignatureMethod = z.enum(["drawn", "typed", "uploaded", "outside"]);
/**
 * How a customer accepted outside dembrane: an offer by their own order letter or purchase
 * order, by email, or by signing it on paper; a DPA on paper or as their own agreement.
 */
export const OutsideVia = z.enum(["order_letter", "email", "paper", "own_document"]);

export const Issue = z.object({
  type: z.string(),
  loc: z.array(z.union([z.string(), z.number()])),
  msg: z.string(),
});
export const ErrorBody = z.object({ detail: z.union([z.string(), z.array(Issue)]) });

// ── the pieces responses are made of ────────────────────────────────────

export const BankTransfer = z.object({
  iban: z.string(),
  bic: z.string(),
  account_name: z.string(),
  /** What to put in the transfer's description. */
  reference: z.string().nullable(),
});

export const InvoiceInfo = z.object({
  number: z.string().nullable(),
  exact_id: z.string().nullable(),
  issued_on: IsoDate.nullable(),
  due_on: IsoDate.nullable(),
  status: InvoiceStatus.nullable(),
  paid_at: IsoTime.nullable(),
  /** Always present: most customers pay by bank transfer. */
  bank_transfer: BankTransfer,
  /** Mollie checkout, only when one exists. */
  payment_url: z.string().nullable(),
});

export const Signer = z.object({
  email: z.string(),
  name: z.string().nullable(),
  role: z.string().nullable(),
  /** When they were named: the task has waited on them since. */
  named_at: IsoTime.nullable(),
  /** When they were last reminded: Remind waits a day after naming and after each reminder. */
  reminded_at: IsoTime.nullable(),
});

export const DocumentSummary = z.object({
  id: Uuid,
  kind: DocumentKind,
  title: z.string(),
  reference: z.string().nullable(),
  language: Language,
  version: z.number().int(),
  status: DocumentStatus,
  requires_signature: z.boolean(),
  currency: Currency.nullable(),
  subtotal_cents: z.number().int().nullable(),
  vat_cents: z.number().int().nullable(),
  total_cents: z.number().int().nullable(),
  valid_until: IsoDate.nullable(),
  sent_at: IsoTime.nullable(),
  viewed_at: IsoTime.nullable(),
  signed_at: IsoTime.nullable(),
  declined_at: IsoTime.nullable(),
  voided_at: IsoTime.nullable(),
  /** Someone named to sign instead of the organisation's admins. */
  signer: Signer.nullable(),
  /** The document as a PDF, unsigned: what the viewer renders and the fields overlay. */
  file_url: z.string().nullable(),
  /** The signed PDF (values and signature stamped on, audit page appended), once signed. */
  signed_pdf_url: z.string().nullable(),
  /** Accepted outside dembrane rather than signed here: how, and the day the customer accepted. */
  accepted_outside: z.object({ via: OutsideVia, accepted_on: IsoDate }).nullable(),
  /**
   * Whether the caller may save the PDF. False for a room member before the document is
   * signed: they read it inline (a browser can still save what it shows; this says what
   * the page offers). True for everyone else, and for a room member once it is signed.
   */
  may_download: z.boolean(),
  /**
   * Whether the caller may name someone to sign, or change who signs (Send to someone else,
   * and naming another person in the answer to who signs): owners and admins. False for
   * Billing, who sign themselves and remind the person already named; false for a room
   * member, the named signer, and on the staff side.
   */
  may_name_signer: z.boolean(),
  /** Next customer action on a sent document, for this verified viewer only.
   * Staff, receipts and older servers omit it. The write checks the live assignment again. */
  signing_state: z.enum(["ready", "assigned", "read_only", "waiting", "expired"]).optional(),
  /** On the account page, only the matching separate DPA that still needs a signature. */
  pending_dpa_id: Uuid.nullable().optional(),
  /** Invoices only. */
  invoice: InvoiceInfo.optional(),
});

export const Company = z.object({
  name: z.string(),
  address: z.string(),
  vat: z.string(),
  kvk: z.string(),
  iban: z.string(),
  bic: z.string(),
});

export const PinnedText = z.object({
  version: z.string(),
  effective_on: IsoDate.nullable(),
  url: z.string(),
});

export const OfferItem = z.object({
  description: text(500),
  /** Bulleted lines under the description, as on the offer templates. */
  bullets: z.array(text(300)).max(20).default([]),
  /**
   * Above zero, with at most two decimals (1.5 days, 0.25 hours). The amount is quantity
   * times unit price, rounded to the cent half up.
   */
  quantity: z
    .number()
    .positive()
    .max(1_000_000)
    .refine((q) => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6, "At most two decimals"),
  /** What the quantity counts, printed next to it: "months" gives "12 months". */
  unit: z.string().trim().max(30).optional(),
  unit_price_cents: Cents,
  vat_rate_bps: z.number().int(),
  /**
   * Left out, the line is charged. `optional`: shown with its price apart under the totals,
   * counted nowhere (the customer who wants it gets a revised offer). `included`: shown at
   * no charge with no price (`unit_price_cents` 0), counted nowhere. Totals, the invoice
   * request and the rule that an offer totals more than zero count charged lines only.
   */
  kind: z.enum(["optional", "included"]).optional(),
  /**
   * The heading this line sits under ("Co-development"). Give every line one, or none;
   * a section's lines sit together, and the offer prints each heading once, over its
   * lines, with their subtotal under them.
   */
  section: z.string().trim().min(1).max(120).optional(),
  /**
   * Optional lines only: the name of an option the customer may tick when they sign
   * ("Scenario A"). Lines with the same name are one option, chosen together; a chosen
   * option's lines are charged. The offer's `choose` says whether one or any are picked.
   */
  option: z.string().trim().min(1).max(60).optional(),
});

/**
 * The words of an offer staff and sam may change, in the offer's language. A template gives
 * them to every new draft; each draft can then change them for its customer alone.
 */
export const OfferText = z.object({
  /** Above the customer's name, and the document's name with its number: "Offer". */
  kind: text(60),
  /** The word before the person's name: "Hi", "Dear", "Beste". */
  greeting: text(40),
  /** Paragraphs separated by a blank line; one starting with "## " is a heading. */
  intro: z.string().trim().max(4000),
  /** One line each; an empty line leaves space above the next ("Best regards,"). */
  closing: z.string().trim().max(500),
  /** The table's heads: description, quantity, unit price, amount. */
  columns: z.tuple([text(40), text(40), text(40), text(40)]),
});
/** Only the words that change; the rest stay as they are. */
export const OfferTextChange = OfferText.partial();

export const OfferTemplateText = OfferText.extend({
  /** Days an offer stays valid from its date. */
  valid_days: z.number().int().min(1).max(365),
});

/** A template's words now: the staff's, or the built-in ones while nobody changed them. */
export const OfferTemplateView = OfferTemplateText.extend({
  template: OfferTemplate,
  language: Language,
  /** False while these are the built-in words. */
  changed: z.boolean(),
  updated_at: IsoTime.nullable(),
});
export const OfferTemplateList = z.object({ templates: z.array(OfferTemplateView) });
/**
 * PUT .../offer-templates/:template/:language: the words to change; the rest stay. New drafts
 * of that template take them; drafts already made keep theirs.
 */
export const OfferTemplateChange = OfferTemplateText.partial();

export const PricedLine = OfferItem.extend({
  net_cents: z.number().int(),
  vat_cents: z.number().int(),
  total_cents: z.number().int(),
  /**
   * After signing, on a line of an option: whether the customer chose it. A chosen line has
   * no `kind` any more and counts in the totals; one not chosen stays optional.
   */
  chosen: z.boolean().optional(),
});

/**
 * A term agreed with one customer that takes precedence over the standard documents, such
 * as a higher liability cap. Written by staff or sam in the offer's language, never by the
 * customer, and only on a custom offer.
 */
export const OfferAmendment = z.object({
  /** What it changes, in a few words: "Liability cap". */
  title: text(120),
  /** The term itself; a blank line separates paragraphs. */
  body: text(4000),
});

/**
 * Who is invoiced when it is not the customer: an agency, a sponsor, the customer's other
 * entity. As the offer stores it: the VAT number cleaned, empty values null.
 */
export const BillTo = z.object({
  name: z.string(),
  address: z.string(),
  postal_code: z.string().nullable(),
  city: z.string(),
  /** ISO 3166-1 alpha-2. */
  country_code: z.string(),
  vat_id: z.string().nullable(),
  email: z.string(),
  /** Their own reference for the invoice: a PO, project code or cost centre. */
  reference: z.string().nullable(),
});

/**
 * How an offer is invoiced when not all at once: `monthly` in equal parts, the first on
 * signing and each next one on the 1st of the following calendar month; `instalments` each
 * on signing (the first only) or on a date, with a share of the total in basis points that
 * add up to 10000. The last part takes the cents left by rounding.
 */
/**
 * Who signs a field: `signer`, the customer (every document); `second`, a second signatory of
 * the customer; `dembrane`, our counter-signature. The last two only on offers that ask.
 */
export const SignerRole = z.enum(["signer", "second", "dembrane"]);
/** Whose signature a row is, on a document that asks for more than one. */
export const SignatureSlot = z.enum(["customer", "second", "dembrane"]);

/**
 * A second signature an offer asks for: another signatory of the customer (named, or any
 * other member who may sign), or dembrane's counter-signature by the staff member named.
 */
export const SecondSigner = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("customer"),
    name: z.string().nullable(),
    email: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("dembrane"),
    name: z.string(),
    email: z.string(),
    role: z.string().nullable(),
  }),
]);

/** Who signs an offer and its DPA for dembrane when it is sent: a staff member. */
export const DembraneSigner = z.object({
  name: z.string(),
  role: z.string().nullable(),
  email: z.string(),
});

/** A PDF attached to an offer, listed in its clause and part of the PDF the customer signs. */
export const OfferAnnex = z.object({
  /** From 1, as the clause and the annex's pages name it. */
  number: z.number().int(),
  name: z.string(),
  pages: z.number().int(),
  sha256: z.string(),
  bytes: z.number().int(),
});

export const InvoicePlan = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("monthly"), parts: z.number().int().min(2).max(24) }),
  z.object({
    kind: z.literal("instalments"),
    parts: z
      .array(
        z.object({
          /** "signing", or the ISO date the part falls due. */
          on: z.union([z.literal("signing"), IsoDate]),
          share_bps: z.number().int().min(1).max(10_000),
        }),
      )
      .min(2)
      .max(12),
  }),
]);

/** The structured offer both the page and the PDF lay out. */
export const OfferContent = z.object({
  template: OfferTemplate,
  language: Language,
  offer_name: z.string(),
  date: IsoDate,
  reference: z.string(),
  person_name: z.string().nullable(),
  attention: z.string().nullable(),
  currency: Currency,
  valid_days: z.number().int(),
  company: Company,
  legal: z.object({ terms: PinnedText, sla: PinnedText, dpa: PinnedText }),
  items: z.array(OfferItem),
  /** The offer's own words; absent on offers drafted before they were data. */
  text: OfferText.optional(),
  vat_treatment: z.enum(["standard", "reverse_charge", "outside_eu"]).optional(),
  /** Subscription offers: what the quantity counts. Absent means seats. */
  billing_unit: BillingUnit.optional(),
  /** Custom offers: numbered terms that take precedence over the standard documents. */
  amendments: z.array(OfferAmendment).optional(),
  /** True when the DPA is its own document; absent on offers made before that. */
  dpa_separate: z.boolean().optional(),
  /** The customer's own terms for data processing, named in place of our DPA. */
  processing_terms: z.string().optional(),
  /** The customer's PO or reference for this offer, printed beside ours. */
  customer_reference: z.string().optional(),
  /** Who is invoiced in place of the customer, printed as "Invoiced to". */
  bill_to: BillTo.optional(),
  /** How the offer is invoiced when not all at once, printed as "How we invoice". */
  invoice_plan: InvoicePlan.optional(),
  /** True for an offer of zero staff chose on purpose: it is signed, never invoiced. */
  no_charge: z.literal(true).optional(),
  /** With options on its lines: the customer ticks exactly one, or any, when signing. */
  choose: z.enum(["any", "one"]).optional(),
  /** A second signature the offer asks for; accepted once every signature is in. */
  second_signer: SecondSigner.optional(),
  /** PDFs attached to the offer, in order: in its clause, its hash and the signed PDF. */
  annexes: z.array(OfferAnnex).optional(),
  /**
   * Who signs for dembrane when it is sent, as staff chose; absent takes the configured
   * signatory then. They sign the DPA always, and the offer when `dembrane_signs_offer`.
   */
  dembrane_signer: DembraneSigner.optional(),
  /** Staff chose that dembrane signs the offer itself when it is sent; absent: it does not. */
  dembrane_signs_offer: z.literal(true).optional(),
  /**
   * dembrane's signature, applied when the offer was sent and printed under the customer's
   * blanks; absent on a draft and on offers sent before dembrane signed what it sends.
   */
  dembrane_signature: z
    .object({
      name: z.string(),
      role: z.string().nullable(),
      email: z.string(),
      signed_at: IsoTime,
    })
    .optional(),
});

export const LegalPin = z.object({
  kind: LegalKind,
  version: z.string(),
  effective_on: IsoDate.nullable(),
  /** The page on dembrane.com, which shows the current version. */
  url: z.string(),
  /**
   * The text as this document pinned it (the version and hash named here), served by the
   * API to the people who may read the document; null where no such route exists (staff).
   */
  text_url: z.string().nullable(),
  sha256: z.string(),
});

const Fraction = z.number().min(0).max(1);

/**
 * A field placed on a page. Position and size are fractions of the page, measured from its
 * top-left corner, so they hold at any zoom. `key` names what a text field asks for
 * (`organisation`, `address`, `vat_number`, `po_number`), so the signature record can
 * read it; name, role and date fields need none.
 */
export const DocumentFieldInput = z.object({
  /** 1-based page number. */
  page: z.number().int().min(1),
  x: Fraction,
  y: Fraction,
  width: Fraction,
  height: Fraction,
  kind: FieldKind,
  label: text(120),
  required: z.boolean().default(true),
  /** Who fills it: the customer's signer, unless an offer asks for a second signature. */
  signer_role: SignerRole.default("signer"),
  key: optText(64),
});
export const DocumentField = DocumentFieldInput.extend({
  id: Uuid,
  /** Order of the "Next" walk: top to bottom, page by page. */
  sort: z.number().int(),
});

export const Signature = z.object({
  id: Uuid,
  name: z.string(),
  role: z.string(),
  email: z.string(),
  organisation: z.string(),
  address: z.string().nullable(),
  vat_number: z.string().nullable(),
  dpa_authorised: z.boolean(),
  signed_at: IsoTime,
  /** SHA-256 of the unsigned PDF that was signed. */
  sha256: z.string(),
  method: SignatureMethod,
  /** SHA-256 of the signature image; null when accepted outside dembrane. */
  image_sha256: z.string().nullable(),
  /** The field values as submitted, by field id. */
  values: z.record(z.string(), z.union([z.string(), z.boolean()])),
  /**
   * Null for a signature made here. Accepted outside dembrane: how, the day, their reference,
   * and the evidence file staff recorded with it (`evidence_url` for staff only).
   */
  outside: z
    .object({
      via: OutsideVia,
      accepted_on: IsoDate,
      customer_reference: z.string().nullable(),
      evidence_name: z.string(),
      evidence_sha256: z.string(),
      evidence_url: z.string().nullable(),
    })
    .nullable(),
});

const DraftReviewId = z.string().regex(/^[a-f0-9]{64}$/);

export const DocumentDetail = DocumentSummary.extend({
  /** Staff only. Identifies the draft and the customer signer they reviewed. */
  draft_review_id: DraftReviewId.optional(),
  /** Only the verified outside signer sees their live optional Billing invitation. */
  billing_invitation: z.object({ id: Uuid, expires_at: IsoTime }).optional(),
  /** The text of the document, for screen readers and search; the PDF is what is signed. */
  body: z.string().nullable(),
  content: OfferContent.nullable(),
  lines: z.array(PricedLine).nullable(),
  /** SHA-256 of the unsigned PDF at `file_url`; the sign request sends it back. */
  sha256: z.string().nullable(),
  page_count: z.number().int().nullable(),
  /** Where the signer fills in and signs, in walk order. */
  fields: z.array(DocumentField),
  legal: z.array(LegalPin),
  /** One line on the signing screen saying why signing matters. */
  signing_note: z.string().nullable(),
  /**
   * The sentence the signer confirms, with {name}, {role} and {organisation} filled from
   * the name and role fields and the `organisation` text field. Send the filled sentence
   * back as `confirmation_text`; the server builds the same one and checks it.
   */
  confirmation: z
    .object({ dpa_authorised: z.string(), dpa_not_authorised: z.string().nullable() })
    .nullable(),
  signature: Signature.nullable(),
  /** Every signature made so far, in order: one on most documents. */
  signatures: z.array(
    z.object({
      slot: SignatureSlot,
      name: z.string(),
      role: z.string().nullable(),
      email: z.string(),
      signed_at: IsoTime,
    }),
  ),
  /**
   * The signatures still to come on a sent document that asks for more than one, in the
   * order they are asked for; empty once all are in, or on a document that asks for one.
   */
  awaiting_signatures: z.array(SignatureSlot),
  /**
   * What the signing screen fills in for the `organisation` and `address` text fields: the
   * billed name (else the organisation's) and the billing address, null when unknown; and
   * for the `po_number` field the reference the offer carries, never the billing PO, which
   * may belong to another order.
   */
  prefill: z.object({
    organisation: z.string().nullable(),
    address: z.string().nullable(),
    po_number: z.string().nullable(),
  }),
  /**
   * How the caller reaches it: as a member who runs the account, as the named signer, as a
   * room member (reads the offer and the DPA: no prefill, no fields, nothing to confirm),
   * or as staff.
   */
  access: z.enum(["member", "signer", "room", "staff"]),
  /**
   * Staff only, else null: the dashboard page where staff read this document, and change
   * and send it while it is a draft. The link sam gives the deal owner.
   */
  staff_url: z.string().nullable(),
  /**
   * Staff only, and only for a sent document the customer acts on, else null: the two
   * links the deal owner gives the customer in their own email. `sign_in` is the sign-in
   * that leads to the organisation's account, `document` where this document is read and
   * signed.
   */
  customer_links: z.object({ sign_in: z.string(), document: z.string() }).nullable(),
  /**
   * Staff only, null exactly when `customer_links` is, or when the account has no contact
   * with an address: the email the deal owner sends the customer, ready to copy. `to` is the
   * account's contact, `subject` and `body` are plain text in the offer's language (the
   * body greets the contact, names the offer, carries both links and the date it is valid
   * until, and is signed with the first name of the staff member asking). dembrane sends
   * nothing; the deal owner sends it and tells sam in the offer's thread.
   */
  customer_email: z.object({ to: z.string(), subject: z.string(), body: z.string() }).nullable(),
});

/**
 * Tasks echo creates itself carry a code and its params, never text: the UI words them in
 * the viewer's language. `sign_offer` and `sign_dpa` have `document_title`, and `sign_offer`
 * also `offer_template` (`event`, `subscription`) and `offer_reference` when the offer has
 * them; `billing_details` has none. `who_signs` (the offer's params and, once answered,
 * `dpa_same` and `dpia` as "true"/"false") asks who signs the offer and the DPA sent with
 * it, and is done by its own form (answerWhoSigns), never by a reply. Tasks staff or sam
 * write have no code and carry their own title and body.
 *
 * The four onboarding codes are done by the step itself, never by a reply, and ask for no
 * check-in: `explore_demo` (params `project_id`, `workspace_id`: the demo project) is
 * done when a member opens it, `watch_tutorial` when the tutorial link is clicked from the
 * task (no one can tell a video was watched), `create_project` (`workspace_id` where a
 * first project goes, when there is one) when a project that is not a synthetic demo is
 * created in the organisation, and `book_call` when a call is booked. Sending an offer
 * withdraws the ones not yet done, so the offer's tasks stand alone.
 */
export const TaskCode = z.enum([
  "who_signs",
  "sign_offer",
  "billing_details",
  "sign_dpa",
  "explore_demo",
  "watch_tutorial",
  "create_project",
  "book_call",
]);

export const Task = z.object({
  id: Uuid,
  /** Set for tasks echo creates; title and body are null then. */
  code: TaskCode.nullable(),
  params: z.record(z.string(), z.string()).nullable(),
  title: z.string().nullable(),
  body: z.string().nullable(),
  kind: TaskKind,
  status: TaskStatus,
  /** Greyed out until the document it waits for is signed. */
  locked: z.boolean(),
  /**
   * The document whose signature opens this task, and its title ("Opens after you sign
   * <title>"). A locked billing details task waits for the first signed offer: both are
   * null until an offer exists, then they name the newest offer waiting for a signature.
   */
  locked_until_document_id: Uuid.nullable(),
  locked_until_title: z.string().nullable(),
  document_id: Uuid.nullable(),
  due_on: IsoDate.nullable(),
  opened_at: IsoTime.nullable(),
  response_text: z.string().nullable(),
  response_file_name: z.string().nullable(),
  submitted_at: IsoTime.nullable(),
  review_note: z.string().nullable(),
  reviewed_at: IsoTime.nullable(),
  /**
   * A task that waits on the customer never emails them. When it has waited its interval
   * the account's owner at dembrane is asked to check in: next at this time, every
   * `reminder_interval_days`, `reminders_sent` times so far.
   */
  next_reminder_at: IsoTime.nullable(),
  reminder_interval_days: z.number().int().nullable(),
  reminders_sent: z.number().int(),
});

export const TicketMessage = z.object({
  id: Uuid,
  body: z.string(),
  from: z.enum(["customer", "dembrane"]),
  /** Who wrote a customer message, for staff; null on dembrane's and on the customer page. */
  author_name: z.string().nullable().default(null),
  created_at: IsoTime,
});

/**
 * Until the contract release, resolved goes out as the previous release's "closed" with `closed_at`;
 * read here as resolved. A previous-release API pod also sends "open" and no resolved_at or author_name.
 */
export const Ticket = z.object({
  id: Uuid,
  subject: z.string(),
  status: z.union([
    TicketStatus,
    z.literal("closed").transform(() => "resolved" as const),
    z.literal("open").transform(() => "waiting_on_dembrane" as const),
  ]),
  created_at: IsoTime,
  updated_at: IsoTime,
  resolved_at: IsoTime.nullable().default(null),
  closed_at: IsoTime.nullable().optional(),
  messages: z.array(TicketMessage),
});

/**
 * How a customer gets invoices. `other`: neither email nor Peppol. What they wrote about it
 * is in `invoice_portal` and reached dembrane as a question; a person sends each invoice
 * by hand.
 */
export const InvoiceDelivery = z.enum(DELIVERIES);
/** What Exact can send by itself, and so what staff may switch between. */
export const SentDelivery = z.enum(["peppol", "email"]);
export const PeppolMatch = z.object({ participant_id: z.string(), name: z.string().nullable() });

export const BillingDetails = z.object({
  legal_name: z.string().nullable(),
  vat_id: z.string().nullable(),
  /**
   * true: the organisation said it has no VAT number. false: it was asked and gave one.
   * null: not asked (a country outside the EU, details from before).
   */
  no_vat_number: z.boolean().nullable(),
  kvk_number: z.string().nullable(),
  kbo_number: z.string().nullable(),
  billing_email: z.string().nullable(),
  po_number: z.string().nullable(),
  peppol_id: z.string().nullable(),
  /** The Peppol directory's entry for the saved VAT, KvK or KBO number. */
  peppol_match: PeppolMatch.nullable(),
  /** null: not chosen yet, so Peppol when there is a match and email otherwise. */
  invoice_delivery: InvoiceDelivery.nullable(),
  /**
   * What the customer wrote about how they receive invoices, when `invoice_delivery` is
   * `other`. Often the name of their invoice portal.
   */
  invoice_portal: z.string().nullable(),
  address_line1: z.string().nullable(),
  address_line2: z.string().nullable(),
  postal_code: z.string().nullable(),
  city: z.string().nullable(),
  /** The country's English name, as it reads on an invoice. */
  country: z.string().nullable(),
  /** ISO 3166-1 alpha-2; null for details saved before the form had a list of countries. */
  country_code: z.string().nullable(),
});

export const OrganisationRef = z.object({
  id: Uuid,
  name: z.string(),
  account_stage: AccountStage.nullable(),
});

export const TimelineEvent = z.object({
  id: Uuid,
  type: z.string(),
  actor: z.enum(["customer", "staff", "system"]),
  actor_user_id: Uuid.nullable(),
  /** The staff member's display name, on staff rows of the staff card; null otherwise. */
  actor_name: z.string().nullable(),
  subject_type: z.string().nullable(),
  subject_id: z.string().nullable(),
  detail: z.unknown().nullable(),
  created_at: IsoTime,
});

// ── customer requests and responses ─────────────────────────────────────

/** GET /api/v2/orgs/:orgId/account: the whole page in one read. */
export const AccountPage = z.object({
  organisation: OrganisationRef,
  /**
   * `account`: the caller runs the account (owner, admin, Billing) and sees all of it.
   * `room`: a member brought into the data room, who sees the offer and the DPA and their
   * tasks only; billing is empty and there are no questions.
   */
  access: z.enum(["account", "room"]),
  /** Next steps first: open, sent back, locked, waiting on us, done. */
  tasks: z.array(Task),
  documents: z.array(DocumentSummary),
  billing: BillingDetails,
  tickets: z.array(Ticket),
  /** The needs form the account came from, to prefill "Book a call". */
  needs_form_reference: z.string().nullable(),
});

export const ViewResponse = z.object({ status: DocumentStatus });

/** A PNG, base64 without the data: prefix, at most 512 KB decoded. */
export const SignatureImage = z.object({
  png_base64: z.string().min(100).max(700_000),
  method: SignatureImageMethod,
});

export const SignRequest = z.object({
  /** Omission signs only. Acceptance names the exact live grant shown on this document. */
  accept_billing_invite: Uuid.optional(),
  /** The sha256 of the unsigned PDF as the page received it (DocumentDetail.sha256). */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, "sha256 must be 64 lowercase hex characters"),
  /** Every field's value by field id: text for text, name, role and date; true/false for checkboxes. */
  values: z.record(z.string(), z.union([z.string().max(1000), z.boolean()])),
  signature: SignatureImage,
  /** Initials fields get this image, or the signature image when absent. */
  initials: SignatureImage.nullish().transform((v) => v ?? null),
  /** Offers: may the signer also agree to data processing? No creates a separate DPA task. */
  dpa_authorised: z.boolean(),
  confirmation_text: text(4000),
});
export const SignResponse = z.object({
  signature_id: Uuid,
  signed_at: IsoTime,
  confirmation_text: z.string(),
});

export const DeclineRequest = z.object({ reason: optText(2000) });
export const DeclineResponse = z.object({ status: z.literal("declined") });

/**
 * POST .../documents/:docId/signer: names someone to sign, or changes who signs. Owners and
 * admins only (else 403 room.name_signer_admins_only), since someone who is not a member is
 * invited in with the Billing role.
 */
export const NameSignerRequest = z.object({
  /** Pass the naming shown at confirmation, or null if no one was named yet. */
  expected_named_at: IsoTime.nullable().optional(),
  name: text(200),
  email: z.email().max(255),
  role: optText(200),
});
export const NameSignerResponse = z.object({ signer: Signer });

/** The token from the invitation link (`?invite=`), which nameSigner puts in the email. */
const InviteToken = z.string().trim().min(16).max(64);
export const SignerInviteQuery = z.object({ invite: InviteToken });
/**
 * The invitation page, before sign-in: who asked, for which document, and the person named,
 * split into the names the page fills in. `has_account`: the address already has a dembrane
 * account, so the page asks only for the code. `status`: `open` while it waits for them.
 */
export const SignerInvite = z.union([
  z.object({ status: z.enum(["closed", "signed", "expired"]) }),
  z.object({
    organisation: z.object({ name: z.string() }),
    inviter: z.object({ name: z.string() }).nullable(),
    document: z.object({ title: z.string(), kind: DocumentKind, reference: z.string().nullable() }),
    signer: z.object({
      email: z.string(),
      first_name: z.string(),
      last_name: z.string(),
      role: z.string().nullable(),
    }),
    status: z.literal("open"),
    has_account: z.boolean(),
    for_viewer: z.boolean().optional(),
  }),
]);
/** After the code sign-in: the names someone new confirmed; an existing account keeps its own. */
export const AcceptSignerInviteRequest = z.object({
  invite: InviteToken,
  first_name: text(100),
  last_name: optText(100),
});
export const AcceptSignerInviteResponse = z.object({ org_id: Uuid, document_id: Uuid });

/**
 * Who signs an offer, asked once before it is signed. `offer_signer` null: the person
 * answering. `dpa_same`: whoever signs the offer also signs the DPA sent with it; else
 * `dpa_signer` does (null: the person answering). `dpia`: they want their own data
 * protection impact assessment, which sam follows up from the task's response. Naming
 * anyone is for owners and admins: from Billing such an answer is refused whole (403
 * room.name_signer_admins_only) and nothing of it is applied.
 */
export const WhoSignsRequest = z.object({
  /** A stale form must not silently replace another manager's decision. */
  expected: z
    .object({
      offer_named_at: IsoTime.nullable(),
      dpa: z.object({ document_id: Uuid, named_at: IsoTime.nullable() }).nullable(),
    })
    .optional(),
  offer_signer: NameSignerRequest.nullable(),
  dpa_same: z.boolean(),
  dpa_signer: NameSignerRequest.nullable(),
  dpia: z.boolean(),
});

/**
 * Saving the billing details completes the billing details task at once (status `done`, no
 * review by us); we hear about it through the event and the Slack post.
 */
export const BillingUpdateRequest = z.object({
  legal_name: text(255),
  billing_email: z.email().max(255),
  address_line1: text(255),
  address_line2: optText(255),
  postal_code: text(32),
  city: text(255),
  /** ISO 3166-1 alpha-2. It decides which numbers below are asked: see billing-rules.ts. */
  country_code: optText(2),
  /** For callers from before `country_code`: a code or a country's name. One of the two. */
  country: optText(64),
  vat_id: optText(64),
  /**
   * The organisation says it has no VAT number; asked in the EU. Left out, a KvK or KBO
   * number without a VAT number says the same.
   */
  no_vat_number: z.boolean().nullish(),
  kvk_number: optText(32),
  kbo_number: optText(32),
  po_number: optText(128),
  peppol_id: optText(128),
  /** Left out: unchanged. */
  invoice_delivery: InvoiceDelivery.nullable().optional(),
  /**
   * Required with `invoice_delivery: "other"`, and kept only then: how the organisation
   * receives invoices, in its own words. New or changed text opens a question to dembrane.
   */
  invoice_portal: optText(2000),
});

/** The Peppol directory entry for these numbers, before saving them. */
export const PeppolLookupRequest = z.object({
  vat_id: optText(64),
  kvk_number: optText(32),
  kbo_number: optText(32),
});
export const PeppolLookupResponse = z.object({ match: PeppolMatch.nullable() });

/** JSON form; the multipart form sends `response_text` and `file` (max 20 MB). */
export const TaskSubmitRequest = z.object({ response_text: optText(8000) });

/** `id`: one per draft; resent by the same person it answers as the first send, by anyone else or edited a 409 support.duplicate_id. */
export const TicketOpenRequest = z.object({
  subject: text(255),
  body: text(8000),
  id: Uuid.optional(),
  /** Set when asked from the AI models page, which then says when the account asked. */
  ai_provider: z.enum(["scaleway", "google"]).optional(),
});
/** `id` as on TicketOpenRequest, for this one message. */
export const TicketReplyRequest = z.object({ body: text(8000), id: Uuid.optional() });

export const BookingRequest = z.object({ uid: text(255), start: optText(64), status: optText(64) });
export const BookingResponse = z.object({ recorded: z.literal(true) });
/** POST tutorial-opened: the tutorial link was clicked from "Watch the tutorial". */
export const TutorialOpenedResponse = z.object({ recorded: z.literal(true) });

export const SigningRequests = z.array(
  z.object({
    organisation: z.object({ id: Uuid, name: z.string() }),
    document: DocumentSummary,
  }),
);

// ── staff and sam ───────────────────────────────────────────────────────

export const AccountListQuery = z.object({
  /** A stage, or `none` for organisations that are not managed as accounts yet. */
  stage: nullish(z.enum(["prospect", "customer", "churned", "none"])),
  /** Only accounts whose deal stands at this stage. */
  deal_stage: nullish(DealStage),
  /** Part of the organisation's name or of a member's email address. */
  q: optText(200),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** When the deal reached each step of its stage, as the list and the card show them. */
export const DealMilestones = z.object({
  offer_drafted: IsoTime.nullable(),
  offer_sent: IsoTime.nullable(),
  signed: IsoTime.nullable(),
  billing_details: IsoTime.nullable(),
  /** Every other document that goes with the offer is signed, such as its separate DPA. */
  documents_signed: IsoTime.nullable(),
  invoice_sent: IsoTime.nullable(),
});

export const AccountListItem = z.object({
  id: Uuid,
  name: z.string(),
  stage: AccountStage.nullable(),
  deal_stage: DealStage.nullable(),
  milestones: DealMilestones,
  created_at: IsoTime.nullable(),
  /** Waiting on the customer. */
  open_tasks: z.number().int(),
  /** Submitted, waiting on us. */
  waiting_on_us: z.number().int(),
  unsigned_documents: z.number().int(),
  overdue_invoices: z.number().int(),
  open_tickets: z.number().int(),
});
export const AccountList = z.object({
  accounts: z.array(AccountListItem),
  limit: z.number().int(),
  offset: z.number().int(),
});

export const CreateAccountRequest = z.object({
  organisation_name: text(255),
  /** Becomes the organisation's admin; signs in with a one-time code. */
  contact_email: z.email().max(255),
  contact_name: optText(255),
  pricing_configuration_reference: optText(255),
  stage: z.enum(["prospect", "customer"]).default("prospect"),
  language: Language.default("nl"),
});
export const CreateAccountResponse = z.object({
  org_id: Uuid,
  created: z.boolean(),
  contact: z.object({ user_id: Uuid, created: z.boolean() }),
  pricing_configuration_id: Uuid.nullable(),
  /** The sign-in link that lands on the account page. */
  continue_url: z.string(),
});

/** What a signed offer's invoice request still waits for (packages/accounts/src/invoice.ts). */
export const InvoiceWait = z.enum(["billing_details", "dpa"]);

export const AccountCard = z.object({
  organisation: OrganisationRef.extend({
    created_at: IsoTime.nullable(),
    deal_stage: DealStage.nullable(),
    milestones: DealMilestones,
  }),
  account_manager: z
    .object({ id: Uuid, email: z.string().nullable(), name: z.string().nullable() })
    .nullable(),
  billing: BillingDetails,
  needs_form: z
    .object({
      id: Uuid,
      reference: z.string().nullable(),
      status: z.string().nullable(),
      email: z.string().nullable(),
      answers: z.unknown().nullable(),
      config: z.unknown().nullable(),
      booking_status: z.string().nullable(),
      booking_uid: z.string().nullable(),
    })
    .nullable(),
  /** The synthetic demo's links, as the seed printed them. */
  demo: z.unknown().nullable(),
  members: z.array(
    z.object({
      app_user_id: Uuid,
      email: z.string().nullable(),
      name: z.string().nullable(),
      role: z.string(),
      since: IsoTime.nullable(),
    }),
  ),
  pending_invites: z.array(z.object({ email: z.string(), role: z.string(), expires_at: IsoTime })),
  usage: z.object({ workspaces: z.number().int(), projects: z.number().int() }),
  documents: z.array(DocumentSummary),
  /** Signed offers whose invoice is not asked for yet, and what each still waits for. */
  invoice_waits: z.array(z.object({ document_id: Uuid, waits_for: z.array(InvoiceWait) })),
  tasks: z.array(Task),
  /** A staff card lists account questions. Open one to read its public messages.
   * Older servers sent the whole thread without the summary flag. */
  tickets: z.array(Ticket.extend({ summary_only: z.literal(true).optional() })),
  /** Support tickets of the organisation in every scope, internal ones left out; a previous-release API pod sends neither. */
  open_tickets: z.number().int().default(0),
  total_tickets: z.number().int().default(0),
  timeline: z.array(TimelineEvent),
  /** Who signs a new offer for dembrane unless staff choose another; null: nobody set. */
  dembrane_signer: DembraneSigner.nullable(),
});

/** The `prospect` block of POST /api/v2/admin/popcorn/demos. */
export const ProspectBlock = z.object({
  organisation_name: text(255),
  /** Required: every demo names the person it is for; they become the admin. */
  contact_email: z.email().max(255),
  contact_name: optText(255),
  pricing_configuration_reference: optText(255),
  language: Language.default("nl"),
});

/**
 * Makes any existing organisation an account (a free-tier signup, a customer who never had
 * a demo): sets its stage, and makes sure it has a billing account and the billing task.
 */
export const EnableAccountRequest = z.object({
  stage: AccountStage.default("customer"),
  language: Language.default("nl"),
});

export const UpdateAccountRequest = z.object({
  account_stage: AccountStage.optional(),
  /** An @dembrane.com app user, or null to clear. */
  account_manager_id: Uuid.nullable().optional(),
  /** How Exact delivers this customer's invoices; null: Peppol when found, else email. */
  invoice_delivery: SentDelivery.nullable().optional(),
});

export const PushOfferRequest = z.object({
  template: OfferTemplate,
  language: Language,
  /**
   * Who the offer is for, under its kind on the PDF ("Event offer", "Yearly license
   * offer"). The document's name is the kind and the reference ("Event offer 515").
   */
  offer_name: text(200),
  /** Who the greeting names. */
  person_name: optText(200),
  /** "T.a.v." on event offers. */
  attention: optText(200),
  /** The offer id on the letterhead; generated when absent. */
  reference: optText(64),
  title: optText(255),
  currency: Currency.default("EUR"),
  /** The offer date; today when absent. Valid for `valid_days` from it. */
  date: nullish(IsoDate),
  items: z.array(OfferItem).min(1).max(50),
  /**
   * The offer's own words over its template's (GET .../offer-templates): give only what
   * differs. On a change, absent keeps the draft's words, a field changes that one, and null
   * goes back to the template's. Changing the template without words takes the new one's.
   */
  text: OfferTextChange.nullable().optional(),
  /** Days the offer stays valid; the template's (14) when absent. On a change, absent keeps the draft's. */
  valid_days: z.number().int().min(1).max(365).nullable().optional(),
  /**
   * Dutch VAT on the lines (default), reverse-charged within the EU, or none outside it.
   * The last two take only 0% lines, and the offer says why there is no VAT.
   */
  vat_treatment: z.enum(["standard", "reverse_charge", "outside_eu"]).default("standard"),
  /**
   * Custom offers only, at most 10: each is numbered, listed among the documents that form
   * the agreement, and takes precedence over them where they differ.
   */
  amendments: z.array(OfferAmendment).max(10).default([]),
  /**
   * The customer's own terms for data processing, in the offer's language, listed among the
   * documents that form the agreement in place of our DPA ("'GIBIT 2025 standaard' voor
   * verwerking ..."). The customer then signs the offer only: no DPA of its own is sent and
   * nobody is asked who signs it. On a change, absent keeps the draft's line and null drops it.
   */
  processing_terms: z.string().trim().max(500).nullable().optional(),
  /**
   * The customer's purchase order or reference for this offer ("PO 4500135224"), printed
   * beside ours and asked again, filled in, when they sign; what they sign goes on the
   * invoice, before the PO in the organisation's billing details. On a change, absent keeps
   * the draft's and null drops it.
   */
  customer_reference: z.string().trim().max(64).nullable().optional(),
  /**
   * Who is invoiced when it is not the customer (an agency, a sponsor, a shared service
   * centre): printed on the offer as "Invoiced to", and carried by the invoice request as its
   * `billing` in place of the customer's details, which it then does not wait for. The VAT
   * treatment is judged on this party: one that contradicts its country answers 422
   * `offer.bill_to_*`. Its `reference` goes on the invoice before any other. On a change,
   * absent keeps the draft's and null drops it.
   */
  bill_to: z
    .object({
      name: text(200),
      address: text(200),
      postal_code: optText(20),
      city: text(100),
      /** ISO 3166-1 alpha-2. */
      country_code: z.string().trim().length(2),
      /** Absent: they have none. Cleaned and checked against the country's format. */
      vat_id: optText(32),
      email: z.email().max(255),
      reference: optText(64),
    })
    .nullable()
    .optional(),
  /**
   * How the offer is invoiced when not all at once (absent or null: at once). Printed as
   * "How we invoice". After signing echo asks for one invoice per part when it falls due,
   * each request saying which part it is. Parts need one VAT rate on the charged lines. On
   * a change, absent keeps the draft's and null drops it.
   */
  invoice_plan: InvoicePlan.nullable().optional(),
  /**
   * An offer of zero on purpose (a free pilot, a scholarship, an agreement with no price):
   * lines may be 0 and the total must be exactly 0. It is sent and signed as any offer,
   * asks the customer for no billing details and never produces an invoice request. Without
   * it a total of zero answers 422 `offer.zero_total`. On a change, absent keeps the draft's.
   */
  no_charge: z.boolean().optional(),
  /**
   * With options on optional lines (`items[].option`): `one` (the customer ticks exactly one
   * when signing, as between two scenarios) or `any` (none, some or all; the default). The
   * ticks are fields of the PDF, recorded with the signature and stamped on the signed copy;
   * the chosen lines become charged and the document's totals and the invoice request follow.
   * With `one`, every choice must make an offer above zero. Not with an invoice plan or
   * `no_charge`. On a change, absent keeps the draft's.
   */
  choose: z.enum(["any", "one"]).optional(),
  /**
   * A second signature: `customer`, another signatory of theirs (name and email when known;
   * without an email any other member who may sign), or `dembrane`, our counter-signature by
   * the staff member named, who signs from the staff page. The offer is accepted, and its
   * tasks and invoice follow, once every signature is in; each is its own record. On a
   * change, absent keeps the draft's and null drops it.
   */
  second_signer: z
    .discriminatedUnion("kind", [
      z.object({
        kind: z.literal("customer"),
        name: optText(200),
        email: z
          .email()
          .max(255)
          .nullish()
          .transform((v) => v ?? null),
      }),
      z.object({
        kind: z.literal("dembrane"),
        name: text(200),
        email: z.email().max(255),
        role: optText(200),
      }),
    ])
    .nullable()
    .optional(),
  /**
   * Who signs the DPA the offer sends for dembrane, and the offer too when
   * `dembrane_signs_offer`: a staff member, printed with name and role. Absent or null takes
   * the configured signatory at sending. On a change, absent keeps the draft's and null drops it.
   */
  dembrane_signer: z
    .object({ name: text(200), email: z.email().max(255), role: optText(200) })
    .nullable()
    .optional(),
  /**
   * True: dembrane signs the offer itself when it is sent, so the customer's signature
   * completes it. Absent or false: only the customer signs the offer (the DPA is always
   * signed by dembrane). On a change, absent keeps the draft's.
   */
  dembrane_signs_offer: z.boolean().optional(),
  /**
   * Who signs the offer for the customer, named as POST .../documents/:docId/signer names
   * them: on a send they are invited and emailed at once, so the sign-in step sends them a
   * code; a draft keeps them and invites them when it is sent. Absent or null names nobody,
   * as before. On a change, absent keeps the draft's and null drops it. Naming emails them,
   * so a staff key that names someone on a send answers 403 `staff.key_cannot_email`.
   */
  customer_signer: NameSignerRequest.nullable().optional(),
  /**
   * Subscription offers only: `seat` (default when absent) prices per seat per month and the quantity
   * is seats; `month` prices per month and the quantity is months, with no mention of seats.
   */
  billing_unit: BillingUnit.optional(),
  /** The Attio deal id, echoed in every event about this offer. */
  external_ref: optText(255),
  /**
   * An unsigned offer this one replaces; it is voided when this one is sent. A draft leaves
   * it with the customer until then, and its send answers 409 if that offer was signed.
   */
  supersedes_id: nullish(Uuid),
  /**
   * Send now (default), or keep a draft that staff send later with POST .../send. A draft
   * is seen by staff only and adds nothing to the customer's account. When it is sent it
   * gets that day's date (a date in the future stays) and the legal texts in force then.
   */
  send: z.boolean().default(true),
  /**
   * With `send`: also email the people who run the account that the offer is ready. Off
   * unless asked for: the offer appears in the customer's account and the deal owner sends
   * their own email with `customer_links`. Only a signed-in person may ask for it; a staff
   * key that does answers 403 `staff.key_cannot_email`.
   */
  notify: z.boolean().default(false),
});
/** `task` is null for a draft: "Review and sign the offer" is created when it is sent. */
export const PushOfferResponse = z.object({ document: DocumentDetail, task: Task.nullable() });

/**
 * PUT .../offers/:docId replaces what a draft offer says, in place: the document id, its
 * reference and its staff page stay. `reference`, `date`, `external_ref`, `currency` and a
 * title of its own keep the draft's value when absent. A sent offer answers 409.
 */
export const UpdateOfferRequest = PushOfferRequest.omit({
  send: true,
  supersedes_id: true,
}).extend({ currency: Currency.optional(), expected_draft: DraftReviewId.optional() });

export const PushDocumentRequest = z.object({
  kind: z.enum(["dpa", "other"]),
  title: optText(255),
  language: Language.default("en"),
  /** Markdown. A DPA without a body gets the newest published DPA text. */
  body: nullish(z.string().max(200_000)),
  pdf_base64: nullish(z.string().max(14_000_000)),
  requires_signature: z.boolean().default(false),
  reference: optText(64),
  external_ref: optText(255),
  supersedes_id: nullish(Uuid),
  /** A task pointing at it, created when it is sent (a signing task when it needs a signature). */
  task: nullish(z.object({ title: text(255), body: optText(4000) })),
  /**
   * Fields for an uploaded PDF that needs a signature. Without them the document stays a
   * draft until staff place fields (PUT .../fields) and send it. Text documents rendered by
   * echo get a signing block with its fields automatically.
   */
  fields: nullish(z.array(DocumentFieldInput).max(100)),
  /** Send now (default) or keep as a draft. */
  send: z.boolean().default(true),
});
export const PushDocumentResponse = z.object({ document: DocumentDetail, task: Task.nullable() });

/**
 * POST .../offers/:docId/annexes: a PDF attached to a draft offer, at most 10 MB, 5 per
 * offer. It is listed in the offer's clause by its name and pages, follows the offer's pages
 * in the PDF the customer reads and signs, and is part of the hash fixed when it is sent.
 */
export const AddAnnexRequest = z.object({
  name: text(120),
  pdf_base64: z.string().min(1).max(14_000_000),
});

/**
 * POST .../documents/:docId/countersign: dembrane's counter-signature of an offer that asks
 * for it, by the staff member it names, signed in as themselves (a staff key cannot). The
 * date is today; name and role are the offer's.
 */
export const CountersignRequest = z.object({ signature: SignatureImage });

/** A reason is optional, except to void a document accepted outside dembrane. */
export const VoidRequest = z.object({ reason: optText(2000) });

/**
 * Staff record that the customer accepted a sent offer or DPA outside dembrane: their order
 * letter or purchase order, an email, a signature on paper, or (a DPA) their own agreement
 * signed. It has the effects of a signature made here, and is undone only by voiding the
 * document with a reason. `accepted_on` is the day their letter, email or signature gives:
 * not in the future, not before the document was sent. The evidence is a PDF or the email
 * saved as EML, at most 10 MB. `customer_reference` (offers) is their PO or reference, which
 * goes on the invoice before the one the offer carried.
 */
export const AcceptOutsideRequest = z.object({
  via: OutsideVia,
  name: text(200),
  role: optText(200),
  email: z.email().max(255),
  accepted_on: IsoDate,
  customer_reference: optText(64),
  /** An offer with options: the names of those the customer chose (`one`: exactly one). */
  chosen_options: z.array(z.string().trim().max(60)).max(20).optional(),
  evidence_name: text(255),
  evidence_base64: z.string().min(1).max(14_000_000),
});

/**
 * A message to the people who run an account, sent by its account manager from the staff
 * card: a withdrawn document, a check-in on a task that waits on them. sam does not send
 * these; it tells the manager in Slack and the manager decides. echo renders the email in
 * each recipient's language, signed by the account's manager, replies reaching them.
 * `note` is the manager's own line, shown as written. `dry_run` renders without sending,
 * for the preview, and is all a staff key gets: a key that sends answers 403
 * `staff.key_cannot_email`. Invoices are not among them: Exact sends the invoice itself.
 */
export const MessageKind = z.enum(["document_withdrawn", "task_reminder"]);
export const SendMessageRequest = z
  .object({
    kind: MessageKind,
    /** Compare against the staff preview before queueing. Older clients omit it. */
    preview_id: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    /** The withdrawn document. */
    document_id: nullish(Uuid),
    /** The task to check in on. */
    task_id: nullish(Uuid),
    note: optText(1000),
    dry_run: z.boolean().default(false),
  })
  .refine((m) => (m.kind === "task_reminder" ? Boolean(m.task_id) : Boolean(m.document_id)), {
    message: "task_reminder takes task_id; document_withdrawn takes document_id",
  });
export const RenderedMessage = z.object({
  to: z.string(),
  language: z.string(),
  subject: z.string(),
  html: z.string(),
  text: z.string(),
});
export const SendMessageResponse = z.object({
  /** A changed preview queues nothing. Review the current recipients and message again. */
  preview_id: z.string().optional(),
  /** How many emails were queued. Zero on a dry run or a stale preview. */
  queued: z.number().int(),
  messages: z.array(RenderedMessage),
});

export const DocumentFields = z.object({
  document_id: Uuid,
  status: DocumentStatus,
  page_count: z.number().int().nullable(),
  fields: z.array(DocumentField),
});
/** Replaces all fields of a draft document; a sent document's fields are fixed. */
export const SetFieldsRequest = z.object({ fields: z.array(DocumentFieldInput).max(100) });
/**
 * Sends a draft; `task` also creates its task (a signing task when it needs a signature).
 * A named signer is emailed. The deal owner can send `customer_links` themselves.
 * `notify` also emails the people who run the account. A staff key cannot cause email.
 */
export const SendDocumentRequest = z.object({
  /** The offer draft shown at confirmation. Older clients omit it. */
  expected_draft: DraftReviewId.optional(),
  task: nullish(z.object({ title: text(255), body: optText(4000) })),
  notify: z.boolean().default(false),
});

/** The Exact invoice id in the path of PUT .../invoices/:exactId. */
export const ExactId = text(128);

export const InvoiceUpsertRequest = z.object({
  number: text(64),
  issued_on: IsoDate,
  due_on: IsoDate,
  subtotal_cents: Cents,
  vat_cents: Cents,
  total_cents: Cents,
  currency: Currency.default("EUR"),
  status: InvoiceStatus,
  paid_at: nullish(IsoTime),
  payment_url: nullish(HttpUrl),
  payment_reference: optText(128),
  /** The offer it invoices, if any. */
  offer_id: nullish(Uuid),
  pdf_base64: nullish(z.string().max(14_000_000)),
});

export const CreateTaskRequest = z.object({
  title: text(255),
  body: optText(4000),
  kind: TaskKind.default("generic"),
  document_id: nullish(Uuid),
  due_on: nullish(IsoDate),
  /** Locked (greyed out) until this document is signed. */
  locked_until_document_id: nullish(Uuid),
  /** Days between check-ins asked of the account's owner; the configured default (7) when absent. */
  reminder_interval_days: nullish(z.number().int().min(1).max(365)),
});

export const ReviewTaskRequest = z.object({
  decision: z.enum(["approve", "send_back", "withdraw"]),
  /** Required when sending back: what to change. */
  note: optText(4000),
});

export const StaffTicketOpenRequest = z.object({ subject: text(255), body: text(8000) });
/** `id` as on TicketOpenRequest, for this one message. */
export const StaffReplyRequest = z.object({
  body: text(8000),
  close: z.boolean().default(false),
  id: Uuid.optional(),
});

// ── the signed-in person's tasks across organisations ───────────────────

/**
 * GET /api/v2/account/tasks-summary: for the "Tasks 1/2" entry, the org picker, and whether
 * an organisation shows "Account" in the sidebar. It lists organisations with account
 * content (a stage set, or any task or document) where the caller is an owner, admin or
 * billing member, and organisations where the caller is a member brought into the data
 * room; a self-serve organisation with nothing in it is absent.
 */
export const TasksSummary = z.array(
  z.object({
    org_id: Uuid,
    /**
     * `account`: the caller runs the account. `room`: a member brought into the room; the
     * counts are those of the tasks on the offer and the DPA (billing details left out, as
     * the account page shows them), nothing waits on them and there is no next task.
     */
    access: z.enum(["account", "room"]),
    name: z.string(),
    logo_url: z.string().nullable(),
    account_stage: AccountStage.nullable(),
    tasks_done: z.number().int(),
    /** Every task but the withdrawn ones; locked tasks count. */
    tasks_total: z.number().int(),
    /** Tasks waiting on the caller now (open or sent back): the sidebar shows only these. */
    tasks_waiting: z.number().int(),
    /** The oldest task waiting on the customer: its title, or its code and params. */
    next_task_title: z.string().nullable(),
    next_task_code: TaskCode.nullable(),
    next_task_params: z.record(z.string(), z.string()).nullable(),
    /** The document that task is about, and its kind; null for a task without one. */
    next_task_document_id: Uuid.nullable(),
    next_task_document_kind: DocumentKind.nullable(),
  }),
);

/**
 * POST /api/v2/admin/accounts/:orgId/onboarding: the codes it added (none when the
 * organisation already had them all) and the organisation's onboarding tasks.
 */
export const OnboardingResponse = z.object({
  added: z.array(TaskCode),
  tasks: z.array(Task),
});

// ── synthetic demos made in echo ────────────────────────────────────────

export const DemoStepName = z.enum(["fetch", "research", "author", "seed", "extract", "review"]);
export const DemoStepStatus = z.enum(["pending", "running", "done", "failed"]);
export const DemoStatusName = z.enum(["queued", "running", "draft", "failed", "published"]);

export const DemoCreateRequest = z.object({
  organisation_name: text(255),
  /** The public website the research reads (a few pages, as evidence only). */
  website_url: z.url().max(2000),
  /** What the demo should show: the sales brief in a few sentences. */
  brief: text(4000),
  language: Language,
  /** An event or customer situation to set the demo in, if there is one. */
  example: optText(2000),
  contact_name: text(255),
  /** Becomes the new organisation's admin; with `org_id` their role there stays as it is. */
  contact_email: z.email().max(255),
  /**
   * Put the demo in this organisation, which the contact must be a live member of: it gets
   * a workspace of its own there, named after `organisation_name`, and no new organisation,
   * account manager, stage or onboarding tasks. Not together with `offer`. Omitted: a new
   * prospect organisation, as before.
   */
  org_id: nullish(Uuid),
  /** Invite the contact to sign in with an email code when the demo is published. */
  sign_in: z.boolean().default(false),
  /** Prepare an offer draft on the organisation; staff send it later. */
  offer: nullish(
    z.object({
      template: OfferTemplate,
      language: Language,
      person_name: optText(200),
      attention: optText(200),
      items: z.array(OfferItem).min(1).max(50),
      external_ref: optText(255),
    }),
  ),
});

export const DemoStep = z.object({
  name: DemoStepName,
  status: DemoStepStatus,
  started_at: IsoTime.nullable(),
  finished_at: IsoTime.nullable(),
  error: z.string().nullable(),
});

export const DemoStatus = z.object({
  id: Uuid,
  status: DemoStatusName,
  organisation_name: z.string(),
  website_url: z.string(),
  language: Language,
  contact_email: z.string(),
  sign_in: z.boolean(),
  /** Set by the seed step, when the organisation and its contact are created. */
  org_id: Uuid.nullable(),
  /**
   * The organisation the contact already worked in that staff chose for the demo, set from
   * the start. Null for a demo with a new organisation of its own, and for every demo made
   * before the choice existed.
   */
  existing_organisation: z.object({ id: Uuid, name: z.string() }).nullable(),
  slug: z.string().nullable(),
  steps: z.array(DemoStep),
  links: z.object({
    /** The public presentation, live only after publishing. */
    public: z.array(z.object({ language: Language, url: z.string(), live: z.boolean() })),
    /** The demo projects in the dashboard, for review before publishing. */
    projects: z.array(z.object({ language: Language, project_id: Uuid, url: z.string() })),
    /** The organisation's card in the staff console. */
    account: z.string().nullable(),
    /** Where the contact lands after signing in. */
    continue_url: z.string().nullable(),
  }),
  /** The research report (sources, facts, unknowns, invented themes), once written. */
  research: z.string().nullable(),
  /** How many fictional conversations were authored. */
  conversations: z.number().int().nullable(),
  offer_document_id: Uuid.nullable(),
  invited_at: IsoTime.nullable(),
  published_at: IsoTime.nullable(),
  created_at: IsoTime,
  updated_at: IsoTime,
});

export const DemoList = z.object({ demos: z.array(DemoStatus) });

/**
 * Publishing makes the public link live; `sign_in` overrides the choice made at the start.
 * With `sign_in` on it emails the invitation, which only a signed-in person may cause: a
 * staff key publishes with `sign_in: false`, else it answers 403 `staff.key_cannot_email`.
 * The invitation goes out once: publishing again after an unpublish sends no second one.
 */
export const DemoPublishRequest = z.object({ sign_in: z.boolean().nullish() });

/**
 * POST .../demos/check: what the new demo form knows before staff build. The answer says
 * whether an address has an account, so it is staff only and the email travels in the
 * body, never in the URL. Either field may be left out; nothing in the answer blocks
 * building.
 */
export const DemoCheckRequest = z.object({
  contact_email: nullish(z.email().max(255)),
  /** Matched trimmed and case-insensitive, against organisations and earlier demos. */
  organisation_name: optText(255),
});

export const DemoCheck = z.object({
  /** Null when no email was asked about. */
  contact: z
    .object({
      has_account: z.boolean(),
      /** Their name as dembrane has it; null without an account or a name. */
      name: z.string().nullable(),
      /**
       * The organisations they are a live member of, deleted ones left out: the ones a demo
       * can go to, with their role there. Customers and organisations with no stage first,
       * prospects last. Empty without an account.
       */
      organisations: z.array(
        OrganisationRef.extend({ role: z.enum(["owner", "admin", "billing", "member"]) }),
      ),
    })
    .nullable(),
  /** Live organisations with the same name that are not in the contact's list. */
  organisations_named: z.array(OrganisationRef),
  /** Earlier demos for the same contact email or organisation name: newest first, at most 5. */
  demos: z.array(
    z.object({
      id: Uuid,
      organisation_name: z.string(),
      contact_email: z.string(),
      status: DemoStatusName,
      created_at: IsoTime,
      same_contact: z.boolean(),
      same_organisation: z.boolean(),
    }),
  ),
});

// ── events out (POSTed to ACCOUNTS_EVENTS_URL, signed like project webhooks) ──

export const EventName = z.enum([
  "account.document.signed",
  "account.document.declined",
  "account.billing_details.updated",
  "account.task.submitted",
  "account.ticket.opened",
]);

// ── the data room: who does what ────────────────────────────────────────

/**
 * What someone does in the decision, as their colleagues say: gives the go-ahead, rolls it
 * out, checks IT and security, checks privacy and AI rules, handles the contract,
 * represents staff or stakeholders. No label is "kept informed"; `other` is
 * anything else, in their own words.
 */
export const RoomLabel = z.enum([
  "go_ahead",
  "rollout",
  "it_security",
  "privacy_ai",
  "contract_purchasing",
  "staff_stakeholders",
]);
/** The labels whose absence can stop a deal: the room hints when nobody holds one. */
export const HintLabel = z.enum(["go_ahead", "it_security", "privacy_ai", "contract_purchasing"]);
const RoomLabels = z
  .array(RoomLabel)
  .max(RoomLabel.options.length)
  .refine((l) => new Set(l).size === l.length, "Each label once");

/**
 * POST .../room/people: brings a colleague into the room, or changes what someone already
 * in it does. Someone who is not a member gets an invitation as a plain member and an
 * email, from an owner or admin only (else 403 room.new_person_admins_only, as on the
 * Members page); a member gets room access and an email; an owner, admin or Billing member is in
 * by their role, so only their labels change and nothing is sent.
 */
const RoomTarget = z.object({ person_id: Uuid.nullable(), app_user_id: Uuid.nullable() });
export const AddRoomPersonRequest = z
  .object({
    email: z.email().max(255),
    name: text(200),
    labels: RoomLabels,
    other: optText(80),
    /** An edit must still be about the same person. It never grants access or sends mail. */
    labels_only: RoomTarget.optional(),
    /** Protect a selected person against removal or address reassignment while confirming. */
    expected_person: RoomTarget.optional(),
    /** Explicit assignments in the same transaction. A label never denotes authority. */
    signing: z
      .object({
        role: optText(200),
        documents: z
          .array(
            z.object({
              kind: z.enum(["offer", "dpa"]),
              document_id: Uuid,
              named_at: IsoTime.nullable(),
            }),
          )
          .min(1)
          .max(2)
          .refine(
            (docs) =>
              new Set(docs.map((x) => x.kind)).size === docs.length &&
              new Set(docs.map((x) => x.document_id)).size === docs.length,
            "Each document once",
          ),
      })
      .optional(),
  })
  .refine(
    (input) => !input.labels_only || (!input.signing && !input.expected_person),
    "A label change cannot include an invitation or assignment",
  );
export type AddRoomPersonRequestT = z.output<typeof AddRoomPersonRequest>;

/**
 * One person the room knows. `id` is the room's own row, null for a member it knows
 * nothing about yet. `room`: in by their role (owner, admin, Billing), by an invitation to
 * the room, or not in it. `status`: `invited` until they take the invitation up. `signs`:
 * the documents of `RoomPage.signers` they are named to sign.
 */
export const RoomPerson = z.object({
  id: Uuid.nullable(),
  app_user_id: Uuid.nullable(),
  name: z.string(),
  email: z.string(),
  org_role: z.enum(["owner", "admin", "billing", "member"]).nullable(),
  room: z.enum(["by_role", "by_invite", "none"]),
  status: z.enum(["invited", "member"]),
  labels: z.array(RoomLabel),
  other: z.string().nullable(),
  labels_answered_at: IsoTime.nullable(),
  invited_by: z.object({ app_user_id: Uuid, name: z.string() }).nullable(),
  invited_at: IsoTime.nullable(),
  signs: z.array(z.enum(["offer", "dpa"])),
  /**
   * Whether the caller may take them out: someone in by invitation, for those who run the
   * account or whoever invited them. False for anyone in by role, for the caller themselves,
   * and on the staff side.
   */
  may_remove: z.boolean(),
  /**
   * Whether the caller may change what they do: anyone in the room, for those who run the
   * account or whoever invited them, and the caller's own row (POST .../room/me/labels).
   * False on the staff side.
   */
  may_relabel: z.boolean(),
});

/** A person who is still expected to sign a document. Completed signatures stay on the document. */
export const RoomSigner = z.object({
  document_id: Uuid,
  email: z.string(),
  name: z.string().nullable(),
});

/**
 * GET .../room. Those who run the account see every member, to bring them in; a room
 * member sees the room's people only. `signers`: outstanding assignments for the
 * newest offer and its DPA. Completed signatures appear only on the documents. `me` is null on the staff side. `labels_question`: someone else brought the
 * caller in and they have not said yet whether the labels are right (asked once).
 */
export const RoomPage = z.object({
  people: z.array(RoomPerson),
  signers: z.object({ offer: RoomSigner.nullable(), dpa: RoomSigner.nullable() }),
  dismissed_hints: z.array(HintLabel),
  me: z
    .object({
      app_user_id: Uuid,
      room: z.enum(["by_role", "by_invite"]),
      may_dismiss_hints: z.boolean(),
      /** Owners and admins bring in someone who is not a member yet; others bring in members. */
      may_invite_new: z.boolean(),
      /** Current number of shared workspaces reached by new members, visible to managers. */
      workspaces_reached: z.number().int().nonnegative().optional(),
      labels_question: z.boolean(),
    })
    .nullable(),
});

/**
 * `invited`: someone new, an invitation and an email; `added`: a member, room access and an
 * email; `updated`: labels only, nothing sent. `workspaces_reached`: for `invited`, how many
 * workspaces they reach as a member once they accept (those every member joins); else null.
 */
export const AddRoomPersonResponse = z.object({
  status: z.enum(["invited", "added", "updated"]),
  person: RoomPerson,
  email_sent: z.boolean(),
  workspaces_reached: z.number().int().nullable(),
});

/**
 * Taking someone out: before they accepted, the invitation is withdrawn and its link stops
 * (`withdrawn`); after, room access and labels go and the membership stays (`kept`).
 */
export const RemoveRoomPersonResponse = z.object({
  status: z.literal("removed"),
  membership: z.enum(["withdrawn", "kept"]),
});

/**
 * POST .../room/me/labels: what the caller does, in their own words. The answer to the
 * once-asked question (`labels_question`), or a change at any time after.
 */
export const AnswerRoomLabelsRequest = z.object({ labels: RoomLabels, other: optText(80) });

export const DismissHintResponse = z.object({ dismissed_hints: z.array(HintLabel) });

/** The token from the room invitation link (`?invite=`). */
export const RoomInviteQuery = SignerInviteQuery;
/**
 * A link shows no labels. Once accepted or closed, it also stops showing names,
 * email and account status. Only a verified session can be the intended viewer.
 */
export const RoomInvite = z.union([
  z.object({ status: z.enum(["closed", "expired"]) }),
  z.object({ status: z.literal("accepted"), for_viewer: z.boolean().optional() }),
  z.object({
    organisation: z.object({ name: z.string() }),
    inviter: z.object({ name: z.string() }).nullable(),
    person: z.object({ email: z.string(), first_name: z.string(), last_name: z.string() }),
    status: z.literal("open"),
    has_account: z.boolean(),
    for_viewer: z.boolean().optional(),
    expires_at: z.string().optional(),
  }),
]);
/** After the code sign-in, as for a signer: someone new confirms their name. */
export const AcceptRoomInviteRequest = AcceptSignerInviteRequest;
export const AcceptRoomInviteResponse = z.object({ org_id: Uuid });

// ── the route table ─────────────────────────────────────────────────────

export type Permission =
  | "account:read"
  | "account:sign"
  | "account:billing"
  | "account:tasks"
  | "account:support"
  | "account:room"
  | "signed-in"
  | "invite-link"
  | "staff:accounts"
  | "staff:workspaces";

export interface RouteSpec {
  readonly method: "GET" | "POST" | "PUT" | "PATCH";
  readonly path: string;
  /**
   * Org account policy (org owners, admins, billing), `staff:accounts` (staff and sam's
   * staff key, audited), `signed-in`, or `invite-link` (no session; the link's token).
   * `account:room` is those who run the account or a member with room access.
   * `+signer` routes also admit the person named to
   * sign that one document.
   */
  readonly permission: Permission;
  readonly signer?: true;
  /** Also admits a member with room access: the offer and the DPA, read only. */
  readonly room?: true;
  readonly query?: z.ZodType;
  readonly request?: z.ZodType;
  /** Absent: the response is a PDF. */
  readonly response?: z.ZodType;
  readonly status?: number;
}

const C = "/api/v2/orgs/:orgId/account";
const S = "/api/v2/admin/accounts";

export const ROUTES = {
  accountPage: {
    method: "GET",
    path: C,
    permission: "account:read",
    room: true,
    response: AccountPage,
  },
  readDocument: {
    method: "GET",
    path: `${C}/documents/:docId`,
    permission: "account:read",
    signer: true,
    room: true,
    response: DocumentDetail,
  },
  viewDocument: {
    method: "POST",
    path: `${C}/documents/:docId/view`,
    permission: "account:read",
    signer: true,
    room: true,
    response: ViewResponse,
  },
  signDocument: {
    method: "POST",
    path: `${C}/documents/:docId/sign`,
    permission: "account:sign",
    signer: true,
    request: SignRequest,
    response: SignResponse,
  },
  declineDocument: {
    method: "POST",
    path: `${C}/documents/:docId/decline`,
    permission: "account:sign",
    signer: true,
    request: DeclineRequest,
    response: DeclineResponse,
  },
  nameSigner: {
    method: "POST",
    path: `${C}/documents/:docId/signer`,
    permission: "account:sign",
    request: NameSignerRequest,
    response: NameSignerResponse,
  },
  /** Emails the named signer their link again; the wait keeps counting from the naming. */
  remindSigner: {
    method: "POST",
    path: `${C}/documents/:docId/signer/remind`,
    permission: "account:sign",
    response: NameSignerResponse,
  },
  answerWhoSigns: {
    method: "POST",
    path: `${C}/tasks/:taskId/who-signs`,
    permission: "account:sign",
    request: WhoSignsRequest,
    response: Task,
  },
  /** The unsigned PDF (file_url): what the viewer renders under the fields. */
  documentFile: {
    method: "GET",
    path: `${C}/documents/:docId/file`,
    permission: "account:read",
    signer: true,
    room: true,
  },
  /**
   * The text of one of the legal documents the document incorporates, exactly as it was
   * pinned when the document was sent (a LegalPin's text_url), as a page to read.
   */
  legalText: {
    method: "GET",
    path: `${C}/documents/:docId/legal/:kind`,
    permission: "account:read",
    signer: true,
    room: true,
  },
  /** The signed PDF (signed_pdf_url). */
  signedPdf: {
    method: "GET",
    path: `${C}/documents/:docId/signed.pdf`,
    permission: "account:read",
    signer: true,
    room: true,
  },
  readBilling: {
    method: "GET",
    path: `${C}/billing`,
    permission: "account:billing",
    response: BillingDetails,
  },
  updateBilling: {
    method: "PUT",
    path: `${C}/billing`,
    permission: "account:billing",
    request: BillingUpdateRequest,
    response: BillingDetails,
  },
  lookupPeppol: {
    method: "POST",
    path: `${C}/peppol-lookup`,
    permission: "account:billing",
    request: PeppolLookupRequest,
    response: PeppolLookupResponse,
  },
  submitTask: {
    method: "POST",
    path: `${C}/tasks/:taskId/submit`,
    permission: "account:tasks",
    request: TaskSubmitRequest,
    response: Task,
  },
  openTicket: {
    method: "POST",
    path: `${C}/tickets`,
    permission: "account:support",
    request: TicketOpenRequest,
    response: Ticket,
    status: 201,
  },
  replyTicket: {
    method: "POST",
    path: `${C}/tickets/:ticketId/messages`,
    permission: "account:support",
    request: TicketReplyRequest,
    response: Ticket,
  },
  recordBooking: {
    method: "POST",
    path: `${C}/booking`,
    permission: "account:support",
    request: BookingRequest,
    response: BookingResponse,
  },
  /** Marks "Watch the tutorial" done; the dashboard calls it as the tutorial link opens. */
  tutorialOpened: {
    method: "POST",
    path: `${C}/tutorial-opened`,
    permission: "account:tasks",
    response: TutorialOpenedResponse,
  },
  /** No session: the token in the invitation link is the access. */
  signerInvite: {
    method: "GET",
    path: `${C}/documents/:docId/invite`,
    permission: "invite-link",
    query: SignerInviteQuery,
    response: SignerInvite,
  },
  acceptSignerInvite: {
    method: "POST",
    path: `${C}/documents/:docId/invite/accept`,
    permission: "signed-in",
    request: AcceptSignerInviteRequest,
    response: AcceptSignerInviteResponse,
  },
  roomPage: {
    method: "GET",
    path: `${C}/room`,
    permission: "account:room",
    response: RoomPage,
  },
  addRoomPerson: {
    method: "POST",
    path: `${C}/room/people`,
    permission: "account:room",
    request: AddRoomPersonRequest,
    response: AddRoomPersonResponse,
  },
  removeRoomPerson: {
    method: "POST",
    path: `${C}/room/people/:personId/remove`,
    permission: "account:room",
    response: RemoveRoomPersonResponse,
  },
  answerRoomLabels: {
    method: "POST",
    path: `${C}/room/me/labels`,
    permission: "account:room",
    request: AnswerRoomLabelsRequest,
    response: RoomPerson,
  },
  /** For those who run the account; twice is the same as once. */
  dismissRoomHint: {
    method: "POST",
    path: `${C}/room/hints/:label/dismiss`,
    permission: "account:read",
    response: DismissHintResponse,
  },
  /** No session: the token in the room invitation link is the access. */
  roomInvite: {
    method: "GET",
    path: `${C}/room/invite`,
    permission: "invite-link",
    query: RoomInviteQuery,
    response: RoomInvite,
  },
  acceptRoomInvite: {
    method: "POST",
    path: `${C}/room/invite/accept`,
    permission: "signed-in",
    request: AcceptRoomInviteRequest,
    response: AcceptRoomInviteResponse,
  },
  signingRequests: {
    method: "GET",
    path: "/api/v2/account/signing-requests",
    permission: "signed-in",
    response: SigningRequests,
  },

  listAccounts: {
    method: "GET",
    path: S,
    permission: "staff:accounts",
    query: AccountListQuery,
    response: AccountList,
  },
  createAccount: {
    method: "POST",
    path: S,
    permission: "staff:accounts",
    request: CreateAccountRequest,
    response: CreateAccountResponse,
    status: 201,
  },
  accountCard: {
    method: "GET",
    path: `${S}/:orgId`,
    permission: "staff:accounts",
    response: AccountCard,
  },
  updateAccount: {
    method: "PATCH",
    path: `${S}/:orgId`,
    permission: "staff:accounts",
    request: UpdateAccountRequest,
    response: AccountCard,
  },
  pushOffer: {
    method: "POST",
    path: `${S}/:orgId/offers`,
    permission: "staff:accounts",
    request: PushOfferRequest,
    response: PushOfferResponse,
    status: 201,
  },
  updateOffer: {
    method: "PUT",
    path: `${S}/:orgId/offers/:docId`,
    permission: "staff:accounts",
    request: UpdateOfferRequest,
    response: DocumentDetail,
  },
  pushDocument: {
    method: "POST",
    path: `${S}/:orgId/documents`,
    permission: "staff:accounts",
    request: PushDocumentRequest,
    response: PushDocumentResponse,
    status: 201,
  },
  staffReadDocument: {
    method: "GET",
    path: `${S}/:orgId/documents/:docId`,
    permission: "staff:accounts",
    response: DocumentDetail,
  },
  staffDocumentFile: {
    method: "GET",
    path: `${S}/:orgId/documents/:docId/file`,
    permission: "staff:accounts",
  },
  staffSignedPdf: {
    method: "GET",
    path: `${S}/:orgId/documents/:docId/signed.pdf`,
    permission: "staff:accounts",
  },
  staffDocumentFields: {
    method: "GET",
    path: `${S}/:orgId/documents/:docId/fields`,
    permission: "staff:accounts",
    response: DocumentFields,
  },
  setDocumentFields: {
    method: "PUT",
    path: `${S}/:orgId/documents/:docId/fields`,
    permission: "staff:accounts",
    request: SetFieldsRequest,
    response: DocumentFields,
  },
  sendDocument: {
    method: "POST",
    path: `${S}/:orgId/documents/:docId/send`,
    permission: "staff:accounts",
    request: SendDocumentRequest,
    response: DocumentDetail,
  },
  /**
   * Names who signs for the customer on an offer or a DPA still waiting, or changes who it
   * is, as the customer's own route does: the person is invited and emailed, the earlier
   * signer's link stops working, and a signed document answers 409. Not counted against the
   * customer's own namings. A staff key answers 403 `staff.key_cannot_email`.
   */
  staffNameSigner: {
    method: "POST",
    path: `${S}/:orgId/documents/:docId/signer`,
    permission: "staff:accounts",
    request: NameSignerRequest,
    response: NameSignerResponse,
  },
  voidDocument: {
    method: "POST",
    path: `${S}/:orgId/documents/:docId/void`,
    permission: "staff:accounts",
    request: VoidRequest,
    response: DocumentDetail,
  },
  acceptOutside: {
    method: "POST",
    path: `${S}/:orgId/documents/:docId/accepted-outside`,
    permission: "staff:accounts",
    request: AcceptOutsideRequest,
    response: DocumentDetail,
  },
  /** Attaches a PDF to a draft offer; answers the draft as it now is. */
  addAnnex: {
    method: "POST",
    path: `${S}/:orgId/offers/:docId/annexes`,
    permission: "staff:accounts",
    request: AddAnnexRequest,
    response: DocumentDetail,
  },
  /** Takes an annex off a draft offer; the ones after it move up one. */
  removeAnnex: {
    method: "POST",
    path: `${S}/:orgId/offers/:docId/annexes/:number/remove`,
    permission: "staff:accounts",
    response: DocumentDetail,
  },
  /** dembrane's counter-signature, by the staff member the offer names. */
  countersign: {
    method: "POST",
    path: `${S}/:orgId/documents/:docId/countersign`,
    permission: "staff:accounts",
    request: CountersignRequest,
    response: DocumentDetail,
  },
  /** The evidence of an acceptance outside dembrane: the PDF or EML staff recorded. */
  staffEvidence: {
    method: "GET",
    path: `${S}/:orgId/documents/:docId/evidence`,
    permission: "staff:accounts",
  },
  /** The account manager emails the account's people: see SendMessageRequest. */
  sendMessage: {
    method: "POST",
    path: `${S}/:orgId/messages`,
    permission: "staff:accounts",
    request: SendMessageRequest,
    response: SendMessageResponse,
  },
  upsertInvoice: {
    method: "PUT",
    path: `${S}/:orgId/invoices/:exactId`,
    permission: "staff:accounts",
    request: InvoiceUpsertRequest,
    response: DocumentDetail,
  },
  createTask: {
    method: "POST",
    path: `${S}/:orgId/tasks`,
    permission: "staff:accounts",
    request: CreateTaskRequest,
    response: Task,
    status: 201,
  },
  /** Adds the onboarding tasks; sam calls it for a self-serve signup once the team agrees. */
  addOnboarding: {
    method: "POST",
    path: `${S}/:orgId/onboarding`,
    permission: "staff:accounts",
    response: OnboardingResponse,
  },
  reviewTask: {
    method: "POST",
    path: `${S}/:orgId/tasks/:taskId/review`,
    permission: "staff:accounts",
    request: ReviewTaskRequest,
    response: Task,
  },
  staffReadTicket: {
    method: "GET",
    path: `${S}/:orgId/tickets/:ticketId`,
    permission: "staff:accounts",
    response: Ticket,
  },
  staffOpenTicket: {
    method: "POST",
    path: `${S}/:orgId/tickets`,
    permission: "staff:accounts",
    request: StaffTicketOpenRequest,
    response: Ticket,
    status: 201,
  },
  staffReplyTicket: {
    method: "POST",
    path: `${S}/:orgId/tickets/:ticketId/messages`,
    permission: "staff:accounts",
    request: StaffReplyRequest,
    response: Ticket,
  },
  closeTicket: {
    method: "POST",
    path: `${S}/:orgId/tickets/:ticketId/close`,
    permission: "staff:accounts",
    response: Ticket,
  },
  tasksSummary: {
    method: "GET",
    path: "/api/v2/account/tasks-summary",
    permission: "signed-in",
    response: TasksSummary,
  },
  listOfferTemplates: {
    method: "GET",
    path: `${S}/offer-templates`,
    permission: "staff:accounts",
    response: OfferTemplateList,
  },
  changeOfferTemplate: {
    method: "PUT",
    path: `${S}/offer-templates/:template/:language`,
    permission: "staff:accounts",
    request: OfferTemplateChange,
    response: OfferTemplateView,
  },
  /** Back to the built-in words. */
  resetOfferTemplate: {
    method: "POST",
    path: `${S}/offer-templates/:template/:language/reset`,
    permission: "staff:accounts",
    response: OfferTemplateView,
  },
  listDemos: {
    method: "GET",
    path: `${S}/demos`,
    permission: "staff:accounts",
    response: DemoList,
  },
  createDemo: {
    method: "POST",
    path: `${S}/demos`,
    permission: "staff:accounts",
    request: DemoCreateRequest,
    response: DemoStatus,
    status: 201,
  },
  /** The new demo form's look-up: see DemoCheckRequest. */
  checkDemo: {
    method: "POST",
    path: `${S}/demos/check`,
    permission: "staff:accounts",
    request: DemoCheckRequest,
    response: DemoCheck,
  },
  demoStatus: {
    method: "GET",
    path: `${S}/demos/:demoId`,
    permission: "staff:accounts",
    response: DemoStatus,
  },
  publishDemo: {
    method: "POST",
    path: `${S}/demos/:demoId/publish`,
    permission: "staff:accounts",
    request: DemoPublishRequest,
    response: DemoStatus,
  },
  unpublishDemo: {
    method: "POST",
    path: `${S}/demos/:demoId/unpublish`,
    permission: "staff:accounts",
    response: DemoStatus,
  },
  retryDemo: {
    method: "POST",
    path: `${S}/demos/:demoId/retry`,
    permission: "staff:accounts",
    response: DemoStatus,
  },
  /** The room as staff read it, audited; `me` is null. */
  staffRoomPage: {
    method: "GET",
    path: `${S}/:orgId/room`,
    permission: "staff:accounts",
    response: RoomPage,
  },
  enableAccount: {
    method: "POST",
    path: `${S}/:orgId/enable`,
    permission: "staff:accounts",
    request: EnableAccountRequest,
    response: AccountCard,
  },
  /** The demo seed route's optional block; creates the prospect's organisation. */
  demoSeed: {
    method: "POST",
    path: "/api/v2/admin/popcorn/demos",
    permission: "staff:workspaces",
    request: z.looseObject({ prospect: ProspectBlock.nullish() }),
  },
} as const satisfies Record<string, RouteSpec>;

export type RouteName = keyof typeof ROUTES;

export type AccountPageT = z.output<typeof AccountPage>;
export type DocumentDetailT = z.output<typeof DocumentDetail>;
export type DocumentSummaryT = z.output<typeof DocumentSummary>;
export type TaskT = z.output<typeof Task>;
export type TicketT = z.output<typeof Ticket>;
export type AccountCardT = z.output<typeof AccountCard>;
export type AccountListT = z.output<typeof AccountList>;
export type OfferContentT = z.output<typeof OfferContent>;
export type DocumentFieldT = z.output<typeof DocumentField>;
export type SignRequestT = z.output<typeof SignRequest>;
export type DemoStatusT = z.output<typeof DemoStatus>;
export type DemoCheckT = z.output<typeof DemoCheck>;
export type TasksSummaryT = z.output<typeof TasksSummary>;
export type RoomLabelT = z.output<typeof RoomLabel>;
export type RoomPersonT = z.output<typeof RoomPerson>;
export type RoomPageT = z.output<typeof RoomPage>;
export type OnboardingResponseT = z.output<typeof OnboardingResponse>;
