import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

// Native announcement emails, automated flows, consent ledger, suppressions,
// and deliverability health (Phase 2 Email Contract, section 5).

export const EMAIL_MESSAGE_CLASSES = [
	"service",
	"product",
	"marketing",
] as const;
export type EmailMessageClass = (typeof EMAIL_MESSAGE_CLASSES)[number];

export const EMAIL_TOPICS = [
	"product_updates",
	"onboarding_tips",
	"usage_reviews",
	"events_and_community",
] as const;
export type EmailTopic = (typeof EMAIL_TOPICS)[number];

export type EmailConsentAction =
	| "opt_in"
	| "opt_out"
	| "soft_opt_in"
	| "bounce"
	| "complaint"
	| "admin_suppress";

export type EmailLegalBasis =
	| "contract"
	| "legal_obligation"
	| "soft_opt_in"
	| "explicit_consent";

export const EMAIL_SUPPRESSION_REASONS = [
	"unsubscribe_all",
	"hard_bounce",
	"complaint",
	"erasure",
	"admin",
] as const;
export type EmailSuppressionReason = (typeof EMAIL_SUPPRESSION_REASONS)[number];

export type EmailCampaignStatus =
	| "draft"
	| "pending_approval"
	| "approved"
	| "scheduled"
	| "sending"
	| "sent"
	| "cancelled"
	| "paused";

export type EmailFlowTriggerKind =
	| "org_created"
	| "offer_signed"
	| "room_invited"
	| "training_upcoming"
	| "renewal_upcoming"
	| "org_dormant"
	| "legal_published";

export type EmailFlowEnrollmentStatus =
	| "active"
	| "completed"
	| "stopped"
	| "paused";

export type EmailSendStatus =
	| "queued"
	| "sent"
	| "suppressed"
	| "failed"
	| "bounced"
	| "complained";

export type AudienceBase =
	| "org_members"
	| "room_people"
	| "both"
	| "training_attendees";

export type AudienceOrgStage = "prospect" | "customer" | "churned";
export type AudienceTier = "free" | "innovator" | "changemaker" | "guardian";
export type AudienceOrgRole = "owner" | "admin" | "billing" | "member";
export type AudienceRoomLabel =
	| "go_ahead"
	| "rollout"
	| "it_security"
	| "privacy_ai"
	| "contract_purchasing"
	| "staff_stakeholders";

export interface LocalizedCta {
	readonly label: string;
	readonly url: string;
}

