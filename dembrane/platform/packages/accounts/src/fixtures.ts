import type { z } from "zod";
import type {
  AccountCard,
  AccountList,
  AccountPage,
  AddRoomPersonResponse,
  CreateAccountResponse,
  DemoCheck,
  DemoCheckRequest,
  DemoCreateRequest,
  DemoStatus,
  DocumentDetail,
  DocumentFields,
  DocumentSummary,
  OnboardingResponse,
  PushOfferRequest,
  PushOfferResponse,
  RoomInvite,
  RoomPage,
  RoomPerson,
  SigningRequests,
  SignRequest,
  SignResponse,
  Task,
  TasksSummary,
  Ticket,
} from "./contract";

/**
 * The demo scenario as the API returns it, for building the UI before the backend runs:
 * Example Town Council (sample), a fictional customer, with a sent subscription offer (lines, pinned legal versions and
 * its fields), "Review and sign the offer" open, the billing details task locked, a signed
 * DPA with its PDF, an open invoice with bank details, a question answered once, the
 * one-page read, and the staff list and card. Every fixture parses against contract.ts
 * (test/contract.test.ts). Hashes and ids are illustrative, not computed.
 */

type Out<S extends z.ZodType> = z.output<S>;

const ORG = "5f1a2b3c-0d4e-4f60-8a71-92b3c4d5e6f7";
const OFFER = "0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b";
const DPA = "0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a3c";
const INVOICE = "0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a4d";
const SIGN_TASK = "0199a1b3-0000-7000-8000-000000000001";
const BILLING_TASK = "0199a1b3-0000-7000-8000-000000000002";
const WHO_SIGNS_TASK = "0199a1b3-0000-7000-8000-000000000009";
const PO_TASK = "0199a1b3-0000-7000-8000-000000000003";
const LOGO_TASK = "0199a1b3-0000-7000-8000-000000000004";
const TICKET = "0199a1b4-0000-7000-8000-000000000001";
const CUSTOMER_USER = "0199a1b5-0000-7000-8000-000000000001";
const STAFF_USER = "0199a1b5-0000-7000-8000-000000000002";
const CUSTOMER_APP_USER = "0199a1b6-0000-7000-8000-000000000001";
const SIGNATURE = "0199a1b7-0000-7000-8000-000000000001";

const C = `/api/v2/orgs/${ORG}/account`;
const bank = {
  iban: "NL49 RABO 0318910535",
  bic: "RABONL2U",
  account_name: "Dembrane B.V.",
};

const legal = {
  terms: {
    version: "2.0",
    effective_on: "2026-06-21",
    url: "https://www.dembrane.com/legal/terms",
  },
  sla: { version: "1.1", effective_on: "2026-06-21", url: "https://www.dembrane.com/legal/sla" },
  dpa: { version: "3.0.1", effective_on: "2026-07-17", url: "https://www.dembrane.com/legal/dpa" },
};

const items = [
  {
    description: "dembrane changemaker, jaarlicentie",
    bullets: [
      "5 seats, 12 maanden (60 seat-maanden)",
      "Startdatum 01-11-2026",
      "Einddatum 31-10-2027",
      "Onbeperkt aantal uren opnames",
    ],
    quantity: 60,
    unit_price_cents: 8600,
    vat_rate_bps: 2100,
  },
  {
    description: "Onboarding workshop",
    bullets: ["Halve dag op locatie, tot 15 deelnemers", "Inclusief voorbereiding"],
    quantity: 1,
    unit_price_cents: 125000,
    vat_rate_bps: 2100,
  },
];

export const pushOfferRequest: Out<typeof PushOfferRequest> = {
  template: "subscription",
  language: "nl",
  offer_name: "Example Town Council (sample)",
  person_name: "Robin",
  attention: null,
  reference: "DMB-DEMO-1",
  title: null,
  currency: "EUR",
  date: "2026-09-28",
  items,
  vat_treatment: "standard",
  amendments: [],
  external_ref: "attio-deal-8f2c",
  supersedes_id: null,
  customer_signer: { name: "Robin de Vries", email: "robin@example.org", role: "Wethouder" },
  send: true,
  notify: false,
};

const offerFields = [
  { kind: "name", label: "Naam", key: null, page: 2, y: 0.412 },
  { kind: "text", label: "Organisatie", key: "organisation", page: 2, y: 0.438 },
  { kind: "text", label: "Adres", key: "address", page: 2, y: 0.464 },
  { kind: "text", label: "Btw-nummer", key: "vat_number", page: 2, y: 0.49 },
  { kind: "role", label: "Functie", key: null, page: 2, y: 0.516 },
  { kind: "date", label: "Datum van ondertekening", key: null, page: 2, y: 0.542 },
  { kind: "signature", label: "Handtekening", key: null, page: 2, y: 0.568 },
].map((f, i) => ({
  id: `0199a1b8-0000-7000-8000-00000000000${i + 1}`,
  page: f.page,
  x: 0.36,
  y: f.y,
  width: f.kind === "signature" ? 0.3 : 0.45,
  height: f.kind === "signature" ? 0.06 : 0.022,
  kind: f.kind as "name" | "text" | "role" | "date" | "signature",
  label: f.label,
  required: f.key !== "vat_number",
  signer_role: "signer" as const,
  key: f.key,
  sort: i,
}));

