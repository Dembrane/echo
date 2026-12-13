import { type MailLog, withRecipientAllowlist } from "./allowlist";
import type { Mailer } from "./mailer";
import { ScalewayMailer } from "./scaleway";
import { SendGridMailer } from "./sendgrid";

/** The `mail` section of the platform config, as far as the sender choice reads it. */
export interface MailSettings {
  readonly provider: "sendgrid" | "scaleway";
  readonly sendgridApiKey?: string | undefined;
  readonly sendgridRegion: "eu" | "global";
  readonly scalewaySecretKey?: string | undefined;
  readonly scalewayProjectId?: string | undefined;
  readonly scalewayRegion: string;
  readonly fromEmail: string;
  readonly fromName: string;
  /** Addresses or domains mail may go to; unset or empty sends to everyone. */
  readonly allowedRecipients?: readonly string[] | undefined;
  /** The broadcast stream's own sender; none unless set. */
  readonly broadcastProvider?: "none" | "sendgrid" | undefined;
  readonly broadcastFromEmail?: string | undefined;
  readonly broadcastSendgridApiKey?: string | undefined;
}

/** The configured sender, or null when its credentials are not set (local, preview). */
export function mailerFromSettings(
  s: MailSettings,
  fetcher?: typeof fetch,
  log?: MailLog,
): Mailer | null {
  const base = providerMailer(s, fetcher);
  return base && withRecipientAllowlist(base, s.allowedRecipients, log);
}

function providerMailer(s: MailSettings, fetcher?: typeof fetch): Mailer | null {
  if (s.provider === "scaleway") {
    if (!s.scalewaySecretKey || !s.scalewayProjectId) return null;
    return new ScalewayMailer({
      secretKey: s.scalewaySecretKey,
      projectId: s.scalewayProjectId,
      fromEmail: s.fromEmail,
      fromName: s.fromName,
      region: s.scalewayRegion,
      ...(fetcher && { fetch: fetcher }),
    });
  }
  if (!s.sendgridApiKey) return null;
  return new SendGridMailer({
    apiKey: s.sendgridApiKey,
    fromEmail: s.fromEmail,
    fromName: s.fromName,
    region: s.sendgridRegion,
    ...(fetcher && { fetch: fetcher }),
  });
}

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/**
 * The sender of the broadcast stream (announcement campaigns, automated flows), or null when
 * none is set up. It is always a sender of its own, with its own address: transactional email
 * never goes through it and it never sends from EMAIL_FROM. The transactional SendGrid key
 * is borrowed only for an address on another domain or subdomain than EMAIL_FROM, where the
 * two streams still keep apart what a mailbox provider scores.
 */
export function broadcastMailerFromSettings(
  s: MailSettings,
  fetcher?: typeof fetch,
  log?: MailLog,
): Mailer | null {
  if (s.broadcastProvider !== "sendgrid" || !s.broadcastFromEmail) return null;
  const ownDomain = domainOf(s.broadcastFromEmail) !== domainOf(s.fromEmail);
  const apiKey = s.broadcastSendgridApiKey ?? (ownDomain ? s.sendgridApiKey : undefined);
  if (!apiKey) return null;
  const sender = new SendGridMailer({
    apiKey,
    fromEmail: s.broadcastFromEmail,
    fromName: s.fromName,
    region: s.sendgridRegion,
    ...(fetcher && { fetch: fetcher }),
  });
  return withRecipientAllowlist(sender, s.allowedRecipients, log);
}

/** Names the setting a deployment is missing, for the log line that says mail is not sent. */
export const missingMailKey = (s: Pick<MailSettings, "provider">) =>
  s.provider === "scaleway"
    ? "SCALEWAY_MAIL_SECRET_KEY or SCALEWAY_MAIL_PROJECT_ID"
    : "SENDGRID_API_KEY";