export interface AudienceFilterSpec {
	readonly base: AudienceBase;
	readonly orgStages?: readonly AudienceOrgStage[];
	readonly tiers?: readonly AudienceTier[];
	readonly billingStatuses?: readonly string[];
	readonly dealStages?: readonly string[];
	readonly orgRoles?: readonly AudienceOrgRole[];
	readonly roomLabels?: readonly AudienceRoomLabel[];
	readonly locales?: readonly string[];
	readonly trainingOfferingIds?: readonly string[];
	readonly trainingSessionIds?: readonly string[];
	readonly trainingAttendanceStatuses?: readonly (
		| "registered"
		| "attended"
		| "no_show"
		| "excused"
	)[];
	readonly licenceStatuses?: readonly (
		| "active"
		| "expiring_60d"
		| "expired"
		| "revoked"
		| "none"
	)[];
	readonly lastActiveWithinDays?: number;
	readonly inactiveForDays?: number;
	readonly orgIds?: readonly string[];
	readonly includeGovernanceContacts?: boolean;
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

export interface AudienceSampleRecipient {
	readonly email: string;
	readonly name: string | null;
	readonly orgName: string | null;
	readonly locale: string;
	readonly legalBasis: EmailLegalBasis;
	readonly source:
		| "org_membership"
		| "account_room_person"
		| "billing_contact"
		| "data_owner"
		| "training_attendance";
}

export interface AudiencePreviewResponse {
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
	readonly sampleRecipients: readonly AudienceSampleRecipient[];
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

export interface EmailFlowStepSpec {
	readonly delayHours?: number;
	readonly offsetMinutesBeforeStart?: number;
	readonly internalOwnerOnly?: boolean;
	readonly draftCampaignOnly?: boolean;
	readonly subjectByLocale: Record<string, string>;
	readonly previewByLocale?: Record<string, string>;
	readonly bodyMarkdownByLocale: Record<string, string>;
	readonly ctaByLocale?: Record<string, LocalizedCta>;
}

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

export interface CreateCampaignPayload {
	readonly title: string;
	readonly messageClass: EmailMessageClass;
	readonly topic?: EmailTopic | null;
	readonly subjectByLocale: Record<string, string>;
	readonly previewByLocale?: Record<string, string>;
	readonly bodyMarkdownByLocale: Record<string, string>;
	readonly ctaByLocale?: Record<string, LocalizedCta>;
	readonly audienceFilter: AudienceFilterSpec;
	readonly savedViewId?: string | null;
	readonly linkedResourceId?: string | null;
	readonly linkedResourceVersionId?: string | null;
	readonly alsoPublishAnnouncement?: boolean;
	readonly replyToEmail?: string | null;
	readonly ignoreFrequencyCap?: boolean;
}

export type UpdateCampaignPayload = Partial<CreateCampaignPayload>;

export interface CampaignListResponse {
	readonly campaigns: readonly EmailCampaignDto[];
	readonly total: number;
}

export interface CampaignDetailResponse {
	readonly campaign: EmailCampaignDto;
	readonly sendsSummary: Record<EmailSendStatus, number>;
}

export interface CampaignSendsResponse {
	readonly sends: readonly EmailSendDto[];
	readonly total: number;
}

export interface AudiencePreviewPayload {
	readonly messageClass: EmailMessageClass;
	readonly topic?: EmailTopic | null;
	readonly audienceFilter: AudienceFilterSpec;
	readonly savedViewId?: string | null;
	readonly ignoreFrequencyCap?: boolean;
}

export interface PreviewRenderPayload {
	readonly recipientEmail?: string;
	readonly locale?: string;
}

export interface SendTestResponse {
	readonly sentTo: string;
	readonly messageId: string | null;
}

export interface RequestApprovalResponse {
	readonly campaign: EmailCampaignDto;
	readonly proposalId: string;
}

export interface ApproveCampaignPayload {
	readonly decision: "approve" | "reject";
	readonly reason?: string;
	readonly urgentSelfApprovalReason?: string;
}

export interface SendCampaignPayload {
	readonly scheduledAt?: string | null;
}

export interface DraftFromResourcePayload {
	readonly resourceId: string;
	readonly versionId?: string;
}

export interface FlowUpdatePayload {
	readonly name?: string;
	readonly description?: string;
	readonly active?: boolean;
	readonly quietHoursTz?: string;
	readonly quietStartHour?: number;
	readonly quietEndHour?: number;
	readonly maxMarketingPer7d?: number;
	readonly steps?: readonly EmailFlowStepSpec[];
	readonly stopConditions?: readonly string[];
}

export interface FlowDryRunCandidate {
	readonly triggerEntityId: string;
	readonly recipientEmail: string;
	readonly orgName: string | null;
	readonly locale: string;
	readonly eligible: boolean;
	readonly excludedReason: string | null;
}

export interface FlowDryRunResponse {
	readonly wouldEnrollCount: number;
	readonly candidates: readonly FlowDryRunCandidate[];
}

export interface FlowEnrollmentsResponse {
	readonly enrollments: readonly EmailFlowEnrollmentDto[];
	readonly total: number;
}

export interface ContactConsentSummary {
	readonly email: string;
	readonly appUserId: string | null;
	readonly suppressed: boolean;
	readonly suppressionReason: EmailSuppressionReason | null;
	readonly topics: Record<
		EmailTopic,
		{
			readonly status: "subscribed" | "unsubscribed" | "unset";
			readonly legalBasis: EmailLegalBasis | null;
			readonly updatedAt: string | null;
		}
	>;
	readonly recentSendsCount: number;
}

export interface ContactsListResponse {
	readonly contacts: readonly ContactConsentSummary[];
	readonly total: number;
}

export interface ConsentEventsResponse {
	readonly events: readonly EmailConsentEventDto[];
	readonly total: number;
}

export interface SuppressionsListResponse {
	readonly suppressions: readonly EmailSuppressionDto[];
	readonly total: number;
	readonly countsByReason: Record<EmailSuppressionReason, number>;
}

export interface AddSuppressionPayload {
	readonly email: string;
	readonly reason: "admin" | "unsubscribe_all" | "hard_bounce" | "complaint";
	readonly note?: string;
}

export interface ImportSuppressionsPayload {
	readonly format: "brevo_csv" | "plain_csv";
	readonly csvText: string;
	readonly defaultReason?: "unsubscribe_all" | "hard_bounce" | "complaint";
}

export interface ImportSuppressionsResponse {
	readonly importedCount: number;
	readonly alreadySuppressedCount: number;
	readonly invalidRowsCount: number;
	readonly countsByReason: Record<EmailSuppressionReason, number>;
}

export interface DeliverabilityHealthDto {
	readonly windowDays: number;
	readonly totalSent: number;
	readonly totalBounced: number;
	readonly totalComplained: number;
	readonly totalSuppressed: number;
	readonly hardBounceRate: number;
	readonly complaintRate: number;
	readonly globalSendingEnabled: boolean;
	readonly broadcastStreamConfigured: boolean;
	readonly pausedByCircuitBreakerCount: number;
}

export type InAppAnnouncementLevel = "info" | "urgent";

export interface InAppAnnouncementTranslation {
	readonly id?: number;
	readonly languages_code: string;
	readonly title: string;
	readonly message: string;
}

export interface InAppAnnouncementDto {
	readonly id: string;
	readonly created_at: string | null;
	readonly expires_at: string | null;
	readonly level: InAppAnnouncementLevel;
	readonly translations: readonly InAppAnnouncementTranslation[];
	readonly activity?: readonly {
		readonly id: string;
		readonly read?: boolean | null;
	}[];
}

export interface PublishInAppAnnouncementPayload {
	readonly level: InAppAnnouncementLevel;
	readonly expires_at: string;
	readonly translations: readonly {
		readonly languages_code: string;
		readonly title: string;
		readonly message: string;
	}[];
}

export interface PublishInAppAnnouncementResponse {
	readonly id: string;
	readonly level: InAppAnnouncementLevel;
	readonly expires_at: string;
	readonly translations: readonly {
		readonly languages_code: string;
		readonly title: string;
		readonly message: string;
	}[];
}

export interface UpdateInAppAnnouncementExpiryResponse {
	readonly id: string;
	readonly expires_at: string;
}

const BASE = "/v2/admin/communications";

async function commFetch<T>(
	path: string,
	init: {
		method?: "GET" | "POST" | "PATCH" | "DELETE";
		body?: unknown;
		signal?: AbortSignal;
	} = {},
): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
		credentials: "include",
		headers:
			init.body !== undefined
				? { "Content-Type": "application/json" }
				: undefined,
		method: init.method ?? "GET",
		signal: init.signal,
	});
	await ensureOk(res);
	if (res.status === 204) return undefined as T;
	const text = await res.text();
	return (text ? JSON.parse(text) : undefined) as T;
}