const offerSummary: Out<typeof DocumentSummary> = {
  id: OFFER,
  kind: "offer",
  title: "Offerte jaarlicentie DMB-DEMO-1",
  reference: "DMB-DEMO-1",
  language: "nl",
  version: 1,
  status: "sent",
  requires_signature: true,
  currency: "EUR",
  subtotal_cents: 641000,
  vat_cents: 134610,
  total_cents: 775610,
  valid_until: "2026-10-12",
  sent_at: "2026-09-28T09:00:00.000Z",
  viewed_at: null,
  signed_at: null,
  declined_at: null,
  voided_at: null,
  signer: null,
  file_url: `${C}/documents/${OFFER}/file`,
  signed_pdf_url: null,
  accepted_outside: null,
  may_download: true,
  may_name_signer: true,
};

export const offerDetail: Out<typeof DocumentDetail> = {
  ...offerSummary,
  body: "dembrane B.V.\nAddress: Sint Janssingel 88, ‘s-Hertogenbosch, NL\n...\n# Offerte jaarlicentie DMB-DEMO-1\n28-09-2026 | Offer ID: DMB-DEMO-1\n...",
  content: {
    template: "subscription",
    language: "nl",
    offer_name: "Example Town Council (sample)",
    date: "2026-09-28",
    reference: "DMB-DEMO-1",
    person_name: "Robin",
    attention: null,
    currency: "EUR",
    valid_days: 14,
    company: {
      name: "dembrane B.V.",
      address: "Sint Janssingel 88, ‘s-Hertogenbosch, NL",
      vat: "NL864967433B01",
      kvk: "89391438",
      iban: bank.iban,
      bic: bank.bic,
    },
    legal,
    items,
  },
  lines: [
    {
      ...(items[0] as (typeof items)[number]),
      net_cents: 516000,
      vat_cents: 108360,
      total_cents: 624360,
    },
    {
      ...(items[1] as (typeof items)[number]),
      net_cents: 125000,
      vat_cents: 26250,
      total_cents: 151250,
    },
  ],
  sha256: "9b4f3c1e2a7d8e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f",
  page_count: 2,
  fields: offerFields,
  legal: [
    {
      kind: "terms",
      ...legal.terms,
      text_url: `${C}/documents/${OFFER}/legal/terms`,
      sha256: "4e2d1c0b9a8f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a2918070f6e",
    },
    {
      kind: "sla",
      ...legal.sla,
      text_url: `${C}/documents/${OFFER}/legal/sla`,
      sha256: "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
    },
    {
      kind: "dpa",
      ...legal.dpa,
      text_url: `${C}/documents/${OFFER}/legal/dpa`,
      sha256: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
    },
  ],
  signing_note:
    "Met je handtekening is de overeenkomst compleet: wij kunnen factureren, en je voorwaarden, SLA en DPA gelden.",
  confirmation: {
    dpa_authorised:
      'Ik, {name}, {role}, bevestig dat ik namens {organisation} mag tekenen, en ik onderteken "Offerte jaarlicentie DMB-DEMO-1" (DMB-DEMO-1) zoals aan mij getoond, SHA-256 9b4f3c1e2a7d8e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f. Ik ben ook bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan.',
    dpa_not_authorised:
      'Ik, {name}, {role}, bevestig dat ik namens {organisation} mag tekenen, en ik onderteken "Offerte jaarlicentie DMB-DEMO-1" (DMB-DEMO-1) zoals aan mij getoond, SHA-256 9b4f3c1e2a7d8e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f. Ik ben niet bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan; de verwerkersovereenkomst wordt apart ondertekend.',
  },
  signature: null,
  signatures: [],
  awaiting_signatures: [],
  prefill: { organisation: "Example Town Council (sample)", address: null, po_number: null },
  access: "member",
  staff_url: null,
  customer_links: null,
  customer_email: null,
};

const dpaSummary: Out<typeof DocumentSummary> = {
  id: DPA,
  kind: "dpa",
  title: "Data Processing Agreement (DPA) 3.0.1",
  reference: "DMB-DEMO-0-DPA",
  language: "nl",
  version: 1,
  status: "signed",
  requires_signature: true,
  currency: null,
  subtotal_cents: null,
  vat_cents: null,
  total_cents: null,
  valid_until: null,
  sent_at: "2026-09-20T10:00:00.000Z",
  viewed_at: "2026-09-21T08:12:00.000Z",
  signed_at: "2026-09-21T08:20:31.000Z",
  declined_at: null,
  voided_at: null,
  signer: {
    email: "privacy@example-town.example",
    name: "Alex Example",
    named_at: "2026-09-20T15:02:00.000Z",
    reminded_at: null,
    role: "Functionaris gegevensbescherming",
  },
  file_url: `${C}/documents/${DPA}/file`,
  signed_pdf_url: `${C}/documents/${DPA}/signed.pdf`,
  accepted_outside: null,
  may_download: true,
  may_name_signer: true,
};

