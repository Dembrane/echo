import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  ConflictError,
  isEmailShape,
  NotFoundError,
  newId,
  UnavailableError,
  ValidationError,
  withoutTrailingSlashes,
} from "@dembrane/core";
import { markdownWithoutHtml } from "@dembrane/html";
import { resolveLocale, translator } from "@dembrane/i18n";
import {
  buildBroadcastUnsubscribeHeaders,
  createUnsubscribeToken,
  email as e,
  emailFrame,
  emailText,
  escapeHtml,
  hmacEmail,
  MailDeliveryError,
  type Mailer,
  type UnsubscribeTokenPayload,
} from "@dembrane/mail";
import * as store from "./communications-storage";
import {
  type AudienceCandidate,
  AudienceFilterSchema,
  type AudienceFilterSpec,
  type AudiencePreviewResponse,
  type CampaignRow,
  type Conn,
  EMAIL_TOPICS,
  type EmailFlowStepSpec,
  type EmailLegalBasis,
  type EmailMessageClass,
  type EmailSuppressionReason,
  type EmailTopic,
  type EnrollmentRow,
  type FlowRow,
  type LocalizedCta,
  type RecipientSource,
  type RenderedEmailPreviewResponse,
  type SubscriptionState,
} from "./communications-storage";

/**
 * The rules and the moving parts of email communications: who may be written to (the
 * policy), what an email looks like (the renderer), and what happens when a campaign is
 * sent, a flow ticks, someone unsubscribes or a provider reports a bounce. Everything takes
 * its clock, its mailer and its secrets from the context, so a test decides all three.
 */

export interface CommunicationsSecrets {
  /** Key of the hash an address is stored under. Never changes. */
  readonly suppressionHmacKey: string;
  /** Signs unsubscribe links. */
  readonly unsubscribeSecret: string;
  /** Verifies provider delivery events; null closes the webhook. */
  readonly webhookSecret: string | null;
}

/**
 * The key an address is hashed with (EMAIL_SUPPRESSION_HMAC_KEY), on its own. An erasure
 * leaves the hash of the address on the suppression list, and that must not wait for the
 * unsubscribe links to be set up: with this key configured the hash is written, whatever
 * else is missing. Local and test fall back to a fixed value; anywhere else unset is null.
 */
export function suppressionHmacKey(env: string, configured: string | undefined): string | null {
  const local = env === "local" || env === "test";
  return configured ?? (local ? "dembrane-local-dev-suppression-key" : null);
}

/**
 * The secrets from configuration. Local and test fall back to fixed values so the feature
 * runs without setup; anywhere else a missing hash key or link secret means null, and
 * every communications route answers 503 instead of working with a key that could change.
 */
export function communicationsSecrets(
  env: string,
  s: {
    readonly suppressionHmacKey?: string | undefined;
    readonly unsubscribeSecret?: string | undefined;
    readonly webhookSecret?: string | undefined;
  },
): CommunicationsSecrets | null {
  const local = env === "local" || env === "test";
  const hmac = suppressionHmacKey(env, s.suppressionHmacKey);
  const unsub = s.unsubscribeSecret ?? (local ? "dembrane-local-dev-unsubscribe-secret" : null);
  if (!hmac || !unsub) return null;
  return {
    suppressionHmacKey: hmac,
    unsubscribeSecret: unsub,
    webhookSecret: s.webhookSecret ?? (local ? "dembrane-local-dev-webhook-secret" : null),
  };
}

export interface CommunicationsContext {
  /** The database, or the transaction a caller runs in: a dry run hands over its read-only one. */
  readonly db: Conn;
  readonly mailer: Mailer;
  readonly secrets: CommunicationsSecrets;
  /** Where mail clients post a one-click unsubscribe. */
  readonly apiPublicUrl: string;
  /** Where the unsubscribe page lives. */
  readonly dashboardUrl: string;
  readonly now: () => Date;
  /** The kill switch: off, nothing is sent and queued emails wait. */
  readonly sendingEnabled: boolean;
  readonly logger?: { warn(o: object, m: string): void };
}

/** A 422 that names the field and says what is wrong in words staff can act on. */
export const invalid = (field: string, message: string) =>
  new ValidationError("validation.invalid_input", {
    message,
    params: { fields: [{ field, loc: ["body", field], code: "field.invalid", params: {} }] },
  });

/** The keyed hash an address is stored under in the ledgers and on the suppression list. */
export const hashEmail = (ctx: Pick<CommunicationsContext, "secrets">, email: string) =>
  hmacEmail(ctx.secrets.suppressionHmacKey, email);
const hashOf = hashEmail;

// ── the policy: who may be written to ─────────────────────────────────────────

export type Exclusion = keyof AudiencePreviewResponse["excludedCounts"];

/** Everything the decision about one person and one email rests on. */
export interface RecipientFacts {
  readonly messageClass: EmailMessageClass;
  readonly topic: EmailTopic | null;
  readonly source: RecipientSource;
  readonly suppressionReason: EmailSuppressionReason | null;
  /** Where the person stands on the topic; null when they never chose. */
  readonly subscription: Pick<SubscriptionState, "status" | "legalBasis"> | null;
  readonly orgTier: string | null;
  readonly orgBillingStatus: string | null;
  readonly accountState: "active" | "inactive" | "none";
  readonly isStaff: boolean;
  readonly isDemoOrg: boolean;
  /** Marketing emails this address was sent in the last seven days. */
  readonly marketingSentLast7d: number;
  readonly maxMarketingPer7d: number;
  readonly ignoreFrequencyCap: boolean;
}

export type Eligibility =
  | { readonly eligible: true; readonly legalBasis: EmailLegalBasis }
  | { readonly eligible: false; readonly reason: Exclusion };

/**
 * The topics a paying organisation's members get without asking, until they say no: the
 * ones the soft opt-in wording (soft_opt_in_paid_org_v1) tells them about.
 */
export const SOFT_OPT_IN_TOPICS: readonly EmailTopic[] = [
  "product_updates",
  "onboarding_tips",
  "usage_reviews",
];

/** An organisation that pays: a plan above free that is active or only behind on a payment. */
export const isPayingOrg = (tier: string | null, status: string | null) =>
  Boolean(tier) && tier !== "free" && (status === "active" || status === "past_due");

/**
 * The one place that decides whether a person may get an email (Dutch Tw Art. 11.7, GDPR
 * Art. 6), used for the preview, at fan-out and again just before the email leaves.
 *
 * Service: needed for the contract or the law, so no consent and no opt-out. It skips an
 * unsubscribe and a complaint, and stops for an address that bounced, was erased or that
 * staff blocked.
 *
 * Product: two lawful ways in. Soft opt-in (Art. 11.7(3)): a member of an organisation
 * that pays, who has not unsubscribed from the topic, for the topics the soft opt-in
 * wording names. Or their own explicit consent. People on a free plan, data room contacts
 * and training attendees are no customers in that sense, so they need consent.
 *
 * Marketing: explicit consent only, and at most `maxMarketingPer7d` a week. The one
 * exception is onboarding tips for a paying organisation's member who was enrolled under
 * the soft opt-in wording.
 */
export function evaluateRecipientEligibility(f: RecipientFacts): Eligibility {
  const no = (reason: Exclusion): Eligibility => ({ eligible: false, reason });
  if (f.isStaff) return no("staff");
  if (f.isDemoOrg) return no("demoOrg");
  if (f.accountState === "inactive") return no("unverifiedOrSuspended");

  if (f.messageClass === "service") {
    const blocks: readonly EmailSuppressionReason[] = ["hard_bounce", "erasure", "admin"];
    if (f.suppressionReason && blocks.includes(f.suppressionReason)) return no("suppressed");
    return { eligible: true, legalBasis: "contract" };
  }

  if (f.suppressionReason) return no("suppressed");
  if (f.subscription?.status === "unsubscribed") return no("unsubscribedTopic");
  const paying = f.source === "org_membership" && isPayingOrg(f.orgTier, f.orgBillingStatus);
  const softTopic = f.topic !== null && SOFT_OPT_IN_TOPICS.includes(f.topic);
  const explicit =
    f.subscription?.status === "subscribed" && f.subscription.legalBasis === "explicit_consent";
  const capped = f.marketingSentLast7d >= f.maxMarketingPer7d;

  if (f.messageClass === "product") {
    if (!explicit && !(paying && softTopic))
      return no(
        f.source === "org_membership" && softTopic
          ? "freeTierNotEligibleForSoftOptIn"
          : "missingExplicitConsent",
      );
    if (capped && !f.ignoreFrequencyCap) return no("frequencyCapped");
    return { eligible: true, legalBasis: explicit ? "explicit_consent" : "soft_opt_in" };
  }

  const enrolledSoft =
    f.topic === "onboarding_tips" &&
    paying &&
    f.subscription?.status === "subscribed" &&
    f.subscription.legalBasis === "soft_opt_in";
  if (!explicit && !enrolledSoft) return no("missingExplicitConsent");
  if (capped) return no("frequencyCapped");
  return { eligible: true, legalBasis: explicit ? "explicit_consent" : "soft_opt_in" };
}

// ── when an email may leave ───────────────────────────────────────────────────

export interface SendingWindow {
  readonly tz: string;
  readonly startHour: number;
  readonly endHour: number;
}

/** Monday to Friday, 08:00 to 18:00 in Amsterdam: when product and marketing email may leave. */
export const DEFAULT_WINDOW: SendingWindow = {
  tz: "Europe/Amsterdam",
  startHour: 8,
  endHour: 18,
};

/** True for a timezone name this runtime knows. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function inSendingWindow(at: Date, w: SendingWindow): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: w.tz,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(part("hour"));
  return !["Sat", "Sun"].includes(part("weekday")) && hour >= w.startHour && hour < w.endHour;
}

/** The first moment at or after `at` inside the window, to the quarter hour. */
export function nextSendingWindow(at: Date, w: SendingWindow): Date {
  let t = at;
  // Eight days of quarter hours always reaches a weekday morning, daylight saving included.
  for (let i = 0; i < 8 * 96 && !inSendingWindow(t, w); i++)
    t = new Date(Math.floor(t.getTime() / 900_000) * 900_000 + 900_000);
  return t;
}

// ── rendering ─────────────────────────────────────────────────────────────────

export const TEMPLATE_VARIABLES = [
  "first_name",
  "name",
  "org_name",
  "account_owner_name",
  "recipient_email",
] as const;
const VARIABLE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/** The {{variables}} in the texts that the renderer does not know. */
export function unknownVariables(texts: readonly (string | undefined)[]): string[] {
  const known = new Set<string>(TEMPLATE_VARIABLES);
  const out = new Set<string>();
  for (const text of texts)
    for (const m of (text ?? "").matchAll(VARIABLE)) if (m[1] && !known.has(m[1])) out.add(m[1]);
  return [...out].sort();
}