function withQuery(
	path: string,
	params: Record<string, string | number | undefined | null>,
): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== null && value !== "") {
			search.set(key, String(value));
		}
	}
	const qs = search.toString();
	return qs ? `${path}?${qs}` : path;
}

// --- Campaigns API ---

export function listCampaigns(params?: {
	status?: EmailCampaignStatus | "";
	messageClass?: EmailMessageClass | "";
	limit?: number;
	offset?: number;
}): Promise<CampaignListResponse> {
	return commFetch<CampaignListResponse>(
		withQuery(`${BASE}/campaigns`, {
			limit: params?.limit ?? 50,
			messageClass: params?.messageClass,
			offset: params?.offset ?? 0,
			status: params?.status,
		}),
	);
}

export function getCampaign(id: string): Promise<CampaignDetailResponse> {
	return commFetch<CampaignDetailResponse>(
		`${BASE}/campaigns/${encodeURIComponent(id)}`,
	);
}

export function createCampaign(
	payload: CreateCampaignPayload,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(`${BASE}/campaigns`, {
		body: payload,
		method: "POST",
	});
}

export function updateCampaign(
	id: string,
	payload: UpdateCampaignPayload,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}`,
		{
			body: payload,
			method: "PATCH",
		},
	);
}

export function deleteCampaign(id: string): Promise<void> {
	return commFetch<void>(`${BASE}/campaigns/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
}