export const signedDpaDetail: Out<typeof DocumentDetail> = {
  ...dpaSummary,
  body: 'This Data Processing Agreement ("Processing Agreement") is an annex to the General Terms and Conditions ...',
  content: null,
  lines: null,
  sha256: "c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4",
  page_count: 9,
  fields: [
    {
      id: "0199a1b9-0000-7000-8000-000000000001",
      page: 9,
      x: 0.1,
      y: 0.62,
      width: 0.45,
      height: 0.022,
      kind: "name",
      label: "Name",
      required: true,
      signer_role: "signer",
      key: null,
      sort: 0,
    },
    {
      id: "0199a1b9-0000-7000-8000-000000000002",
      page: 9,
      x: 0.1,
      y: 0.66,
      width: 0.45,
      height: 0.022,
      kind: "role",
      label: "Role",
      required: true,
      signer_role: "signer",
      key: null,
      sort: 1,
    },
    {
      id: "0199a1b9-0000-7000-8000-000000000003",
      page: 9,
      x: 0.1,
      y: 0.7,
      width: 0.45,
      height: 0.022,
      kind: "text",
      label: "Organisation",
      required: true,
      signer_role: "signer",
      key: "organisation",
      sort: 2,
    },
    {
      id: "0199a1b9-0000-7000-8000-000000000004",
      page: 9,
      x: 0.1,
      y: 0.74,
      width: 0.25,
      height: 0.022,
      kind: "date",
      label: "Date",
      required: true,
      signer_role: "signer",
      key: null,
      sort: 3,
    },
    {
      id: "0199a1b9-0000-7000-8000-000000000005",
      page: 9,
      x: 0.1,
      y: 0.78,
      width: 0.3,
      height: 0.06,
      kind: "signature",
      label: "Signature",
      required: true,
      signer_role: "signer",
      key: null,
      sort: 4,
    },
  ],
  legal: [
    {
      kind: "dpa",
      ...legal.dpa,
      text_url: `${C}/documents/${DPA}/legal/dpa`,
      sha256: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
    },
  ],
  signing_note: "Met je handtekening geldt de DPA, en is de overeenkomst compleet.",
  confirmation: {
    dpa_authorised:
      'Ik, {name}, {role}, bevestig dat ik namens {organisation} mag tekenen, en ik onderteken "Data Processing Agreement (DPA) 3.0.1" (DMB-DEMO-0-DPA) zoals aan mij getoond, SHA-256 c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4.',
    dpa_not_authorised: null,
  },
  signature: {
    id: SIGNATURE,
    name: "Alex Example",
    role: "Functionaris gegevensbescherming",
    email: "privacy@example-town.example",
    organisation: "Example Town Council (sample)",
    address: null,
    vat_number: null,
    dpa_authorised: true,
    signed_at: "2026-09-21T08:20:31.000Z",
    sha256: "c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4",
    method: "drawn",
    image_sha256: "5e4d3c2b1a0f9e8d7c6b5a4938271605f4e3d2c1b0a9f8e7d6c5b4a392817060",
    values: {
      "0199a1b9-0000-7000-8000-000000000001": "Alex Example",
      "0199a1b9-0000-7000-8000-000000000002": "Functionaris gegevensbescherming",
      "0199a1b9-0000-7000-8000-000000000003": "Example Town Council (sample)",
      "0199a1b9-0000-7000-8000-000000000004": "21-09-2026",
    },
    outside: null,
  },
  signatures: [
    {
      slot: "customer",
      name: "Alex Example",
      role: "Functionaris gegevensbescherming",
      email: "privacy@example-town.example",
      signed_at: "2026-09-21T08:20:31.000Z",
    },
  ],
  awaiting_signatures: [],
  prefill: { organisation: "Example Town Council (sample)", address: null, po_number: null },
  access: "member",
  staff_url: null,
  customer_links: null,
  customer_email: null,
};

const invoiceSummary: Out<typeof DocumentSummary> = {
  id: INVOICE,
  kind: "invoice",
  title: "Invoice 2026-0421",
  reference: "2026-0421",
  language: "nl",
  version: 1,
  status: "sent",
  requires_signature: false,
  currency: "EUR",
  subtotal_cents: 125000,
  vat_cents: 26250,
  total_cents: 151250,
  valid_until: null,
  sent_at: "2026-09-28T09:05:00.000Z",
  viewed_at: null,
  signed_at: null,
  declined_at: null,
  voided_at: null,
  signer: null,
  file_url: `${C}/documents/${INVOICE}/file`,
  signed_pdf_url: null,
  accepted_outside: null,
  may_download: true,
  may_name_signer: true,
  invoice: {
    number: "2026-0421",
    exact_id: "DEMO-EXACT-0001",
    issued_on: "2026-09-28",
    due_on: "2026-10-28",
    status: "open",
    paid_at: null,
    bank_transfer: { ...bank, reference: "2026-0421" },
    payment_url: "https://mollie.test/pay/demo-2026-0421",
  },
};

export const signTask: Out<typeof Task> = {
  id: SIGN_TASK,
  code: "sign_offer",
  params: {
    document_title: "Offerte jaarlicentie DMB-DEMO-1",
    offer_template: "subscription",
    offer_reference: "DMB-DEMO-1",
  },
  title: null,
  body: null,
  kind: "sign",
  status: "open",
  locked: false,
  locked_until_document_id: null,
  locked_until_title: null,
  document_id: OFFER,
  due_on: null,
  opened_at: "2026-09-28T09:00:00.000Z",
  response_text: null,
  response_file_name: null,
  submitted_at: null,
  review_note: null,
  reviewed_at: null,
  next_reminder_at: "2026-10-05T09:00:00.000Z",
  reminder_interval_days: null,
  reminders_sent: 0,
};