/** Fills the variables. A value never brings markup of its own; an empty one leaves no stray comma. */
function fill(text: string, vars: Readonly<Record<string, string>>): string {
  return text
    .replace(VARIABLE, (_, name: string) =>
      (Object.hasOwn(vars, name) ? (vars[name] ?? "") : "").replace(/[[\]<>*]/g, ""),
    )
    .replace(/[ \t]+/g, (spaces, at: number, full: string) =>
      /[,.!?]/.test(full[at + spaces.length] ?? "") ? "" : spaces,
    )
    .replace(/,([.!?])/g, "$1");
}

const LINK = /\[([^[\]]+)\]\(([^)\s]+)\)/g;
const bold = (html: string) =>
  html.replace(/\*\*([^*]+)\*\*/g, '<strong style="font-weight:600;">$1</strong>');
const plain = (s: string) => s.replace(LINK, "$1 ($2)").replace(/\*\*([^*]+)\*\*/g, "$1");

function inline(s: string): string {
  let out = "";
  let last = 0;
  for (const m of s.matchAll(LINK)) {
    const [whole, label = "", url = ""] = m;
    out += bold(escapeHtml(s.slice(last, m.index)));
    out += /^(https:\/\/|mailto:)/i.test(url) ? e.link(url, label) : escapeHtml(label);
    last = (m.index ?? 0) + whole.length;
  }
  return out + bold(escapeHtml(s.slice(last)));
}

/**
 * The small Markdown an announcement is written in, as blocks of the email frame:
 * paragraphs, "# " headings, "- " lists, **bold** and [links](https://...). Raw HTML is
 * removed and everything else escaped, so the words staff type are all that reach the email.
 */
export function markdownToEmail(markdown: string): { html: string; text: string } {
  const html: string[] = [];
  const text: string[] = [];
  const clean = markdownWithoutHtml(markdown.replace(/\r\n?/g, "\n"));
  for (const block of clean.split(/\n{2,}/)) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    if (lines.every((l) => /^[-*]\s+/.test(l))) {
      const items = lines.map((l) => plain(l.replace(/^[-*]\s+/, "")));
      html.push(e.list(items));
      text.push(items.map((i) => `- ${i}`).join("\n"));
      continue;
    }
    const [first = "", ...rest] = lines;
    const heading = /^#{1,6}\s+/.test(first) ? first.replace(/^#{1,6}\s+/, "") : null;
    if (heading !== null) {
      html.push(e.lead(inline(heading)));
      text.push(plain(heading));
    }
    const body = heading === null ? lines : rest;
    if (body.length) {
      html.push(e.p(body.map(inline).join("<br>")));
      text.push(body.map(plain).join("\n"));
    }
  }
  return { html: html.join("\n"), text: text.join("\n\n") };
}

// ponytail: the two languages an announcement is written in; move to the i18n catalog when a third ships.
const FOOTER: Record<"en" | "nl", { service: string; optional: string; change: string }> = {
  en: {
    service:
      "You receive this notice because your organisation works with dembrane. Notices like this one are part of the agreement and cannot be switched off.",
    optional: "You receive this email because of your dembrane account or your subscription.",
    change: "Unsubscribe or choose which emails you get",
  },
  nl: {
    service:
      "Je ontvangt deze melding omdat je organisatie met dembrane werkt. Meldingen als deze horen bij de overeenkomst en kun je niet uitzetten.",
    optional: "Je ontvangt deze e-mail vanwege je dembrane-account of je inschrijving.",
    change: "Uitschrijven of kiezen welke e-mails je krijgt",
  },
};

/**
 * A button that can go in an email: it has words, and its link is an https address. A plain
 * http link is refused: it can be read and rewritten on its way to the reader.
 */
export const usableCta = (cta: LocalizedCta | undefined): cta is LocalizedCta =>
  Boolean(cta?.label.trim()) && /^https:\/\/\S+$/i.test(cta?.url.trim() ?? "");

