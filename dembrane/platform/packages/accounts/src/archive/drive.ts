import { z } from "zod";
import {
  blank,
  type Config,
  digest,
  externalId,
  hash,
  type InventoryRows,
  MAX_PDF_BYTES,
  type Pointer,
  requireArchive,
  sha256,
} from "./model";
import type { Reader } from "./transport";

const excludedTypes = new Map(
  Object.entries({
    "application/vnd.google-apps.document": "drive_native_documents",
    "application/vnd.google-apps.shortcut": "drive_shortcuts",
    "application/vnd.google-apps.folder": "drive_subfolders",
    "application/pdf": "drive_unavailable_pdfs",
  } as const),
);
const fields =
  "id,driveId,parents,mimeType,trashed,headRevisionId,size,sha256Checksum,capabilities(canDownload)";
const metadata = z.object({
  id: externalId,
  driveId: externalId,
  parents: z.array(externalId),
  mimeType: z.string(),
  name: z.string().optional(),
  trashed: z.boolean(),
  headRevisionId: externalId.optional(),
  size: z
    .string()
    .regex(/^[0-9]+$/)
    .optional(),
  sha256Checksum: hash.optional(),
  capabilities: z.object({ canDownload: z.boolean().optional() }).optional(),
});
const listing = z.object({
  files: z.array(metadata),
  nextPageToken: z.string().min(1).optional(),
  incompleteSearch: z.boolean().optional(),
});

type DrivePointer = Extract<Pointer, { system: "drive" }>;
function pointer(row: z.infer<typeof metadata>, parent: string): DrivePointer | null {
  const size = Number(row.size);
  if (
    row.trashed ||
    row.mimeType !== "application/pdf" ||
    !row.headRevisionId ||
    !row.capabilities?.canDownload ||
    row.parents.length !== 1 ||
    row.parents[0] !== parent ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_PDF_BYTES
  )
    return null;
  return {
    system: "drive",
    root: row.driveId,
    parent,
    file: row.id,
    revision: row.headRevisionId,
    size,
    sha256: row.sha256Checksum ?? null,
  };
}

// Only keep numeric hints from the finance team's structured convention.
// Discard everything after the reference, which can include a client name.
export function invoiceHints(name: string) {
  const match =
    /^([0-9]{1,12})_([0-9]{2})-([0-9]{2})-([0-9]{4}|[0-9]{2})(?=[_.-])(?:[_-]O?([0-9]{1,12})(?=[_. -]))?/i.exec(
      name,
    );
  if (!match) return null;
  const [, invoice, day, month, year, offer] = match;
  const date = z.iso
    .date()
    .safeParse([year?.length === 2 ? `20${year}` : year, month, day].join("-"));
  if (!date.success || !invoice) return null;
  return {
    invoiceNumberHint: invoice,
    offerNumberHint: offer ? String(Number(offer)) : null,
    dateHint: date.data,
  };
}

const countFields = "id,driveId,parents,mimeType,trashed,size";
async function* listDrive(reader: Reader, roots: Config["drive"], forMatching: boolean) {
  const seen = new Set<string>();
  for (const [index, root] of roots.entries()) {
    const tokens = new Set<string>();
    const query = new URLSearchParams({
      q: `'${root.parentId}' in parents and trashed = false`,
      driveId: root.driveId,
      corpora: "drive",
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
      fields: `nextPageToken,incompleteSearch,files(${forMatching ? fields : countFields}${forMatching && root.purpose === "invoices" ? ",name" : ""})`,
      pageSize: "100",
    });
    for (;;) {
      const result = listing.parse(await reader.json("drive", `files?${query}`));
      requireArchive(!result.incompleteSearch, "Drive returned an incomplete search");
      for (const row of result.files) {
        requireArchive(
          row.driveId === root.driveId && row.parents.includes(root.parentId) && !seen.has(row.id),
          "Drive file repeated or outside the selected folder",
        );
        seen.add(row.id);
        yield { index, root, row };
      }
      if (!result.nextPageToken) break;
      requireArchive(!tokens.has(result.nextPageToken), "Repeated Drive page token");
      tokens.add(result.nextPageToken);
      query.set("pageToken", result.nextPageToken);
    }
  }
}

// A sizing pass can run before approval to select any documents. Results
// follow the configuration order and contain no IDs, titles or checksums.
export async function countDrive(reader: Reader, roots: Config["drive"]) {
  const counts = roots.map(({ purpose }, index) => ({
    folder: index + 1,
    purpose,
    items: 0,
    pdfs: 0,
    pdfBytes: 0,
    oversizedPdfs: 0,
    missingSize: 0,
    spreadsheets: 0,
    documents: 0,
    shortcuts: 0,
    folders: 0,
    other: 0,
  }));
  for await (const { index, row } of listDrive(reader, roots, false)) {
    const count = counts[index];
    requireArchive(count && !row.trashed, "Unexpected Drive result");
    count.items++;
    switch (row.mimeType) {
      case "application/pdf": {
        count.pdfs++;
        const size = Number(row.size);
        if (!Number.isSafeInteger(size) || size <= 0) count.missingSize++;
        else {
          count.pdfBytes += size;
          requireArchive(
            Number.isSafeInteger(count.pdfBytes),
            "Drive total exceeds the supported range",
          );
          if (size > MAX_PDF_BYTES) count.oversizedPdfs++;
        }
        break;
      }
      case "application/vnd.google-apps.document":
        count.documents++;
        break;
      case "application/vnd.google-apps.folder":
        count.folders++;
        break;
      case "application/vnd.google-apps.shortcut":
        count.shortcuts++;
        break;
      case "application/vnd.google-apps.spreadsheet":
      case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      case "application/vnd.ms-excel":
        count.spreadsheets++;
        break;
      default:
        count.other++;
    }
  }
  return counts;
}

export async function collectDrive(reader: Reader, roots: Config["drive"], rows: InventoryRows) {
  for await (const { root, row } of listDrive(reader, roots, true)) {
    rows.count("drive_items");
    const source = pointer(row, root.parentId);
    if (source) {
      const candidate = blank(source, root.purpose);
      if (row.name && root.purpose === "invoices") {
        Object.assign(candidate, invoiceHints(row.name));
        if (row.name.toUpperCase().includes("CREDIT")) candidate.flags.push("credit_or_correction");
      }
      rows.candidates.push(candidate);
      continue;
    }
    const reason = excludedTypes.get(row.mimeType);
    if (reason) rows.gap({ system: "drive", root: root.parentId, id: row.id, reason });
    else rows.count("drive_other_files");
  }
}

export async function readDrive(reader: Reader, roots: Config["drive"], source: DrivePointer) {
  requireArchive(
    roots.some((r) => r.driveId === source.root && r.parentId === source.parent),
    "Drive folder outside the selection",
  );
  const check = async () => {
    const data = await reader.json(
      "drive",
      `files/${source.file}?supportsAllDrives=true&fields=${encodeURIComponent(fields)}`,
    );
    const actual = pointer(metadata.parse(data), source.parent);
    requireArchive(
      actual && digest(actual) === digest(source),
      "Drive revision, location or access changed",
    );
  };
  await check();
  const bytes = await reader.drivePdf(source.file);
  requireArchive(
    bytes.length === source.size && (!source.sha256 || sha256(bytes) === source.sha256),
    "Drive checksum or size changed",
  );
  await check();
  return bytes;
}