export function previewCampaignAudience(
	payload: AudiencePreviewPayload,
): Promise<AudiencePreviewResponse> {
	return commFetch<AudiencePreviewResponse>(`${BASE}/audience/preview`, {
		body: payload,
		method: "POST",
	});
}

export function previewCampaignRender(
	id: string,
	payload: PreviewRenderPayload = {},
): Promise<RenderedEmailPreviewResponse> {
	return commFetch<RenderedEmailPreviewResponse>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/preview-render`,
		{
			body: payload,
			method: "POST",
		},
	);
}

export function sendCampaignTest(
	id: string,
	locale?: string,
): Promise<SendTestResponse> {
	return commFetch<SendTestResponse>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/test-send`,
		{
			body: locale ? { locale } : {},
			method: "POST",
		},
	);
}

export function submitCampaignForApproval(
	id: string,
	note?: string,
): Promise<RequestApprovalResponse> {
	return commFetch<RequestApprovalResponse>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/request-approval`,
		{
			body: note ? { note } : {},
			method: "POST",
		},
	);
}

export function approveCampaign(
	id: string,
	payload: ApproveCampaignPayload,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/approve`,
		{
			body: payload,
			method: "POST",
		},
	);
}

export function sendCampaignNow(
	id: string,
	payload: SendCampaignPayload = {},
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/send`,
		{
			body: payload,
			method: "POST",
		},
	);
}

export function pauseCampaign(
	id: string,
	reason?: string,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/pause`,
		{
			body: reason ? { reason } : {},
			method: "POST",
		},
	);
}

export function resumeCampaign(
	id: string,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/resume`,
		{
			body: {},
			method: "POST",
		},
	);
}

export function cancelCampaign(
	id: string,
	reason?: string,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/${encodeURIComponent(id)}/cancel`,
		{
			body: reason ? { reason } : {},
			method: "POST",
		},
	);
}

export function listCampaignSends(
	id: string,
	params?: { status?: EmailSendStatus | ""; limit?: number; offset?: number },
): Promise<CampaignSendsResponse> {
	return commFetch<CampaignSendsResponse>(
		withQuery(`${BASE}/campaigns/${encodeURIComponent(id)}/sends`, {
			limit: params?.limit ?? 100,
			offset: params?.offset ?? 0,
			status: params?.status,
		}),
	);
}

export function draftCampaignFromResource(
	payload: DraftFromResourcePayload,
): Promise<{ campaign: EmailCampaignDto }> {
	return commFetch<{ campaign: EmailCampaignDto }>(
		`${BASE}/campaigns/draft-from-resource`,
		{
			body: payload,
			method: "POST",
		},
	);
}

// --- Flows API ---

export function listFlows(): Promise<{ flows: readonly EmailFlowDto[] }> {
	return commFetch<{ flows: readonly EmailFlowDto[] }>(`${BASE}/flows`);
}

export function getFlow(id: string): Promise<{ flow: EmailFlowDto }> {
	return commFetch<{ flow: EmailFlowDto }>(
		`${BASE}/flows/${encodeURIComponent(id)}`,
	);
}

export function updateFlow(
	id: string,
	payload: FlowUpdatePayload,
): Promise<{ flow: EmailFlowDto }> {
	return commFetch<{ flow: EmailFlowDto }>(
		`${BASE}/flows/${encodeURIComponent(id)}`,
		{
			body: payload,
			method: "PATCH",
		},
	);
}

export function toggleFlow(
	id: string,
	active: boolean,
): Promise<{ flow: EmailFlowDto }> {
	return updateFlow(id, { active });
}

export function dryRunFlow(
	id: string,
	lookbackDays?: number,
): Promise<FlowDryRunResponse> {
	return commFetch<FlowDryRunResponse>(
		`${BASE}/flows/${encodeURIComponent(id)}/dry-run`,
		{
			body: lookbackDays !== undefined ? { lookbackDays } : {},
			method: "POST",
		},
	);
}