/** True when a text holds a [link](http://...): written as plain http, it would not be a link. */
export const hasPlainHttpLink = (texts: readonly (string | undefined)[]): boolean =>
  texts.some((text) => /\]\(\s*http:\/\//i.test(text ?? ""));

/** The text for a locale, or the English one when that locale has none. */
function localized<T>(by: Readonly<Record<string, T>> | undefined, locale: string): T | undefined {
  const blank = (v: unknown) => v === undefined || v === null || v === "";
  const value = (key: string) => (by && Object.hasOwn(by, key) ? by[key] : undefined);
  const own = value(locale);
  return blank(own) ? value("en-US") : own;
}

export interface EmailContent {
  readonly subjectByLocale: Readonly<Record<string, string>>;
  readonly previewByLocale?: Readonly<Record<string, string>> | undefined;
  readonly bodyMarkdownByLocale: Readonly<Record<string, string>>;
  readonly ctaByLocale?: Readonly<Record<string, LocalizedCta>> | undefined;
}

export interface RenderRecipient {
  readonly email: string;
  readonly name: string | null;
  readonly firstName: string | null;
  readonly orgName: string | null;
  readonly accountOwnerName: string | null;
  readonly locale: string;
}

/**
 * One email for one person: subject, branded HTML, the matching text part and the headers
 * it leaves with. Product and marketing email carry the RFC 8058 one-click unsubscribe
 * headers and a link to the preferences page; a service notice carries neither, so nobody
 * unsubscribes from a legal notice by accident. No tracking pixel, no rewritten links.
 */
export function renderEmail(
  ctx: Pick<CommunicationsContext, "secrets" | "apiPublicUrl" | "dashboardUrl" | "now">,
  input: {
    readonly content: EmailContent;
    readonly messageClass: EmailMessageClass;
    readonly topic: EmailTopic | null;
    readonly recipient: RenderRecipient;
    readonly sendId?: string;
    /** Values that replace the recipient's own (an internal alert names the customer). */
    readonly variables?: Readonly<Record<string, string>>;
    /**
     * A preview "as" someone else: the unsubscribe links are shown but do not work, so
     * looking at an email can never be used to unsubscribe the person it is rendered for.
     */
    readonly inertLinks?: boolean;
  },
): RenderedEmailPreviewResponse {
  const { content, recipient } = input;
  const locale =
    Object.hasOwn(content.bodyMarkdownByLocale, recipient.locale) &&
    content.bodyMarkdownByLocale[recipient.locale]?.trim()
      ? recipient.locale
      : "en-US";
  const vars = {
    first_name: recipient.firstName ?? recipient.name?.split(/\s+/)[0] ?? "",
    name: recipient.name ?? "",
    org_name: recipient.orgName ?? "",
    account_owner_name: recipient.accountOwnerName ?? "",
    recipient_email: recipient.email,
    ...input.variables,
  };
  const subject = fill(localized(content.subjectByLocale, locale) ?? "", vars)
    .replace(/\s+/g, " ")
    .trim();
  const preview = fill(localized(content.previewByLocale, locale) ?? "", vars).trim();
  const body = markdownToEmail(fill(localized(content.bodyMarkdownByLocale, locale) ?? "", vars));
  const button = localized(content.ctaByLocale, locale);
  const cta = usableCta(button) ? { label: button.label.trim(), url: button.url.trim() } : null;
  const tr = translator(locale);
  const words = FOOTER[locale.startsWith("nl") ? "nl" : "en"];

  const optional = input.messageClass !== "service";
  const token = !optional
    ? null
    : input.inertLinks
      ? "preview"
      : createUnsubscribeToken(ctx.secrets.unsubscribeSecret, {
          email: recipient.email,
          topic: input.topic ?? "*",
          ...(input.sendId && { sendId: input.sendId }),
          now: ctx.now(),
        });
  const page = token
    ? `${withoutTrailingSlashes(ctx.dashboardUrl)}/unsubscribe/${encodeURIComponent(token)}`
    : null;
  const signoff = tr("email.common.signoff");
  const html = emailFrame({
    lang: locale,
    title: subject,
    preview: preview || subject,
    heading: subject,
    body: body.html,
    ...(cta && { action: { ...cta, fallback: tr("email.common.fallback") } }),
    signoff: { name: signoff },
    footer: page
      ? `${escapeHtml(words.optional)} ${e.link(page, words.change)}`
      : escapeHtml(words.service),
  });
  const text = emailText([
    subject,
    body.text,
    cta && `${cta.label}: ${cta.url}`,
    signoff,
    page ? `${words.optional}\n${words.change}: ${page}` : words.service,
  ]);
  return {
    recipientEmail: recipient.email,
    locale,
    subject,
    html,
    text,
    headers: token ? buildBroadcastUnsubscribeHeaders(ctx.apiPublicUrl, token) : {},
    unknownVariables: unknownVariables([
      ...Object.values(content.subjectByLocale),
      ...Object.values(content.previewByLocale ?? {}),
      ...Object.values(content.bodyMarkdownByLocale),
    ]),
  };
}

// ── audiences ─────────────────────────────────────────────────────────────────

export interface ResolvedRecipient extends AudienceCandidate {
  readonly emailHash: string;
  readonly legalBasis: EmailLegalBasis;
}

export interface AudienceSpec {
  readonly messageClass: EmailMessageClass;
  readonly topic: EmailTopic | null;
  readonly audienceFilter: unknown;
  readonly savedViewId?: string | null | undefined;
  /** Who asks, as saved views know their owner; a view is only read for someone who may see it. */
  readonly viewerStaffUserId?: string | null | undefined;
  readonly ignoreFrequencyCap?: boolean | undefined;
  readonly maxMarketingPer7d?: number;
}

const SOURCE_ORDER: readonly RecipientSource[] = [
  "org_membership",
  "account_room_person",
  "training_attendance",
  "billing_contact",
  "data_owner",
];

/** One row per address: the membership of a paying organisation first, then by how the person is known. */
function onePerAddress<T extends AudienceCandidate>(candidates: readonly T[]): T[] {
  const rank = (c: AudienceCandidate) =>
    SOURCE_ORDER.indexOf(c.source) * 2 + (isPayingOrg(c.orgTier, c.orgBillingStatus) ? 0 : 1);
  const best = new Map<string, T>();
  for (const c of candidates) {
    const held = best.get(c.email);
    if (!held || rank(c) < rank(held)) best.set(c.email, c);
  }
  return [...best.values()];
}

/** The policy's verdict on each candidate, with the facts read for all of them at once. */
export async function judge<T extends AudienceCandidate>(
  ctx: CommunicationsContext,
  conn: Conn,
  candidates: readonly T[],
  spec: Omit<AudienceSpec, "audienceFilter" | "savedViewId">,
): Promise<{ candidate: T; emailHash: string; verdict: Eligibility }[]> {
  const hashes = candidates.map((c) => hashOf(ctx, c.email));
  const weekAgo = new Date(ctx.now().getTime() - 7 * 86_400_000).toISOString();
  const [suppressed, subscribed, sent] = await Promise.all([
    store.suppressionsByHash(conn, hashes),
    store.subscriptionsByEmail(
      conn,
      candidates.map((c) => c.email),
    ),
    store.marketingSentSince(conn, hashes, weekAgo),
  ]);
  return candidates.map((candidate, i) => {
    const emailHash = hashes[i] as string;
    const sub = spec.topic ? subscribed.get(candidate.email)?.get(spec.topic) : undefined;
    return {
      candidate,
      emailHash,
      verdict: evaluateRecipientEligibility({
        messageClass: spec.messageClass,
        topic: spec.topic,
        source: candidate.source,
        suppressionReason: suppressed.get(emailHash) ?? null,
        subscription: sub ?? null,
        orgTier: candidate.orgTier,
        orgBillingStatus: candidate.orgBillingStatus,
        accountState: candidate.accountState,
        isStaff: candidate.isStaff,
        isDemoOrg: candidate.isDemoOrg,
        marketingSentLast7d: sent.get(emailHash) ?? 0,
        maxMarketingPer7d: spec.maxMarketingPer7d ?? 2,
        ignoreFrequencyCap: spec.ignoreFrequencyCap === true,
      }),
    };
  });
}

/** Parses a stored or submitted audience filter; anything this resolver does not know is refused. */
export function audienceFilterOf(
  raw: unknown,
  messageClass: EmailMessageClass,
): AudienceFilterSpec {
  const parsed = AudienceFilterSchema.safeParse(raw);
  if (!parsed.success)
    throw invalid(
      "audienceFilter",
      `Audience filter is not valid: ${parsed.error.issues[0]?.message ?? "unknown"}`,
    );
  if (parsed.data.includeGovernanceContacts && messageClass !== "service")
    throw invalid(
      "audienceFilter",
      "Billing and data owner contacts can only be added to a service notice.",
    );
  return parsed.data;
}

/**
 * The audience filter with a saved view in charge of what a view can say: stage, tier,
 * language, role and search come from the view alone, also when it has none of them (a rule
 * the view has dropped does not linger from an earlier save), and the rest from the filter.
 * A view that is gone, or that has a rule the audience cannot follow, is refused (422) and
 * names the rule: resolving the rest would write to more people than the view shows.
 *
 * Only an organisation reader may use a shared view or their own private one.
 * An inaccessible view and a missing view have the same response.
 */
export async function audienceWithView(
  conn: Conn,
  rawFilter: unknown,
  messageClass: EmailMessageClass,
  savedViewId: string | null | undefined,
  viewerStaffUserId: string | null,
): Promise<AudienceFilterSpec> {
  const filter = audienceFilterOf(rawFilter, messageClass);
  if (!savedViewId) return filter;
  const view = await store.savedViewAudience(conn, savedViewId, viewerStaffUserId);
  if (!view)
    throw invalid(
      "savedViewId",
      "This organisation view no longer exists or is unavailable to you. Choose another view or use filter rules.",
    );
  if (view.unsupported.length)
    throw invalid(
      "savedViewId",
      `This saved view filters on something an audience cannot follow (${view.unsupported.join(", ")}). A view can choose recipients by stage, tier, language, role and search; choose the rest with the filters.`,
    );
  // Room guests, training attendees and governance contacts can qualify without
  // a membership. A role on a saved view must restrict the whole audience.
  if (
    view.filter.orgRoles?.length &&
    (filter.base !== "org_members" || filter.includeGovernanceContacts)
  )
    throw invalid(
      "savedViewId",
      "This view filters by organisation role. Choose organisation members only and leave billing and data owner contacts unchecked, or select a view without a role filter.",
    );
  const { orgStages: _s, tiers: _t, locales: _l, orgRoles: _r, search: _q, ...own } = filter;
  return { ...own, ...view.filter };
}

/**
 * Who a campaign would reach, and who it leaves out and why. A saved view named in the
 * spec is read as it is now (audienceWithView); a stored campaign carries the view's rules
 * in its own filter instead, so what was approved is what is sent (specOf).
 */
export async function resolveAudience(
  ctx: CommunicationsContext,
  conn: Conn,
  spec: AudienceSpec,
): Promise<{
  eligible: ResolvedRecipient[];
  excludedCounts: Record<Exclusion, number>;
  appliedFilter: AudienceFilterSpec;
}> {
  if (spec.messageClass !== "service" && !spec.topic)
    throw invalid("topic", "A product or marketing email needs a topic.");
  const filter = await audienceWithView(
    conn,
    spec.audienceFilter,
    spec.messageClass,
    spec.savedViewId,
    spec.viewerStaffUserId ?? null,
  );
  const candidates = onePerAddress(
    await store.audienceCandidates(conn, filter, ctx.now().toISOString()),
  );
  const excludedCounts: Record<Exclusion, number> = {
    suppressed: 0,
    unsubscribedTopic: 0,
    missingExplicitConsent: 0,
    freeTierNotEligibleForSoftOptIn: 0,
    frequencyCapped: 0,
    staff: 0,
    demoOrg: 0,
    unverifiedOrSuspended: 0,
  };
  const eligible: ResolvedRecipient[] = [];
  for (const { candidate, emailHash, verdict } of await judge(ctx, conn, candidates, spec)) {
    if (verdict.eligible)
      eligible.push({ ...candidate, emailHash, legalBasis: verdict.legalBasis });
    else excludedCounts[verdict.reason]++;
  }
  return { eligible, excludedCounts, appliedFilter: filter };
}

export async function previewAudience(
  ctx: CommunicationsContext,
  spec: AudienceSpec & { readonly bodyLocales?: readonly string[] },
): Promise<AudiencePreviewResponse> {
  const { eligible, excludedCounts, appliedFilter } = await resolveAudience(ctx, ctx.db, spec);
  const byLocale: Record<string, number> = Object.create(null);
  for (const r of eligible) byLocale[r.locale] = (byLocale[r.locale] ?? 0) + 1;
  const written = new Set(spec.bodyLocales ?? ["en-US"]);
  return {
    eligibleCount: eligible.length,
    appliedFilter,
    excludedCounts,
    byLocale,
    missingLocalesFallbackToEn: Object.keys(byLocale)
      .filter((l) => !written.has(l))
      .sort(),
    sampleRecipients: eligible.slice(0, 10).map((r) => ({
      email: r.email,
      name: r.name,
      orgName: r.orgName,
      locale: r.locale,
      legalBasis: r.legalBasis,
      source: r.source,
    })),
  };
}

// ── campaigns ─────────────────────────────────────────────────────────────────

const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, stable(x)]),
        )
      : v;

/** A fingerprint of everything an approval covers: the words, the class and who it goes to. */
export function campaignContentHash(c: CampaignRow): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        stable({
          title: c.title,
          subjectByLocale: c.subjectByLocale,
          previewByLocale: c.previewByLocale,
          bodyMarkdownByLocale: c.bodyMarkdownByLocale,
          ctaByLocale: c.ctaByLocale,
          messageClass: c.messageClass,
          topic: c.topic,
          audienceFilter: c.audienceFilter,
          savedViewId: c.savedViewId,
          replyToEmail: c.replyToEmail,
          ignoreFrequencyCap: c.ignoreFrequencyCap,
          alsoPublishAnnouncement: c.alsoPublishAnnouncement,
        }),
      ),
    )
    .digest("hex");
}

/** True when two values hold the same, whatever order their keys were stored in. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(stable(a)) === JSON.stringify(stable(b));

/**
 * What an audit row keeps of a flow's steps: how many, a fingerprint of every word in them,
 * each step's English subject and every address a button or a link in the text leads to.
 * Enough to say later what a flow was sending, and where it sent people, at each save.
 */
export function flowStepsRecord(steps: readonly EmailFlowStepSpec[]) {
  const links = new Set<string>();
  for (const step of steps) {
    for (const cta of Object.values(step.ctaByLocale ?? {}))
      if (cta.url.trim()) links.add(cta.url.trim());
    for (const text of Object.values(step.bodyMarkdownByLocale))
      for (const m of text.matchAll(LINK)) if (m[2]) links.add(m[2]);
  }
  return {
    count: steps.length,
    sha256: createHash("sha256")
      .update(JSON.stringify(stable(steps)))
      .digest("hex"),
    subjects: steps.map((step) => step.subjectByLocale["en-US"] ?? ""),
    links: [...links].sort().slice(0, 100),
  };
}

// Without the saved view: its rules were copied into the campaign's filter when the campaign
// was saved and when approval was asked, so a view edited afterwards cannot move a send.
const specOf = (c: CampaignRow): AudienceSpec => ({
  messageClass: c.messageClass as EmailMessageClass,
  topic: c.topic as EmailTopic | null,
  audienceFilter: c.audienceFilter,
  ignoreFrequencyCap: c.ignoreFrequencyCap,
});

const contentOf = (c: CampaignRow): EmailContent => ({
  subjectByLocale: c.subjectByLocale,
  previewByLocale: c.previewByLocale,
  bodyMarkdownByLocale: c.bodyMarkdownByLocale,
  ctaByLocale: c.ctaByLocale,
});

/** What must hold before a campaign can be put up for approval. */
export function assertSendable(c: CampaignRow): void {
  if (!c.subjectByLocale["en-US"]?.trim())
    throw invalid("subjectByLocale", "The English subject is empty.");
  if (!c.bodyMarkdownByLocale["en-US"]?.trim())
    throw invalid("bodyMarkdownByLocale", "The English text is empty.");
  const unknown = unknownVariables([
    ...Object.values(c.subjectByLocale),
    ...Object.values(c.previewByLocale),
    ...Object.values(c.bodyMarkdownByLocale),
  ]);
  if (unknown.length)
    throw invalid(
      "bodyMarkdownByLocale",
      `Unknown variables: ${unknown.map((v) => `{{${v}}}`).join(", ")}.`,
    );
  if (!Object.values(c.ctaByLocale).every(usableCta))
    throw invalid(
      "ctaByLocale",
      "Every button needs a label and a link that starts with https://.",
    );
  if (hasPlainHttpLink(Object.values(c.bodyMarkdownByLocale)))
    throw invalid("bodyMarkdownByLocale", "Every link in the text must start with https://.");
}

/**
 * Whether the campaign row itself authorises a send: approved, by someone other than its
 * author (a service notice may record an urgent self-approval), and not edited since. The
 * approval request in triage is for people to see; it never decides this.
 */
