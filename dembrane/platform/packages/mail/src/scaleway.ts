import {
  deliveryError,
  headerAddress,
  headerMailbox,
  headerName,
  headerText,
  MailDeliveryError,
  type Mailer,
  type MailMessage,
  type SendResult,
  sanitizeHeaders,
} from "./mailer";

export interface ScalewayMailOptions {
  /** Scaleway API secret key, sent as X-Auth-Token. */
  readonly secretKey: string;
  readonly projectId: string;
  readonly fromEmail: string;
  readonly fromName: string;
  /** Region of Transactional Email, such as fr-par. */
  readonly region: string;
  /** Injected so tests can assert the request without the network. */
  readonly fetch?: typeof fetch;
}

/**
 * Scaleway Transactional Email over plain fetch. Tags have no counterpart there and are
 * dropped; a reply-to address and any extra headers travel as additional headers. It is
 * transactional only: Scaleway's acceptable use policy forbids bulk and marketing mail, so
 * a broadcast is refused here before it can leave.
 */
export class ScalewayMailer implements Mailer {
  private readonly fetcher: typeof fetch;
  constructor(private readonly opts: ScalewayMailOptions) {
    this.fetcher = opts.fetch ?? fetch;
  }

  async send(msg: MailMessage): Promise<SendResult> {
    if (msg.stream === "broadcast")
      throw new MailDeliveryError("scaleway TEM does not permit broadcast stream", {
        provider: "scaleway",
        status: 400,
        retryable: false,
      });
    // Every value that becomes a header or the envelope is one line, whoever it came from:
    // a line break in a reply address or a subject would otherwise start a header of its own.
    const to = (typeof msg.to === "string" ? [msg.to] : msg.to).map((email) => ({
      email: headerAddress(email),
    }));
    const replyTo = msg.replyTo ? headerMailbox(msg.replyTo) : null;
    const extra = [
      ...(replyTo ? [{ key: "Reply-To", value: replyTo }] : []),
      ...Object.entries(sanitizeHeaders(msg.headers) ?? {})
        .filter(([key]) => key.toLowerCase() !== "reply-to")
        .map(([key, value]) => ({ key, value })),
    ];
    const res = await this.fetcher(
      `https://api.scaleway.com/transactional-email/v1alpha1/regions/${this.opts.region}/emails`,
      {
        method: "POST",
        headers: { "x-auth-token": this.opts.secretKey, "content-type": "application/json" },
        body: JSON.stringify({
          project_id: this.opts.projectId,
          from: {
            email: headerAddress(this.opts.fromEmail),
            name: headerName(this.opts.fromName),
          },
          to,
          subject: headerText(msg.subject),
          text: msg.text,
          html: msg.html,
          ...(extra.length && { additional_headers: extra }),
          ...(msg.attachments?.length && {
            attachments: msg.attachments.map((a) => ({
              name: a.filename,
              type: a.contentType,
              content: Buffer.from(a.content).toString("base64"),
            })),
          }),
        }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (res.status >= 400)
      throw deliveryError(
        "scaleway",
        `scaleway mail ${res.status}: ${(await res.text()).slice(0, 300)}`,
        res,
      );
    const json = (await res.json().catch(() => null)) as { emails?: { id?: string }[] } | null;
    return { provider: "scaleway", messageId: json?.emails?.[0]?.id ?? null };
  }
}
