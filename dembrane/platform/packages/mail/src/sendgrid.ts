import {
  deliveryError,
  headerAddress,
  headerName,
  headerText,
  type Mailer,
  type MailMessage,
  type SendResult,
  sanitizeHeaders,
} from "./mailer";

export interface SendGridOptions {
  readonly apiKey: string;
  readonly fromEmail: string;
  readonly fromName: string;
  /** "eu" keeps recipient data and content in EU data centres; the key must belong to an EU subuser. */
  readonly region: "eu" | "global";
  /** Injected so tests can assert the request without the network. */
  readonly fetch?: typeof fetch;
}

/**
 * Sent with every message, and nothing can switch it on: no open pixel, no rewritten links
 * and no SendGrid unsubscribe footer. dembrane does not track readers (Tw Art. 11.7a), and
 * rewritten links trip the phishing filters of the public sector mail gateways.
 */
const TRACKING_OFF = {
  click_tracking: { enable: false, enable_text: false },
  open_tracking: { enable: false },
  subscription_tracking: { enable: false },
} as const;

/** SendGrid's v3 mail API over plain fetch: no SDK dependency. */
export class SendGridMailer implements Mailer {
  private readonly fetcher: typeof fetch;
  constructor(private readonly opts: SendGridOptions) {
    this.fetcher = opts.fetch ?? fetch;
  }

  async send(msg: MailMessage): Promise<SendResult> {
    const host = this.opts.region === "eu" ? "api.eu.sendgrid.com" : "api.sendgrid.com";
    // Every value that becomes a header or the envelope is one line, whoever it came from.
    const to = (typeof msg.to === "string" ? [msg.to] : msg.to).map((email) => ({
      email: headerAddress(email),
    }));
    const headers = sanitizeHeaders(msg.headers);
    const replyName = msg.replyTo?.name ? headerName(msg.replyTo.name) : "";
    const res = await this.fetcher(`https://${host}/v3/mail/send`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.opts.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to, ...(msg.metadata && { custom_args: msg.metadata }) }],
        from: { email: headerAddress(this.opts.fromEmail), name: headerName(this.opts.fromName) },
        ...(msg.replyTo && {
          reply_to: {
            email: headerAddress(msg.replyTo.email),
            ...(replyName && { name: replyName }),
          },
        }),
        subject: headerText(msg.subject),
        content: [
          ...(msg.text ? [{ type: "text/plain", value: msg.text }] : []),
          { type: "text/html", value: msg.html },
        ],
        ...(msg.attachments?.length && {
          attachments: msg.attachments.map((a) => ({
            content: Buffer.from(a.content).toString("base64"),
            filename: a.filename,
            type: a.contentType,
            disposition: "attachment",
          })),
        }),
        ...(msg.tags?.length && { categories: msg.tags.slice(0, 10) }),
        ...(headers && { headers }),
        tracking_settings: TRACKING_OFF,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status >= 400)
      throw deliveryError(
        "sendgrid",
        `sendgrid ${res.status}: ${(await res.text()).slice(0, 300)}`,
        res,
      );
    return { provider: "sendgrid", messageId: res.headers.get("x-message-id") };
  }
}
