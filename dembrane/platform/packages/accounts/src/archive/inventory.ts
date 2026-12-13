import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject, PDFStream } from "pdf-lib";
import { z } from "zod";
import { collectAttio } from "./attio";
import { collectDrive, readDrive } from "./drive";
import {
  type Candidate,
  type Config,
  digest,
  type Evidence,
  evidenceSchema,
  hash,
  type Inventory,
  InventoryRows,
  inventorySchema,
  MAX_BATCH,
  MAX_PDF_BYTES,
  requireArchive,
  sha256,
  sourceKey,
  unique,
} from "./model";
import { collectNotion, readNotion } from "./notion";
import type { Reader } from "./transport";
import { checkCopies, checkLinks, checkSelection } from "./worklist";

function sortUnique<T extends string>(values: T[]) {
  const sorted = Array.from(new Set(values)).sort();
  values.splice(0, values.length, ...sorted);
}

export async function collect(reader: Reader, config: Config): Promise<Inventory> {
  const rows = new InventoryRows();
  await collectDrive(reader, config.drive, rows);
  await collectNotion(reader, config.notion, rows);
  await collectAttio(reader, config.attio, rows);
  checkLinks(rows.candidates);
  for (const candidate of rows.candidates) {
    for (const field of [
      "attioDeals",
      "attioCompanies",
      "echoOrgIds",
      "notionOrgIds",
      "offerIds",
      "stemIds",
      "flags",
      "holds",
    ] as const) {
      sortUnique(candidate[field]);
    }
    if (candidate.holds.length) rows.count("held_candidates");
  }
  rows.candidates.sort((a, b) => sourceKey(a.source).localeCompare(sourceKey(b.source)));
  const inventory = inventorySchema.parse({
    version: 1,
    roots: digest(config),
    capturedAt: new Date().toISOString(),
    counts: rows.counts,
    gaps: rows.gaps,
    candidates: rows.candidates,
  });
  byKey(inventory);
  return inventory;
}

export function byKey(inventory: Inventory) {
  const result = new Map<string, Candidate>();
  for (const candidate of inventory.candidates) {
    const id = sourceKey(candidate.source);
    requireArchive(!result.has(id), "Duplicate source revision in inventory");
    result.set(id, candidate);
  }
  return result;
}

const unsafeNames = new Set([
  "JavaScript",
  "JS",
  "Launch",
  "OpenAction",
  "AA",
  "EmbeddedFiles",
  "EmbeddedFile",
  "RichMedia",
  "XFA",
  "SubmitForm",
  "ImportData",
  "GoToR",
  "GoToE",
  "Rendition",
  "Sound",
  "Movie",
]);

// A structural check only. Operators must separately check malware and signatures.
// Re-saving or flattening a file here would invalidate signed originals.
export async function checkPdf(bytes: Uint8Array) {
  requireArchive(
    bytes.length <= MAX_PDF_BYTES &&
      Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-" &&
      Buffer.from(bytes.subarray(-1024)).toString("latin1").trimEnd().endsWith("%%EOF"),
    "Invalid PDF envelope",
  );
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  requireArchive(!doc.isEncrypted && doc.getPageCount() > 0, "Unreadable PDF");
  const queue: PDFObject[] = doc.context.enumerateIndirectObjects().map(([, value]) => value);
  const seen = new Set<PDFObject>();
  while (queue.length) {
    const item = queue.pop();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    if (item instanceof PDFDict) {
      for (const [key, value] of item.entries()) queue.push(key, value);
    } else if (item instanceof PDFStream) queue.push(item.dict);
    else if (item instanceof PDFArray) {
      for (const element of item.asArray()) queue.push(element);
    } else if (item instanceof PDFName) {
      requireArchive(
        !unsafeNames.has(item.decodeText()),
        "PDF contains actions or embedded content",
      );
    }
  }
}

export const selectionSchema = z.strictObject({
  inventory: hash,
  sourceKeys: z.array(hash).min(1).max(MAX_BATCH),
});

// Validate the full selection offline, before requesting a single file.
export function selectedSources(
  config: Config,
  inventory: Inventory,
  selection: z.infer<typeof selectionSchema>,
) {
  requireArchive(
    digest(config) === inventory.roots && digest(inventory) === selection.inventory,
    "Selection or inventory changed",
  );
  const candidates = byKey(inventory);
  const keys = unique(selection.sourceKeys);
  requireArchive(
    keys.length === selection.sourceKeys.length && keys.length > 0 && keys.length <= MAX_BATCH,
    "Invalid selection size",
  );
  checkSelection(candidates, keys);
  return keys.map((id) => {
    const candidate = candidates.get(id);
    requireArchive(
      candidate && !candidate.holds.length,
      "Selection contains a held or unknown source",
    );
    return candidate.source;
  });
}

// A batch must explicitly name each attachment, including identical copies in
// different sources. The callback writes into a private, unserved directory.
export async function fetchSelected(
  reader: Reader,
  config: Config,
  inventory: Inventory,
  selection: z.infer<typeof selectionSchema>,
  save: (sha: string, bytes: Uint8Array) => Promise<void>,
): Promise<Evidence> {
  const selected = selectedSources(config, inventory, selection);
  const grouped = new Map<string, Evidence["files"][number]>();
  for (const source of selected) {
    const bytes =
      source.system === "drive"
        ? await readDrive(reader, config.drive, source)
        : await readNotion(reader, config.notion, source);
    await checkPdf(bytes);
    const sha = sha256(bytes);
    let entry = grouped.get(sha);
    if (!entry) {
      entry = { sha256: sha, size: bytes.length, sourceKeys: [] };
      grouped.set(sha, entry);
      await save(sha, bytes);
    }
    entry.sourceKeys.push(sourceKey(source));
  }
  return evidenceSchema.parse({
    version: 1,
    inventory: selection.inventory,
    retrievedAt: new Date().toISOString(),
    files: Array.from(grouped.values()),
  });
}

// A fresh metadata inventory can cover many small batches. Compare only the
// reviewed revisions. Unrelated new records do not invalidate the transfer.
export function compareInventory(before: Inventory, later: Inventory, evidence: Evidence) {
  requireArchive(
    before.roots === later.roots &&
      digest(before) === evidence.inventory &&
      Date.parse(later.capturedAt) >= Date.parse(evidence.retrievedAt),
    "Unexpected inventory or cut-off",
  );
  const original = byKey(before),
    current = byKey(later);
  const selected = evidence.files.flatMap((f) => f.sourceKeys);
  for (const key of selected) {
    const row = original.get(key);
    const fresh = current.get(key);
    requireArchive(
      row && fresh && !fresh.holds.length && digest(row) === digest(fresh),
      "A selected revision, restriction or customer link changed. Reconcile this batch again.",
    );
  }
  checkCopies(current, evidence.files, original);
  return selected.length;
}