export function assertApproved(c: CampaignRow): void {
  const twoPeople = c.approvedBy !== null && c.approvedBy !== c.createdBy;
  const urgentService = c.approvedBy !== null && c.messageClass === "service";
  if (!c.approvedAt || !(twoPeople || urgentService))
    throw new ConflictError("request.invalid", {
      message: "This campaign is not approved by a second person.",
    });
  if (c.approvedContentHash !== campaignContentHash(c))
    throw new ConflictError("request.invalid", {
      message: "This campaign changed after it was approved. Ask for approval again.",
    });
}

type CampaignIntent = "send" | "resume" | "due" | "recover";

/** A paused schedule keeps its original time. A replay can only recover an
 * already-started campaign and can never revive a paused or cancelled one. */
export function deliveryTransition(
  c: Pick<CampaignRow, "status" | "scheduledAt" | "startedAt">,
  intent: CampaignIntent,
  now: Date,
  at?: Date | null,
) {
  switch (intent) {
    case "send":
      if (c.status !== "approved") return null;
      // An explicit schedule must never turn into an immediate send, even
      // when the chosen time passes while waiting for the campaign lock.
      if (at && !(at > now)) throw invalid("scheduledAt", "Choose a future time or use Send now.");
      return at ? "scheduled" : "sending";
    case "resume":
      if (c.status !== "paused" && c.status !== "sending") return null;
      return !c.startedAt && c.scheduledAt && c.scheduledAt > now ? "scheduled" : "sending";
    case "due":
      return c.status === "scheduled" && c.scheduledAt && c.scheduledAt <= now ? "sending" : null;
    case "recover":
      return c.status === "sending" ? "sending" : null;
  }
}

/** Commit the transition, all ledger entries, optional announcement and an
 * audience checkpoint together. Delivery starts only after this transaction.
 * A deliberately empty audience is distinguishable from an interrupted start.
 */
export async function prepareCampaign(
  ctx: CommunicationsContext,
  campaignId: string,
  intent: CampaignIntent,
  at?: Date | null,
  expectedHash?: string | null,
) {
  return ctx.db.transaction(async (tx) => {
    const original = await store.lockCampaign(tx, campaignId);
    if (!original) return null;
    const now = ctx.now();
    const next = deliveryTransition(original, intent, now, at);
    if (!next || (expectedHash !== undefined && original.approvedContentHash !== expectedHash))
      return null;
    try {
      assertApproved(original);
    } catch (error) {
      if (!(error instanceof ConflictError) || (intent !== "due" && intent !== "recover"))
        throw error;
      // A stale approval must not block delivery of unrelated campaigns.
      await store.updateCampaign(
        tx,
        campaignId,
        ["scheduled", "sending"],
        { status: "paused", pausedReason: "approval_changed" },
        now,
      );
      return null;
    }
    const c = await store.updateCampaign(
      tx,
      campaignId,
      ["approved", "scheduled", "paused", "sending"],
      {
        status: next,
        pausedReason: null,
        scheduledAt:
          intent === "send" ? (next === "scheduled" ? (at ?? null) : null) : original.scheduledAt,
        startedAt: next === "sending" ? (original.startedAt ?? now) : null,
      },
      now,
    );
    if (!c) return null;
    if (next === "scheduled" || c.audienceFrozenAt)
      return { status: next, made: 0, scheduledAt: c.scheduledAt };
    const { eligible } = await resolveAudience(ctx, tx, specOf(c));
    const content = contentOf(c);
    const made = await store.insertSends(
      tx,
      eligible.map((r) => {
        const id = newId();
        const mail = renderEmail(ctx, {
          content,
          messageClass: c.messageClass as EmailMessageClass,
          topic: c.topic as EmailTopic | null,
          recipient: r,
          sendId: id,
        });
        return {
          id,
          idempotencyKey: `campaign:${c.id}:${r.emailHash}`,
          campaignId: c.id,
          recipientEmail: r.email,
          emailHash: r.emailHash,
          appUserId: r.appUserId,
          orgId: r.orgId,
          messageClass: c.messageClass,
          topic: c.topic,
          locale: mail.locale,
          subject: mail.subject,
          status: "queued",
          createdAt: now,
        };
      }),
    );
    if (c.alsoPublishAnnouncement && !c.linkedAnnouncementId) {
      const texts = Object.entries(c.subjectByLocale)
        .filter(
          ([locale, title]) =>
            title.trim() &&
            Object.hasOwn(c.bodyMarkdownByLocale, locale) &&
            c.bodyMarkdownByLocale[locale]?.trim(),
        )
        .map(([locale, title]) => ({
          languages_code: locale,
          title,
          message: markdownToEmail(c.bodyMarkdownByLocale[locale] ?? "").text,
        }));
      const announcementId = await store.publishAnnouncement(
        tx,
        { userId: c.approvedBy ?? c.createdBy, texts },
        now,
      );
      await store.updateCampaign(
        tx,
        c.id,
        ["sending"],
        { linkedAnnouncementId: announcementId },
        now,
      );
    }
    await store.updateCampaign(
      tx,
      c.id,
      ["sending"],
      {
        audienceFrozenAt: now,
        recipientCount: eligible.length,
      },
      now,
    );
    await store.refreshCampaign(tx, c.id, now);
    return { status: next, made: made.length, scheduledAt: c.scheduledAt };
  });
}

/** Recovery entry point for campaigns started by an earlier release. */
export async function fanOutCampaign(ctx: CommunicationsContext, campaignId: string) {
  return (await prepareCampaign(ctx, campaignId, "recover"))?.made ?? 0;
}

export type DispatchOutcome = "sent" | "suppressed" | "failed" | "deferred" | "skipped";

/**
 * Sends one queued ledger row, or says why not. The row is locked while it is sent, so two
 * dispatchers never send it twice, and the policy is asked once more with the person's
 * facts as they are now: someone who unsubscribed or left the audience since fan-out gets
 * nothing. Outside the sending window, with the kill switch off, or after a failure that
 * may pass, the row stays queued for the next run.
 */
export async function dispatchSend(
  ctx: CommunicationsContext,
  sendId: string,
  opts: {
    readonly content: EmailContent;
    readonly window: SendingWindow;
    /** The person as the audience knows them now; null when they are no longer in it. */
    readonly candidate: AudienceCandidate | null;
    readonly maxMarketingPer7d?: number;
    readonly ignoreFrequencyCap?: boolean;
    readonly replyToEmail?: string | null;
    readonly variables?: Readonly<Record<string, string>>;
  },
): Promise<DispatchOutcome> {
  if (!ctx.sendingEnabled) return "deferred";
  const now = ctx.now();
  return ctx.db.transaction(async (tx) => {
    const row = await store.lockQueuedSend(tx, sendId);
    if (!row?.recipientEmail) return "skipped";
    if (row.campaignId) {
      // Check again under the lock so no new provider call starts after pause or cancellation.
      const current = await store.lockCampaign(tx, row.campaignId, "share");
      if (current?.status !== "sending" || !current.audienceFrozenAt) return "skipped";
      assertApproved(current);
    }
    const messageClass = row.messageClass as EmailMessageClass;
    const topic = row.topic as EmailTopic | null;
    if (messageClass !== "service" && !inSendingWindow(now, opts.window)) return "deferred";

    const candidate = opts.candidate;
    const [judged] = candidate
      ? await judge(ctx, tx, [candidate], {
          messageClass,
          topic,
          ...(opts.maxMarketingPer7d !== undefined && {
            maxMarketingPer7d: opts.maxMarketingPer7d,
          }),
          ignoreFrequencyCap: opts.ignoreFrequencyCap,
        })
      : [];
    if (!candidate || !judged?.verdict.eligible) {
      await store.settleSend(tx, row.id, {
        status: "suppressed",
        errorMessage:
          judged && !judged.verdict.eligible ? judged.verdict.reason : "noLongerInAudience",
      });
      return "suppressed";
    }

    const mail = renderEmail(ctx, {
      content: opts.content,
      messageClass,
      topic,
      recipient: { ...candidate, locale: row.locale },
      sendId: row.id,
      ...(opts.variables && { variables: opts.variables }),
    });
    try {
      const result = await ctx.mailer.send({
        to: row.recipientEmail,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        stream: messageClass === "service" ? "transactional" : "broadcast",
        ...(Object.keys(mail.headers).length && { headers: mail.headers }),
        metadata: {
          send_id: row.id,
          ...(row.campaignId && { campaign_id: row.campaignId }),
          ...(row.flowId && { flow_id: row.flowId }),
        },
        tags: [`email_${messageClass}`],
        ...(opts.replyToEmail && { replyTo: { email: opts.replyToEmail } }),
      });
      if (result.suppressed) {
        await store.settleSend(tx, row.id, {
          status: "suppressed",
          provider: result.provider,
          errorMessage: result.suppressed,
        });
        return "suppressed";
      }
      await store.settleSend(tx, row.id, {
        status: "sent",
        provider: result.provider,
        providerMessageId: result.messageId,
        errorMessage: null,
        sentAt: now,
      });
      return "sent";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof MailDeliveryError && !err.detail.retryable) {
        await store.settleSend(tx, row.id, {
          status: "failed",
          provider: err.detail.provider,
          errorMessage: store.withoutAddresses(message),
        });
        return "failed";
      }
      // A provider's refusal quotes the address it refused; the log keeps the reason only.
      ctx.logger?.warn(
        { sendId: row.id, err: store.withoutAddresses(message) },
        "email send will be tried again",
      );
      return "deferred";
    }
  });
}

/**
 * Sends what a sending campaign still has queued, then brings its counters up to date. It
 * works for at most `budgetMs` of real time, so a request that starts a large campaign
 * answers before it times out: what is left stays queued for the next run or a resume.
 */
export async function dispatchCampaign(
  ctx: CommunicationsContext,
  campaignId: string,
  budgetMs = 20_000,
): Promise<Record<DispatchOutcome, number>> {
  const startedAt = Date.now();
  const tally: Record<DispatchOutcome, number> = {
    sent: 0,
    suppressed: 0,
    failed: 0,
    deferred: 0,
    skipped: 0,
  };
  let c = await store.getCampaign(ctx.db, campaignId);
  if (c?.status !== "sending") return tally;
  if (!c.audienceFrozenAt) {
    await fanOutCampaign(ctx, campaignId);
    c = await store.getCampaign(ctx.db, campaignId);
    if (c?.status !== "sending" || !c.audienceFrozenAt) return tally;
  }
  try {
    assertApproved(c);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    await store.updateCampaign(
      ctx.db,
      campaignId,
      ["sending"],
      { status: "paused", pausedReason: "approval_changed" },
      ctx.now(),
    );
    return tally;
  }
  const content = contentOf(c);
  // The audience as it is now, read once: who each queued email is for, and their facts.
  const filter = audienceFilterOf(c.audienceFilter, c.messageClass as EmailMessageClass);
  const audience = new Map(
    onePerAddress(await store.audienceCandidates(ctx.db, filter, ctx.now().toISOString())).map(
      (a) => [a.email, a],
    ),
  );
  for (const send of await store.queuedSends(ctx.db, { campaignId }, 5000)) {
    if (Date.now() - startedAt > budgetMs) break;
    // Paused or cancelled by someone, or by the reputation check, since the last email.
    const current = await store.getCampaign(ctx.db, campaignId);
    if (current?.status !== "sending") break;
    tally[
      await dispatchSend(ctx, send.id, {
        content,
        window: DEFAULT_WINDOW,
        candidate: audience.get(send.recipientEmail ?? "") ?? null,
        ignoreFrequencyCap: c.ignoreFrequencyCap,
        replyToEmail: c.replyToEmail,
      })
    ]++;
  }
  await store.refreshCampaign(ctx.db, campaignId, ctx.now());
  return tally;
}