export function listFlowEnrollments(
	id: string,
	params?: {
		status?: EmailFlowEnrollmentStatus | "";
		limit?: number;
		offset?: number;
	},
): Promise<FlowEnrollmentsResponse> {
	return commFetch<FlowEnrollmentsResponse>(
		withQuery(`${BASE}/flows/${encodeURIComponent(id)}/enrollments`, {
			limit: params?.limit ?? 100,
			offset: params?.offset ?? 0,
			status: params?.status,
		}),
	);
}

export function stopFlowEnrollment(
	flowId: string,
	enrollmentId: string,
	reason: string,
): Promise<{ enrollment: EmailFlowEnrollmentDto }> {
	return commFetch<{ enrollment: EmailFlowEnrollmentDto }>(
		`${BASE}/flows/${encodeURIComponent(flowId)}/enrollments/${encodeURIComponent(enrollmentId)}/stop`,
		{
			body: { reason },
			method: "POST",
		},
	);
}

// --- Consent, suppressions & deliverability API ---

export function listContacts(params?: {
	q?: string;
	topic?: EmailTopic | "";
	status?: "subscribed" | "unsubscribed" | "unset" | "";
	limit?: number;
	offset?: number;
}): Promise<ContactsListResponse> {
	return commFetch<ContactsListResponse>(
		withQuery(`${BASE}/contacts`, {
			limit: params?.limit ?? 50,
			offset: params?.offset ?? 0,
			q: params?.q,
			status: params?.status,
			topic: params?.topic,
		}),
	);
}

export function listConsentEvents(params?: {
	email?: string;
	topic?: EmailTopic | "*" | "";
	action?: EmailConsentAction | "";
	limit?: number;
	offset?: number;
}): Promise<ConsentEventsResponse> {
	return commFetch<ConsentEventsResponse>(
		withQuery(`${BASE}/consent-events`, {
			action: params?.action,
			email: params?.email,
			limit: params?.limit ?? 100,
			offset: params?.offset ?? 0,
			topic: params?.topic,
		}),
	);
}

export function listSuppressions(params?: {
	reason?: EmailSuppressionReason | "";
	limit?: number;
	offset?: number;
}): Promise<SuppressionsListResponse> {
	return commFetch<SuppressionsListResponse>(
		withQuery(`${BASE}/suppressions`, {
			limit: params?.limit ?? 100,
			offset: params?.offset ?? 0,
			reason: params?.reason,
		}),
	);
}

export function addSuppression(
	payload: AddSuppressionPayload,
): Promise<{ suppression: EmailSuppressionDto }> {
	return commFetch<{ suppression: EmailSuppressionDto }>(
		`${BASE}/suppressions`,
		{
			body: payload,
			method: "POST",
		},
	);
}

export function importBrevoSuppressions(
	payload: ImportSuppressionsPayload,
): Promise<ImportSuppressionsResponse> {
	return commFetch<ImportSuppressionsResponse>(`${BASE}/suppressions/import`, {
		body: payload,
		method: "POST",
	});
}

export function getDeliverabilityHealth(
	days = 30,
): Promise<DeliverabilityHealthDto> {
	return commFetch<DeliverabilityHealthDto>(
		withQuery(`${BASE}/deliverability`, { days }),
	);
}

// --- In-app announcements API ---

export function listInAppAnnouncements(
	includeExpired = true,
): Promise<readonly InAppAnnouncementDto[]> {
	return commFetch<readonly InAppAnnouncementDto[]>(
		withQuery("/v2/me/announcements", {
			include_expired: includeExpired ? "true" : "false",
			limit: 200,
		}),
	);
}

export function publishInAppAnnouncement(
	payload: PublishInAppAnnouncementPayload,
): Promise<PublishInAppAnnouncementResponse> {
	return commFetch<PublishInAppAnnouncementResponse>(
		"/v2/admin/announcements",
		{
			body: payload,
			method: "POST",
		},
	);
}

export function updateInAppAnnouncementExpiry(
	id: string,
	expiresAt: string,
): Promise<UpdateInAppAnnouncementExpiryResponse> {
	return commFetch<UpdateInAppAnnouncementExpiryResponse>(
		`/v2/admin/announcements/${encodeURIComponent(id)}`,
		{
			body: { expires_at: expiresAt },
			method: "PATCH",
		},
	);
}

