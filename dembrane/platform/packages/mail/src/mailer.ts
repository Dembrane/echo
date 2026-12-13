import { createHmac, timingSafeEqual } from "node:crypto";
import { withoutTrailingSlashes } from "@dembrane/core";

/** One outgoing email, already rendered. Multipart: the text part goes first, then HTML. */
export interface MailAttachment {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * Which sending stream a message leaves on. Sign-in codes, invitations and legal notices are
 * transactional; product and marketing announcements are broadcast and never share a
 * sender or reputation with the first kind.
 */
export type MailStream = "transactional" | "broadcast";

export interface MailMessage {
  readonly to: string | readonly string[];
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  /** Defaults to "transactional". */
  readonly stream?: MailStream;
  /** Extra mail headers (List-Unsubscribe, List-Unsubscribe-Post, Precedence, Auto-Submitted). */
  readonly headers?: Readonly<Record<string, string>>;
  /** Ids a provider hands back in its delivery events (send_id, campaign_id). Never personal data. */
  readonly metadata?: Readonly<Record<string, string>>;
  /** Free-form labels for delivery analytics (SendGrid categories). */
  readonly tags?: readonly string[];
  /** Where a reply goes, when not to the sender: the person at dembrane who owns the account. */
  readonly replyTo?: { readonly email: string; readonly name?: string | null };
  /** Files sent with the message (the signed copy of a document). */
  readonly attachments?: readonly MailAttachment[];
}

/** What a provider said when it took the message. */
export interface SendResult {
  readonly provider: string;
  readonly messageId: string | null;
  /** A deployment policy stopped delivery. Retrying cannot change the outcome. */
  readonly suppressed?: "recipientNotAllowed";
}

/** A send a provider refused, with whether trying again can help. */
export class MailDeliveryError extends Error {
  constructor(
    message: string,
    readonly detail: {
      readonly provider: string;
      readonly status: number;
      /** True for 408, 429 and 5xx; false for 400, 401, 403 and 422. */
      readonly retryable: boolean;
      readonly retryAfterMs?: number;
    },
  ) {
    super(message);
    this.name = "MailDeliveryError";
  }
}

/** The error for a provider's refusal, read from its response status and Retry-After. */
export function deliveryError(provider: string, message: string, res: Response): MailDeliveryError {
  const after = res.headers.get("retry-after");
  const seconds = after === null ? Number.NaN : Number(after);
  const retryAfterMs = Number.isFinite(seconds)
    ? Math.max(0, seconds * 1000)
    : after
      ? Math.max(0, new Date(after).getTime() - Date.now())
      : Number.NaN;
  return new MailDeliveryError(message, {
    provider,
    status: res.status,
    retryable: res.status === 408 || res.status === 429 || res.status >= 500,
    ...(Number.isFinite(retryAfterMs) && { retryAfterMs }),
  });
}

/**
 * The only way the platform sends email. Implementations throw on a failed send so the
 * job that called them is retried by the queue.
 */
export interface Mailer {
  send(msg: MailMessage): Promise<SendResult>;
}

/** Records messages instead of sending them: tests, local development and parity runs. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  async send(msg: MailMessage): Promise<SendResult> {
    this.sent.push(msg);
    return { provider: "memory", messageId: `mem-${this.sent.length}` };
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

/** Text without line breaks or any other control character. */
const printable = (s: string) =>
  [...s].filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127).join("");

/**
 * One line of text for a header or the envelope (a subject, a sender's name): a line break
 * or a tab becomes a space and every other control character goes, so no value can start a
 * header of its own, whoever the caller got it from.
 */
export function headerText(value: string): string {
  return printable(value.replace(/[\r\n\t]+/g, " ")).trim();
}

/** An address as a header or the envelope carries it: one line, without the brackets that wrap one. */
export function headerAddress(value: string): string {
  return printable(value).replace(/[<>]/g, "").trim();
}

/** A name beside an address: one line, without what would end the name or open an address. */
export function headerName(value: string): string {
  return headerText(value).replace(/[<>"]/g, "").trim();
}

/** `Name <address>`, or the address alone: what Reply-To holds. */
export function headerMailbox(mailbox: {
  readonly email: string;
  readonly name?: string | null;
}): string {
  const name = mailbox.name ? headerName(mailbox.name) : "";
  const email = headerAddress(mailbox.email);
  return name ? `${name} <${email}>` : email;
}

/**
 * Header names and values without line breaks or other control characters, so a value can
 * never start a header of its own. Undefined when nothing is left.
 */
export function sanitizeHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  const out: Record<string, string> = Object.create(null);
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = printable(name).replace(/[\s:]/g, "");
    if (key) out[key] = printable(String(value));
  }
  return Object.keys(out).length ? out : undefined;
}

