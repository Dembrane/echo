import { createHash } from "node:crypto";
import { z } from "zod";

export class ArchiveError extends Error {}

export function requireArchive(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new ArchiveError(reason);
}

export const sha256 = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

// Input files are parsed by strict schemas first. JSON key order is immaterial.
export function digest(value: unknown): string {
  return sha256(
    JSON.stringify(value, (_key, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, v[key]]),
          )
        : v,
    ),
  );
}

export const uuid = z.uuid().transform((v) => v.toLowerCase());
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const externalId = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/);
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const MAX_BATCH = 25;

const folder = z.strictObject({
  driveId: externalId,
  parentId: externalId,
  purpose: z.enum(["invoices", "agreements", "dpa"]),
});

export const configSchema = z
  .strictObject({
    notion: z.strictObject({
      offers: uuid,
      invoices: uuid,
      stems: uuid,
      // Explicit task pages only. Do not query the Tasks database.
      taskPages: z.array(uuid).max(100).default([]),
    }),
    drive: z.array(folder).min(1).max(50),
    attio: z.strictObject({ deals: uuid, companies: uuid }),
  })
  .superRefine((config, ctx) => {
    const sources = [
      config.notion.offers,
      config.notion.invoices,
      config.notion.stems,
      ...config.notion.taskPages,
    ];
    const parents = config.drive.map((f) => f.parentId);
    if (new Set(sources).size !== sources.length || new Set(parents).size !== parents.length)
      ctx.addIssue({ code: "custom", message: "Duplicate archive root" });
  });
export type Config = z.infer<typeof configSchema>;

export const slotSchema = z.enum([
  "Signed Offer PDF",
  "Orderbevestiging",
  "Extra info",
  "Invoice file",
]);
export type Slot = z.infer<typeof slotSchema>;

export const pointerSchema = z.discriminatedUnion("system", [
  z.strictObject({
    system: z.literal("notion"),
    root: uuid,
    page: uuid,
    slot: slotSchema,
    index: z.int().nonnegative(),
    // Hash only the hosted object path. Expiring URLs never enter the inventory.
    object: hash,
    revision: z.iso.datetime({ offset: true }),
  }),
  z.strictObject({
    system: z.literal("notion-task"),
    root: uuid,
    block: uuid,
    object: hash,
    revision: z.iso.datetime({ offset: true }),
  }),
  z.strictObject({
    system: z.literal("drive"),
    root: externalId,
    parent: externalId,
    file: externalId,
    revision: externalId,
    size: z.int().positive(),
    sha256: hash.nullable(),
  }),
]);
export type Pointer = z.infer<typeof pointerSchema>;

export function sourceKey(source: Pointer) {
  switch (source.system) {
    case "notion":
      return digest([
        source.system,
        source.root,
        source.page,
        source.slot,
        source.index,
        source.revision,
      ]);
    case "notion-task":
      return digest([source.system, source.root, source.block, source.revision]);
    case "drive":
      return digest([source.system, source.root, source.file, source.revision]);
  }
}

export const kinds = ["agreement", "dpa", "order", "annex", "invoice", "credit_note"] as const;
export type Kind = (typeof kinds)[number];
export const financial = (kind: Kind) => kind === "invoice" || kind === "credit_note";

