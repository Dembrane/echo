/** One outgoing email, already rendered. Multipart: the text part goes first, then HTML. */
export interface MailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

export interface MailMessage {
  readonly to: string | readonly string[];
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  /** Free-form labels for delivery analytics (SendGrid categories). */
  readonly tags?: readonly string[];
  /** Where a reply goes, when not to the sender: the person at dembrane who owns the account. */
  readonly replyTo?: { readonly email: string; readonly name?: string | null };
  /** Files sent with the message (the signed copy of a document). */
  readonly attachments?: readonly MailAttachment[];
}

/** What a sender knows of one send. */
export interface MailReceipt {
  /** False when the message was dropped on purpose: nobody got it. */
  readonly sent: boolean;
  /** The provider's id of the email, to ask later what became of it. */
  readonly id?: string;
}

/**
 * The only way the platform sends email. Implementations throw on a failed send so the
 * job that called them is retried by the queue. A caller for whom "it went out" matters
 * reads the receipt.
 */
export interface Mailer {
  // biome-ignore lint/suspicious/noConfusingVoidType: a sender with nothing to report returns nothing
  send(msg: MailMessage): Promise<MailReceipt | undefined | void>;
  /** What became of a sent email, where the provider can tell. */
  delivery?(id: string): Promise<"delivered" | "bounced" | "pending">;
}

/** Records messages instead of sending them: tests, local development and parity runs. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(msg: MailMessage): Promise<void> {
    this.sent.push(msg);
  }
}

/** Escapes text for HTML bodies, the way the old Jinja templates autoescaped every value. */
export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&#34;")
    .replaceAll("'", "&#39;");
}