export interface StreamRouterOptions {
  readonly transactional: Mailer;
  /** The broadcast sender; without one a broadcast is refused unless allowDevFallback is set. */
  readonly broadcast?: Mailer | null;
  /** Local and test only: a broadcast without its own sender goes out on the transactional one. */
  readonly allowDevFallback?: boolean;
}

export const ONE_CLICK = "List-Unsubscribe=One-Click";

/**
 * Sends each message on its stream. A broadcast never leaves without the RFC 8058 one-click
 * unsubscribe headers, and never on the transactional sender outside local development.
 */
export class StreamRouterMailer implements Mailer {
  constructor(private readonly opts: StreamRouterOptions) {}

  async send(msg: MailMessage): Promise<SendResult> {
    if ((msg.stream ?? "transactional") !== "broadcast") return this.opts.transactional.send(msg);
    const h = msg.headers ?? {};
    if (!h["List-Unsubscribe"] || h["List-Unsubscribe-Post"] !== ONE_CLICK)
      throw new MailDeliveryError(
        "broadcast stream requires RFC 8058 List-Unsubscribe and List-Unsubscribe-Post headers",
        { provider: "stream-router", status: 400, retryable: false },
      );
    if (this.opts.broadcast) return this.opts.broadcast.send(msg);
    if (this.opts.allowDevFallback) return this.opts.transactional.send(msg);
    throw new MailDeliveryError("broadcast mail stream is not configured", {
      provider: "stream-router",
      status: 503,
      retryable: false,
    });
  }
}

/** The optional topics a person can switch on and off; "*" in a token means all of them. */
export const EMAIL_TOPICS = [
  "product_updates",
  "onboarding_tips",
  "usage_reviews",
  "events_and_community",
] as const;
export type EmailTopic = (typeof EMAIL_TOPICS)[number];

export interface UnsubscribeTokenPayload {
  readonly v: 1;
  /** The address, trimmed and lowercased. */
  readonly e: string;
  /** The topic to opt out of, or "*" for every optional email. */
  readonly t: EmailTopic | "*";
  /** The email_send row the link was in, for the audit trail. */
  readonly s?: string;
  /** Issued at and expiry, in Unix seconds. */
  readonly iat: number;
  readonly exp: number;
}

/** A year, so the link in an old email still works. */
export const UNSUBSCRIBE_TOKEN_SECONDS = 365 * 86_400;

const sign = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest();

/** A signed unsubscribe token: base64url JSON payload, a dot, base64url HMAC-SHA256 of it. */
export function createUnsubscribeToken(
  secret: string,
  input: {
    readonly email: string;
    readonly topic: EmailTopic | "*";
    readonly sendId?: string;
    readonly now?: Date;
  },
): string {
  const iat = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const payload: UnsubscribeTokenPayload = {
    v: 1,
    e: input.email.trim().toLowerCase(),
    t: input.topic,
    ...(input.sendId && { s: input.sendId }),
    iat,
    exp: iat + UNSUBSCRIBE_TOKEN_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(secret, body).toString("base64url")}`;
}

/** The payload of a token this secret signed and that has not expired; null for anything else. */
export function verifyUnsubscribeToken(
  secret: string,
  token: string,
  now: Date = new Date(),
): UnsubscribeTokenPayload | null {
  const [body, signature, ...rest] = token.split(".");
  if (!body || !signature || rest.length) return null;
  const given = Buffer.from(signature, "base64url");
  const expected = sign(secret, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as UnsubscribeTokenPayload;
    const topicOk = p.t === "*" || (EMAIL_TOPICS as readonly string[]).includes(p.t);
    if (p.v !== 1 || typeof p.e !== "string" || !p.e || !topicOk) return null;
    if (typeof p.iat !== "number" || typeof p.exp !== "number") return null;
    if (p.exp <= Math.floor(now.getTime() / 1000)) return null;
    return p;
  } catch {
    return null;
  }
}

/** The headers every broadcast carries, so a mail client can unsubscribe with one POST. */
export function buildBroadcastUnsubscribeHeaders(
  apiPublicUrl: string,
  token: string,
): Record<string, string> {
  return {
    "List-Unsubscribe": `<${withoutTrailingSlashes(apiPublicUrl)}/api/v2/public/email/unsubscribe/${encodeURIComponent(token)}>`,
    "List-Unsubscribe-Post": ONE_CLICK,
    Precedence: "bulk",
    "Auto-Submitted": "auto-generated",
  };
}

/**
 * The keyed hash an address is known by where the address itself must not be kept (the
 * suppression list, the send ledger after an erasure): HMAC-SHA256 of the trimmed,
 * lowercased address, 64 hex characters. The key never changes; a changed key matches nothing.
 */
export function hmacEmail(secret: string, email: string): string {
  return createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("hex");
}
