import { generateKeyPairSync, randomUUID as id } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { approve, type Trust } from "../src/archive/approval";
import { collect, fetchSelected } from "../src/archive/inventory";
import { type Config, digest, sha256, sourceKey } from "../src/archive/model";
import { type Decision, plan, type Review, reviewSchema, template } from "../src/archive/review";
import { Reader, type Request } from "../src/archive/transport";

export async function pdf(label: string, active = false) {
  const doc = await PDFDocument.create();
  doc.addPage().drawText(label);
  if (active) doc.addJavaScript("test", "void 0");
  return doc.save();
}

export const testReader = (fn: Request) =>
  new Reader(
    {
      notion: "notion-read",
      drive: "drive-read",
      attio: "attio-read",
    },
    fn,
    async () => {},
  );

const updated = "2024-12-01T10:00:00.000Z";
const relation = (...items: string[]) => ({
  type: "relation",
  relation: items.map((id) => ({ id })),
  has_more: false,
});
const date = (start: string | null) => ({ type: "date", date: start ? { start } : null });
const upload = (key: string) => ({
  name: "private-name.pdf",
  type: "file",
  file: {
    url: `https://prod-files-secure.s3.us-west-2.amazonaws.com/${key}.pdf?temporary=do-not-log`,
  },
});
const attachment = (key: string) => ({ type: "files", files: [upload(key)] });
const list = (results: unknown[]) => ({ results, has_more: false, next_cursor: null });
export const json = (v: unknown) => Response.json(v);

// One organisation. A signed offer, a task attachment and two copies of one invoice.
export async function providerFixture(orgId: string = id()) {
  const config: Config = {
    notion: { offers: id(), invoices: id(), stems: id(), taskPages: [id()] },
    attio: { deals: id(), companies: id() },
    drive: [{ driveId: "annual", parentId: "approved", purpose: "invoices" }],
  };
  const task = config.notion.taskPages[0] as string;
  const offerId = id(),
    invoiceId = id(),
    stem = id(),
    company = id(),
    tenant = id(),
    deal = id(),
    organisation = id();
  const offer = {
    id: offerId,
    parent: { data_source_id: config.notion.offers },
    in_trash: false,
    last_edited_time: updated,
    properties: {
      ID: { type: "unique_id", unique_id: { number: 301 } },
      "Signed Offer PDF": attachment("agreement"),
      "Date rejected": date(null),
      "Date accepted": date(null),
      "Rejection Category": { type: "select", select: null },
      "Can ignore": { type: "checkbox", checkbox: false },
      "Extra info": { type: "files", files: [] },
      Orderbevestiging: { type: "files", files: [] },
      Organisations: relation(organisation),
      Stems: relation(stem),
      SubType: { type: "select", select: null as { name: string } | null },
      Name: { type: "title", title: [{ plain_text: "secret-customer-name" }] },
    },
  };
  const stemPage = {
    id: stem,
    parent: { data_source_id: config.notion.stems },
    in_trash: false,
    last_edited_time: updated,
    properties: {
      Organisation: relation(organisation),
      Organisations: relation(),
      Partnerships: relation(),
      "Referrals / Sales Agent": relation(),
      "Referred by": { type: "select", select: null as { name: string } | null },
      "Sales Agent Commission": { type: "number", number: null as number | null },
    },
  };
  const invoice = {
    id: invoiceId,
    parent: { data_source_id: config.notion.invoices },
    in_trash: false,
    last_edited_time: updated,
    properties: {
      "Invoice file": attachment("invoice"),
      "Invoice date": date("2023-08-01"),
      Offer: relation(offerId),
      Stems: relation(stem),
      Krediet: { type: "checkbox", checkbox: false },
    },
  };
  const block = {
    id: id(),
    parent: { page_id: task },
    in_trash: false,
    has_children: false,
    type: "pdf",
    last_edited_time: updated,
    pdf: upload("dpa"),
  };
  const agreement = await pdf(`Executed agreement ${id()}`);
  const bill = await pdf(`Historical invoice ${id()}`);
  const dpa = await pdf(`Signed DPA ${id()}`);
  const drive = {
    id: id(),
    name: "771_01-08-23_O301-secret-customer-name.pdf",
    driveId: "annual",
    parents: ["approved"],
    mimeType: "application/pdf",
    trashed: false,
    headRevisionId: "r1",
    size: String(bill.length),
    sha256Checksum: sha256(bill),
    capabilities: { canDownload: true },
  };
  const files = [
    drive,
    ...[
      "application/vnd.google-apps.document",
      "application/vnd.google-apps.folder",
      "application/vnd.google-apps.shortcut",
      "application/vnd.ms-excel",
    ].map((mimeType, i) => ({ ...drive, id: `other-${i}`, mimeType })),
  ];
  const deals = [
    {
      id: { record_id: deal, object_id: config.attio.deals, workspace_id: tenant },
      values: {
        deal_type: [] as { option: { title: string } }[],
        product_new: [] as { option: { title: string } }[],
        offer_link: [
          { value: `https://www.notion.so/Test-${offerId.replaceAll("-", "")}?private=ignored` },
        ],
        associated_company: [{ target_object: "companies", target_record_id: company }],
        secret: "sales-notes",
      },
    },
  ];
  const companyData = {
    id: { record_id: company, object_id: config.attio.companies, workspace_id: tenant },
    values: {
      echo_org_id: [{ value: orgId }],
      billing_email: [{ value: "never-cache@example.test" }],
    },
  };
  const calls: { url: string; init: RequestInit }[] = [];
  const send: Request = async (value, init) => {
    calls.push({ url: value, init });
    const { hostname, pathname, searchParams } = new URL(value);
    if (hostname === "prod-files-secure.s3.us-west-2.amazonaws.com") {
      const bytes =
        pathname === "/agreement.pdf" ? agreement : pathname === "/invoice.pdf" ? bill : dpa;
      return new Response(bytes);
    }
    // The Notion API omits any property outside filter_properties.
    const fields = searchParams.getAll("filter_properties");
    const selected = (row: typeof offer | typeof invoice | typeof stemPage) => ({
      ...row,
      properties: Object.fromEntries(
        Object.entries(row.properties).filter(([key]) => fields.includes(key)),
      ),
    });
    switch (pathname) {
      case `/v1/data_sources/${config.notion.stems}/query`:
        return json(list([selected(stemPage)]));
      case `/v1/data_sources/${config.notion.offers}/query`:
        return json(list([selected(offer)]));
      case `/v1/data_sources/${config.notion.invoices}/query`:
        return json(list([selected(invoice)]));
      case `/v1/pages/${offerId}`:
        return json(selected(offer));
      case `/v1/pages/${invoiceId}`:
        return json(selected(invoice));
      case `/v1/blocks/${task}/children`:
        return json(list([block]));
      case `/v1/blocks/${block.id}`:
        return json(block);
      case "/drive/v3/files":
        return json({ files });
      case `/drive/v3/files/${drive.id}`:
        return searchParams.get("alt") === "media" ? new Response(bill) : json(drive);
      case "/v2/objects/deals/records/query":
        return json({ data: deals });
      case `/v2/objects/companies/records/${company}`:
        return json({ data: companyData });
    }
    throw new Error("Unexpected provider call");
  };
  return {
    config,
    offer,
    stemPage,
    invoice,
    block,
    drive,
    files,
    deals,
    companyData,
    calls,
    send,
    orgId,
    agreement,
    bill,
    dpa,
  };
}