/** Asked first: who signs the offer and the DPA, and whether a DPIA is needed. */
export const whoSignsTask: Out<typeof Task> = {
  ...signTask,
  id: WHO_SIGNS_TASK,
  code: "who_signs",
  kind: "generic",
  next_reminder_at: null,
};

export const billingTask: Out<typeof Task> = {
  ...signTask,
  id: BILLING_TASK,
  code: "billing_details",
  params: {},
  title: null,
  body: null,
  kind: "billing_details",
  status: "locked",
  locked: true,
  locked_until_document_id: OFFER,
  locked_until_title: "Offerte jaarlicentie DMB-DEMO-1",
  document_id: null,
  opened_at: null,
  next_reminder_at: null,
};

const poTask: Out<typeof Task> = {
  ...signTask,
  id: PO_TASK,
  code: null,
  params: null,
  title: "Stuur ons jullie PO-nummer",
  body: "Werken jullie met inkoopordernummers? Stuur het nummer, dan zetten we het op de factuur.",
  kind: "generic",
  document_id: null,
};

const logoTask: Out<typeof Task> = {
  ...signTask,
  id: LOGO_TASK,
  code: null,
  params: null,
  title: "Upload jullie logo",
  body: "Voor de presentatie en het rapport: een logo als SVG of PNG.",
  kind: "upload",
  status: "submitted",
  document_id: null,
  response_text: "Hierbij ons logo.",
  response_file_name: "example-town-logo.svg",
  submitted_at: "2026-09-28T09:10:00.000Z",
  next_reminder_at: null,
};

export const ticket: Out<typeof Ticket> = {
  id: TICKET,
  subject: "Kunnen we per kwartaal betalen?",
  status: "waiting_on_customer",
  created_at: "2026-09-28T09:15:00.000Z",
  updated_at: "2026-09-28T09:16:00.000Z",
  resolved_at: null,
  messages: [
    {
      id: "0199a1ba-0000-7000-8000-000000000001",
      body: "Onze afdeling financien vraagt of de jaarlicentie ook per kwartaal gefactureerd kan worden.",
      from: "customer",
      author_name: null,
      created_at: "2026-09-28T09:15:00.000Z",
    },
    {
      id: "0199a1ba-0000-7000-8000-000000000002",
      body: "Dat kan. Na ondertekening zetten we de facturatie op vier kwartaalfacturen; het totaal blijft gelijk.",
      from: "dembrane",
      author_name: null,
      created_at: "2026-09-28T09:16:00.000Z",
    },
  ],
};

const organisation = {
  id: ORG,
  name: "Example Town Council (sample)",
  account_stage: "customer" as const,
};
const emptyBilling = {
  legal_name: null,
  vat_id: null,
  no_vat_number: null,
  kvk_number: null,
  kbo_number: null,
  billing_email: "robin@example-town.example",
  po_number: null,
  peppol_id: null,
  peppol_match: null,
  invoice_delivery: null,
  invoice_portal: null,
  address_line1: null,
  address_line2: null,
  postal_code: null,
  city: null,
  country: null,
  country_code: null,
};

/** The billing details task once the customer saved the details: done at once, no review. */
export const billingTaskDone: Out<typeof Task> = {
  ...billingTask,
  status: "done",
  locked: false,
  locked_until_document_id: null,
  locked_until_title: null,
  opened_at: "2026-09-29T08:00:00.000Z",
  submitted_at: "2026-09-29T08:04:00.000Z",
  next_reminder_at: null,
};

/** GET /api/v2/orgs/:orgId/account */
export const accountPage: Out<typeof AccountPage> = {
  organisation,
  access: "account",
  tasks: [whoSignsTask, signTask, poTask, billingTask, logoTask],
  documents: [offerSummary, invoiceSummary, dpaSummary],
  billing: emptyBilling,
  tickets: [ticket],
  needs_form_reference: "DEM-7K2P",
};

export const signRequest: Out<typeof SignRequest> = {
  sha256: offerDetail.sha256 as string,
  values: {
    [offerFields[0]?.id as string]: "Robin Example",
    [offerFields[1]?.id as string]: "Example Town Council (sample)",
    [offerFields[2]?.id as string]: "Example Street 1, 0000 XX Example Town",
    [offerFields[3]?.id as string]: "NL000099998B57",
    [offerFields[4]?.id as string]: "Wethouder",
    [offerFields[5]?.id as string]: "28-09-2026",
  },
  signature: {
    png_base64: `iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg${"A".repeat(40)}`,
    method: "drawn",
  },
  initials: null,
  dpa_authorised: true,
  confirmation_text:
    'Ik, Robin Example, Wethouder, bevestig dat ik namens Example Town Council (sample) mag tekenen, en ik onderteken "Offerte jaarlicentie DMB-DEMO-1" (DMB-DEMO-1) zoals aan mij getoond, SHA-256 9b4f3c1e2a7d8e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f. Ik ben ook bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan.',
};

export const signResponse: Out<typeof SignResponse> = {
  signature_id: "0199a1b7-0000-7000-8000-000000000002",
  signed_at: "2026-09-28T10:02:11.000Z",
  confirmation_text: signRequest.confirmation_text,
};