/**
 * The words and audience of a service campaign that announces a resource version, in the
 * languages it was published in, to each organisation's owners, admins, billing address
 * and data owners. It carries no link: where the site shows a resource is not known here,
 * so staff add it. Null when the resource has no version to announce.
 */
export function legalUpdateDraft(resource: store.ResourceVersionForDraft | null) {
  const main = resource?.versions[0];
  if (!resource || !main) return null;
  const locales = { en: "en-US", nl: "nl-NL" } as const;
  const subjectByLocale: Record<string, string> = Object.create(null);
  const bodyMarkdownByLocale: Record<string, string> = Object.create(null);
  for (const v of resource.versions) {
    if (!Object.hasOwn(locales, v.locale)) continue;
    const locale = locales[v.locale as keyof typeof locales];
    const nl = locale === "nl-NL";
    const effective = v.effectiveDate ? e.day(v.effectiveDate, locale) : null;
    subjectByLocale[locale] = nl
      ? `Belangrijke melding: ${v.title} gewijzigd (versie ${v.version})`
      : `Important notice: ${v.title} updated (version ${v.version})`;
    bodyMarkdownByLocale[locale] = [
      nl ? "Beste {{first_name}}," : "Dear {{first_name}},",
      nl
        ? `We hebben een nieuwe versie van **${v.title}** gepubliceerd: versie ${v.version}${effective ? `, geldig vanaf ${effective}` : ""}.`
        : `We have published a new version of **${v.title}**: version ${v.version}${effective ? `, in effect from ${effective}` : ""}.`,
      v.summary.trim(),
      v.releaseNotes.trim() &&
        `${nl ? "# Wat er verandert" : "# What changes"}\n\n${v.releaseNotes.trim()}`,
      nl
        ? "Je hoeft niets te doen. Heb je vragen of bezwaar, beantwoord dan deze e-mail."
        : "You do not need to do anything. If you have questions or object, reply to this email.",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (!subjectByLocale["en-US"] && subjectByLocale["nl-NL"]) {
    // Published in Dutch only: English is required, so the Dutch words stand in until staff translate.
    subjectByLocale["en-US"] = subjectByLocale["nl-NL"];
    bodyMarkdownByLocale["en-US"] = bodyMarkdownByLocale["nl-NL"] ?? "";
  }
  return {
    title: `Legal update: ${main.title} ${main.version}`,
    subjectByLocale: { ...subjectByLocale },
    bodyMarkdownByLocale: { ...bodyMarkdownByLocale },
    messageClass: "service" as const,
    topic: null,
    audienceFilter: {
      base: "org_members",
      orgRoles: ["owner", "admin"],
      includeGovernanceContacts: true,
    } satisfies AudienceFilterSpec,
    linkedResourceId: resource.resourceId,
    linkedResourceVersionId: main.id,
    status: "draft" as const,
  };
}

/** Saves that draft for a resource, or the version of it that was asked for. */
export async function draftFromResource(
  ctx: Pick<CommunicationsContext, "db" | "now">,
  input: {
    readonly resourceId: string;
    readonly versionId?: string | undefined;
    readonly createdBy: string;
  },
): Promise<CampaignRow> {
  const draft = legalUpdateDraft(
    await store.resourceForDraft(ctx.db, input.resourceId, input.versionId),
  );
  if (!draft)
    throw new NotFoundError("request.route_not_found", {
      message: "No published version of this resource was found",
    });
  const now = ctx.now();
  return store.insertCampaign(ctx.db, {
    ...draft,
    id: newId(),
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  });
}

// ── automated flows ───────────────────────────────────────────────────────────

const stepsOf = (flow: FlowRow) => flow.steps as EmailFlowStepSpec[];
const windowOf = (flow: FlowRow): SendingWindow => ({
  tz: flow.quietHoursTz,
  startHour: flow.quietStartHour,
  endHour: flow.quietEndHour,
});

/** When a step runs: counted back from the anchor (a session's start), or forward from enrolment. */
function stepRunAt(step: EmailFlowStepSpec, enrolledAt: Date, anchorAt: Date | null): Date {
  if (step.offsetMinutesBeforeStart !== undefined && anchorAt)
    return new Date(anchorAt.getTime() - step.offsetMinutesBeforeStart * 60_000);
  return new Date(enrolledAt.getTime() + (step.delayHours ?? 0) * 3_600_000);
}

export interface FlowDryRunCandidate {
  readonly triggerEntityId: string;
  readonly recipientEmail: string;
  readonly orgName: string | null;
  readonly locale: string;
  readonly eligible: boolean;
  readonly excludedReason: string | null;
}

async function flowCandidates(ctx: CommunicationsContext, conn: Conn, flow: FlowRow, since: Date) {
  const candidates = await store.triggerCandidates(
    conn,
    flow.triggerKind as store.EmailFlowTriggerKind,
    since.toISOString(),
    ctx.now().toISOString(),
  );
  // A flow whose first step is an internal alert enrols on the facts alone; consent is asked per step.
  const firstInternal = stepsOf(flow)[0]?.internalOwnerOnly === true;
  const judged = await judge(ctx, conn, candidates, {
    messageClass: firstInternal ? "service" : (flow.messageClass as EmailMessageClass),
    topic: flow.topic as EmailTopic | null,
    maxMarketingPer7d: flow.maxMarketingPer7d,
  });
  return judged;
}

/**
 * Who a flow would enrol now if it were switched on, read only: nothing is written and
 * nothing is sent. The legal trigger has no people: it lists the versions it would draft.
 */
export async function dryRunFlow(
  ctx: CommunicationsContext,
  flow: FlowRow,
  lookbackDays: number,
): Promise<{ wouldEnrollCount: number; candidates: FlowDryRunCandidate[] }> {
  const since = new Date(ctx.now().getTime() - lookbackDays * 86_400_000);
  if (flow.triggerKind === "legal_published") {
    const versions = await store.unannouncedLegalVersions(ctx.db, since.toISOString());
    return {
      wouldEnrollCount: versions.length,
      candidates: versions.map((v) => ({
        triggerEntityId: v.versionId,
        recipientEmail: "",
        orgName: null,
        locale: "en-US",
        eligible: true,
        excludedReason: null,
      })),
    };
  }
  const enrolled = await store.enrolledKeys(ctx.db, flow.id);
  const candidates = (await flowCandidates(ctx, ctx.db, flow, since)).map(
    ({ candidate, verdict }): FlowDryRunCandidate => {
      const already = enrolled.has(`${candidate.triggerEntityId}\n${candidate.email}`);
      return {
        triggerEntityId: candidate.triggerEntityId,
        recipientEmail: candidate.email,
        orgName: candidate.orgName,
        locale: candidate.locale,
        eligible: verdict.eligible && !already,
        excludedReason: already ? "alreadyEnrolled" : verdict.eligible ? null : verdict.reason,
      };
    },
  );
  return { wouldEnrollCount: candidates.filter((c) => c.eligible).length, candidates };
}

/** Enrols the people a switched-on flow's trigger names since it was switched on. No backfill. */
export async function enrollFlow(ctx: CommunicationsContext, flow: FlowRow): Promise<number> {
  if (!flow.active || !flow.activatedAt) return 0;
  const now = ctx.now();
  if (flow.triggerKind === "legal_published") {
    let drafted = 0;
    for (const v of await store.unannouncedLegalVersions(ctx.db, flow.activatedAt.toISOString())) {
      await draftFromResource(ctx, { ...v, createdBy: SYSTEM_AUTHOR });
      drafted++;
    }
    return drafted;
  }
  const steps = stepsOf(flow);
  let enrolled = 0;
  // ponytail: reads everyone the trigger names since activation on every run and lets the
  // unique key drop the known ones; keep a per-flow cursor once a flow has been on for a year.
  for (const { candidate, verdict } of await flowCandidates(ctx, ctx.db, flow, flow.activatedAt)) {
    if (!verdict.eligible) continue;
    const anchor = candidate.anchorAt ? new Date(candidate.anchorAt) : null;
    // A step counted back from a start that is already too close is skipped, not sent late.
    const startIndex = steps.findIndex(
      (s) => s.offsetMinutesBeforeStart === undefined || stepRunAt(s, now, anchor) >= now,
    );
    const start = steps[startIndex];
    if (!start) continue;
    const made = await store.enroll(ctx.db, {
      id: newId(),
      flowId: flow.id,
      triggerEntityId: candidate.triggerEntityId,
      recipientEmail: candidate.email,
      appUserId: candidate.appUserId,
      orgId: candidate.orgId,
      status: "active",
      currentStepIndex: startIndex,
      nextRunAt: stepRunAt(start, now, anchor),
      enrolledAt: now,
      updatedAt: now,
    });
    if (made) enrolled++;
  }
  return enrolled;
}

/** Who drafted a campaign no person drafted: the legal trigger. Any staff member can approve it. */
export const SYSTEM_AUTHOR = "00000000-0000-0000-0000-000000000000";

/**
 * Runs the step an enrolment is due for. It stops the enrolment when a stop condition
 * holds, when the trigger no longer names the person (they left, the session started, the
 * plan was renewed) or when the policy no longer lets them be written to. Otherwise it
 * writes the step's ledger row (once, by its key), sends it and moves the enrolment on. A
 * step that cannot leave yet (outside the sending window) is tried again at the window's start.
 */
export async function runEnrollmentStep(
  ctx: CommunicationsContext,
  flow: FlowRow,
  enrollment: EnrollmentRow,
): Promise<"stopped" | "advanced" | "completed" | "waiting"> {
  const now = ctx.now();
  const steps = stepsOf(flow);
  const step = steps[enrollment.currentStepIndex];
  const stop = async (reason: string) => {
    await store.setEnrollment(
      ctx.db,
      enrollment.id,
      { status: "stopped", stoppedReason: reason, nextRunAt: null },
      now,
    );
    return "stopped" as const;
  };
  if (!flow.active) return stop("flow_switched_off");
  if (!step) {
    await store.setEnrollment(ctx.db, enrollment.id, { status: "completed", nextRunAt: null }, now);
    return "completed";
  }
  const holds = await store.stopFacts(ctx.db, enrollment, now.toISOString());
  const hit = flow.stopConditions.find((c) => holds.has(c));
  if (hit) return stop(hit);
  const person = (
    await store.triggerCandidates(
      ctx.db,
      flow.triggerKind as store.EmailFlowTriggerKind,
      "1970-01-01T00:00:00.000Z",
      now.toISOString(),
    )
  ).find(
    (c) =>
      c.triggerEntityId === enrollment.triggerEntityId && c.email === enrollment.recipientEmail,
  );
  if (!person) return stop("trigger_no_longer_holds");

  const internal = step.internalOwnerOnly === true;
  // An internal alert goes to the account's owner at dembrane and names the customer.
  const to = internal ? person.accountOwnerEmail : person.email;
  const messageClass = internal ? "service" : (flow.messageClass as EmailMessageClass);
  const topic = internal ? null : (flow.topic as EmailTopic | null);
  if (to && messageClass !== "service" && !inSendingWindow(now, windowOf(flow))) {
    await store.setEnrollment(
      ctx.db,
      enrollment.id,
      { nextRunAt: nextSendingWindow(now, windowOf(flow)) },
      now,
    );
    return "waiting";
  }

  if (to) {
    const emailHash = hashOf(ctx, to);
    // The owner is staff by design: the alert is judged as a notice to an address, nothing more.
    const candidate: AudienceCandidate = internal
      ? {
          ...person,
          email: to,
          name: person.accountOwnerName,
          firstName: null,
          appUserId: null,
          locale: "en-US",
          accountState: "none",
          isStaff: false,
          isDemoOrg: false,
        }
      : person;
    const content: EmailContent = step;
    const variables = { recipient_email: enrollment.recipientEmail };
    const id = newId();
    const mail = renderEmail(ctx, {
      content,
      messageClass,
      topic,
      recipient: candidate,
      sendId: id,
      variables,
    });
    await store.insertSends(ctx.db, [
      {
        id,
        idempotencyKey: `flow:${flow.slug}:${enrollment.currentStepIndex}:${enrollment.triggerEntityId}:${emailHash}`,
        flowId: flow.id,
        flowEnrollmentId: enrollment.id,
        stepIndex: enrollment.currentStepIndex,
        recipientEmail: to,
        emailHash,
        appUserId: candidate.appUserId,
        orgId: enrollment.orgId,
        messageClass,
        topic,
        locale: mail.locale,
        subject: mail.subject,
        status: "queued",
        createdAt: now,
      },
    ]);
    for (const send of await store.queuedSends(ctx.db, { flowEnrollmentId: enrollment.id }, 10)) {
      const outcome = await dispatchSend(ctx, send.id, {
        content,
        window: windowOf(flow),
        candidate,
        maxMarketingPer7d: flow.maxMarketingPer7d,
        variables,
      });
      if (outcome === "deferred") return "waiting";
      if (outcome === "suppressed" && !internal) return stop("not_eligible");
    }
  }

  const nextIndex = enrollment.currentStepIndex + 1;
  const next = steps[nextIndex];
  if (!next) {
    await store.setEnrollment(
      ctx.db,
      enrollment.id,
      { status: "completed", currentStepIndex: nextIndex, nextRunAt: null },
      now,
    );
    return "completed";
  }
  await store.setEnrollment(
    ctx.db,
    enrollment.id,
    {
      currentStepIndex: nextIndex,
      nextRunAt: stepRunAt(
        next,
        enrollment.enrolledAt,
        person.anchorAt ? new Date(person.anchorAt) : null,
      ),
    },
    now,
  );
  return "advanced";
}

/**
 * One pass over everything that moves on its own: scheduled campaigns that are due,
 * campaigns with email still queued, new enrolments of the flows that are on, and the
 * steps that are due. Safe to run from several places at once; a scheduler calls it.
 */
export async function runCommunicationsTick(ctx: CommunicationsContext) {
  const now = ctx.now();
  const out = { campaignsStarted: 0, sent: 0, enrolled: 0, steps: 0 };
  for (const c of await store.campaignsDue(ctx.db, now.toISOString())) {
    if (c.status === "scheduled") {
      const started = await prepareCampaign(ctx, c.id, "due");
      if (!started) continue;
      out.campaignsStarted++;
    }
    out.sent += (await dispatchCampaign(ctx, c.id)).sent;
  }
  const flows = await store.listFlows(ctx.db);
  for (const flow of flows) out.enrolled += await enrollFlow(ctx, flow);
  const byId = new Map(flows.map((f) => [f.id, f]));
  // Claimed under a lock, then released: each step guards itself with its ledger key.
  const due = await ctx.db.transaction((tx) => store.dueEnrollments(tx, now.toISOString(), 200));
  for (const enrollment of due) {
    const flow = byId.get(enrollment.flowId);
    if (!flow) continue;
    await runEnrollmentStep(ctx, flow, enrollment);
    out.steps++;
  }
  return out;
}

// ── consent: unsubscribe, preferences, suppression ────────────────────────────

export interface ConsentOrigin {
  readonly source: string;
  /**
   * True only where the person proved who they are: signed in, changing their own settings.
   * Without it a change can only switch email off. Whoever holds an unsubscribe link, or
   * posts a provider's event, has proved nothing about who they are (a link is forwarded,
   * and lives for a year), so they never opt anyone in and never lift "everything".
   */
  readonly signedIn?: boolean;
  readonly appUserId?: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly wordingVersion?: string | null;
  readonly locale?: string | null;
  readonly metadata?: Record<string, unknown>;
}

export interface PreferenceChange {
  /** Topics to switch on or off; a topic not named is left as it is. */
  readonly topics?: Partial<Record<EmailTopic, boolean>>;
  /** Unsubscribe from every optional email, now and for topics added later. */
  readonly all?: boolean;
}

/**
 * Applies a person's choice in one transaction: a line in the ledger for each change, the
 * topic rows, and the suppression list for "everything". Choosing a topic again lifts
 * "everything" and nothing else: a bounce, a complaint or an erasure stays.
 *
 * Three things hold whoever calls this. An erased address gets no line at all: the hash on
 * the suppression list is all that may remain of it, so an old link cannot write the
 * address, an IP or a browser back (`erased` says so). Switching a topic on takes a
 * signed-in person (`origin.signedIn`); from anyone else it is left out. And an opt-in
 * always names the words that were agreed to: a wording that is not this topic's own is
 * refused (422), and a topic with no wording on record cannot be switched on (503).
 */
export async function applyPreferences(
  ctx: CommunicationsContext,
  email: string,
  change: PreferenceChange,
  origin: ConsentOrigin,
): Promise<{ erased: boolean }> {
  const emailLower = email.trim().toLowerCase();
  const emailHash = hashOf(ctx, emailLower);
  const now = ctx.now();
  const wordings = (await store.consentWordings(ctx.db)).filter(
    (w) => w.legalBasis === "explicit_consent",
  );
  /** The wording an opt-in to a topic is recorded under: the one named, else its newest. */
  const wordingOf = (topic: EmailTopic): string => {
    const own = wordings.filter((w) => w.topic === topic);
    if (!origin.wordingVersion) {
      const newest = own.at(-1);
      if (newest) return newest.version;
      throw new UnavailableError("internal.unavailable", {
        message: `No consent wording is on record for ${topic}, so it cannot be switched on yet.`,
      });
    }
    if (own.some((w) => w.version === origin.wordingVersion)) return origin.wordingVersion;
    throw invalid("wordingVersion", `This is not the consent wording of ${topic}.`);
  };
  return ctx.db.transaction(async (tx) => {
    // One change at a time for an address, and never beside its erasure, which takes the
    // same lock: a click that races an erasure lands first and is scrubbed, or waits and
    // finds the address erased.
    await store.lockAddress(tx, emailHash);
    const suppression = (await store.suppressionsByHash(tx, [emailHash])).get(emailHash) ?? null;
    if (suppression === "erasure") return { erased: true };
    // What already holds is left alone, so a mail client that posts twice adds no second line.
    const held = (await store.subscriptionsByEmail(tx, [emailLower])).get(emailLower);
    const suppressed = suppression !== null;
    const base = {
      emailLower,
      emailHash,
      appUserId: origin.appUserId ?? null,
      source: origin.source,
      ipAddress: origin.ipAddress ?? null,
      userAgent: origin.userAgent ?? null,
      ...(origin.metadata && { metadata: origin.metadata }),
    };
    const set = async (topic: EmailTopic, on: boolean) => {
      const row = held?.get(topic);
      if (
        row?.status === (on ? "subscribed" : "unsubscribed") &&
        (!on || row.legalBasis === "explicit_consent")
      )
        return;
      const eventId = await store.insertConsentEvent(
        tx,
        {
          ...base,
          topic,
          action: on ? "opt_in" : "opt_out",
          legalBasis: "explicit_consent",
          wordingVersion: on ? wordingOf(topic) : null,
        },
        now,
      );
      await store.setSubscription(
        tx,
        {
          emailLower,
          emailHash,
          appUserId: origin.appUserId ?? null,
          topic,
          status: on ? "subscribed" : "unsubscribed",
          legalBasis: "explicit_consent",
          locale: origin.locale ?? null,
          lastEventId: eventId,
        },
        now,
      );
    };
    if (change.all) {
      if (!suppressed)
        await store.insertConsentEvent(
          tx,
          { ...base, topic: "*", action: "opt_out", legalBasis: "explicit_consent" },
          now,
        );
      for (const topic of EMAIL_TOPICS) await set(topic, false);
      await store.suppress(tx, { emailHash, reason: "unsubscribe_all" }, now);
      return { erased: false };
    }
    let optedIn = false;
    for (const topic of EMAIL_TOPICS) {
      const on = change.topics?.[topic];
      if (on === undefined) continue;
      // Opting in from a link or a provider's event is left out, never recorded.
      if (on && origin.signedIn !== true) continue;
      await set(topic, on);
      optedIn ||= on;
    }
    if (optedIn) await store.liftUnsubscribeAll(tx, emailHash);
    return { erased: false };
  });
}

/** True when the address was erased: only its hash is left, on the suppression list. */
export async function isErased(ctx: CommunicationsContext, email: string): Promise<boolean> {
  const emailHash = hashOf(ctx, email.trim().toLowerCase());
  return (await store.suppressionsByHash(ctx.db, [emailHash])).get(emailHash) === "erasure";
}

export interface PreferenceState {
  readonly globallyUnsubscribed: boolean;
  readonly suppressionReason: EmailSuppressionReason | null;
  readonly topics: Record<EmailTopic, boolean>;
  readonly rows: Map<EmailTopic, SubscriptionState>;
}

/**
 * Where an address stands, read only. A topic is on when the person chose it, or when
 * they never chose and a paying organisation's membership gives the soft opt-in.
 */
export async function preferenceState(
  ctx: CommunicationsContext,
  email: string,
  softOptIn: boolean,
): Promise<PreferenceState> {
  const emailLower = email.trim().toLowerCase();
  const emailHash = hashOf(ctx, emailLower);
  const reason = (await store.suppressionsByHash(ctx.db, [emailHash])).get(emailHash) ?? null;
  const rows =
    (await store.subscriptionsByEmail(ctx.db, [emailLower])).get(emailLower) ??
    new Map<EmailTopic, SubscriptionState>();
  const topics = Object.fromEntries(
    EMAIL_TOPICS.map((t) => {
      const row = rows.get(t);
      const on = row ? row.status === "subscribed" : softOptIn && SOFT_OPT_IN_TOPICS.includes(t);
      return [t, on && !reason];
    }),
  ) as Record<EmailTopic, boolean>;
  return { globallyUnsubscribed: reason !== null, suppressionReason: reason, topics, rows };
}

/** "j***@gemeente.nl": enough for the person to recognise, not enough for a stranger to learn. */
export const maskEmail = (email: string) => {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};

/** What a verified unsubscribe token asks for when a mail client posts the one-click form. */
export const oneClickChange = (token: UnsubscribeTokenPayload): PreferenceChange =>
  token.t === "*" ? { all: true } : { topics: { [token.t]: false } };

/** How a suppression reads in the consent ledger: what happened, and on what ground. */
const ledgerLineOf = (
  reason: Exclude<EmailSuppressionReason, "erasure">,
): { action: store.EmailConsentAction; legalBasis: EmailLegalBasis } => ({
  action:
    reason === "hard_bounce"
      ? "bounce"
      : reason === "complaint"
        ? "complaint"
        : reason === "admin"
          ? "admin_suppress"
          : "opt_out",
  legalBasis: reason === "unsubscribe_all" ? "explicit_consent" : "legal_obligation",
});

/** Blocks an address by staff decision, or records why it must not be written to. */
export async function addSuppression(
  ctx: CommunicationsContext,
  input: {
    readonly email: string;
    readonly reason: Exclude<EmailSuppressionReason, "erasure">;
    readonly source: string;
    readonly note?: string | undefined;
    readonly provider?: string | null;
    /** False for an import: the list is hashed, the addresses are not kept anywhere. */
    readonly storeEmail?: boolean;
  },
  conn: Conn = ctx.db,
): Promise<"added" | "raised" | "kept"> {
  const emailLower = input.email.trim().toLowerCase();
  const emailHash = hashOf(ctx, emailLower);
  const now = ctx.now();
  const run = async (tx: Conn) => {
    // The ledger line below holds the address: never written beside its erasure.
    await store.lockAddress(tx, emailHash);
    const result = await store.suppress(
      tx,
      {
        emailHash,
        reason: input.reason,
        provider: input.provider ?? null,
        diagnostic: input.note ?? null,
      },
      now,
    );
    // Already suppressed for this or a stronger reason: nothing changed, so the ledger,
    // which can never be tidied, gets no second line (an import run twice).
    if (result === "kept") return result;
    const eventId = await store.insertConsentEvent(
      tx,
      {
        emailLower,
        emailHash,
        topic: "*",
        ...ledgerLineOf(input.reason),
        source: input.source,
        ...(input.storeEmail === false && { storeEmail: false }),
      },
      now,
    );
    await store.unsubscribeExisting(tx, emailHash, eventId, now);
    return result;
  };
  return conn === ctx.db ? ctx.db.transaction(run) : run(conn);
}

/** CSV addresses must fit a single cell, in addition to the registration rule. */
function importAddress(email: string): boolean {
  return !/[<>"',;]/.test(email) && isEmailShape(email);
}

/** Refuse a quoted cell that swallowed a later address at the start of a row. */
function swallowedRow(cell: string): boolean {
  return cell
    .split("\n")
    .slice(1)
    .some((line) => {
      const first = line.trimStart().split(/[,;\t]/, 1)[0] ?? "";
      return importAddress(first.trimEnd());
    });
}

/**
 * A delimited file as its records of cells, read the way RFC 4180 writes one: a quoted cell
 * may hold the delimiter, a doubled quote and line breaks, so a record is not a line. Comma,
 * semicolon and tab all end a cell (a Brevo export uses a semicolon or a comma by language).
 * A record of nothing but blank space is left out.
 *
 * A quote only opens a quoted cell where a cell begins; anywhere else it is a character like
 * any other (O"Neil). And a file whose quotes do not add up is refused, never read as far as
 * it goes: a quote left open takes every row after it into one cell, and the addresses on
 * those rows would be left off the list without a word. So the file is refused when it ends
 * inside a quoted cell, and when a quoted cell holds what looks like rows of its own.
 */
function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  // "open": inside a quoted cell; "closed": after one, until the cell ends.
  let quote: "none" | "open" | "closed" = "none";
  let written = false;
  let line = 1;
  let openedAt = 1;
  const unbalanced = (at: number) =>
    invalid(
      "csvText",
      `The quoted field that opens on line ${at} is not closed where it should be, so the rows after it cannot be told apart. Fix the quotes in the file and import it again: nothing was imported.`,
    );
  const endCell = () => {
    record.push(cell.trim());
    cell = "";
    quote = "none";
  };
  const endRecord = () => {
    endCell();
    if (written) records.push(record);
    record = [];
    written = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    const breaks = ch === "\n" || ch === "\r";
    if (breaks && ch === "\r" && text[i + 1] === "\n") i++;
    if (breaks) line++;
    else if (ch !== " " && ch !== "\t") written = true;
    if (quote === "open") {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        if (swallowedRow(cell)) throw unbalanced(openedAt);
        quote = "closed";
      } else cell += breaks ? "\n" : ch;
    } else if (ch === '"' && quote === "none" && cell.trim() === "") {
      quote = "open";
      openedAt = line;
      cell = "";
    } else if (ch === "," || ch === ";" || ch === "\t") endCell();
    else if (breaks) endRecord();
    else cell += ch;
  }
  if (quote === "open") throw unbalanced(openedAt);
  endRecord();
  return records;
}

type ImportReason = "unsubscribe_all" | "hard_bounce" | "complaint";
/** A stronger reason is never replaced by a weaker one, in the list and within one file. */
const IMPORT_STRENGTH: Record<ImportReason, number> = {
  unsubscribe_all: 1,
  hard_bounce: 3,
  complaint: 4,
};
/** The most rows one import takes. A longer file is refused whole, never cut short. */
export const IMPORT_MAX_ROWS = 50_000;
const IMPORT_BATCH_ROWS = 1000;

/**
 * The addresses and reasons in a suppression export. A Brevo export has an EMAIL column and
 * flags per row (blocklisted, hard bounced, marked as spam, unsubscribed); a plain file is
 * one address per line. A row without a usable address counts as invalid. An address that
 * is in the file more than once keeps its strongest reason: a complaint or a hard bounce
 * further up is not undone by an unsubscribe further down. A file of more than
 * IMPORT_MAX_ROWS rows, or one whose quotes do not add up, is refused (422): half a
 * suppression list would leave the other half to be written to.
 */
export function parseSuppressionCsv(
  format: "brevo_csv" | "plain_csv",
  csvText: string,
  defaultReason: ImportReason,
): { rows: { email: string; reason: ImportReason }[]; invalid: number } {
  const records = csvRecords(csvText.replace(/^\uFEFF/, ""));
  const rows = new Map<string, ImportReason>();
  let invalidRows = 0;
  const header = (records[0] ?? []).map((h) => h.toLowerCase());
  const emailAt = header.findIndex((h) => h === "email" || h === "e-mail" || h === "email_id");
  const hasHeader = emailAt >= 0;
  const data = hasHeader ? records.slice(1) : records;
  if (data.length > IMPORT_MAX_ROWS)
    throw invalid(
      "csvText",
      `This file has ${data.length} rows; one import takes at most ${IMPORT_MAX_ROWS}. Split it and import each part: nothing was imported.`,
    );
  const flag = (cells: string[], ...names: string[]) =>
    names.some((name) => {
      const at = header.findIndex((h) => h.replace(/[\s_-]+/g, "").includes(name));
      return at >= 0 && /^(1|true|yes|oui|ja)$/i.test(cells[at] ?? "");
    });
  for (const cells of data) {
    const email = (cells[hasHeader ? emailAt : 0] ?? "").toLowerCase();
    if (!importAddress(email)) {
      invalidRows++;
      continue;
    }
    const reason: ImportReason =
      format === "brevo_csv" && hasHeader
        ? flag(cells, "spam", "complain")
          ? "complaint"
          : flag(cells, "hardbounce")
            ? "hard_bounce"
            : defaultReason
        : defaultReason;
    const held = rows.get(email);
    if (!held || IMPORT_STRENGTH[reason] > IMPORT_STRENGTH[held]) rows.set(email, reason);
  }
  return { rows: [...rows].map(([email, reason]) => ({ email, reason })), invalid: invalidRows };
}

/**
 * Imports a suppression list (the mandatory step before the first native send). Every
 * address becomes a keyed hash on the suppression list and a ledger line without the
 * address; the plaintext in the file is never stored. Written a thousand addresses at a
 * time, each batch in a few statements and its own short transaction: a list of tens of
 * thousands neither holds its locks for minutes nor runs a query per address. A batch that
 * fails leaves the ones before it in place, and importing the file again adds only the rest.
 */
export async function importSuppressions(
  ctx: CommunicationsContext,
  input: {
    readonly format: "brevo_csv" | "plain_csv";
    readonly csvText: string;
    readonly defaultReason: ImportReason;
  },
) {
  const { rows, invalid: invalidRowsCount } = parseSuppressionCsv(
    input.format,
    input.csvText,
    input.defaultReason,
  );
  const countsByReason = Object.fromEntries(
    store.EMAIL_SUPPRESSION_REASONS.map((r) => [r, 0]),
  ) as Record<EmailSuppressionReason, number>;
  let importedCount = 0;
  let alreadySuppressedCount = 0;
  const now = ctx.now();
  for (let from = 0; from < rows.length; from += IMPORT_BATCH_ROWS) {
    const batch = rows.slice(from, from + IMPORT_BATCH_ROWS).map((row) => ({
      emailHash: hashOf(ctx, row.email),
      reason: row.reason,
      ...ledgerLineOf(row.reason),
    }));
    const changed = await ctx.db.transaction((tx) =>
      store.suppressImported(tx, batch, { provider: "brevo", source: "brevo_import" }, now),
    );
    for (const row of batch) {
      // Already suppressed for this or a stronger reason: counted, and no ledger line.
      if (!changed.has(row.emailHash)) alreadySuppressedCount++;
      else {
        importedCount++;
        countsByReason[row.reason]++;
      }
    }
  }
  return { importedCount, alreadySuppressedCount, invalidRowsCount, countsByReason };
}

// ── provider delivery events ──────────────────────────────────────────────────

/**
 * True when the signature is the hex HMAC-SHA256 of the raw body under the webhook secret.
 * When the request carries a timestamp, what is signed is `<timestamp>.<body>`: a timestamp
 * outside the signature could be rewritten by whoever replays the request, and then proves
 * nothing about when it was sent.
 */
export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  signature: string,
  timestamp?: string,
): boolean {
  const signed = timestamp === undefined ? rawBody : `${timestamp}.${rawBody}`;
  const expected = createHmac("sha256", secret).update(signed).digest();
  const given = Buffer.from(signature.replace(/^sha256=/i, "").trim(), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** How far a webhook's own timestamp may be from now before the request is a replay. */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;
/** The most events one webhook request may carry; a larger batch is refused, never cut short. */
export const WEBHOOK_MAX_EVENTS = 200;

/** True for a timestamp (Unix seconds, or milliseconds) within five minutes of now. */
export function freshWebhookTimestamp(raw: string, now: Date): boolean {
  const value = raw.trim();
  if (!/^\d{9,13}$/.test(value)) return false;
  const at = value.length > 10 ? Number(value) : Number(value) * 1000;
  return Math.abs(now.getTime() - at) <= WEBHOOK_TOLERANCE_MS;
}

/** How many events a webhook payload holds, before any is read. */
export function deliveryEventCount(payload: unknown): number {
  if (Array.isArray(payload)) return payload.length;
  const events = (payload as { events?: unknown } | null)?.events;
  return Array.isArray(events) ? events.length : 1;
}

export type DeliveryEventKind =
  | "delivered"
  | "soft_bounce"
  | "hard_bounce"
  | "complaint"
  | "unsubscribe";

export interface DeliveryEvent {
  readonly kind: DeliveryEventKind;
  readonly sendId: string | null;
  readonly providerMessageId: string | null;
  readonly eventId: string | null;
  readonly diagnostic: string | null;
  readonly provider: string;
}

/**
 * Provider events in one shape. Takes the generic form ({ type, send_id, message_id,
 * reason }) and SendGrid's event rows ({ event, sg_message_id, send_id, type, reason }).
 * Anything else (opens, clicks, deferrals) is left out: echo does not track readers.
 */
export function normalizeDeliveryEvents(payload: unknown): DeliveryEvent[] {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { events?: unknown } | null)?.events)
      ? (payload as { events: unknown[] }).events
      : [payload];
  const out: DeliveryEvent[] = [];
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = String(r.type && !r.event ? r.type : (r.event ?? "")).toLowerCase();
    const bounceType = String(r.event ? (r.type ?? "") : (r.bounce_type ?? "")).toLowerCase();
    const kind: DeliveryEventKind | null =
      name === "delivered"
        ? "delivered"
        : name === "hard_bounce" ||
            (name === "bounce" && bounceType !== "blocked" && bounceType !== "soft")
          ? "hard_bounce"
          : name === "soft_bounce" || name === "bounce" || name === "blocked" || name === "dropped"
            ? "soft_bounce"
            : name === "complaint" || name === "spamreport" || name === "spam"
              ? "complaint"
              : name === "unsubscribe" || name === "unsubscribed" || name === "group_unsubscribe"
                ? "unsubscribe"
                : null;
    if (!kind) continue;
    const meta = (r.metadata ?? r.custom_args ?? {}) as Record<string, unknown>;
    out.push({
      kind,
      sendId: text(r.send_id) ?? text(meta.send_id),
      providerMessageId: text(r.message_id) ?? text(r.sg_message_id) ?? text(r["smtp-id"]),
      eventId: text(r.event_id) ?? text(r.sg_event_id) ?? text(r.id),
      diagnostic: text(r.reason) ?? text(r.response) ?? text(r.diagnostic),
      provider: text(r.provider) ?? (r.sg_message_id || r.sg_event_id ? "sendgrid" : "generic"),
    });
  }
  return out;
}

