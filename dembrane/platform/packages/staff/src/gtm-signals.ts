import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** dembrane's own domains: never an outside party. */
const INTERNAL_DOMAINS = new Set(["dembrane.com"]);
/** Public mailboxes name a person, not an organisation. */
const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "live.nl",
  "msn.com",
  "icloud.com",
  "me.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
  "ziggo.nl",
  "kpnmail.nl",
  "hetnet.nl",
  "planet.nl",
  "xs4all.nl",
  "gmx.de",
  "web.de",
  "t-online.de",
]);
/** More outside organisations than this on one message reads as a newsletter or a mass invite. */
export const MAX_TOUCH_DOMAINS = 8;
const DOMAIN_RE =
  /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The outside organisations' domains on a message, or null when it is not worth a touch. */
export function touchDomains(raw: readonly string[]): string[] | null {
  const out = new Set<string>();
  for (const r of raw) {
    const d = (r.trim().toLowerCase().split("@").at(-1) ?? "").replace(/^www\./, "");
    if (
      !DOMAIN_RE.test(d) ||
      d.split(".").some((part) => part.length > 63) ||
      /^\d+(?:\.\d+)+$/.test(d) ||
      [...INTERNAL_DOMAINS, ...PERSONAL_DOMAINS].some(
        (excluded) => d === excluded || d.endsWith(`.${excluded}`),
      )
    )
      continue;
    out.add(d);
  }
  return out.size === 0 || out.size > MAX_TOUCH_DOMAINS ? null : [...out].sort();
}

export const SIGNAL_KINDS = ["email_in", "email_out", "meeting_booked", "meeting_held"] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const REPLAY_DAYS = 14;
export const PERIOD_DAYS = 28;
export const CONTACT_DAYS = PERIOD_DAYS * 2;
export const REVIEW_DAYS = 30;
export const SIGNAL_DAYS = (260 + 16) * 7;

const token = z.string().regex(/^[0-9a-f]{64}$/);
export const IngestTouchesBody = z.strictObject({
  touches: z
    .array(
      z.strictObject({
        day: z.iso.date(),
        kind: z.enum(SIGNAL_KINDS),
        dedupe_key: token,
        parties: z
          .array(
            z.strictObject({
              domain: z.string().regex(DOMAIN_RE).max(253),
              contacts: z.array(token).max(24),
            }),
          )
          .min(1)
          .max(MAX_TOUCH_DOMAINS),
      }),
    )
    .min(1)
    .max(500),
});
export type TouchInput = z.infer<typeof IngestTouchesBody>["touches"][number];

export const utcDay = (d: Date) => d.toISOString().slice(0, 10);
export const signalDay = (now: Date, offset: number) =>
  utcDay(new Date(now.getTime() + offset * 86_400_000));
const digest = (secret: string, purpose: string, input: string) =>
  createHmac("sha256", secret).update(`gtm/v1/${purpose}\0`).update(input).digest("hex");
export const contactKey = (secret: string, email: string) =>
  digest(secret, "contact", email.trim().toLowerCase());
export const signGtmBatch = (secret: string, payload: string) => digest(secret, "batch", payload);
export function verifyGtmBatch(secret: string, payload: string, signature: string | undefined) {
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(
    Buffer.from(signature, "hex"),
    Buffer.from(signGtmBatch(secret, payload), "hex"),
  );
}

/** Source-side adapter. The caller runs this next to the provider. No mailbox,
 * subject, address, timestamp or provider ID is included in the returned payload.
 * Use the same canonical ID across mailboxes, and the original instance identifier
 * for each occurrence of a recurring meeting, including after a reschedule.
 */
export type ProviderMetadata = {
  stableId: string;
  externalAddresses: readonly string[];
} & (
  | { source: "email"; direction: "in" | "out"; sentAt: Date }
  | { source: "meeting"; bookedAt: Date; startsAt: Date; cancelled: boolean }
);

export function projectGtmSignals(
  secret: string,
  item: ProviderMetadata,
  after: Date,
  through: Date,
): TouchInput[] {
  if (secret.length < 32 || !item.stableId.trim())
    throw new Error("Missing GTM reader configuration or event identifier");
  const addresses = [...new Set(item.externalAddresses.map((s) => s.trim().toLowerCase()))];
  if (addresses.length > 24) return [];
  const byDomain = new Map<string, string[]>();
  for (const address of addresses) {
    if (!/^[^@\s]+@[^@\s]+$/.test(address)) continue;
    const domain = touchDomains([address])?.[0];
    if (!domain) continue;
    const contacts = byDomain.get(domain) ?? [];
    contacts.push(contactKey(secret, address));
    byDomain.set(domain, contacts);
  }
  if (!byDomain.size || byDomain.size > MAX_TOUCH_DOMAINS) return [];
  const parties = [...byDomain]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([domain, contacts]) => ({ domain, contacts: contacts.sort() }));
  const result: TouchInput[] = [];
  const emit = (kind: SignalKind, at: Date) => {
    if (!(at > after && at <= through)) return;
    const phase = kind.startsWith("email") ? "email" : kind;
    result.push({
      kind,
      day: utcDay(at),
      dedupe_key: digest(secret, phase, item.stableId.trim()),
      parties,
    });
  };
  if (item.source === "email")
    emit(item.direction === "in" ? "email_in" : "email_out", item.sentAt);
  else {
    emit("meeting_booked", item.bookedAt);
    if (!item.cancelled) emit("meeting_held", item.startsAt);
  }
  return result;
}