// --- TanStack Query keys and hooks ---

export const communicationsKeys = {
	all: ["v2", "admin", "communications"] as const,
	campaign: (id: string) =>
		[...communicationsKeys.all, "campaign", id] as const,
	campaignSends: (id: string, status?: string) =>
		[...communicationsKeys.all, "campaign-sends", id, status ?? "all"] as const,
	campaigns: (filters?: Record<string, unknown>) =>
		[...communicationsKeys.all, "campaigns", filters ?? {}] as const,
	consentEvents: (filters?: Record<string, unknown>) =>
		[...communicationsKeys.all, "consent-events", filters ?? {}] as const,
	contacts: (filters?: Record<string, unknown>) =>
		[...communicationsKeys.all, "contacts", filters ?? {}] as const,
	deliverability: (days: number) =>
		[...communicationsKeys.all, "deliverability", days] as const,
	flow: (id: string) => [...communicationsKeys.all, "flow", id] as const,
	flowEnrollments: (id: string, status?: string) =>
		[
			...communicationsKeys.all,
			"flow-enrollments",
			id,
			status ?? "all",
		] as const,
	flows: () => [...communicationsKeys.all, "flows"] as const,
	inAppAnnouncements: (includeExpired = true) =>
		[
			...communicationsKeys.all,
			"in-app-announcements",
			includeExpired ? "all" : "active",
		] as const,
	suppressions: (reason?: string) =>
		[...communicationsKeys.all, "suppressions", reason ?? "all"] as const,
};

export function useCampaigns(params?: {
	status?: EmailCampaignStatus | "";
	messageClass?: EmailMessageClass | "";
}) {
	return useQuery({
		queryFn: () => listCampaigns(params),
		queryKey: communicationsKeys.campaigns(params),
		staleTime: 20_000,
	});
}

export function useCampaign(id: string | null) {
	return useQuery({
		enabled: Boolean(id && id !== "new"),
		queryFn: () => getCampaign(id as string),
		queryKey: communicationsKeys.campaign(id ?? ""),
	});
}

export function useCampaignSends(
	id: string | null,
	status?: EmailSendStatus | "",
) {
	return useQuery({
		enabled: Boolean(id && id !== "new"),
		queryFn: () => listCampaignSends(id as string, { status }),
		queryKey: communicationsKeys.campaignSends(id ?? "", status),
	});
}

export function useCreateCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: createCampaign,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: communicationsKeys.all });
		},
	});
}

export function useUpdateCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			payload,
		}: {
			id: string;
			payload: UpdateCampaignPayload;
		}) => updateCampaign(id, payload),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useDeleteCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: deleteCampaign,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: communicationsKeys.all });
		},
	});
}

export function useDraftCampaignFromResource() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: draftCampaignFromResource,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: communicationsKeys.all });
		},
	});
}

export function usePreviewCampaignAudience() {
	return useMutation({
		mutationFn: previewCampaignAudience,
	});
}

export function usePreviewCampaignRender() {
	return useMutation({
		mutationFn: ({
			id,
			payload,
		}: {
			id: string;
			payload?: PreviewRenderPayload;
		}) => previewCampaignRender(id, payload),
	});
}

export function useSendCampaignTest() {
	return useMutation({
		mutationFn: ({ id, locale }: { id: string; locale?: string }) =>
			sendCampaignTest(id, locale),
	});
}

export function useSubmitCampaignForApproval() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, note }: { id: string; note?: string }) =>
			submitCampaignForApproval(id, note),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useApproveCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			payload,
		}: {
			id: string;
			payload: ApproveCampaignPayload;
		}) => approveCampaign(id, payload),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useSendCampaignNow() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			payload,
		}: {
			id: string;
			payload?: SendCampaignPayload;
		}) => sendCampaignNow(id, payload),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function usePauseCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
			pauseCampaign(id, reason),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useResumeCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: resumeCampaign,
		onSuccess: (_, id) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useCancelCampaign() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
			cancelCampaign(id, reason),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.campaign(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.campaigns() });
		},
	});
}

export function useFlows() {
	return useQuery({
		queryFn: listFlows,
		queryKey: communicationsKeys.flows(),
		staleTime: 20_000,
	});
}

