import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { resolveLocale } from "@dembrane/i18n";
import { EMAIL_TOPICS, type EmailTopic, hmacEmail } from "@dembrane/mail";
import { and, asc, desc, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { escapeIlike } from "./views-storage";

/**
 * Storage for email communications: campaigns, automated flows, the consent ledger, the
 * suppression list and the send ledger.
 *
 * Quarantine: an audience is built from controller data only, the people dembrane has its
 * own relationship with (accounts, organisations, memberships, billing, data rooms,
 * trainings). Nothing in the communications files reads what participants said or the
 * addresses they left in a project: that is processor data, held for the customer, and a
 * test fails when one of those tables is named here.
 */

const {
  announcement,
  announcement_translations,
  email_campaign,
  email_consent_event,
  email_consent_wording,
  email_flow,
  email_flow_enrollment,
  email_send,
  email_subscription,
  email_suppression,
  staff_proposal,
  staff_saved_view,
} = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

// ── the contract's types (section 5.1) ────────────────────────────────────────

export { EMAIL_TOPICS, type EmailTopic };
export const EMAIL_MESSAGE_CLASSES = ["service", "product", "marketing"] as const;
export type EmailMessageClass = (typeof EMAIL_MESSAGE_CLASSES)[number];
export type EmailConsentAction =
  | "opt_in"
  | "opt_out"
  | "soft_opt_in"
  | "bounce"
  | "complaint"
  | "admin_suppress";
export type EmailLegalBasis = "contract" | "legal_obligation" | "soft_opt_in" | "explicit_consent";
export const EMAIL_SUPPRESSION_REASONS = [
  "unsubscribe_all",
  "hard_bounce",
  "complaint",
  "erasure",
  "admin",
] as const;
export type EmailSuppressionReason = (typeof EMAIL_SUPPRESSION_REASONS)[number];
export const EMAIL_CAMPAIGN_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "scheduled",
  "sending",
  "sent",
  "cancelled",
  "paused",
] as const;
export type EmailCampaignStatus = (typeof EMAIL_CAMPAIGN_STATUSES)[number];
export type EmailFlowTriggerKind =
  | "org_created"
  | "offer_signed"
  | "room_invited"
  | "training_upcoming"
  | "renewal_upcoming"
  | "org_dormant"
  | "legal_published";
export const EMAIL_ENROLLMENT_STATUSES = ["active", "completed", "stopped", "paused"] as const;
export type EmailFlowEnrollmentStatus = (typeof EMAIL_ENROLLMENT_STATUSES)[number];
export const EMAIL_SEND_STATUSES = [
  "queued",
  "sent",
  "suppressed",
  "failed",
  "bounced",
  "complained",
] as const;
export type EmailSendStatus = (typeof EMAIL_SEND_STATUSES)[number];

export interface LocalizedCta {
  readonly label: string;
  readonly url: string;
}

const ids = z.array(z.string().uuid()).max(500);
/** Who a campaign goes to. Strict: a key this resolver does not know is refused, never ignored. */
export const AudienceFilterSchema = z
  .object({
    base: z.enum(["org_members", "room_people", "both", "training_attendees"]),
    orgStages: z.array(z.enum(["prospect", "customer", "churned"])).optional(),
    tiers: z.array(z.enum(["free", "innovator", "changemaker", "guardian"])).optional(),
    billingStatuses: z.array(z.string().min(1).max(64)).max(20).optional(),
    dealStages: z.array(z.string().min(1).max(64)).max(20).optional(),
    orgRoles: z.array(z.enum(["owner", "admin", "billing", "member"])).optional(),
    roomLabels: z
      .array(
        z.enum([
          "go_ahead",
          "rollout",
          "it_security",
          "privacy_ai",
          "contract_purchasing",
          "staff_stakeholders",
        ]),
      )
      .optional(),
    locales: z.array(z.string().min(2).max(16)).max(20).optional(),
    trainingOfferingIds: ids.optional(),
    trainingSessionIds: ids.optional(),
    trainingAttendanceStatuses: z
      .array(z.enum(["registered", "attended", "no_show", "excused"]))
      .optional(),
    licenceStatuses: z
      .array(z.enum(["active", "expiring_60d", "expired", "revoked", "none"]))
      .optional(),
    lastActiveWithinDays: z.number().int().min(1).max(3650).optional(),
    inactiveForDays: z.number().int().min(1).max(3650).optional(),
    orgIds: ids.optional(),
    /** Organisations whose name contains this, as the search box of a saved view does. */
    search: z.string().trim().min(1).max(200).optional(),
    includeGovernanceContacts: z.boolean().optional(),
  })
  .strict();
export type AudienceFilterSpec = z.infer<typeof AudienceFilterSchema>;

/**
 * The rules of a saved view that choose recipients, under the field names a view may give
 * them, each with the values the audience filter knows (null: any text).
 */
const VIEW_RULES = {
  orgStages: {
    fields: ["stage", "account_stage", "segment"],
    values: ["prospect", "customer", "churned"],
  },
  tiers: { fields: ["tier"], values: ["free", "innovator", "changemaker", "guardian"] },
  locales: { fields: ["locale", "language"], values: null },
  orgRoles: { fields: ["role", "org_role"], values: ["owner", "admin", "billing", "member"] },
} as const satisfies Record<
  string,
  { fields: readonly string[]; values: readonly string[] | null }
>;
type ViewRule = keyof typeof VIEW_RULES;

export interface SavedViewAudience {
  /** The view's rules as audience filter keys, to lay over a campaign's own filter. */
  readonly filter: Pick<AudienceFilterSpec, ViewRule | "search">;
  /** Rules with no audience equivalent, named as the view has them. A view with any is refused. */
  readonly unsupported: readonly string[];
}

/**
 * What a saved view's state selects, as an audience filter: its search, and its "is" and
 * "is any of" rules on stage, tier, language and role. Everything else (another field,
 * another operator, a value the filter does not know) is reported, never dropped: leaving a
 * rule out would write to more people than the view shows.
 */
export function audienceOfViewState(state: unknown): SavedViewAudience {
  if (state === null || typeof state !== "object" || Array.isArray(state))
    return { filter: {}, unsupported: ["state"] };
  const s = state as Record<string, unknown>;
  const filter: Partial<Record<ViewRule, string[]>> & { search?: string } = {};
  const unsupported: string[] = [];
  // A missing search is valid. A broken or ambiguous one must not select everyone.
  if (s.filters !== undefined && !Array.isArray(s.filters)) unsupported.push("filters");
  for (const search of [s.q, s.search]) {
    if (search === undefined) continue;
    if (typeof search === "string" && !search.trim()) continue;
    if (
      typeof search !== "string" ||
      search.trim().length > 200 ||
      (filter.search && filter.search !== search.trim())
    ) {
      unsupported.push("search");
      break;
    }
    filter.search = search.trim();
  }
  for (const raw of Array.isArray(s.filters) ? s.filters : []) {
    const clause = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const field = typeof clause.field === "string" ? clause.field : "";
    const operator = clause.operator ?? clause.op;
    const named = `${field || "?"} ${typeof operator === "string" ? operator : "?"}`;
    const rule = (Object.keys(VIEW_RULES) as ViewRule[]).find((k) =>
      (VIEW_RULES[k].fields as readonly string[]).includes(field),
    );
    const given = operator === "eq" ? [clause.value] : operator === "in" ? clause.value : null;
    const allowed: readonly string[] | null = rule ? VIEW_RULES[rule].values : null;
    // A value as the audience filter knows it; a language as the locale people are written in.
    const known = (v: unknown): string | null => {
      if (typeof v !== "string" || !v.trim()) return null;
      // Only these directory segments correspond exactly to a stored stage.
      // Pipeline, partner and signup also depend on deals and relationships.
      if (field === "segment" && v !== "customer" && v !== "churned") return null;
      if (allowed) return allowed.includes(v) ? v : null;
      const locale = resolveLocale(v);
      const requested = v.trim().replace("_", "-").toLowerCase();
      return requested === locale.slice(0, 2) || requested === locale.toLowerCase() ? locale : null;
    };
    const read = Array.isArray(given) ? given.map(known) : [];
    const values = read.filter((v): v is string => v !== null);
    if (!rule || !values.length || values.length !== read.length) {
      unsupported.push(named);
      continue;
    }
    // Two rules on one field both hold: what they share.
    const held = filter[rule];
    const next = held ? held.filter((v) => values.includes(v)) : [...new Set(values)];
    if (next.length) filter[rule] = next;
    else unsupported.push(`${named} (no value left)`);
  }
  return { filter: filter as SavedViewAudience["filter"], unsupported };
}

/**
 * A saved audience must be an organisation view that the account reader owns
 * or that has been shared. All other views look like a missing record.
 */
export async function savedViewAudience(
  conn: Conn,
  savedViewId: string,
  viewerStaffUserId: string | null,
): Promise<SavedViewAudience | null> {
  if (!viewerStaffUserId) return null;
  const [view] = await conn
    .select({ state: staff_saved_view.state })
    .from(staff_saved_view)
    .where(
      and(
        eq(staff_saved_view.id, savedViewId),
        eq(staff_saved_view.objectKey, "organisation"),
        or(
          eq(staff_saved_view.isShared, true),
          eq(staff_saved_view.ownerStaffUserId, viewerStaffUserId),
        ),
      ),
    )
    .limit(1);
  return view ? audienceOfViewState(view.state) : null;
}