// ── the data room ───────────────────────────────────────────────────────

const COLLEAGUE_APP_USER = "0199a1b6-0000-7000-8000-000000000002";
const MEMBER_APP_USER = "0199a1b6-0000-7000-8000-000000000003";
const ROOM_ROBIN = "0199a1b8-0000-7000-8000-000000000001";
const ROOM_SAM = "0199a1b8-0000-7000-8000-000000000002";
const ROOM_NOOR = "0199a1b8-0000-7000-8000-000000000003";
const robinInvites = { app_user_id: CUSTOMER_APP_USER, name: "Robin Example" };

// Each person as Robin, the admin, sees them: may_remove and may_relabel are the viewer's.

/** The admin who runs the account, with the labels they gave themselves. */
const roomRobin: Out<typeof RoomPerson> = {
  id: ROOM_ROBIN,
  app_user_id: CUSTOMER_APP_USER,
  name: "Robin Example",
  email: "robin@example-town.example",
  org_role: "admin",
  room: "by_role",
  status: "member",
  labels: ["go_ahead", "contract_purchasing"],
  other: null,
  labels_answered_at: null,
  invited_by: robinInvites,
  invited_at: null,
  signs: [],
  may_remove: false,
  // Their own labels: Robin changes them from their own row.
  may_relabel: true,
};
/** A member Robin brought in, who has not said yet whether the labels are right. */
const roomSam: Out<typeof RoomPerson> = {
  id: ROOM_SAM,
  app_user_id: COLLEAGUE_APP_USER,
  name: "Sam Example",
  email: "sam@example-town.example",
  org_role: "member",
  room: "by_invite",
  status: "member",
  labels: ["it_security"],
  other: null,
  labels_answered_at: null,
  invited_by: robinInvites,
  invited_at: "2026-09-28T10:00:00.000Z",
  signs: [],
  may_remove: true,
  may_relabel: true,
};
/** Someone new, invited and named to sign the offer, who has not accepted yet. */
const roomNoor: Out<typeof RoomPerson> = {
  id: ROOM_NOOR,
  app_user_id: null,
  name: "Noor Example",
  email: "noor@example-town.example",
  org_role: null,
  room: "by_invite",
  status: "invited",
  labels: ["go_ahead"],
  other: "Wethouder",
  labels_answered_at: null,
  invited_by: robinInvites,
  invited_at: "2026-09-28T10:05:00.000Z",
  signs: ["offer"],
  may_remove: true,
  may_relabel: true,
};
/** A plain member outside the room: only those who run the account see them. */
const roomOutside: Out<typeof RoomPerson> = {
  id: null,
  app_user_id: MEMBER_APP_USER,
  name: "Kim Example",
  email: "kim@example-town.example",
  org_role: "member",
  room: "none",
  status: "member",
  labels: [],
  other: null,
  labels_answered_at: null,
  invited_by: null,
  invited_at: null,
  signs: [],
  may_remove: false,
  may_relabel: false,
};
const roomSigners = {
  offer: { document_id: OFFER, email: "noor@example-town.example", name: "Noor Example" },
  dpa: { document_id: DPA, email: "privacy@example-town.example", name: "Alex Example" },
};

/** GET .../room as the admin: every member, a hint waved away. */
export const roomPage: Out<typeof RoomPage> = {
  people: [roomRobin, roomSam, roomNoor, roomOutside],
  signers: roomSigners,
  dismissed_hints: ["privacy_ai"],
  me: {
    app_user_id: CUSTOMER_APP_USER,
    room: "by_role",
    may_dismiss_hints: true,
    may_invite_new: true,
    labels_question: false,
  },
};

/** GET .../room as Sam, brought in by Robin: the room's people only, asked about the labels. */
export const roomPageAsColleague: Out<typeof RoomPage> = {
  // Sam manages nobody here (Robin brought Noor in); he changes only his own labels.
  people: [roomRobin, roomSam, roomNoor].map((p) => ({
    ...p,
    may_remove: false,
    may_relabel: p.app_user_id === COLLEAGUE_APP_USER,
  })),
  signers: roomSigners,
  dismissed_hints: ["privacy_ai"],
  me: {
    app_user_id: COLLEAGUE_APP_USER,
    room: "by_invite",
    may_dismiss_hints: false,
    may_invite_new: false,
    labels_question: true,
  },
};

/** POST .../room/people for someone new, in an organisation with no workspace every member joins. */
export const addRoomPersonResponse: Out<typeof AddRoomPersonResponse> = {
  status: "invited",
  person: roomNoor,
  email_sent: true,
  workspaces_reached: 0,
};

/** GET .../room/invite?invite=: Noor's invitation page before sign-in. */
export const roomInvite: Out<typeof RoomInvite> = {
  organisation: { name: "Example Town Council (sample)" },
  inviter: { name: "Robin Example" },
  person: { email: "noor@example-town.example", first_name: "Noor", last_name: "Example" },
  labels: ["go_ahead"],
  other: "Wethouder",
  status: "open",
  has_account: false,
};

/** The signer's own list: naming someone else is not theirs (mySigningRequests). */
export const signingRequests: Out<typeof SigningRequests> = [
  {
    organisation: { id: ORG, name: "Example Town Council (sample)" },
    document: { ...offerSummary, may_name_signer: false },
  },
];