export function useFlow(id: string | null) {
	return useQuery({
		enabled: Boolean(id),
		queryFn: () => getFlow(id as string),
		queryKey: communicationsKeys.flow(id ?? ""),
	});
}

export function useUpdateFlow() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, payload }: { id: string; payload: FlowUpdatePayload }) =>
			updateFlow(id, payload),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.flow(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.flows() });
		},
	});
}

export function useToggleFlow() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, active }: { id: string; active: boolean }) =>
			toggleFlow(id, active),
		onSuccess: (_, { id }) => {
			qc.invalidateQueries({ queryKey: communicationsKeys.flow(id) });
			qc.invalidateQueries({ queryKey: communicationsKeys.flows() });
		},
	});
}

export function useDryRunFlow() {
	return useMutation({
		mutationFn: ({ id, lookbackDays }: { id: string; lookbackDays?: number }) =>
			dryRunFlow(id, lookbackDays),
	});
}

export function useFlowEnrollments(
	id: string | null,
	status?: EmailFlowEnrollmentStatus | "",
) {
	return useQuery({
		enabled: Boolean(id),
		queryFn: () => listFlowEnrollments(id as string, { status }),
		queryKey: communicationsKeys.flowEnrollments(id ?? "", status),
	});
}

export function useStopFlowEnrollment() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			flowId,
			enrollmentId,
			reason,
		}: {
			flowId: string;
			enrollmentId: string;
			reason: string;
		}) => stopFlowEnrollment(flowId, enrollmentId, reason),
		onSuccess: (_, { flowId }) => {
			qc.invalidateQueries({
				queryKey: communicationsKeys.flowEnrollments(flowId),
			});
			qc.invalidateQueries({ queryKey: communicationsKeys.flows() });
		},
	});
}

export function useContacts(params?: {
	q?: string;
	topic?: EmailTopic | "";
	status?: "subscribed" | "unsubscribed" | "unset" | "";
}) {
	return useQuery({
		queryFn: () => listContacts(params),
		queryKey: communicationsKeys.contacts(params),
		staleTime: 20_000,
	});
}

export function useConsentEvents(params?: {
	email?: string;
	topic?: EmailTopic | "*" | "";
	action?: EmailConsentAction | "";
}) {
	return useQuery({
		queryFn: () => listConsentEvents(params),
		queryKey: communicationsKeys.consentEvents(params),
		staleTime: 20_000,
	});
}

export function useSuppressions(reason?: EmailSuppressionReason | "") {
	return useQuery({
		queryFn: () => listSuppressions({ reason }),
		queryKey: communicationsKeys.suppressions(reason),
		staleTime: 20_000,
	});
}

export function useAddSuppression() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: addSuppression,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: communicationsKeys.all });
		},
	});
}

export function useImportBrevoSuppressions() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: importBrevoSuppressions,
		onSuccess: () => {
			qc.invalidateQueries({ queryKey: communicationsKeys.all });
		},
	});
}

export function useDeliverabilityHealth(days = 30) {
	return useQuery({
		queryFn: () => getDeliverabilityHealth(days),
		queryKey: communicationsKeys.deliverability(days),
		staleTime: 30_000,
	});
}

export function useInAppAnnouncements(includeExpired = true) {
	return useQuery({
		queryFn: () => listInAppAnnouncements(includeExpired),
		queryKey: communicationsKeys.inAppAnnouncements(includeExpired),
		staleTime: 20_000,
	});
}

export function usePublishInAppAnnouncement() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: publishInAppAnnouncement,
		onSuccess: () => {
			qc.invalidateQueries({
				queryKey: [...communicationsKeys.all, "in-app-announcements"],
			});
			qc.invalidateQueries({ queryKey: ["announcements"] });
		},
	});
}

export function useUpdateInAppAnnouncementExpiry() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({ id, expiresAt }: { id: string; expiresAt: string }) =>
			updateInAppAnnouncementExpiry(id, expiresAt),
		onSuccess: () => {
			qc.invalidateQueries({
				queryKey: [...communicationsKeys.all, "in-app-announcements"],
			});
			qc.invalidateQueries({ queryKey: ["announcements"] });
		},
	});
}