export function keys() {
  const make = () =>
    generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
  const a = make(),
    b = make();
  const trust: Trust = {
    target: "test",
    signers: [
      { actor: "one", role: "prepare", publicKey: a.publicKey },
      { actor: "two", role: "publish", publicKey: b.publicKey },
    ],
  };
  return {
    trust,
    a,
    b,
    sign: (batch: string) => ({
      prepare: approve("prepare", "one", batch, a.privateKey),
      publish: approve("publish", "two", batch, b.privateKey),
    }),
  };
}

export async function packet(
  orgId: string = id(),
  adminId: string = id(),
  workspace = { id: id(), billingAccountId: id() },
) {
  const fx = await providerFixture(orgId);
  const reader = testReader(fx.send);
  const inventory = await collect(reader, fx.config);
  const files = new Map<string, Uint8Array>();
  const evidence = await fetchSelected(
    reader,
    fx.config,
    inventory,
    {
      inventory: digest(inventory),
      sourceKeys: inventory.candidates.map((c) => sourceKey(c.source)),
    },
    async (key, bytes) => {
      files.set(key, bytes);
    },
  );
  const load = async (key: string) => {
    const bytes = files.get(key);
    if (!bytes) throw new Error("No fixture");
    return bytes;
  };
  const review = template(evidence, "test") as unknown as Review;
  review.releaseBefore = new Date(Date.now() + 3600_000).toISOString();
  for (const row of review.decisions) {
    const invoice = row.sha256 === sha256(fx.bill);
    row.kind = invoice ? "invoice" : row.sha256 === sha256(fx.dpa) ? "dpa" : "agreement";
    row.reference = `${row.kind.toUpperCase()}-${row.sha256.slice(0, 12).toUpperCase()}`;
    row.documentDate = invoice ? "2023-08-01" : "2023-07-26";
    row.orgId = orgId;
    row.currentAdminId = adminId;
    row.entity = { jurisdiction: "NL", registry: "KVK", registration: "00123456" };
    row.scope =
      row.kind === "dpa"
        ? { type: "organisation" }
        : { type: "workspaces", workspaces: [{ ...workspace }] };
    row.evidence = {
      legalEntity: "registry",
      authority: "authority",
      scope: "scope",
      malwareScan: "scan",
      privacyClearance: "cleared",
      original: "original",
      noPartnerOrHandoff: true,
      proof: invoice
        ? { type: "issued", ledger: "ledger", payerMatchesClient: true }
        : { type: "client_signed", execution: "verified" },
    };
  }
  const build = () => plan(inventory, evidence, reviewSchema.parse(review), "test");
  const decision = (kind: Decision["kind"]) =>
    review.decisions.find((f) => f.kind === kind) as Decision;
  return { fx, inventory, evidence, review, load, build, files, decision, workspace };
}
