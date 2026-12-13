import { createHash } from "node:crypto";
import { ConflictError, newId } from "@dembrane/core";
import type { AccountsDeps, Conn, Tx } from "./deps";
import type { PlacedField, RenderedPdf } from "./pdf";
import { type DocumentRow, type FieldRow, store } from "./storage";

export const sha256Hex = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

/** Never present a different file or stamp a signature on an unverified earlier copy. */
export async function verifiedDocumentBytes(
  d: AccountsDeps,
  documentId: string,
  kind: "original" | "signed" | "evidence",
  blob: Blob | null,
  expected: string | null,
): Promise<Uint8Array> {
  const bytes = blob && new Uint8Array(await blob.arrayBuffer());
  if (!bytes || !expected || sha256Hex(bytes) !== expected) {
    d.logger.error(
      { document_id: documentId, kind, signal: "accounts.document_hash_mismatch" },
      "stored document file failed verification",
    );
    throw new ConflictError("document.file_integrity");
  }
  return bytes;
}

/** The initial PDF. Each draft edit writes to a new key so rollback keeps the old bytes. */
export const fileKeyOf = (orgId: string, docId: string) =>
  `accounts/${orgId}/documents/${docId}/document.pdf`;

/** Stores a document's PDF and returns what the row records about it. */
export async function storePdf(
  d: AccountsDeps,
  orgId: string,
  docId: string,
  bytes: Uint8Array,
  pageCount: number,
  fileKey = fileKeyOf(orgId, docId),
): Promise<{ fileKey: string; sha256: string; pageCount: number }> {
  await d.files.put(fileKey, bytes, "application/pdf");
  return { fileKey, sha256: sha256Hex(bytes), pageCount };
}

export async function storeRendered(d: AccountsDeps, orgId: string, docId: string, r: RenderedPdf) {
  return storePdf(d, orgId, docId, r.bytes, r.pageCount);
}

/** A change of recipient matters even if it leaves the PDF and timestamp identical. */
export function draftReviewId(doc: DocumentRow) {
  return sha256Hex(
    JSON.stringify([
      doc.orgId,
      doc.id,
      doc.updatedAt,
      doc.fileKey,
      doc.sha256,
      doc.title,
      doc.content,
      doc.externalRef,
      doc.signerEmail,
      doc.signerName,
      doc.signerRole,
    ]),
  );
}

/** Render outside the locks. Publish the exact revision, its fields and any invitations
 * in one transaction. Neither a losing race nor a failed send can overwrite a live PDF. */
export async function changeDraft(
  d: AccountsDeps,
  before: DocumentRow,
  rendered: RenderedPdf | undefined,
  apply: (tx: Tx) => Promise<void>,
) {
  const { orgId, id } = before;
  const key = rendered ? `accounts/${orgId}/documents/${id}/revision-${newId()}.pdf` : null;
  const discard = async (unused: string | null) => {
    if (!unused) return;
    try {
      await d.files.delete(unused);
    } catch {
      d.logger.warn({ document_id: id }, "unreferenced draft PDF cleanup failed");
    }
  };
  let committing = false;
  try {
    const file =
      rendered && key
        ? await storePdf(d, orgId, id, rendered.bytes, rendered.pageCount, key)
        : null;
    await d.db.transaction(async (tx) => {
      await store.lockOrg(tx, orgId);
      const current = await store.documentForUpdate(tx, orgId, id);
      if (current?.status !== "draft") throw new ConflictError("document.already_sent");
      if (draftReviewId(current) !== draftReviewId(before))
        throw new ConflictError("document.changed");
      if (file && rendered) {
        await store.updateDocument(tx, id, file);
        await writeFields(tx, id, rendered.fields);
      }
      await apply(tx);
      committing = true;
    });
  } catch (error) {
    // A lost COMMIT acknowledgement does not tell us which copy is live.
    if (!committing) await discard(key);
    throw error;
  }
  if (key) await discard(before.fileKey);
}

/**
 * The "Next" walk: page by page, top to bottom, then left to right. A field's place is the
 * line it sits on (the bottom of its box), so a date and a taller signature on one line
 * are walked left to right.
 */
export function walkOrder<T extends Pick<PlacedField, "page" | "x" | "y" | "height">>(
  fields: readonly T[],
): T[] {
  const line = (f: T) => Math.round((f.y + f.height) * 10_000);
  return [...fields].sort((a, b) => a.page - b.page || line(a) - line(b) || a.x - b.x);
}

export async function writeFields(
  tx: Conn,
  documentId: string,
  fields: readonly PlacedField[],
): Promise<void> {
  await store.setFields(
    tx,
    documentId,
    walkOrder(fields).map((f, sort) => ({
      id: newId(),
      documentId,
      page: f.page,
      x: f.x,
      y: f.y,
      width: f.width,
      height: f.height,
      kind: f.kind,
      label: f.label,
      required: f.required,
      signerRole: f.role ?? "signer",
      key: f.key,
      sort,
    })),
  );
}

/** Fields must sit on a page of the document and a signable document needs a signature field. */
export function fieldProblems(
  fields: readonly Pick<FieldRow | PlacedField, "page" | "x" | "y" | "width" | "height" | "kind">[],
  pageCount: number | null,
  requiresSignature: boolean,
): string | null {
  for (const [i, f] of fields.entries()) {
    if (pageCount !== null && f.page > pageCount)
      return `Field ${i + 1} is on page ${f.page}; the document has ${pageCount}`;
    if (f.x + f.width > 1.0001 || f.y + f.height > 1.0001)
      return `Field ${i + 1} runs off the page`;
  }
  if (requiresSignature && !fields.some((f) => f.kind === "signature"))
    return "A document to sign needs a signature field";
  // The signature record names the signer from this field.
  if (requiresSignature && !fields.some((f) => f.kind === "name"))
    return "A document to sign needs a name field";
  return null;
}
