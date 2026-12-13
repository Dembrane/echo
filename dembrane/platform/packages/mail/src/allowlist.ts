import type { Mailer, MailMessage, SendResult } from "./mailer";

/** The part of a logger the allowlist needs, so this package stays free of the logging one. */
export interface MailLog {
  info(obj: Record<string, unknown>, msg: string): void;
}

// Each recipient is a single mailbox. Never pass a list or display name to a provider here.
const singleAddress = /^[^@\s,;<>]+@[^@\s,;<>]+$/u;

/** "jo***@example.com" would leak two letters; one is enough to recognise your own address. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  if (at < 1 || !singleAddress.test(address)) return "***";
  return `${address[0]}***${address.slice(at)}`;
}

/**
 * Entries are full addresses or domains ("dembrane.com" or "@dembrane.com"), compared
 * case-insensitively. A domain matches that exact domain only, never its subdomains.
 */
export function recipientMatcher(entries: readonly string[]): (address: string) => boolean {
  const addresses = new Set<string>();
  const domains = new Set<string>();
  for (const raw of entries) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (e.startsWith("@")) domains.add(e.slice(1));
    else if (e.includes("@")) addresses.add(e);
    else domains.add(e);
  }
  return (address) => {
    const a = address.trim().toLowerCase();
    if (!singleAddress.test(a)) return false;
    return addresses.has(a) || domains.has(a.slice(a.indexOf("@") + 1));
  };
}

/**
 * Sends only to allowed recipients, for deployments that run on a copy of production data
 * (staging) and must never mail the outside people in it. The rest are dropped and logged
 * masked. A message left with nobody to send to is a successful no-op, so the job that
 * queued it is not retried. An empty list returns the mailer unchanged.
 */
export function withRecipientAllowlist(
  inner: Mailer,
  entries: readonly string[] | undefined,
  log?: MailLog,
): Mailer {
  if (!entries?.some((e) => e.trim())) return inner;
  const allowed = recipientMatcher(entries);
  return {
    async send(msg: MailMessage): Promise<SendResult> {
      const all = typeof msg.to === "string" ? [msg.to] : msg.to;
      const kept = all.filter(allowed);
      const dropped = all.filter((a) => !allowed(a));
      if (dropped.length) {
        log?.info(
          { tags: msg.tags, dropped: dropped.map(maskAddress) },
          `mail: dropped ${dropped.length} recipient(s) outside MAIL_ALLOWED_RECIPIENTS${kept.length ? "" : ", nothing sent"}`,
        );
      }
      if (!kept.length)
        return { provider: "allowlist", messageId: null, suppressed: "recipientNotAllowed" };
      return inner.send(dropped.length ? { ...msg, to: kept } : msg);
    },
  };
}
