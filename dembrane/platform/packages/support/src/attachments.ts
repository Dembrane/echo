import { BadRequestError, newId } from "@dembrane/core";
import type { Logger } from "@dembrane/observability";
import type { ObjectStorage } from "@dembrane/storage";
import { z } from "zod";

const EXTENSION_OF: ReadonlyMap<string, string> = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);
export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_MB = 10;
/** Four full images plus room for the text fields. */
export const MAX_MESSAGE_BYTES = (MAX_ATTACHMENTS * MAX_ATTACHMENT_MB + 1) * 1024 * 1024;
export const ATTACHMENT_URL_TTL_SECONDS = 300;
const MAX_FILENAME = 120;

/** One entry of support_ticket_message.attachments. */
export const StoredAttachment = z.object({
  key: z.string(),
  filename: z.string(),
  content_type: z.string(),
  size: z.number(),
});
export type StoredAttachment = z.infer<typeof StoredAttachment>;

export const storedAttachments = (raw: unknown): StoredAttachment[] =>
  z.array(StoredAttachment).catch([]).parse(raw);

/** An upload checkImages accepted, with the extension its type stores under. */
export type Image = { readonly file: File; readonly extension: string };

/** Images to store with a new message. */
export type Attach = {
  readonly storage: ObjectStorage;
  readonly images: readonly Image[];
  readonly logger?: Logger | undefined;
};

/** At most 120 allow-listed characters, extension kept, safe as one key segment. */
export function safeFilename(name: string | null | undefined): string {
  let safe = (name ?? "").trim().replace(/[^A-Za-z0-9._-]/g, "_");
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(safe)?.[0] ?? "";
  if (safe.length > MAX_FILENAME) safe = safe.slice(0, MAX_FILENAME - ext.length) + ext;
  safe = safe.replace(/\.{2,}/g, ".").replace(/^[. ]+/, "");
  return safe || "image";
}

export function checkImages(files: readonly File[]): Image[] {
  if (files.length > MAX_ATTACHMENTS)
    throw new BadRequestError("support.too_many_attachments", {
      params: { max: MAX_ATTACHMENTS },
    });
  return files.map((file) => {
    const extension = EXTENSION_OF.get(file.type);
    if (!extension)
      throw new BadRequestError("upload.unsupported_type", {
        message: "Only image attachments.",
        params: { accepted: "image", content_type: file.type },
      });
    if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024)
      throw new BadRequestError("upload.too_large", {
        message: `Images must be under ${MAX_ATTACHMENT_MB}MB.`,
        params: { max_mb: MAX_ATTACHMENT_MB },
      });
    return { file, extension };
  });
}

/** Stores the images under the message, then writes it; a failed write deletes them. */
export async function withImages<T>(
  attach: Attach | undefined,
  ticketId: string,
  messageId: string,
  write: (stored: StoredAttachment[]) => Promise<T>,
): Promise<T> {
  if (!attach?.images.length) return write([]);
  const stored: StoredAttachment[] = [];
  // Two sends under one client id each keep, and clean up, only their own keys.
  const attempt = newId();
  try {
    for (const [i, { file, extension }] of attach.images.entries()) {
      const filename = safeFilename(file.name);
      const stem = filename.replace(/\.[^.]*$/, "") || "image";
      const key = `support/${ticketId}/${messageId}/${attempt}/${i}-${stem}.${extension}`;
      await attach.storage.put(key, await file.arrayBuffer(), file.type);
      stored.push({ key, filename, content_type: file.type, size: file.size });
    }
    return await write(stored);
  } catch (err) {
    for (const { key } of stored)
      await attach.storage
        .delete(key)
        .catch((cause) =>
          attach.logger?.warn(
            { err: cause, key, signal: "support.attachment_orphaned" },
            "stored image not deleted after a failed write",
          ),
        );
    throw err;
  }
}