export interface EmailCampaignDto {
  readonly id: string;
  readonly title: string;
  readonly subjectByLocale: Record<string, string>;
  readonly previewByLocale: Record<string, string>;
  readonly bodyMarkdownByLocale: Record<string, string>;
  readonly ctaByLocale: Record<string, LocalizedCta>;
  readonly messageClass: EmailMessageClass;
  readonly topic: EmailTopic | null;
  readonly audienceFilter: AudienceFilterSpec;
  readonly savedViewId: string | null;
  readonly linkedResourceId: string | null;
  readonly linkedResourceVersionId: string | null;
  readonly linkedAnnouncementId: string | null;
  readonly alsoPublishAnnouncement: boolean;
  readonly replyToEmail: string | null;
  readonly ignoreFrequencyCap: boolean;
  readonly status: EmailCampaignStatus;
  readonly pausedReason: string | null;
  readonly scheduledAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly createdBy: string;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly proposalId: string | null;
  readonly recipientCount: number;
  readonly sentCount: number;
  readonly failedCount: number;
  readonly suppressedCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type RecipientSource =
  | "org_membership"
  | "account_room_person"
  | "billing_contact"
  | "data_owner"
  | "training_attendance";

export interface AudiencePreviewResponse {
  /** The rules that produced this estimate, including any saved view overrides. */
  readonly appliedFilter: AudienceFilterSpec;
  readonly eligibleCount: number;
  readonly excludedCounts: {
    readonly suppressed: number;
    readonly unsubscribedTopic: number;
    readonly missingExplicitConsent: number;
    readonly freeTierNotEligibleForSoftOptIn: number;
    readonly frequencyCapped: number;
    readonly staff: number;
    readonly demoOrg: number;
    readonly unverifiedOrSuspended: number;
  };
  readonly byLocale: Record<string, number>;
  readonly missingLocalesFallbackToEn: readonly string[];
  readonly sampleRecipients: readonly {
    readonly email: string;
    readonly name: string | null;
    readonly orgName: string | null;
    readonly locale: string;
    readonly legalBasis: EmailLegalBasis;
    readonly source: RecipientSource;
  }[];
}

export interface RenderedEmailPreviewResponse {
  readonly recipientEmail: string;
  readonly locale: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly headers: Record<string, string>;
  readonly unknownVariables: readonly string[];
}

const byLocale = z.record(z.string().min(2).max(16), z.string().max(20_000));
/**
 * A button: its words and where it goes. Kept as typed while drafting; before an email can
 * be approved every button needs both, and the link must be a web address (usableCta).
 */
export const CtaByLocaleSchema = z.record(
  z.string().min(2).max(16),
  z.object({ label: z.string().max(120), url: z.string().max(2000) }),
);
export const FlowStepSchema = z
  .object({
    delayHours: z
      .number()
      .int()
      .min(0)
      .max(24 * 365)
      .optional(),
    offsetMinutesBeforeStart: z
      .number()
      .int()
      .min(0)
      .max(60 * 24 * 60)
      .optional(),
    internalOwnerOnly: z.boolean().optional(),
    draftCampaignOnly: z.boolean().optional(),
    subjectByLocale: byLocale,
    previewByLocale: byLocale.optional(),
    bodyMarkdownByLocale: byLocale,
    ctaByLocale: CtaByLocaleSchema.optional(),
  })
  .strict();
export type EmailFlowStepSpec = z.infer<typeof FlowStepSchema>;

export interface EmailFlowDto {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly triggerKind: EmailFlowTriggerKind;
  readonly messageClass: EmailMessageClass;
  readonly topic: EmailTopic | null;
  readonly active: boolean;
  readonly activatedAt: string | null;
  readonly quietHoursTz: string;
  readonly quietStartHour: number;
  readonly quietEndHour: number;
  readonly maxMarketingPer7d: number;
  readonly steps: readonly EmailFlowStepSpec[];
  readonly stopConditions: readonly string[];
  readonly stats: {
    readonly activeEnrollments: number;
    readonly completedLast30d: number;
    readonly stoppedLast30d: number;
    readonly sentLast30d: number;
  };
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface EmailFlowEnrollmentDto {
  readonly id: string;
  readonly flowId: string;
  readonly triggerEntityId: string;
  readonly recipientEmail: string;
  readonly appUserId: string | null;
  readonly orgId: string | null;
  readonly status: EmailFlowEnrollmentStatus;
  readonly currentStepIndex: number;
  readonly nextRunAt: string | null;
  readonly stoppedReason: string | null;
  readonly enrolledAt: string;
  readonly updatedAt: string;
}

export interface EmailConsentEventDto {
  readonly id: string;
  readonly emailHash: string;
  readonly appUserId: string | null;
  readonly email: string | null;
  readonly topic: EmailTopic | "*";
  readonly action: EmailConsentAction;
  readonly legalBasis: EmailLegalBasis;
  readonly source: string;
  readonly wordingVersion: string | null;
  readonly createdAt: string;
}

export interface EmailSuppressionDto {
  readonly emailHash: string;
  readonly reason: EmailSuppressionReason;
  readonly provider: string | null;
  readonly diagnostic: string | null;
  readonly softBounceCount: number;
  readonly createdAt: string;
}

export interface EmailSendDto {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly campaignId: string | null;
  readonly flowId: string | null;
  readonly flowEnrollmentId: string | null;
  readonly stepIndex: number | null;
  readonly recipientEmail: string | null;
  readonly appUserId: string | null;
  readonly orgId: string | null;
  readonly messageClass: EmailMessageClass;
  readonly topic: EmailTopic | null;
  readonly locale: string;
  readonly subject: string;
  readonly status: EmailSendStatus;
  readonly provider: string | null;
  readonly providerMessageId: string | null;
  readonly errorMessage: string | null;
  readonly sentAt: string | null;
  readonly createdAt: string;
}

// ── rows to DTOs ──────────────────────────────────────────────────────────────

export type CampaignRow = typeof email_campaign.$inferSelect;
export type FlowRow = typeof email_flow.$inferSelect;
export type EnrollmentRow = typeof email_flow_enrollment.$inferSelect;
export type SendRow = typeof email_send.$inferSelect;
type ConsentRow = typeof email_consent_event.$inferSelect;
type SuppressionRow = typeof email_suppression.$inferSelect;

const iso = (d: Date | string | null | undefined): string | null =>
  d ? new Date(d).toISOString() : null;
const isoNow = (d: Date | string) => new Date(d).toISOString();

export const campaignDto = (r: CampaignRow): EmailCampaignDto => ({
  id: r.id,
  title: r.title,
  subjectByLocale: r.subjectByLocale,
  previewByLocale: r.previewByLocale,
  bodyMarkdownByLocale: r.bodyMarkdownByLocale,
  ctaByLocale: r.ctaByLocale,
  messageClass: r.messageClass as EmailMessageClass,
  topic: r.topic as EmailTopic | null,
  audienceFilter: r.audienceFilter as AudienceFilterSpec,
  savedViewId: r.savedViewId,
  linkedResourceId: r.linkedResourceId,
  linkedResourceVersionId: r.linkedResourceVersionId,
  linkedAnnouncementId: r.linkedAnnouncementId,
  alsoPublishAnnouncement: r.alsoPublishAnnouncement,
  replyToEmail: r.replyToEmail,
  ignoreFrequencyCap: r.ignoreFrequencyCap,
  status: r.status as EmailCampaignStatus,
  pausedReason: r.pausedReason,
  scheduledAt: iso(r.scheduledAt),
  startedAt: iso(r.startedAt),
  completedAt: iso(r.completedAt),
  createdBy: r.createdBy,
  approvedBy: r.approvedBy,
  approvedAt: iso(r.approvedAt),
  proposalId: r.proposalId,
  recipientCount: r.recipientCount,
  sentCount: r.sentCount,
  failedCount: r.failedCount,
  suppressedCount: r.suppressedCount,
  createdAt: isoNow(r.createdAt),
  updatedAt: isoNow(r.updatedAt),
});

export const enrollmentDto = (r: EnrollmentRow): EmailFlowEnrollmentDto => ({
  id: r.id,
  flowId: r.flowId,
  triggerEntityId: r.triggerEntityId,
  recipientEmail: r.recipientEmail,
  appUserId: r.appUserId,
  orgId: r.orgId,
  status: r.status as EmailFlowEnrollmentStatus,
  currentStepIndex: r.currentStepIndex,
  nextRunAt: iso(r.nextRunAt),
  stoppedReason: r.stoppedReason,
  enrolledAt: isoNow(r.enrolledAt),
  updatedAt: isoNow(r.updatedAt),
});

export const consentEventDto = (r: ConsentRow): EmailConsentEventDto => ({
  id: r.id,
  emailHash: r.emailHash,
  appUserId: r.appUserId,
  email: r.email,
  topic: r.topic as EmailTopic | "*",
  action: r.action as EmailConsentAction,
  legalBasis: r.legalBasis as EmailLegalBasis,
  source: r.source,
  wordingVersion: r.wordingVersion,
  createdAt: isoNow(r.createdAt),
});

export const suppressionDto = (r: SuppressionRow): EmailSuppressionDto => ({
  emailHash: r.emailHash,
  reason: r.reason as EmailSuppressionReason,
  provider: r.provider,
  diagnostic: r.diagnostic,
  softBounceCount: r.softBounceCount,
  createdAt: isoNow(r.createdAt),
});

export const sendDto = (r: SendRow): EmailSendDto => ({
  id: r.id,
  idempotencyKey: r.idempotencyKey,
  campaignId: r.campaignId,
  flowId: r.flowId,
  flowEnrollmentId: r.flowEnrollmentId,
  stepIndex: r.stepIndex,
  recipientEmail: r.recipientEmail,
  appUserId: r.appUserId,
  orgId: r.orgId,
  messageClass: r.messageClass as EmailMessageClass,
  topic: r.topic as EmailTopic | null,
  locale: r.locale,
  subject: r.subject,
  status: r.status as EmailSendStatus,
  provider: r.provider,
  providerMessageId: r.providerMessageId,
  errorMessage: r.errorMessage,
  sentAt: iso(r.sentAt),
  createdAt: isoNow(r.createdAt),
});

const count = sql<number>`count(*)::int`;
const chunked = <T>(items: readonly T[], size = 5000): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const list = (values: readonly string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

// ── audience candidates ───────────────────────────────────────────────────────

/** One person an audience could include, with the facts the policy needs to decide. */
export interface AudienceCandidate {
  readonly email: string;
  readonly name: string | null;
  readonly firstName: string | null;
  readonly appUserId: string | null;
  readonly orgId: string | null;
  readonly orgName: string | null;
  readonly locale: string;
  readonly source: RecipientSource;
  readonly orgTier: string | null;
  readonly orgBillingStatus: string | null;
  /** "none": the person has no account (a data room contact, a billing address). */
  readonly accountState: "active" | "inactive" | "none";
  readonly isStaff: boolean;
  readonly isDemoOrg: boolean;
  readonly accountOwnerName: string | null;
  readonly accountOwnerEmail: string | null;
}

type CandidateRow = {
  email: string | null;
  name: string | null;
  first_name: string | null;
  app_user_id: string | null;
  org_id: string | null;
  org_name: string | null;
  language: string | null;
  source: RecipientSource;
  tier: string | null;
  billing_status: string | null;
  account_state: "active" | "inactive" | "none";
  is_staff: boolean | null;
  is_demo: boolean | null;
  owner_name: string | null;
  owner_email: string | null;
};

const candidateOf = (r: CandidateRow): AudienceCandidate => ({
  email: r.email ?? "",
  name: r.name,
  firstName: r.first_name ?? r.name?.split(/\s+/)[0] ?? null,
  appUserId: r.app_user_id,
  orgId: r.org_id,
  orgName: r.org_name,
  locale: resolveLocale(r.language),
  source: r.source,
  orgTier: r.tier,
  orgBillingStatus: r.billing_status,
  accountState: r.account_state,
  isStaff: r.is_staff === true,
  isDemoOrg: r.is_demo === true,
  accountOwnerName: r.owner_name,
  accountOwnerEmail: r.owner_email,
});

/** Each live organisation with its plan, its account owner at dembrane and whether it is a demo. */
const ORG_CTX = sql`
  select o.id, o.name, o.account_stage, o.created_at, ba.tier, ba.status as billing_status,
    ba.tier_expires_at, ba.billing_account_id,
    mgr.display_name as owner_name, lower(btrim(mgr.email)) as owner_email,
    (
      exists (select 1 from account_demo d where d.org_id = o.id)
      or lower(btrim(o.name)) like '%(sample)'
      or lower(btrim(o.name)) like '%(demo)'
      or (
        exists (
          select 1 from workspace w
          join project p on p.workspace_id = w.id
          where w.org_id = o.id and p.is_sample = true
        )
        and not exists (
          select 1 from workspace w
          join project p on p.workspace_id = w.id
          where w.org_id = o.id and p.is_sample = false
        )
      )
    ) as is_demo
  from org o
  left join lateral (
    select b.id as billing_account_id, b.tier, b.status, b.account_manager_id, b.tier_expires_at
    from billing_account b
    where b.org_id = o.id and b.deleted_at is null
    order by (b.tier <> 'free') desc, b.created_at asc nulls last
    limit 1) ba on true
  left join app_user mgr on mgr.id = ba.account_manager_id
  where o.deleted_at is null`;

/** The account behind an app_user alias "u": identity, language, state and whether it is staff. */
const PERSON_JOINS = sql`
  left join directus_users du on du.id = u.directus_user_id
  left join directus_roles dr on dr.id = du.role
  left join auth_user au on au.id = u.directus_user_id`;
const ACCOUNT_STATE = sql`case when u.id is null then 'none'
  when coalesce(du.status, 'active') = 'active' and coalesce(au.email_verified, false) then 'active'
  else 'inactive' end`;
const IS_STAFF = sql`coalesce(dr.name = 'Administrator', false)`;
const ORG_COLS = sql`c.id as org_id, c.name as org_name, c.tier, c.billing_status, c.is_demo,
  c.owner_name, c.owner_email`;

/**
 * The active membership a data room row (alias "p") is about, as the room itself reads it:
 * by app user, or by address on a row without one. `extra` narrows the membership.
 */
const roomRowMembership = (extra: SQL = sql``) => sql`exists (
  select 1 from org_membership rm
  join app_user ru on ru.id = rm.user_id
  left join auth_user rau on rau.id = ru.directus_user_id
  where rm.org_id = p.org_id and rm.deleted_at is null ${extra}
    and (ru.id = p.app_user_id or (p.app_user_id is null
      and lower(btrim(coalesce(rau.email, ru.email))) = lower(btrim(p.email)))))`;

/**
 * A data room row (alias "p") of someone who is in the room: let in by an invitation
 * (access_granted_at), or in by their role in the organisation (owner, admin, billing),
 * whose row then only holds labels. A row with neither is a contact dembrane only knows
 * about, typed in by staff or carried over from a CRM. Nobody invited them, so no audience
 * reaches them through the room, whatever the message class: a service notice asks no consent.
 */
const IN_ROOM = sql`(p.access_granted_at is not null
  or ${roomRowMembership(sql`and rm.role in ('owner', 'admin', 'billing')`)})`;

/**
 * When deal "d" was won: the newest "deal.won" event on the organisation's timeline, which
 * the deal service writes when a deal is made as won or moved to won (DEAL_WON_EVENT in
 * accounts/src/crm-deals-storage.ts). Null for a deal that was never won there. Never the
 * deal's updated_at: every edit of a won deal moves that, and an import writes won deals by
 * the hundred, none of which anybody signed today.
 */
const DEAL_WON_AT = sql`(select max(e.created_at) from account_event e
  where e.org_id = d.org_id and e.type = 'deal.won' and e.subject_type = 'deal'
    and e.subject_id = d.id::text)`;

const licenceStatus = (nowIso: string) => sql`coalesce((
  select case when l.status = 'revoked' then 'revoked'
    when l.expires_at is not null and l.expires_at < ${nowIso}::timestamptz then 'expired'
    when l.expires_at is not null and l.expires_at < ${nowIso}::timestamptz + interval '60 days' then 'expiring_60d'
    else 'active' end
  from training_license l where l.app_user_id = u.id
  order by l.expires_at desc nulls first limit 1), 'none')`;

/**
 * Everyone the filter names, before any consent or suppression rule: the policy decides
 * who of them may be written to. Governance contacts (the billing address, a workspace's
 * data owner) are added only when asked, which only a service notice does. Data room people
 * are the people in a room (IN_ROOM), never every row the room's table holds.
 */
export async function audienceCandidates(
  conn: Conn,
  f: AudienceFilterSpec,
  nowIso: string,
  onlyEmail?: string,
): Promise<AudienceCandidate[]> {
  const org: SQL[] = [];
  if (f.orgStages?.length) org.push(sql`c.account_stage in (${list(f.orgStages)})`);
  if (f.tiers?.length) org.push(sql`c.tier in (${list(f.tiers)})`);
  if (f.billingStatuses?.length) org.push(sql`c.billing_status in (${list(f.billingStatuses)})`);
  if (f.orgIds?.length) org.push(sql`c.id::text in (${list(f.orgIds)})`);
  if (f.search) org.push(sql`c.name ilike ${`%${escapeIlike(f.search)}%`} escape '!'`);
  if (f.dealStages?.length)
    org.push(
      sql`exists (select 1 from account_deal d where d.org_id = c.id and d.stage in (${list(f.dealStages)}))`,
    );
  const person: SQL[] = [];
  if (f.lastActiveWithinDays)
    person.push(
      sql`du.last_access >= ${nowIso}::timestamptz - make_interval(days => ${f.lastActiveWithinDays})`,
    );
  if (f.inactiveForDays)
    person.push(
      sql`(du.last_access is null or du.last_access < ${nowIso}::timestamptz - make_interval(days => ${f.inactiveForDays}))`,
    );
  if (f.licenceStatuses?.length)
    person.push(sql`${licenceStatus(nowIso)} in (${list(f.licenceStatuses)})`);
  const where = (...extra: SQL[]) => {
    const all = [...org, ...extra];
    return all.length ? sql`and ${sql.join(all, sql` and `)}` : sql``;
  };

  const parts: SQL[] = [];
  if (f.base === "org_members" || f.base === "both")
    parts.push(sql`
      select lower(btrim(coalesce(au.email, u.email))) as email,
        nullif(btrim(coalesce(u.display_name, au.name)), '') as name,
        nullif(btrim(du.first_name), '') as first_name, u.id as app_user_id, ${ORG_COLS},
        du.language, 'org_membership' as source, ${ACCOUNT_STATE} as account_state,
        ${IS_STAFF} as is_staff
      from org_membership m
      join org_ctx c on c.id = m.org_id
      join app_user u on u.id = m.user_id
      ${PERSON_JOINS}
      where m.deleted_at is null
        ${where(...person, ...(f.orgRoles?.length ? [sql`m.role in (${list(f.orgRoles)})`] : []))}`);
  if (f.base === "room_people" || f.base === "both")
    parts.push(sql`
      select lower(btrim(p.email)) as email,
        nullif(btrim(coalesce(u.display_name, p.name)), '') as name,
        nullif(btrim(du.first_name), '') as first_name, p.app_user_id, ${ORG_COLS},
        du.language, 'account_room_person' as source, ${ACCOUNT_STATE} as account_state,
        ${IS_STAFF} as is_staff
      from account_room_person p
      join org_ctx c on c.id = p.org_id
      left join app_user u on u.id = p.app_user_id
      ${PERSON_JOINS}
      where ${IN_ROOM}
        ${where(...(f.roomLabels?.length ? [sql`p.labels && array[${list(f.roomLabels)}]::text[]`] : []))}`);
  if (f.base === "training_attendees")
    parts.push(sql`
      select lower(btrim(coalesce(au.email, u.email, a.email))) as email,
        nullif(btrim(coalesce(u.display_name, a.name)), '') as name,
        nullif(btrim(du.first_name), '') as first_name, a.app_user_id, ${ORG_COLS},
        du.language, 'training_attendance' as source, ${ACCOUNT_STATE} as account_state,
        ${IS_STAFF} as is_staff
      from training_attendance a
      join training_session s on s.id = a.session_id
      left join org_ctx c on c.id = coalesce(a.org_id, s.org_id)
      left join app_user u on u.id = a.app_user_id
      ${PERSON_JOINS}
      where true
        ${where(
          ...person,
          ...(f.trainingSessionIds?.length
            ? [sql`a.session_id::text in (${list(f.trainingSessionIds)})`]
            : []),
          ...(f.trainingOfferingIds?.length
            ? [sql`s.offering_id::text in (${list(f.trainingOfferingIds)})`]
            : []),
          ...(f.trainingAttendanceStatuses?.length
            ? [sql`a.status in (${list(f.trainingAttendanceStatuses)})`]
            : []),
        )}`);
  if (f.includeGovernanceContacts) {
    const none = sql`null::text as name, null::text as first_name, null::uuid as app_user_id`;
    const tail = sql`null::text as language`;
    parts.push(sql`
      select lower(btrim(b.billing_email)) as email, ${none}, ${ORG_COLS}, ${tail},
        'billing_contact' as source, 'none' as account_state, false as is_staff
      from billing_account b
      join org_ctx c on c.id = b.org_id
      where b.deleted_at is null and b.billing_email is not null ${where()}`);
    parts.push(sql`
      select lower(btrim(w.data_owner_email)) as email, ${none}, ${ORG_COLS}, ${tail},
        'data_owner' as source, 'none' as account_state, false as is_staff
      from workspace w
      join org_ctx c on c.id = w.org_id
      where w.deleted_at is null and w.data_owner_email is not null ${where()}`);
  }
  if (!parts.length) return [];
  const rows = await conn.execute<CandidateRow>(sql`
    with org_ctx as (${ORG_CTX})
    select * from (${sql.join(parts, sql` union all `)}) cand
    where email is not null and email <> ''
      ${onlyEmail ? sql`and email = ${onlyEmail.trim().toLowerCase()}` : sql``}
    order by email, source`);
  const out = [...rows].map(candidateOf);
  return f.locales?.length ? out.filter((c) => f.locales?.includes(c.locale)) : out;
}

/** Every way one address is known as a member or a data room contact, for a preview "as" them. */
export function candidatesByEmail(
  conn: Conn,
  email: string,
  nowIso: string,
): Promise<AudienceCandidate[]> {
  return audienceCandidates(conn, { base: "both" }, nowIso, email);
}

export async function suppressionsByHash(
  conn: Conn,
  hashes: readonly string[],
): Promise<Map<string, EmailSuppressionReason>> {
  const out = new Map<string, EmailSuppressionReason>();
  for (const part of chunked([...new Set(hashes)])) {
    const rows = await conn
      .select({ hash: email_suppression.emailHash, reason: email_suppression.reason })
      .from(email_suppression)
      .where(inArray(email_suppression.emailHash, part));
    for (const r of rows) out.set(r.hash, r.reason as EmailSuppressionReason);
  }
  return out;
}

export interface SubscriptionState {
  readonly status: "subscribed" | "unsubscribed";
  readonly legalBasis: EmailLegalBasis;
  readonly updatedAt: string;
}

/** Where each address stands on each topic: email, then topic. */
export async function subscriptionsByEmail(
  conn: Conn,
  emails: readonly string[],
): Promise<Map<string, Map<EmailTopic, SubscriptionState>>> {
  const out = new Map<string, Map<EmailTopic, SubscriptionState>>();
  for (const part of chunked([...new Set(emails)])) {
    const rows = await conn
      .select()
      .from(email_subscription)
      .where(inArray(email_subscription.emailLower, part));
    for (const r of rows) {
      const topics = out.get(r.emailLower) ?? new Map<EmailTopic, SubscriptionState>();
      topics.set(r.topic as EmailTopic, {
        status: r.status as "subscribed" | "unsubscribed",
        legalBasis: r.legalBasis as EmailLegalBasis,
        updatedAt: isoNow(r.updatedAt),
      });
      out.set(r.emailLower, topics);
    }
  }
  return out;
}

/** Marketing emails each address was sent since a moment, for the rolling frequency cap. */
export async function marketingSentSince(
  conn: Conn,
  hashes: readonly string[],
  sinceIso: string,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const part of chunked([...new Set(hashes)])) {
    const rows = await conn.execute<{ email_hash: string; n: number }>(sql`
      select email_hash, count(*)::int as n from email_send
      where status = 'sent' and message_class = 'marketing'
        and sent_at >= ${sinceIso}::timestamptz and email_hash in (${list(part)})
      group by email_hash`);
    for (const r of rows) out.set(r.email_hash, Number(r.n));
  }
  return out;
}

// ── consent, subscriptions and suppression ────────────────────────────────────

export interface ConsentWrite {
  readonly emailLower: string;
  readonly emailHash: string;
  readonly appUserId?: string | null;
  readonly topic: EmailTopic | "*";
  readonly action: EmailConsentAction;
  readonly legalBasis: EmailLegalBasis;
  readonly source: string;
  readonly wordingVersion?: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly metadata?: Record<string, unknown>;
  /** False where the address itself must not be kept (a suppression import). */
  readonly storeEmail?: boolean;
}

/** Appends one line to the consent ledger and returns its id. */
export async function insertConsentEvent(conn: Conn, w: ConsentWrite, now: Date): Promise<string> {
  const id = newId();
  await conn.insert(email_consent_event).values({
    id,
    emailHash: w.emailHash,
    appUserId: w.appUserId ?? null,
    email: w.storeEmail === false ? null : w.emailLower,
    topic: w.topic,
    action: w.action,
    legalBasis: w.legalBasis,
    source: w.source,
    wordingVersion: w.wordingVersion ?? null,
    ipAddress: w.ipAddress ?? null,
    userAgent: w.userAgent?.slice(0, 500) ?? null,
    metadata: w.metadata ?? {},
    createdAt: now,
  });
  return id;
}

export async function setSubscription(
  conn: Conn,
  s: {
    readonly emailLower: string;
    readonly emailHash: string;
    readonly appUserId?: string | null;
    readonly topic: EmailTopic;
    readonly status: "subscribed" | "unsubscribed";
    readonly legalBasis: EmailLegalBasis;
    readonly locale?: string | null;
    readonly lastEventId: string;
  },
  now: Date,
): Promise<void> {
  const values = {
    emailLower: s.emailLower,
    topic: s.topic,
    emailHash: s.emailHash,
    appUserId: s.appUserId ?? null,
    status: s.status,
    legalBasis: s.legalBasis,
    locale: s.locale ?? null,
    lastEventId: s.lastEventId,
    updatedAt: now,
  };
  await conn
    .insert(email_subscription)
    .values(values)
    .onConflictDoUpdate({
      target: [email_subscription.emailLower, email_subscription.topic],
      set: {
        status: values.status,
        legalBasis: values.legalBasis,
        lastEventId: values.lastEventId,
        updatedAt: now,
        ...(s.appUserId && { appUserId: s.appUserId }),
        ...(s.locale && { locale: s.locale }),
      },
    });
}

/** Every existing topic row of an address becomes unsubscribed (an import, a suppression). */
export async function unsubscribeExisting(
  conn: Conn,
  emailHash: string,
  lastEventId: string,
  now: Date,
): Promise<void> {
  await conn
    .update(email_subscription)
    .set({ status: "unsubscribed", lastEventId, updatedAt: now })
    .where(
      and(eq(email_subscription.emailHash, emailHash), eq(email_subscription.status, "subscribed")),
    );
}

/** How strong a reason is: a stronger one replaces a weaker one, never the other way round. */
const RANK = sql`case excluded.reason when 'erasure' then 5 when 'complaint' then 4
  when 'hard_bounce' then 3 when 'admin' then 2 else 1 end`;
const RANK_HELD = sql`case ${email_suppression.reason} when 'erasure' then 5 when 'complaint' then 4
  when 'hard_bounce' then 3 when 'admin' then 2 else 1 end`;

/** Bounce texts quote the address that bounced; the suppression list keeps none. */
export const withoutAddresses = (text: string | null | undefined): string | null =>
  text
    ? text
        .replace(/[^\s<>()[\]",;:]+/g, (word) => (word.includes("@") ? "[address]" : word))
        .slice(0, 500)
    : null;

/**
 * Puts an address (by hash) on the suppression list. "added": it was not there; "raised":
 * it was there for a weaker reason, now this one; "kept": the reason it had stands, so an
 * unsubscribe never turns a hard bounce into something a later opt-in can lift.
 */
export async function suppress(
  conn: Conn,
  s: {
    readonly emailHash: string;
    readonly reason: EmailSuppressionReason;
    readonly provider?: string | null;
    readonly providerEventId?: string | null;
    readonly diagnostic?: string | null;
    readonly softBounceCount?: number;
  },
  now: Date,
): Promise<"added" | "raised" | "kept"> {
  const rows = await conn
    .insert(email_suppression)
    .values({
      emailHash: s.emailHash,
      reason: s.reason,
      provider: s.provider ?? null,
      providerEventId: s.providerEventId ?? null,
      diagnostic: withoutAddresses(s.diagnostic),
      softBounceCount: s.softBounceCount ?? 0,
      createdAt: now,
    })
    .onConflictDoUpdate({
      target: email_suppression.emailHash,
      set: {
        reason: sql`excluded.reason`,
        provider: sql`excluded.provider`,
        providerEventId: sql`excluded.provider_event_id`,
        diagnostic: sql`excluded.diagnostic`,
      },
      setWhere: sql`${RANK} > ${RANK_HELD}`,
    })
    .returning({ added: sql<boolean>`xmax = 0` });
  return rows[0] ? (rows[0].added ? "added" : "raised") : "kept";
}

/**
 * Suppresses a batch of addresses (by hash) in three statements, whatever its size: the
 * list itself, one ledger line without the address for each hash that was added or raised,
 * and the topic rows those hashes still had as subscribed. A hash that was there already for
 * this or a stronger reason is left alone and gets no ledger line. Answers the hashes that
 * changed. Every hash is in the batch once: one statement cannot change a row twice.
 */
export async function suppressImported(
  conn: Conn,
  rows: readonly {
    readonly emailHash: string;
    readonly reason: EmailSuppressionReason;
    readonly action: EmailConsentAction;
    readonly legalBasis: EmailLegalBasis;
  }[],
  by: { readonly provider: string; readonly source: string },
  now: Date,
): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const changed = await conn
    .insert(email_suppression)
    .values(
      rows.map((r) => ({
        emailHash: r.emailHash,
        reason: r.reason,
        provider: by.provider,
        createdAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: email_suppression.emailHash,
      set: {
        reason: sql`excluded.reason`,
        provider: sql`excluded.provider`,
        providerEventId: sql`excluded.provider_event_id`,
        diagnostic: sql`excluded.diagnostic`,
      },
      setWhere: sql`${RANK} > ${RANK_HELD}`,
    })
    .returning({ hash: email_suppression.emailHash });
  const hashes = new Set(changed.map((c) => c.hash));
  const lines = rows
    .filter((r) => hashes.has(r.emailHash))
    .map((r) => ({
      id: newId(),
      emailHash: r.emailHash,
      // An import is hashed: the addresses in the file are kept nowhere.
      email: null,
      topic: "*",
      action: r.action,
      legalBasis: r.legalBasis,
      source: by.source,
      createdAt: now,
    }));
  if (!lines.length) return hashes;
  await conn.insert(email_consent_event).values(lines);
  await conn.execute(sql`
    update email_subscription s
    set status = 'unsubscribed', last_event_id = v.event_id::uuid,
      updated_at = ${now.toISOString()}::timestamptz
    from (values ${sql.join(
      lines.map((l) => sql`(${l.emailHash}, ${l.id})`),
      sql`, `,
    )}) as v(email_hash, event_id)
    where s.email_hash = v.email_hash and s.status = 'subscribed'`);
  return hashes;
}

/**
 * One writer at a time for an address, until the transaction ends. A person's choice and
 * their erasure both take it, so a line that names the address is never written beside the
 * erasure that removes it: one of the two waits and sees what the other did.
 */
export async function lockAddress(conn: Pick<Tx, "execute">, emailHash: string): Promise<void> {
  await conn.execute(sql`select pg_advisory_xact_lock(hashtextextended(${emailHash}, 0))`);
}

/**
 * True when the consent ledger already holds a line for this provider event.
 * ponytail: read by a JSON key with no index, once per unsubscribe a provider reports. Those
 * are rare (the provider's own unsubscribe links are switched off); an index on
 * metadata->>'provider_event_id' if they ever are not.
 */
export async function providerEventSeen(conn: Conn, eventId: string): Promise<boolean> {
  const rows = await conn.execute(sql`
    select 1 from email_consent_event
    where metadata->>'provider_event_id' = ${eventId} limit 1`);
  return [...rows].length > 0;
}

/** Lifts "unsubscribed from everything", and only that: a bounce, complaint or erasure stays. */
export async function liftUnsubscribeAll(conn: Conn, emailHash: string): Promise<void> {
  await conn
    .delete(email_suppression)
    .where(
      and(
        eq(email_suppression.emailHash, emailHash),
        eq(email_suppression.reason, "unsubscribe_all"),
      ),
    );
}

/** The newest wording of each optional topic a person can agree to, by topic. */
export async function explicitWordings(conn: Conn): Promise<Map<string, string>> {
  const rows = await conn
    .select({ version: email_consent_wording.version, topic: email_consent_wording.topic })
    .from(email_consent_wording)
    .where(eq(email_consent_wording.legalBasis, "explicit_consent"))
    .orderBy(asc(email_consent_wording.createdAt), asc(email_consent_wording.version));
  return new Map(rows.map((r) => [r.topic, r.version]));
}

/** Every consent wording on record, oldest first: the last of a topic is its newest. */
export async function consentWordings(
  conn: Conn,
): Promise<{ version: string; topic: string; legalBasis: string }[]> {
  return conn
    .select({
      version: email_consent_wording.version,
      topic: email_consent_wording.topic,
      legalBasis: email_consent_wording.legalBasis,
    })
    .from(email_consent_wording)
    .orderBy(asc(email_consent_wording.createdAt), asc(email_consent_wording.version));
}

export async function wordingExists(conn: Conn, version: string): Promise<boolean> {
  const [row] = await conn
    .select({ version: email_consent_wording.version })
    .from(email_consent_wording)
    .where(eq(email_consent_wording.version, version))
    .limit(1);
  return Boolean(row);
}

export async function listConsentEvents(
  conn: Conn,
  f: {
    emailHash?: string | undefined;
    topic?: string | undefined;
    action?: string | undefined;
    limit: number;
    offset: number;
  },
) {
  const where = and(
    f.emailHash ? eq(email_consent_event.emailHash, f.emailHash) : undefined,
    f.topic ? eq(email_consent_event.topic, f.topic) : undefined,
    f.action ? eq(email_consent_event.action, f.action) : undefined,
  );
  const rows = await conn
    .select()
    .from(email_consent_event)
    .where(where)
    .orderBy(desc(email_consent_event.createdAt), desc(email_consent_event.id))
    .limit(f.limit)
    .offset(f.offset);
  const [total] = await conn.select({ n: count }).from(email_consent_event).where(where);
  return { events: rows.map(consentEventDto), total: total?.n ?? 0 };
}

export async function listSuppressions(
  conn: Conn,
  f: { reason?: string | undefined; limit: number; offset: number },
) {
  const where = f.reason ? eq(email_suppression.reason, f.reason) : undefined;
  const rows = await conn
    .select()
    .from(email_suppression)
    .where(where)
    .orderBy(desc(email_suppression.createdAt), asc(email_suppression.emailHash))
    .limit(f.limit)
    .offset(f.offset);
  const [total] = await conn.select({ n: count }).from(email_suppression).where(where);
  const byReason = await conn
    .select({ reason: email_suppression.reason, n: count })
    .from(email_suppression)
    .groupBy(email_suppression.reason);
  const countsByReason = Object.fromEntries(
    EMAIL_SUPPRESSION_REASONS.map((r) => [r, byReason.find((x) => x.reason === r)?.n ?? 0]),
  ) as Record<EmailSuppressionReason, number>;
  return { suppressions: rows.map(suppressionDto), total: total?.n ?? 0, countsByReason };
}

/**
 * The addresses the consent tables know, newest change first: everyone with a topic row,
 * and everyone the ledger still names.
 */
export async function contactEmails(
  conn: Conn,
  f: {
    q?: string | undefined;
    topic?: string | undefined;
    status?: string | undefined;
    limit: number;
    offset: number;
  },
): Promise<{ emails: { email: string; appUserId: string | null }[]; total: number }> {
  const q = f.q?.trim().toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const topicRule =
    f.topic && f.status
      ? f.status === "unset"
        ? sql`and not exists (select 1 from email_subscription s where s.email_lower = k.email and s.topic = ${f.topic})`
        : sql`and exists (select 1 from email_subscription s where s.email_lower = k.email and s.topic = ${f.topic} and s.status = ${f.status})`
      : f.topic
        ? sql`and exists (select 1 from email_subscription s where s.email_lower = k.email and s.topic = ${f.topic})`
        : sql``;
  const known = sql`
    select email, max(app_user_id::text) as app_user_id, max(changed_at) as changed_at from (
      select email_lower as email, app_user_id, updated_at as changed_at from email_subscription
      union all
      select lower(email), app_user_id, created_at from email_consent_event where email is not null
    ) x group by email`;
  const where = sql`where true ${like ? sql`and k.email like ${like}` : sql``} ${topicRule}`;
  const rows = await conn.execute<{ email: string; app_user_id: string | null }>(sql`
    select k.email, k.app_user_id from (${known}) k ${where}
    order by k.changed_at desc, k.email limit ${f.limit} offset ${f.offset}`);
  const [total] = await conn.execute<{ n: number }>(
    sql`select count(*)::int as n from (${known}) k ${where}`,
  );
  return {
    emails: [...rows].map((r) => ({ email: r.email, appUserId: r.app_user_id })),
    total: Number(total?.n ?? 0),
  };
}

export async function recentSendCounts(
  conn: Conn,
  hashes: readonly string[],
  sinceIso: string,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!hashes.length) return out;
  const rows = await conn.execute<{ email_hash: string; n: number }>(sql`
    select email_hash, count(*)::int as n from email_send
    where created_at >= ${sinceIso}::timestamptz and email_hash in (${list(hashes)})
    group by email_hash`);
  for (const r of rows) out.set(r.email_hash, Number(r.n));
  return out;
}

// ── campaigns ─────────────────────────────────────────────────────────────────

export async function listCampaigns(
  conn: Conn,
  f: {
    status?: string | undefined;
    messageClass?: string | undefined;
    limit: number;
    offset: number;
  },
) {
  const where = and(
    f.status ? eq(email_campaign.status, f.status) : undefined,
    f.messageClass ? eq(email_campaign.messageClass, f.messageClass) : undefined,
  );
  const rows = await conn
    .select()
    .from(email_campaign)
    .where(where)
    .orderBy(desc(email_campaign.updatedAt), desc(email_campaign.id))
    .limit(f.limit)
    .offset(f.offset);
  const [total] = await conn.select({ n: count }).from(email_campaign).where(where);
  return { campaigns: rows.map(campaignDto), total: total?.n ?? 0 };
}

export async function getCampaign(conn: Conn, id: string): Promise<CampaignRow | null> {
  const [row] = await conn.select().from(email_campaign).where(eq(email_campaign.id, id)).limit(1);
  return row ?? null;
}

/** Serialize an audience decision with concurrent delivery, pause and cancellation. */
export async function lockCampaign(tx: Tx, id: string, mode: "update" | "share" = "update") {
  const [row] = await tx.select().from(email_campaign).where(eq(email_campaign.id, id)).for(mode);
  return row ?? null;
}

export async function insertCampaign(
  conn: Conn,
  values: typeof email_campaign.$inferInsert,
): Promise<CampaignRow> {
  const [row] = await conn.insert(email_campaign).values(values).returning();
  if (!row) throw new Error("email_campaign insert returned no row");
  return row;
}

/** Updates a campaign that is still in one of the given states; null when it has moved on. */
export async function updateCampaign(
  conn: Conn,
  id: string,
  from: readonly EmailCampaignStatus[],
  patch: Partial<typeof email_campaign.$inferInsert>,
  now: Date,
): Promise<CampaignRow | null> {
  const [row] = await conn
    .update(email_campaign)
    .set({ ...patch, updatedAt: now })
    .where(and(eq(email_campaign.id, id), inArray(email_campaign.status, [...from])))
    .returning();
  return row ?? null;
}

export async function deleteDraftCampaign(conn: Conn, id: string): Promise<boolean> {
  const rows = await conn
    .delete(email_campaign)
    .where(and(eq(email_campaign.id, id), eq(email_campaign.status, "draft")))
    .returning({ id: email_campaign.id });
  return rows.length > 0;
}

export async function sendsSummary(
  conn: Conn,
  campaignId: string,
): Promise<Record<EmailSendStatus, number>> {
  const rows = await conn
    .select({ status: email_send.status, n: count })
    .from(email_send)
    .where(eq(email_send.campaignId, campaignId))
    .groupBy(email_send.status);
  return Object.fromEntries(
    EMAIL_SEND_STATUSES.map((s) => [s, rows.find((r) => r.status === s)?.n ?? 0]),
  ) as Record<EmailSendStatus, number>;
}

export async function listSends(
  conn: Conn,
  f: { campaignId: string; status?: string | undefined; limit: number; offset: number },
) {
  const where = and(
    eq(email_send.campaignId, f.campaignId),
    f.status ? eq(email_send.status, f.status) : undefined,
  );
  const rows = await conn
    .select()
    .from(email_send)
    .where(where)
    .orderBy(desc(email_send.createdAt), asc(email_send.id))
    .limit(f.limit)
    .offset(f.offset);
  const [total] = await conn.select({ n: count }).from(email_send).where(where);
  return { sends: rows.map(sendDto), total: total?.n ?? 0 };
}

/** A signed-in person's own address, name and language: a test send to self, their preferences. */
export async function userIdentity(
  conn: Conn,
  directusUserId: string,
): Promise<{ email: string; name: string | null; language: string | null } | null> {
  const [row] = await conn.execute<{
    email: string | null;
    name: string | null;
    language: string | null;
  }>(sql`
    select lower(btrim(du.email)) as email,
      nullif(btrim(concat_ws(' ', du.first_name, du.last_name)), '') as name, du.language
    from directus_users du where du.id = ${directusUserId}::uuid limit 1`);
  return row?.email ? { email: row.email, name: row.name, language: row.language } : null;
}

export async function insertProposal(
  conn: Conn,
  p: {
    readonly id: string;
    readonly title: string;
    readonly summary: string;
    readonly payload: Record<string, unknown>;
  },
  now: Date,
): Promise<void> {
  await conn.insert(staff_proposal).values({
    id: p.id,
    source: "staff",
    kind: "email_campaign_send",
    title: p.title,
    summary: p.summary,
    payload: p.payload,
    status: "pending",
    createdAt: now,
  });
}

/** Settles the approval request shown in triage; the campaign row is what authorises a send. */
export async function decideProposal(
  conn: Conn,
  id: string,
  status: "approved" | "dismissed",
  by: string,
  now: Date,
): Promise<void> {
  await conn
    .update(staff_proposal)
    .set({ status, decidedBy: by, decidedAt: now })
    .where(and(eq(staff_proposal.id, id), eq(staff_proposal.status, "pending")));
}

export interface ResourceVersionForDraft {
  readonly resourceId: string;
  readonly slug: string;
  readonly resourceType: string;
  readonly visibility: string;
  readonly versions: {
    readonly id: string;
    readonly locale: string;
    readonly version: string;
    readonly title: string;
    readonly summary: string;
    readonly releaseNotes: string;
    readonly effectiveDate: string | null;
  }[];
}

/**
 * A resource and the version to announce in each language: the one asked for (with the
 * same version number in the other languages), or what is published now.
 */
export async function resourceForDraft(
  conn: Conn,
  resourceId: string,
  versionId: string | undefined,
): Promise<ResourceVersionForDraft | null> {
  const rows = await conn.execute<{
    resource_id: string;
    slug: string;
    resource_type: string;
    visibility: string;
    id: string;
    locale: string;
    version: string;
    title: string;
    summary: string;
    release_notes: string;
    effective_date: string | null;
  }>(
    versionId
      ? sql`
        select i.id as resource_id, i.slug, i.resource_type, i.visibility, v.id, v.locale,
          v.version, v.title, v.summary, v.release_notes, v.effective_date::text as effective_date
        from resource_version asked
        join resource_item i on i.id = asked.resource_id
        join resource_version v on v.resource_id = i.id and v.version = asked.version
        where asked.id = ${versionId}::uuid and i.id = ${resourceId}::uuid
        order by (v.id = asked.id) desc, v.locale`
      : sql`
        select i.id as resource_id, i.slug, i.resource_type, i.visibility, v.id, v.locale,
          v.version, v.title, v.summary, v.release_notes, v.effective_date::text as effective_date
        from resource_item i
        join resource_active_pointer p on p.resource_id = i.id
        join resource_version v on v.id = p.current_version_id
        where i.id = ${resourceId}::uuid
        order by (v.locale = 'en') desc, v.locale`,
  );
  const [first] = rows;
  if (!first) return null;
  return {
    resourceId: first.resource_id,
    slug: first.slug,
    resourceType: first.resource_type,
    visibility: first.visibility,
    versions: [...rows].map((r) => ({
      id: r.id,
      locale: r.locale,
      version: r.version,
      title: r.title,
      summary: r.summary,
      releaseNotes: r.release_notes,
      effectiveDate: r.effective_date,
    })),
  };
}

/** The in-app announcement that goes with a campaign, one text per language it has. */
export async function publishAnnouncement(
  conn: Conn,
  a: {
    readonly userId: string;
    readonly texts: readonly { languages_code: string; title: string; message: string }[];
  },
  now: Date,
): Promise<string> {
  const id = newId();
  const nowIso = now.toISOString();
  await conn.insert(announcement).values({
    id,
    level: "info",
    expires_at: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    created_at: nowIso,
    updated_at: nowIso,
    user_created: a.userId,
  });
  if (a.texts.length)
    await conn
      .insert(announcement_translations)
      .values(a.texts.map((t) => ({ announcement_id: id, ...t })));
  return id;
}

// ── the send ledger ───────────────────────────────────────────────────────────

/**
 * Writes ledger rows and returns the ids of the new ones. A row whose idempotency key is
 * already there is skipped: that email exists, whoever asked for it first.
 */
export async function insertSends(
  conn: Conn,
  rows: readonly (typeof email_send.$inferInsert)[],
): Promise<string[]> {
  const out: string[] = [];
  for (const part of chunked(rows, 500)) {
    const made = await conn
      .insert(email_send)
      .values(part)
      .onConflictDoNothing({ target: email_send.idempotencyKey })
      .returning({ id: email_send.id });
    out.push(...made.map((r) => r.id));
  }
  return out;
}

export async function queuedSends(
  conn: Conn,
  where: { campaignId: string } | { flowEnrollmentId: string },
  limit: number,
): Promise<{ id: string; recipientEmail: string | null }[]> {
  return conn
    .select({ id: email_send.id, recipientEmail: email_send.recipientEmail })
    .from(email_send)
    .where(
      and(
        eq(email_send.status, "queued"),
        "campaignId" in where
          ? eq(email_send.campaignId, where.campaignId)
          : eq(email_send.flowEnrollmentId, where.flowEnrollmentId),
      ),
    )
    .orderBy(asc(email_send.createdAt), asc(email_send.id))
    .limit(limit);
}

/**
 * The queued row, locked for this transaction; null when it is gone, no longer queued or
 * another dispatcher holds it. The lock is what keeps two dispatchers from sending one email.
 */
export async function lockQueuedSend(tx: Tx, id: string): Promise<SendRow | null> {
  const [row] = await tx
    .select()
    .from(email_send)
    .where(and(eq(email_send.id, id), eq(email_send.status, "queued")))
    .for("update", { skipLocked: true })
    .limit(1);
  return row ?? null;
}

export async function settleSend(
  conn: Conn,
  id: string,
  patch: {
    readonly status: EmailSendStatus;
    readonly provider?: string | null;
    readonly providerMessageId?: string | null;
    readonly errorMessage?: string | null;
    readonly sentAt?: Date | null;
  },
): Promise<void> {
  await conn
    .update(email_send)
    .set({
      status: patch.status,
      ...(patch.provider !== undefined && { provider: patch.provider }),
      ...(patch.providerMessageId !== undefined && { providerMessageId: patch.providerMessageId }),
      ...(patch.errorMessage !== undefined && { errorMessage: patch.errorMessage?.slice(0, 500) }),
      ...(patch.sentAt !== undefined && { sentAt: patch.sentAt }),
    })
    .where(eq(email_send.id, id));
}

/**
 * Brings a campaign's counters in line with its ledger, and closes it once nothing is
 * queued any more. Counted, never incremented, so running it twice changes nothing.
 */
export async function refreshCampaign(conn: Conn, campaignId: string, now: Date): Promise<void> {
  const nowIso = now.toISOString();
  await conn.execute(sql`
    update email_campaign c set
      sent_count = s.sent, failed_count = s.failed, suppressed_count = s.suppressed,
      status = case when c.status = 'sending' and c.audience_frozen_at is not null and s.queued = 0 then 'sent' else c.status end,
      completed_at = case when c.status = 'sending' and c.audience_frozen_at is not null and s.queued = 0
        then ${nowIso}::timestamptz else c.completed_at end,
      updated_at = ${nowIso}::timestamptz
    from (
      select count(*) filter (where status in ('sent', 'bounced', 'complained'))::int as sent,
        count(*) filter (where status = 'failed')::int as failed,
        count(*) filter (where status = 'suppressed')::int as suppressed,
        count(*) filter (where status = 'queued')::int as queued
      from email_send where campaign_id = ${campaignId}::uuid) s
    where c.id = ${campaignId}::uuid and (c.audience_frozen_at is not null or c.status <> 'sending')`);
}

export async function campaignsDue(conn: Conn, nowIso: string): Promise<CampaignRow[]> {
  return conn
    .select()
    .from(email_campaign)
    .where(
      sql`(${email_campaign.status} = 'scheduled' and ${email_campaign.scheduledAt} <= ${nowIso}::timestamptz) or ${email_campaign.status} = 'sending'`,
    )
    .orderBy(asc(email_campaign.scheduledAt), asc(email_campaign.id));
}

/** The ledger row a delivery event is about, by the id echo sent along or the provider's own. */
export async function sendForEvent(
  conn: Conn,
  e: { sendId?: string | null; providerMessageId?: string | null },
): Promise<SendRow | null> {
  if (e.sendId) {
    const [row] = await conn.select().from(email_send).where(eq(email_send.id, e.sendId)).limit(1);
    if (row) return row;
  }
  if (!e.providerMessageId) return null;
  // SendGrid's event id is the message id with a suffix after the first dot.
  const base = e.providerMessageId.split(".")[0] ?? e.providerMessageId;
  const [row] = await conn
    .select()
    .from(email_send)
    .where(inArray(email_send.providerMessageId, [e.providerMessageId, base]))
    .limit(1);
  return row ?? null;
}

export async function softBounceCount(conn: Conn, emailHash: string): Promise<number> {
  const [row] = await conn
    .select({ n: count })
    .from(email_send)
    .where(
      and(eq(email_send.emailHash, emailHash), sql`${email_send.errorMessage} like 'soft_bounce%'`),
    );
  return row?.n ?? 0;
}

/** What the reputation check reads: delivered, hard bounced and complained, for one campaign. */
export async function campaignReputation(conn: Conn, campaignId: string) {
  const [row] = await conn.execute<{ sent: number; bounced: number; complained: number }>(sql`
    select count(*) filter (where status in ('sent', 'bounced', 'complained'))::int as sent,
      count(*) filter (where status = 'bounced')::int as bounced,
      count(*) filter (where status = 'complained')::int as complained
    from email_send where campaign_id = ${campaignId}::uuid`);
  return {
    sent: Number(row?.sent ?? 0),
    bounced: Number(row?.bounced ?? 0),
    complained: Number(row?.complained ?? 0),
  };
}

export async function deliverability(conn: Conn, sinceIso: string) {
  const [row] = await conn.execute<{
    sent: number;
    bounced: number;
    complained: number;
    suppressed: number;
    paused: number;
  }>(sql`
    select
      (select count(*)::int from email_send where sent_at >= ${sinceIso}::timestamptz
        and status in ('sent', 'bounced', 'complained')) as sent,
      (select count(*)::int from email_send where sent_at >= ${sinceIso}::timestamptz
        and status = 'bounced') as bounced,
      (select count(*)::int from email_send where sent_at >= ${sinceIso}::timestamptz
        and status = 'complained') as complained,
      (select count(*)::int from email_suppression) as suppressed,
      (select count(*)::int from email_campaign where status = 'paused'
        and paused_reason like 'circuit_breaker%') as paused`);
  return {
    sent: Number(row?.sent ?? 0),
    bounced: Number(row?.bounced ?? 0),
    complained: Number(row?.complained ?? 0),
    suppressed: Number(row?.suppressed ?? 0),
    paused: Number(row?.paused ?? 0),
  };
}

// ── flows ─────────────────────────────────────────────────────────────────────

export async function listFlows(conn: Conn): Promise<FlowRow[]> {
  return conn.select().from(email_flow).orderBy(asc(email_flow.id));
}

export async function getFlow(conn: Conn, id: string): Promise<FlowRow | null> {
  const [row] = await conn.select().from(email_flow).where(eq(email_flow.id, id)).limit(1);
  return row ?? null;
}

export async function updateFlow(
  conn: Conn,
  id: string,
  patch: Partial<typeof email_flow.$inferInsert>,
  now: Date,
): Promise<FlowRow | null> {
  const [row] = await conn
    .update(email_flow)
    .set({ ...patch, updatedAt: now })
    .where(eq(email_flow.id, id))
    .returning();
  return row ?? null;
}

export async function flowStats(
  conn: Conn,
  sinceIso: string,
): Promise<Map<string, EmailFlowDto["stats"]>> {
  const rows = await conn.execute<{
    id: string;
    active: number;
    completed: number;
    stopped: number;
    sent: number;
  }>(sql`
    select f.id,
      (select count(*)::int from email_flow_enrollment e where e.flow_id = f.id
        and e.status = 'active') as active,
      (select count(*)::int from email_flow_enrollment e where e.flow_id = f.id
        and e.status = 'completed' and e.updated_at >= ${sinceIso}::timestamptz) as completed,
      (select count(*)::int from email_flow_enrollment e where e.flow_id = f.id
        and e.status = 'stopped' and e.updated_at >= ${sinceIso}::timestamptz) as stopped,
      (select count(*)::int from email_send s where s.flow_id = f.id
        and s.status = 'sent' and s.sent_at >= ${sinceIso}::timestamptz) as sent
    from email_flow f`);
  return new Map(
    [...rows].map((r) => [
      r.id,
      {
        activeEnrollments: Number(r.active),
        completedLast30d: Number(r.completed),
        stoppedLast30d: Number(r.stopped),
        sentLast30d: Number(r.sent),
      },
    ]),
  );
}

export const flowDto = (r: FlowRow, stats: EmailFlowDto["stats"] | undefined): EmailFlowDto => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  description: r.description,
  triggerKind: r.triggerKind as EmailFlowTriggerKind,
  messageClass: r.messageClass as EmailMessageClass,
  topic: r.topic as EmailTopic | null,
  active: r.active,
  activatedAt: iso(r.activatedAt),
  quietHoursTz: r.quietHoursTz,
  quietStartHour: r.quietStartHour,
  quietEndHour: r.quietEndHour,
  maxMarketingPer7d: r.maxMarketingPer7d,
  steps: r.steps as EmailFlowStepSpec[],
  stopConditions: r.stopConditions,
  stats: stats ?? { activeEnrollments: 0, completedLast30d: 0, stoppedLast30d: 0, sentLast30d: 0 },
  createdAt: isoNow(r.createdAt),
  updatedAt: isoNow(r.updatedAt),
});

export async function getEnrollment(conn: Conn, id: string): Promise<EnrollmentRow | null> {
  const [row] = await conn
    .select()
    .from(email_flow_enrollment)
    .where(eq(email_flow_enrollment.id, id))
    .limit(1);
  return row ?? null;
}

export async function listEnrollments(
  conn: Conn,
  f: { flowId: string; status?: string | undefined; limit: number; offset: number },
) {
  const where = and(
    eq(email_flow_enrollment.flowId, f.flowId),
    f.status ? eq(email_flow_enrollment.status, f.status) : undefined,
  );
  const rows = await conn
    .select()
    .from(email_flow_enrollment)
    .where(where)
    .orderBy(desc(email_flow_enrollment.enrolledAt), asc(email_flow_enrollment.id))
    .limit(f.limit)
    .offset(f.offset);
  const [total] = await conn.select({ n: count }).from(email_flow_enrollment).where(where);
  return { enrollments: rows.map(enrollmentDto), total: total?.n ?? 0 };
}

export async function setEnrollment(
  conn: Conn,
  id: string,
  patch: Partial<typeof email_flow_enrollment.$inferInsert>,
  now: Date,
): Promise<EnrollmentRow | null> {
  const [row] = await conn
    .update(email_flow_enrollment)
    .set({ ...patch, updatedAt: now })
    .where(eq(email_flow_enrollment.id, id))
    .returning();
  return row ?? null;
}

/** Enrols a person once per flow and triggering record; false when they already are. */
export async function enroll(
  conn: Conn,
  e: typeof email_flow_enrollment.$inferInsert,
): Promise<boolean> {
  const rows = await conn
    .insert(email_flow_enrollment)
    .values(e)
    .onConflictDoNothing()
    .returning({ id: email_flow_enrollment.id });
  return rows.length > 0;
}

export async function enrolledKeys(conn: Conn, flowId: string): Promise<Set<string>> {
  const rows = await conn
    .select({
      trigger: email_flow_enrollment.triggerEntityId,
      email: email_flow_enrollment.recipientEmail,
    })
    .from(email_flow_enrollment)
    .where(eq(email_flow_enrollment.flowId, flowId));
  return new Set(rows.map((r) => `${r.trigger}\n${r.email}`));
}

/** Active enrolments whose next step is due, oldest first, locked so two ticks never share one. */
export async function dueEnrollments(tx: Tx, nowIso: string, limit: number) {
  return tx
    .select()
    .from(email_flow_enrollment)
    .where(
      sql`${email_flow_enrollment.status} = 'active' and ${email_flow_enrollment.nextRunAt} <= ${nowIso}::timestamptz`,
    )
    .orderBy(asc(email_flow_enrollment.nextRunAt), asc(email_flow_enrollment.id))
    .limit(limit)
    .for("update", { skipLocked: true });
}

/** A record that could start a flow for one person, with the facts the policy needs. */
export interface TriggerCandidate extends AudienceCandidate {
  readonly triggerEntityId: string;
  /** When the triggering thing happened; only later than the flow's activation counts. */
  readonly occurredAt: string;
  /** What a step's "minutes before start" counts back from (a training session's start). */
  readonly anchorAt: string | null;
}

type TriggerRow = CandidateRow & {
  trigger_entity_id: string;
  occurred_at: Date | string;
  anchor_at: Date | string | null;
};

const MANAGERS = sql`m.deleted_at is null and m.role in ('owner', 'admin')`;
const MEMBER_COLS = sql`lower(btrim(coalesce(au.email, u.email))) as email,
  nullif(btrim(coalesce(u.display_name, au.name)), '') as name,
  nullif(btrim(du.first_name), '') as first_name, u.id as app_user_id, ${ORG_COLS},
  du.language, 'org_membership' as source, ${ACCOUNT_STATE} as account_state,
  ${IS_STAFF} as is_staff`;

/**
 * The people a flow's trigger names, for things that happened at or after `sinceIso`. Each
 * kind reads controller records only: organisations, deals, data room people, trainings,
 * plans and licences.
 *
 * For deals and data room people, "happened" is read from a moment that only the thing
 * itself sets, never from the row's created_at or updated_at, which an import or an edit
 * also writes: a deal is won when the deal service says so (DEAL_WON_AT), a person is
 * invited when the room lets them in (access_granted_at). So loading historical deals or
 * contacts starts no flow. Organisations and training registrations are still read by when
 * their row was made.
 */
export async function triggerCandidates(
  conn: Conn,
  kind: EmailFlowTriggerKind,
  sinceIso: string,
  nowIso: string,
): Promise<TriggerCandidate[]> {
  const since = sql`${sinceIso}::timestamptz`;
  const now = sql`${nowIso}::timestamptz`;
  const managersOf = (
    event: SQL,
    entity: SQL,
    occurred: SQL,
    anchor: SQL = sql`null::timestamptz`,
  ) => sql`
    select ${entity} as trigger_entity_id, ${occurred} as occurred_at, ${anchor} as anchor_at,
      ${MEMBER_COLS}
    from ${event}
    join org_membership m on m.org_id = c.id and ${MANAGERS}
    join app_user u on u.id = m.user_id
    ${PERSON_JOINS}`;
  let query: SQL;
  switch (kind) {
    case "org_created":
      query = sql`${managersOf(sql`org_ctx c`, sql`c.id::text`, sql`c.created_at`)}
        where c.created_at >= ${since}`;
      break;
    case "offer_signed":
      // A deal that stands at won and was won through the deal service since then. A won
      // deal with no "deal.won" event (imported, seeded) is never named, however new its row.
      query = sql`${managersOf(
        sql`account_deal d join org_ctx c on c.id = d.org_id
          cross join lateral (select ${DEAL_WON_AT} as won_at) won`,
        sql`d.id::text`,
        sql`won.won_at`,
      )} where d.stage = 'won' and won.won_at >= ${since}`;
      break;
    case "room_invited":
      // Someone let into the room since then, counted from when they were let in. A row
      // without access is a contact nobody invited: it never starts a flow.
      query = sql`
        select p.id::text as trigger_entity_id, p.access_granted_at as occurred_at,
          null::timestamptz as anchor_at, lower(btrim(p.email)) as email,
          nullif(btrim(coalesce(u.display_name, p.name)), '') as name,
          nullif(btrim(du.first_name), '') as first_name, p.app_user_id, ${ORG_COLS},
          du.language, 'account_room_person' as source, ${ACCOUNT_STATE} as account_state,
          ${IS_STAFF} as is_staff
        from account_room_person p
        join org_ctx c on c.id = p.org_id
        left join app_user u on u.id = p.app_user_id
        ${PERSON_JOINS}
        where p.access_granted_at is not null and p.access_granted_at >= ${since}`;
      break;
    case "training_upcoming":
      query = sql`
        select a.id::text as trigger_entity_id, a.created_at as occurred_at,
          s.starts_at as anchor_at, lower(btrim(coalesce(au.email, u.email, a.email))) as email,
          nullif(btrim(coalesce(u.display_name, a.name)), '') as name,
          nullif(btrim(du.first_name), '') as first_name, a.app_user_id, ${ORG_COLS},
          du.language, 'training_attendance' as source, ${ACCOUNT_STATE} as account_state,
          ${IS_STAFF} as is_staff
        from training_attendance a
        join training_session s on s.id = a.session_id
        left join org_ctx c on c.id = coalesce(a.org_id, s.org_id)
        left join app_user u on u.id = a.app_user_id
        ${PERSON_JOINS}
        where a.status = 'registered' and s.status = 'scheduled' and s.starts_at > ${now}
          and a.created_at >= ${since}`;
      break;
    case "renewal_upcoming":
      // A plan that ends within 30 days, for the organisation's owners and admins.
      query = sql`${managersOf(
        sql`org_ctx c`,
        sql`'plan:' || c.billing_account_id::text || ':' || (c.tier_expires_at at time zone 'UTC')::date::text`,
        sql`c.tier_expires_at - interval '30 days'`,
      )} where c.tier_expires_at is not null and c.tier_expires_at > ${now}
          and c.tier_expires_at <= ${now} + interval '30 days'
          and c.tier_expires_at - interval '30 days' >= ${since}`;
      break;
    case "org_dormant":
      // A paying organisation none of whose people signed in for 30 days; once per organisation.
      query = sql`${managersOf(sql`org_ctx c`, sql`c.id::text`, now)}
        where c.tier <> 'free' and c.billing_status in ('active', 'past_due')
          and not exists (
            select 1 from org_membership m2
            join app_user u2 on u2.id = m2.user_id
            join directus_users du2 on du2.id = u2.directus_user_id
            where m2.org_id = c.id and m2.deleted_at is null
              and du2.last_access >= ${now} - interval '30 days')`;
      break;
    case "legal_published":
      return [];
  }
  const rows = await conn.execute<TriggerRow>(sql`
    with org_ctx as (${ORG_CTX})
    select * from (${query}) t where email is not null and email <> ''
    order by occurred_at, trigger_entity_id, email`);
  return [...rows].map((r) => ({
    ...candidateOf(r),
    triggerEntityId: r.trigger_entity_id,
    occurredAt: isoNow(r.occurred_at),
    anchorAt: iso(r.anchor_at),
  }));
}

/** Legal resource versions published since a moment that no campaign announces yet. */
export async function unannouncedLegalVersions(
  conn: Conn,
  sinceIso: string,
): Promise<{ resourceId: string; versionId: string }[]> {
  const rows = await conn.execute<{ resource_id: string; version_id: string }>(sql`
    select distinct on (v.resource_id, v.version) v.resource_id, v.id as version_id
    from resource_version v
    join resource_item i on i.id = v.resource_id
    where i.resource_type = 'legal' and not i.archived
      and v.published_at >= ${sinceIso}::timestamptz
      and not exists (
        select 1 from email_campaign c
        join resource_version announced on announced.id = c.linked_resource_version_id
        where c.linked_resource_id = v.resource_id and announced.version = v.version)
    order by v.resource_id, v.version, (v.locale = 'en') desc`);
  return [...rows].map((r) => ({ resourceId: r.resource_id, versionId: r.version_id }));
}

/** The stop conditions a flow may name, by what starts it: each is answerable from its trigger. */
export const STOP_CONDITIONS: Record<EmailFlowTriggerKind, readonly string[]> = {
  org_created: ["org_activated", "org_upgraded_to_paid", "unsubscribed"],
  offer_signed: ["offer_voided", "training_booked"],
  room_invited: ["room_viewed", "room_access_granted", "deal_closed_lost"],
  training_upcoming: ["session_cancelled", "attendance_withdrawn"],
  renewal_upcoming: ["offer_signed", "licence_renewed", "compliance_record_updated"],
  org_dormant: ["org_member_logged_in", "account_manager_paused", "unsubscribed"],
  legal_published: [],
};

/**
 * Which stop conditions hold for an enrolment now. "room_viewed" reads whether the person
 * answered the room's first question, the sign in the data room's own records that they
 * opened it. "room_access_granted" reads whether the invitation was taken up: the person is
 * a member of the organisation, which is when the access they were given starts to count
 * (everyone the room trigger names was given access, so that alone would stop every
 * enrolment). "offer_signed" reads when a deal was won (DEAL_WON_AT), not when its row last
 * changed. "licence_renewed" reads the plan the enrolment is about. "unsubscribed" and
 * "account_manager_paused" are decided by the policy and by the enrolment's own state, not
 * here, and "compliance_record_updated" never holds: the renewal trigger reads plans only.
 */
export async function stopFacts(
  conn: Conn,
  e: { orgId: string | null; triggerEntityId: string; enrolledAt: Date },
  nowIso: string,
): Promise<Set<string>> {
  const org = e.orgId;
  const trigger = e.triggerEntityId;
  const enrolled = sql`${e.enrolledAt.toISOString()}::timestamptz`;
  const [row] = await conn.execute<Record<string, boolean | null>>(sql`
    select
      exists (select 1 from org o where o.id::text = ${org} and o.account_stage = 'customer'
        and o.updated_at > ${enrolled}) as org_activated,
      exists (select 1 from billing_account b where b.org_id::text = ${org}
        and b.deleted_at is null and b.tier <> 'free' and b.updated_at > ${enrolled}) as org_upgraded_to_paid,
      exists (select 1 from account_deal d where d.id::text = ${trigger} and d.stage <> 'won') as offer_voided,
      exists (select 1 from training_session s where s.org_id::text = ${org}
        and s.created_at > ${enrolled}) as training_booked,
      exists (select 1 from account_room_person p where p.id::text = ${trigger}
        and p.labels_answered_at is not null) as room_viewed,
      exists (select 1 from account_room_person p where p.id::text = ${trigger}
        and p.access_granted_at is not null and ${roomRowMembership()}) as room_access_granted,
      exists (select 1 from account_deal d where d.org_id::text = ${org} and d.stage = 'lost'
        and d.updated_at > ${enrolled}) as deal_closed_lost,
      exists (select 1 from training_attendance a join training_session s on s.id = a.session_id
        where a.id::text = ${trigger} and s.status = 'cancelled') as session_cancelled,
      not exists (select 1 from training_attendance a where a.id::text = ${trigger}
        and a.status = 'registered') as attendance_withdrawn,
      exists (select 1 from account_deal d where d.org_id::text = ${org} and d.stage = 'won'
        and ${DEAL_WON_AT} > ${enrolled}) as offer_signed,
      exists (select 1 from billing_account b where ${trigger} like 'plan:' || b.id::text || ':%'
        and (b.tier_expires_at is null or b.tier_expires_at > ${nowIso}::timestamptz + interval '30 days')) as licence_renewed,
      exists (select 1 from org_membership m
        join app_user u on u.id = m.user_id
        join directus_users du on du.id = u.directus_user_id
        where m.org_id::text = ${org} and m.deleted_at is null
          and du.last_access > ${enrolled}) as org_member_logged_in`);
  return new Set(
    Object.entries(row ?? {})
      .filter(([, v]) => v === true)
      .map(([k]) => k),
  );
}

/** When a training attendance's session starts, for the steps counted back from it. */
export async function trainingAnchor(conn: Conn, attendanceId: string): Promise<Date | null> {
  const [row] = await conn.execute<{ starts_at: Date | string }>(sql`
    select s.starts_at from training_attendance a
    join training_session s on s.id = a.session_id where a.id::text = ${attendanceId} limit 1`);
  return row ? new Date(row.starts_at) : null;
}

// ── data subject requests ─────────────────────────────────────────────────────

type Exec = Pick<Tx, "execute">;
/** What the send ledger shows in place of the subject of an email to an erased person. */
export const ERASED_SUBJECT = "[erased]";

/** Everything the email tables hold about one person, for their export. No raw hash leaves. */
export async function emailCommunicationsOf(
  conn: Conn,
  p: { readonly email: string; readonly appUserId: string | null; readonly hmacKey: string | null },
) {
  const email = p.email.trim().toLowerCase();
  const hash = p.hmacKey && email ? hmacEmail(p.hmacKey, email) : null;
  const mine = (hashCol: SQL, emailCol: SQL | null, userCol: SQL | null) =>
    sql`(${sql.join(
      [
        ...(hash ? [sql`${hashCol} = ${hash}`] : []),
        ...(emailCol && email ? [sql`lower(${emailCol}) = ${email}`] : []),
        ...(userCol && p.appUserId ? [sql`${userCol} = ${p.appUserId}::uuid`] : []),
        sql`false`,
      ],
      sql` or `,
    )})`;
  const subscriptions = await conn.execute(sql`
    select topic, status, legal_basis, locale, updated_at from email_subscription
    where ${mine(sql`email_hash`, sql`email_lower`, sql`app_user_id`)} order by topic`);
  const consentEvents = await conn.execute(sql`
    select topic, action, legal_basis, source, wording_version, ip_address, user_agent, created_at
    from email_consent_event
    where ${mine(sql`email_hash`, sql`email`, sql`app_user_id`)} order by created_at, id`);
  const suppression = hash
    ? await conn.execute(
        sql`select reason, created_at from email_suppression where email_hash = ${hash}`,
      )
    : [];
  const enrollments = await conn.execute(sql`
    select f.slug as flow, e.status, e.current_step_index, e.enrolled_at, e.stopped_reason
    from email_flow_enrollment e join email_flow f on f.id = e.flow_id
    where ${mine(sql`null::text`, sql`e.recipient_email`, sql`e.app_user_id`)}
    order by e.enrolled_at, e.id`);
  const sends = await conn.execute(sql`
    select message_class, topic, locale, subject, status, sent_at, created_at from email_send
    where ${mine(sql`email_hash`, sql`recipient_email`, sql`app_user_id`)}
    order by created_at, id`);
  return {
    subscriptions: [...subscriptions],
    consent_events: [...consentEvents],
    suppression: [...suppression][0] ?? null,
    flow_enrollments: [...enrollments],
    sends: [...sends],
  };
}

/** What an erasure would touch in the email tables, for its plan. */
export async function emailErasureCounts(
  conn: Conn,
  p: { readonly email: string; readonly appUserId: string | null; readonly hmacKey: string | null },
) {
  const all = await emailCommunicationsOf(conn, p);
  return {
    email_subscriptions: all.subscriptions.length,
    email_flow_enrollments: all.flow_enrollments.length,
    email_consent_events: all.consent_events.length,
    email_sends: all.sends.length,
  };
}

/**
 * Erases one person from the email tables, inside the erasure's transaction, and leaves
 * the one thing that must outlive them: the keyed hash of their address on the suppression
 * list, with no plaintext, so they are never written to again. The ledger rows stay as
 * evidence with the address, user, IP and browser removed; preferences and enrolments go.
 */
export async function eraseEmailCommunications(
  tx: Exec,
  p: {
    readonly emails: readonly string[];
    readonly appUserId: string | null;
    readonly hmacKey: string | null;
  },
  now: Date,
): Promise<void> {
  const nowIso = now.toISOString();
  // In one order every time, so two erasures of one person never wait on each other.
  const emails = [...new Set(p.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))].sort();
  const user = p.appUserId ? sql`${p.appUserId}::uuid` : null;
  const erase = async (email: string | null) => {
    const hash = email && p.hmacKey ? hmacEmail(p.hmacKey, email) : null;
    const mine = (hashCol: SQL | null, emailCol: SQL, userCol: SQL) =>
      sql`(${sql.join(
        [
          ...(hash && hashCol ? [sql`${hashCol} = ${hash}`] : []),
          ...(email ? [sql`lower(${emailCol}) = ${email}`] : []),
          ...(user ? [sql`${userCol} = ${user}`] : []),
          sql`false`,
        ],
        sql` or `,
      )})`;
    if (hash) {
      // Before anything is scrubbed: a choice being written for this address right now
      // finishes first and is scrubbed below, and one that comes later finds the erasure.
      await lockAddress(tx, hash);
      await tx.execute(sql`
        insert into email_suppression (email_hash, hmac_key_version, reason, provider, created_at)
        values (${hash}, 1, 'erasure', 'gdpr_art_17', ${nowIso}::timestamptz)
        on conflict (email_hash) do update set reason = 'erasure', provider = 'gdpr_art_17',
          provider_event_id = null, diagnostic = null`);
      await tx.execute(sql`
        insert into email_consent_event (id, email_hash, topic, action, legal_basis, source, created_at)
        values (${newId()}::uuid, ${hash}, '*', 'opt_out', 'legal_obligation',
          'gdpr_art_17_erasure', ${nowIso}::timestamptz)`);
    }
    await tx.execute(sql`
      update email_consent_event
      set email = null, app_user_id = null, ip_address = null, user_agent = null
      where ${mine(sql`email_hash`, sql`email`, sql`app_user_id`)}
        and (email is not null or app_user_id is not null or ip_address is not null
          or user_agent is not null)`);
    // A subject can greet the person by name, and an internal alert about them can name
    // them, so the subjects of both go too. So does what a provider said when it refused or
    // bounced the email: its words can quote the address in a shape no scrubbing foresaw.
    await tx.execute(sql`
      update email_send set subject = ${ERASED_SUBJECT}, error_message = null
      where flow_enrollment_id in (
        select id from email_flow_enrollment
        where ${mine(null, sql`recipient_email`, sql`app_user_id`)})`);
    await tx.execute(sql`
      update email_send set recipient_email = null, app_user_id = null,
        subject = ${ERASED_SUBJECT}, error_message = null
      where ${mine(sql`email_hash`, sql`recipient_email`, sql`app_user_id`)}`);
    await tx.execute(sql`
      delete from email_subscription
      where ${mine(sql`email_hash`, sql`email_lower`, sql`app_user_id`)}`);
    await tx.execute(sql`
      delete from email_flow_enrollment
      where ${mine(null, sql`recipient_email`, sql`app_user_id`)}`);
  };
  if (emails.length) for (const email of emails) await erase(email);
  else if (user) await erase(null);
}