/** Above either rate a campaign is paused by itself, once enough was sent for a rate to mean something. */
export const CIRCUIT_BREAKER = { minSent: 50, bounceRate: 0.02, complaintRate: 0.0015 } as const;

/**
 * Applies delivery events: marks the ledger row, puts a hard bounce or a complaint on the
 * suppression list at once (a soft bounce after three), records each in the consent ledger,
 * and pauses a campaign whose bounce or complaint rate went over the limit. Applying an
 * event twice changes nothing the second time: a bounce or a complaint by what the ledger
 * row already says, an unsubscribe by the provider's event id, which the consent ledger
 * keeps. Without that an old unsubscribe, sent again, would switch off what the person has
 * since switched back on.
 */
export async function processDeliveryEvents(
  ctx: CommunicationsContext,
  events: readonly DeliveryEvent[],
): Promise<{ processed: number; pausedCampaignIds: string[] }> {
  const now = ctx.now();
  let processed = 0;
  const campaigns = new Set<string>();
  const seen = new Set<string>();
  for (const ev of events) {
    const row = await store.sendForEvent(ctx.db, ev);
    if (!row) continue;
    processed++;
    // The same event twice in one request is read once.
    if (ev.eventId) {
      if (seen.has(ev.eventId)) continue;
      seen.add(ev.eventId);
    }
    if (ev.kind === "delivered") continue;
    const email = row.recipientEmail;
    const diagnostic = store.withoutAddresses(ev.diagnostic);
    if (ev.kind === "unsubscribe") {
      // No address left on the ledger row: the person was erased, and nothing is written.
      if (!email) continue;
      if (ev.eventId && (await store.providerEventSeen(ctx.db, ev.eventId))) continue;
      const metadata = { send_id: row.id, ...(ev.eventId && { provider_event_id: ev.eventId }) };
      const { erased } = await applyPreferences(
        ctx,
        email,
        row.topic ? { topics: { [row.topic as EmailTopic]: false } } : { all: true },
        { source: "provider_unsubscribe", appUserId: row.appUserId, metadata },
      );
      // An unsubscribe that changed nothing wrote no line, so its id is kept in one of its
      // own: sent again after the person opted back in, it is known and left alone. Under
      // the address's lock, as every line that names it is written.
      const eventId = ev.eventId;
      if (!erased && eventId)
        await ctx.db.transaction(async (tx) => {
          await store.lockAddress(tx, row.emailHash);
          if (await store.providerEventSeen(tx, eventId)) return;
          const reason = (await store.suppressionsByHash(tx, [row.emailHash])).get(row.emailHash);
          if (reason === "erasure") return;
          await store.insertConsentEvent(
            tx,
            {
              emailLower: email,
              emailHash: row.emailHash,
              appUserId: row.appUserId,
              topic: (row.topic as EmailTopic | null) ?? "*",
              action: "opt_out",
              legalBasis: "explicit_consent",
              source: "provider_unsubscribe",
              metadata: { ...metadata, repeated: true },
            },
            now,
          );
        });
      continue;
    }
    if (ev.kind === "soft_bounce") {
      // Already counted: the provider sent the same event again.
      if (row.errorMessage?.startsWith("soft_bounce")) continue;
      await store.settleSend(ctx.db, row.id, {
        status: row.status === "sent" ? "sent" : (row.status as store.EmailSendStatus),
        errorMessage: `soft_bounce: ${diagnostic ?? ""}`,
      });
      const strikes = await store.softBounceCount(ctx.db, row.emailHash);
      if (strikes >= 3)
        await store.suppress(
          ctx.db,
          {
            emailHash: row.emailHash,
            reason: "hard_bounce",
            provider: ev.provider,
            providerEventId: ev.eventId,
            diagnostic: `3 soft bounces: ${diagnostic ?? ""}`,
            softBounceCount: strikes,
          },
          now,
        );
      continue;
    }
    const status = ev.kind === "hard_bounce" ? "bounced" : "complained";
    if (row.status === status) continue;
    await ctx.db.transaction(async (tx) => {
      await store.settleSend(tx, row.id, { status, errorMessage: diagnostic });
      await store.suppress(
        tx,
        {
          emailHash: row.emailHash,
          reason: ev.kind === "hard_bounce" ? "hard_bounce" : "complaint",
          provider: ev.provider,
          providerEventId: ev.eventId,
          diagnostic,
        },
        now,
      );
      const eventId = await store.insertConsentEvent(
        tx,
        {
          emailLower: email ?? "",
          emailHash: row.emailHash,
          appUserId: row.appUserId,
          topic: "*",
          action: ev.kind === "hard_bounce" ? "bounce" : "complaint",
          legalBasis: "legal_obligation",
          source: `webhook_${ev.provider}`,
          storeEmail: Boolean(email),
          metadata: { send_id: row.id },
        },
        now,
      );
      await store.unsubscribeExisting(tx, row.emailHash, eventId, now);
    });
    if (row.campaignId) campaigns.add(row.campaignId);
  }

  const pausedCampaignIds: string[] = [];
  for (const campaignId of campaigns) {
    await store.refreshCampaign(ctx.db, campaignId, now);
    const r = await store.campaignReputation(ctx.db, campaignId);
    if (r.sent < CIRCUIT_BREAKER.minSent) continue;
    const over =
      r.bounced / r.sent > CIRCUIT_BREAKER.bounceRate ||
      r.complained / r.sent > CIRCUIT_BREAKER.complaintRate;
    if (!over) continue;
    // Bounces come in after the last email left, so a finished campaign is flagged the same
    // way: it shows as paused, and whoever resumes it has looked at why.
    const paused = await store.updateCampaign(
      ctx.db,
      campaignId,
      ["sending", "scheduled", "sent"],
      { status: "paused", pausedReason: "circuit_breaker_bounce_or_complaint_threshold" },
      now,
    );
    if (paused) {
      pausedCampaignIds.push(campaignId);
      ctx.logger?.warn(
        { campaignId, ...r, signal: "communications.circuit_breaker" },
        "campaign paused: bounce or complaint rate over the limit",
      );
    }
  }
  return { processed, pausedCampaignIds };
}

/** The locale an address reads in, for emails and pages about them: their account's, else English. */
export const localeFor = (language: string | null | undefined) => resolveLocale(language);