/** GET /api/v2/admin/accounts */
export const accountList: Out<typeof AccountList> = {
  accounts: [
    {
      id: ORG,
      name: "Example Town Council (sample)",
      stage: "customer",
      deal_stage: "offer_sent",
      milestones: {
        offer_drafted: "2026-09-28T09:00:00.000Z",
        offer_sent: "2026-09-28T09:00:00.000Z",
        signed: null,
        billing_details: null,
        documents_signed: null,
        invoice_sent: null,
      },
      created_at: "2026-09-28T08:55:00.000Z",
      open_tasks: 2,
      waiting_on_us: 1,
      unsigned_documents: 1,
      overdue_invoices: 0,
      open_tickets: 1,
    },
  ],
  limit: 50,
  offset: 0,
};

/** GET /api/v2/admin/accounts/:orgId */
export const accountCard: Out<typeof AccountCard> = {
  organisation: {
    ...organisation,
    created_at: "2026-09-28T08:55:00.000Z",
    deal_stage: "offer_sent" as const,
    milestones: {
      offer_drafted: "2026-09-28T09:00:00.000Z",
      offer_sent: "2026-09-28T09:00:00.000Z",
      signed: null,
      billing_details: null,
      documents_signed: null,
      invoice_sent: null,
    },
  },
  account_manager: null,
  billing: emptyBilling,
  needs_form: {
    id: "0199a1bb-0000-7000-8000-000000000001",
    reference: "DEM-7K2P",
    status: "submitted",
    email: "robin@example-town.example",
    answers: { volume: "20-50 conversations a month", use: "participatie bij de omgevingsvisie" },
    config: { tier: "changemaker", seats: 5 },
    booking_status: "accepted",
    booking_uid: "cal-7f3d",
  },
  demo: {
    slug: "voorbeeldwonen",
    links: { nl: { public_link: "https://api.example.test/api/v2/popcorn/public/abc123/" } },
  },
  members: [
    {
      app_user_id: CUSTOMER_APP_USER,
      email: "robin@example-town.example",
      name: "Robin Voorbeeld (klant demo)",
      role: "admin",
      since: "2026-09-28T08:55:00.000Z",
    },
  ],
  pending_invites: [],
  usage: { workspaces: 1, projects: 2 },
  // Staff read them as staff: naming who signs goes through the staff route instead.
  documents: [offerSummary, invoiceSummary, dpaSummary].map((x) => ({
    ...x,
    may_name_signer: false,
    file_url: x.file_url?.replace(C, `/api/v2/admin/accounts/${ORG}`) ?? null,
    signed_pdf_url: x.signed_pdf_url?.replace(C, `/api/v2/admin/accounts/${ORG}`) ?? null,
  })),
  invoice_waits: [],
  tasks: [signTask, billingTask, poTask, logoTask],
  tickets: [ticket],
  open_tickets: 1,
  total_tickets: 1,
  timeline: [
    {
      id: "0199a1bc-0000-7000-8000-000000000003",
      type: "document.sent",
      actor: "staff",
      actor_user_id: STAFF_USER,
      actor_name: "Pauline",
      subject_type: "document",
      subject_id: OFFER,
      detail: {
        kind: "offer",
        total_cents: 775610,
        pinned: { terms: "2.0", sla: "1.1", dpa: "3.0.1" },
      },
      created_at: "2026-09-28T09:00:00.000Z",
    },
    {
      id: "0199a1bc-0000-7000-8000-000000000002",
      type: "demo.seeded",
      actor: "staff",
      actor_user_id: STAFF_USER,
      actor_name: "Pauline",
      subject_type: null,
      subject_id: null,
      detail: { slug: "voorbeeldwonen" },
      created_at: "2026-09-28T08:56:00.000Z",
    },
    {
      id: "0199a1bc-0000-7000-8000-000000000001",
      type: "account.created",
      actor: "staff",
      actor_user_id: STAFF_USER,
      actor_name: "Pauline",
      subject_type: null,
      subject_id: null,
      detail: { stage: "customer", contact: "robin@example-town.example" },
      created_at: "2026-09-28T08:55:00.000Z",
    },
  ],
  dembrane_signer: { name: "Jamie Voorbeeld", role: "Director", email: "jamie@dembrane.com" },
};

export const pushOfferResponse: Out<typeof PushOfferResponse> = {
  document: { ...offerDetail, access: "staff", may_name_signer: false },
  task: signTask,
};

export const createAccountResponse: Out<typeof CreateAccountResponse> = {
  org_id: ORG,
  created: true,
  contact: { user_id: CUSTOMER_USER, created: true },
  pricing_configuration_id: "0199a1bb-0000-7000-8000-000000000001",
  continue_url: `https://dashboard.example.test/login?next=${encodeURIComponent(`/o/${ORG}/account`)}`,
};

export const offerFieldsResponse: Out<typeof DocumentFields> = {
  document_id: OFFER,
  status: "sent",
  page_count: 2,
  fields: offerFields,
};

export { signedDpaDetail as signedDocument };