export const candidateSchema = z.strictObject({
  source: pointerSchema,
  family: z.enum(["agreements", "dpa", "invoices"]),
  offerNumberHint: z
    .string()
    .regex(/^[0-9]{1,12}$/)
    .nullable(),
  invoiceNumberHint: z
    .string()
    .regex(/^[0-9]{1,12}$/)
    .nullable(),
  dateHint: z.iso.date().nullable(),
  offerIds: z.array(uuid),
  stemIds: z.array(uuid),
  notionOrgIds: z.array(uuid),
  attioDeals: z.array(uuid),
  attioCompanies: z.array(uuid),
  echoOrgIds: z.array(uuid),
  // These are investigation prompts. They cannot establish a signature or payment.
  flags: z.array(
    z.enum([
      "no_acceptance_date",
      "credit_or_correction",
      "missing_offer",
      "filename_match_only",
      "no_org_hint",
      "linked_org_hint",
      "unmatched_attio_company",
      "no_organisation_relation",
      "stem_match_only",
      "multiple_deals",
      "unclassified_attachment",
    ]),
  ),
  holds: z.array(
    z.enum([
      "partner",
      "conflicting_organisations",
      "incomplete_relation",
      "ambiguous_company",
      "conflicting_offers",
      "duplicate_echo_link",
      "invalid_echo_link",
      "excluded_offer",
      "unknown_offer",
      "unknown_stem",
    ]),
  ),
});
export type Candidate = z.infer<typeof candidateSchema>;

export function matchKeys(row: Candidate) {
  const pointer = row.source;
  const item =
    pointer.system === "drive"
      ? pointer.file
      : pointer.system === "notion"
        ? pointer.page
        : pointer.block;
  // A new document revision must still map to the same legal client.
  return unique([
    digest([pointer.system, pointer.root, item]),
    ...row.notionOrgIds.map((id) => digest(["notion-org", id])),
    ...row.attioCompanies.map((id) => digest(["attio-company", id])),
    ...row.attioDeals.map((id) => digest(["attio-deal", id])),
    ...row.offerIds.map((id) => digest(["notion-offer", id])),
    ...row.stemIds.map((id) => digest(["notion-stem", id])),
  ]);
}
// The reconciliation queue contains only enough information to locate a
// missing original. It is separate from the set eligible for file retrieval.
const gapSchema = z.strictObject({
  system: z.enum(["notion", "notion-task", "drive", "attio"]),
  root: externalId,
  id: externalId,
  slot: slotSchema.optional(),
  index: z.int().nonnegative().optional(),
  reason: z.enum([
    "invoice_without_file",
    "offer_without_pdf",
    "unsupported_notion_attachment",
    "nested_task_blocks_not_scanned",
    "unsupported_task_attachment",
    "drive_native_documents",
    "drive_shortcuts",
    "drive_subfolders",
    "drive_unavailable_pdfs",
    "attio_unmatched_link",
    "attio_missing_or_ambiguous_link",
  ]),
});
type Gap = z.infer<typeof gapSchema>;
export const inventorySchema = z.strictObject({
  version: z.literal(1),
  roots: hash,
  capturedAt: z.iso.datetime(),
  counts: z.record(z.string().regex(/^[a-z_]+$/), z.int().nonnegative()),
  candidates: z.array(candidateSchema),
  gaps: z.array(gapSchema),
});
export type Inventory = z.infer<typeof inventorySchema>;

export const evidenceSchema = z.strictObject({
  version: z.literal(1),
  inventory: hash,
  retrievedAt: z.iso.datetime(),
  files: z
    .array(
      z.strictObject({
        sha256: hash,
        size: z.int().positive().max(MAX_PDF_BYTES),
        sourceKeys: z.array(hash).min(1),
      }),
    )
    .min(1)
    .max(MAX_BATCH),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const unique = (values: string[]) => Array.from(new Set(values)).sort();

export function blank(source: Pointer, family: Candidate["family"]): Candidate {
  return {
    source,
    family,
    offerNumberHint: null,
    invoiceNumberHint: null,
    dateHint: null,
    offerIds: [],
    stemIds: [],
    notionOrgIds: [],
    attioDeals: [],
    attioCompanies: [],
    echoOrgIds: [],
    flags: [],
    holds: [],
  };
}

export class InventoryRows {
  readonly counts: Record<string, number> = {};
  readonly candidates: Candidate[] = [];
  readonly gaps: Gap[] = [];
  gap(value: Gap) {
    this.gaps.push(value);
    this.count(value.reason);
  }
  count(key: string) {
    this.counts[key] = (this.counts[key] ?? 0) + 1;
  }
}
