import type { ObjectStorage } from "@dembrane/storage";
import { requireArchive, sha256 } from "./model";

export interface Original {
  objectId: string;
  byteCount: number;
  sha256: string;
}

// Opaque object IDs are independent of client-visible filing IDs and digests.
const key = (original: Original) => `private-archive/${original.objectId}.pdf`;

export function checkOriginal(bytes: Uint8Array, original: Pick<Original, "byteCount" | "sha256">) {
  requireArchive(
    bytes.byteLength === original.byteCount && sha256(bytes) === original.sha256,
    "Original byte count or SHA-256 mismatch",
  );
}

export async function readOriginal(files: ObjectStorage, original: Original) {
  const blob = await files.get(key(original));
  requireArchive(blob && blob.size === original.byteCount, "Original missing or incomplete");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  checkOriginal(bytes, original);
  return bytes;
}

export async function storeOriginal(files: ObjectStorage, original: Original, bytes: Uint8Array) {
  checkOriginal(bytes, original);
  if (!(await files.exists(key(original))))
    await files.put(key(original), bytes, "application/pdf");
  await readOriginal(files, original);
}