/** GET /api/v2/account/tasks-summary: "Tasks 1/4" under Help, and the org picker. */
export const tasksSummary: Out<typeof TasksSummary> = [
  {
    org_id: ORG,
    access: "account",
    name: "Example Town Council (sample)",
    logo_url: null,
    account_stage: "customer",
    tasks_done: 0,
    tasks_total: 4,
    tasks_waiting: 2,
    next_task_title: null,
    next_task_code: "sign_offer",
    next_task_params: {
      document_title: "Offerte jaarlicentie DMB-DEMO-1",
      offer_template: "subscription",
      offer_reference: "DMB-DEMO-1",
    },
    next_task_document_id: OFFER,
    next_task_document_kind: "offer",
  },
];

const DEMO_PROJECT = "0199a1bd-0000-7000-8000-0000000000a1";
const DEMO_WORKSPACE = "0199a1bd-0000-7000-8000-0000000000a2";

/** An onboarding task: done by the step itself, never a reminder. */
const onboardingTask = (
  id: string,
  code: "explore_demo" | "watch_tutorial" | "create_project" | "book_call",
  params: Record<string, string>,
  status: "open" | "done" = "open",
): Out<typeof Task> => ({
  ...signTask,
  id,
  code,
  params,
  kind: "generic",
  status,
  document_id: null,
  next_reminder_at: null,
});

/** POST /api/v2/admin/accounts/:orgId/onboarding: a prospect who already opened the demo. */
export const onboardingResponse: Out<typeof OnboardingResponse> = {
  added: ["explore_demo", "watch_tutorial", "create_project", "book_call"],
  tasks: [
    onboardingTask(
      "0199a1bd-0000-7000-8000-0000000000b1",
      "explore_demo",
      { project_id: DEMO_PROJECT, workspace_id: DEMO_WORKSPACE },
      "done",
    ),
    onboardingTask("0199a1bd-0000-7000-8000-0000000000b2", "watch_tutorial", {}),
    onboardingTask("0199a1bd-0000-7000-8000-0000000000b3", "create_project", {
      workspace_id: DEMO_WORKSPACE,
    }),
    onboardingTask("0199a1bd-0000-7000-8000-0000000000b4", "book_call", {}),
  ],
};

const DEMO = "0199a1bd-0000-7000-8000-000000000001";

/** POST /api/v2/admin/accounts/demos */
export const demoCreateRequest: Out<typeof DemoCreateRequest> = {
  organisation_name: "Example Town Council (sample)",
  website_url: "https://www.example-town.example/",
  brief:
    "Participatie bij de nieuwe omgevingsvisie: bewoners, ondernemers en jongeren denken mee over wonen en groen in de binnenstad.",
  language: "nl",
  example: "Een avond in de bibliotheek met zestig bewoners, in maart.",
  contact_name: "Alex Example",
  contact_email: "robin@example-town.example",
  org_id: null,
  sign_in: true,
  offer: {
    template: "subscription",
    language: "nl",
    person_name: "Robin",
    attention: null,
    items,
    external_ref: null,
  },
};

const steps = (done: number, failed?: number) =>
  (["fetch", "research", "author", "seed", "extract", "review"] as const).map((name, i) => ({
    name,
    status:
      i < done
        ? ("done" as const)
        : i === failed
          ? ("failed" as const)
          : i === done
            ? ("running" as const)
            : ("pending" as const),
    started_at: i <= done ? `2026-09-28T09:0${i}:00.000Z` : null,
    finished_at: i < done ? `2026-09-28T09:0${i}:40.000Z` : null,
    error: i === failed ? "The model did not answer in time" : null,
  }));

/** GET .../demos/:demoId while it is authoring. */
export const demoRunning: Out<typeof DemoStatus> = {
  id: DEMO,
  status: "running",
  organisation_name: "Example Town Council (sample)",
  website_url: "https://www.example-town.example/",
  language: "nl",
  contact_email: "robin@example-town.example",
  sign_in: true,
  org_id: null,
  existing_organisation: null,
  slug: null,
  steps: steps(2),
  links: { public: [], projects: [], account: null, continue_url: null },
  research: null,
  conversations: null,
  offer_document_id: null,
  invited_at: null,
  published_at: null,
  created_at: "2026-09-28T09:00:00.000Z",
  updated_at: "2026-09-28T09:02:00.000Z",
};

/** A step that failed: POST .../retry resumes from it. */
export const demoFailed: Out<typeof DemoStatus> = {
  ...demoRunning,
  status: "failed",
  steps: steps(2, 2),
};

/** The reviewable draft: links work for staff, the public link is not live yet. */
export const demoDraft: Out<typeof DemoStatus> = {
  ...demoRunning,
  status: "draft",
  org_id: ORG,
  slug: "example-town-council-sample",
  steps: steps(6),
  links: {
    public: [
      {
        language: "nl",
        url: "https://api.example.test/api/v2/popcorn/public/k2Jd8fQx0aLm3PzR7tVw1yB5/",
        live: false,
      },
    ],
    projects: [
      {
        language: "nl",
        project_id: "0199a1be-0000-7000-8000-000000000001",
        url: "https://dashboard.example.test/projects/0199a1be-0000-7000-8000-000000000001/overview",
      },
    ],
    account: `/api/v2/admin/accounts/${ORG}`,
    continue_url: `https://dashboard.example.test/login?next=${encodeURIComponent(`/o/${ORG}/account`)}`,
  },
  research:
    "# Example Town Council (sample): research\n\nRetrieved 28-09-2026 from https://www.example-town.example/ ...\n\n## Verified facts\n- ...\n\n## Unknowns\n- ...\n\n## Invented themes (fiction)\n- ...",
  conversations: 6,
  offer_document_id: OFFER,
};

