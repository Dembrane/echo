import type { Mailer, MailMessage } from "./mailer";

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
 * dropped; a reply-to address travels as a header.
 */
export class ScalewayMailer implements Mailer {
  private readonly fetcher: typeof fetch;
  constructor(private readonly opts: ScalewayMailOptions) {
    this.fetcher = opts.fetch ?? fetch;
  }

  /**
   * Reads the email back. Scaleway calls it failed or flags it when the recipient's server
   * refused it; the API key needs permission to read emails.
   */
  async delivery(id: string): Promise<"delivered" | "bounced" | "pending"> {
    const res = await this.fetcher(`${this.emails()}/${encodeURIComponent(id)}`, {
      headers: { "x-auth-token": this.opts.secretKey },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status >= 400) throw new Error(`scaleway mail ${res.status}`);
    const email = (await res.json()) as { status?: string; flags?: string[] };
    const refused = ["hard_bounce", "mailbox_not_found", "mailbox_full", "blocklisted", "spam"];
    if (
      email.status === "failed" ||
      email.status === "canceled" ||
      email.flags?.some((f) => refused.includes(f))
    )
      return "bounced";
    return email.status === "sent" && !email.flags?.includes("soft_bounce")
      ? "delivered"
      : "pending";
  }

  private emails() {
    return `https://api.scaleway.com/transactional-email/v1alpha1/regions/${this.opts.region}/emails`;
  }

  async send(msg: MailMessage) {
    const to = (typeof msg.to === "string" ? [msg.to] : msg.to).map((email) => ({ email }));
    const replyTo = msg.replyTo
      ? msg.replyTo.name
        ? `${msg.replyTo.name.replace(/[<>"\r\n]/g, "")} <${msg.replyTo.email}>`
        : msg.replyTo.email
      : null;
    const res = await this.fetcher(this.emails(), {
      method: "POST",
      headers: { "x-auth-token": this.opts.secretKey, "content-type": "application/json" },
      body: JSON.stringify({
        project_id: this.opts.projectId,
        from: { email: this.opts.fromEmail, name: this.opts.fromName },
        to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(replyTo && { additional_headers: [{ key: "Reply-To", value: replyTo }] }),
        ...(msg.attachments?.length && {
          attachments: msg.attachments.map((a) => ({
            name: a.filename,
            type: a.contentType,
            content: Buffer.from(a.content).toString("base64"),
          })),
        }),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status >= 400) {
      throw new Error(`scaleway mail ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    // One email per recipient comes back; a caller that follows one up sends to one.
    const body = (await res.json().catch(() => null)) as { emails?: { id?: string }[] } | null;
    const id = body?.emails?.[0]?.id;
    return { sent: true, ...(id && { id }) };
  }
}