/** After POST .../publish with sign-in on: live, and the contact invited. */
export const demoPublished: Out<typeof DemoStatus> = {
  ...demoDraft,
  status: "published",
  links: {
    ...demoDraft.links,
    public: demoDraft.links.public.map((p) => ({ ...p, live: true })),
  },
  invited_at: "2026-09-28T10:00:00.000Z",
  published_at: "2026-09-28T10:00:00.000Z",
};

// ── a demo in an organisation the contact already works in ──────────────

// The ids of the frontend fixture backend's other organisations, so a link opens a card there.
const WATER_BOARD = "0199a2c0-0000-7000-8000-000000000001";
const PROVINCE = "0199a2c0-0000-7000-8000-000000000002";
const VRIJE_PROEF = "0199a2c0-0000-7000-8000-000000000004";
const EARLIER_DEMO = "0199a1bd-0000-7000-8000-000000000002";
const DEMO_IN_ORG = "0199a1bd-0000-7000-8000-000000000003";
const DEMO_IN_ORG_WORKSPACE = "0199a1bd-0000-7000-8000-0000000000a3";
const DEMO_IN_ORG_PROJECT = "0199a1be-0000-7000-8000-000000000002";

/** POST .../demos/check for the two-organisation contact below. */
export const demoCheckRequest: Out<typeof DemoCheckRequest> = {
  contact_email: "jules@example-water.example",
  organisation_name: "Stichting Vrije Proef",
};

/** An address without an account: new to dembrane, the demo gets a new organisation. */
export const demoCheckNewContact: Out<typeof DemoCheck> = {
  contact: { has_account: false, name: null, organisations: [] },
  organisations_named: [],
  demos: [],
};

/** Robin, admin of the customer Example Town Council (sample), and no repeat. */
export const demoCheckCustomer: Out<typeof DemoCheck> = {
  contact: {
    has_account: true,
    name: "Robin Example",
    organisations: [{ ...organisation, role: "admin" }],
  },
  organisations_named: [],
  demos: [],
};

/**
 * Jules, a member of a customer and admin of a prospect an earlier demo made for them, with
 * the demo's subject already an organisation they are not in: every notice the form shows.
 */
export const demoCheckTwoOrganisations: Out<typeof DemoCheck> = {
  contact: {
    has_account: true,
    name: "Jules Example",
    organisations: [
      { id: PROVINCE, name: "Provincie Proefland", account_stage: "customer", role: "member" },
      {
        id: WATER_BOARD,
        name: "Example Water Board (sample)",
        account_stage: "prospect",
        role: "admin",
      },
    ],
  },
  organisations_named: [{ id: VRIJE_PROEF, name: "Stichting Vrije Proef", account_stage: null }],
  demos: [
    {
      id: EARLIER_DEMO,
      organisation_name: "Example Water Board (sample)",
      contact_email: "jules@example-water.example",
      status: "published",
      created_at: "2026-09-24T10:00:00.000Z",
      same_contact: true,
      same_organisation: false,
    },
  ],
};

/** POST /api/v2/admin/accounts/demos into Robin's own organisation; no offer there. */
export const demoCreateInOrganisationRequest: Out<typeof DemoCreateRequest> = {
  ...demoCreateRequest,
  organisation_name: "Example Youth Council (sample)",
  website_url: "https://www.example-youth.example/",
  org_id: ORG,
  offer: null,
};

/** The draft of a demo placed in Example Town Council (sample): in a workspace of its own. */
export const demoDraftInOrganisation: Out<typeof DemoStatus> = {
  ...demoDraft,
  id: DEMO_IN_ORG,
  organisation_name: "Example Youth Council (sample)",
  website_url: "https://www.example-youth.example/",
  existing_organisation: { id: ORG, name: organisation.name },
  slug: "example-youth-council-sample",
  links: {
    ...demoDraft.links,
    projects: [
      {
        language: "nl",
        project_id: DEMO_IN_ORG_PROJECT,
        url: `https://dashboard.example.test/nl-NL/w/${DEMO_IN_ORG_WORKSPACE}/projects/${DEMO_IN_ORG_PROJECT}/overview`,
      },
    ],
    continue_url: `https://dashboard.example.test/login?next=${encodeURIComponent(`/nl-NL/w/${DEMO_IN_ORG_WORKSPACE}/projects/${DEMO_IN_ORG_PROJECT}/overview`)}`,
  },
  research:
    "# Example Youth Council (sample): research\n\nRetrieved 28-09-2026 from https://www.example-youth.example/ ...\n\n## Verified facts\n- ...\n\n## Unknowns\n- ...\n\n## Invented themes (fiction)\n- ...",
  offer_document_id: null,
};

/** Published with the email on: the contact has the "demo is ready" email. */
export const demoPublishedInOrganisation: Out<typeof DemoStatus> = {
  ...demoDraftInOrganisation,
  status: "published",
  links: {
    ...demoDraftInOrganisation.links,
    public: demoDraftInOrganisation.links.public.map((p) => ({ ...p, live: true })),
  },
  invited_at: "2026-09-28T10:00:00.000Z",
  published_at: "2026-09-28T10:00:00.000Z",
};
