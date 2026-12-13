import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import type { KanbanStageDef, StaffBadgeColor } from "@/features/staff/views";
import { ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

const GTM_BASE = "/v2/admin/gtm";

export type GtmClusterStatus = "cold" | "emerging" | "tipping";

export type GtmEnablementStage =
	| "identified"
	| "signed"
	| "training"
	| "first_codelivery"
	| "repeatable";

export type GtmFinancingModel =
	| "infra_split"
	| "free_training_grant"
	| "year1_referral"
	| "reseller_bundle";

export type GtmAssetKind =
	| "document"
	| "video"
	| "article"
	| "deck"
	| "training_pack";

export type GtmEditorialStage =
	| "idea"
	| "draft"
	| "review"
	| "published"
	| "distributed";

export type GtmRelationKind =
	| "introduced_by"
	| "peer_reference_cited"
	| "shared_dpia"
	| "co_delivered_with"
	| "association_hub_member"
	| "regional_consortium"
	| "client_of"
	| "partner_of"
	| "member_of"
	| "funded_by";

export type GtmIntermediaryMode =
	| "direct_unmediated"
	| "passive_partner_bundle"
	| "agency_shielded_pdf"
	| "agency_co_delivered_handoff";

export type GtmRelationConfidence = "verified" | "reported";

export type GtmRelationProvenance =
	| "staff_logged"
	| "attio_sync"
	| "notion_import"
	| "llm_research";

export interface GtmOverviewKpis {
	tipping_clusters: number;
	active_partner_hubs: number;
	pipeline_media_assets: number;
	blended_cac_eur: number | null;
	payback_months: number | null;
	total_acquisition_spend_eur: number;
	new_logos_12m: number;
}

export interface GtmClusterRow {
	id: string;
	country_code: string | null;
	region: string | null;
	sector: string | null;
	won_peers: number;
	open_deals: number;
	decided_deals: number;
	warm_win_rate_pct: number | null;
	active_bridges: number;
	status: GtmClusterStatus;
}

export interface GtmRelationRow {
	id: string;
	source_org_id: string;
	source_org_name: string | null;
	target_org_id: string;
	target_org_name: string | null;
	relation_kind: GtmRelationKind | string;
	intermediary_mode: GtmIntermediaryMode | string | null;
	deal_id: string | null;
	occurred_at: string | null;
	confidence: GtmRelationConfidence | string | null;
	provenance: GtmRelationProvenance | string | null;
	notes: string | null;
	created_at: string;
}

export interface GtmPartnerPlaybookRow {
	org_id: string;
	org_name: string;
	tier: string;
	status: string;
	enablement_stage: GtmEnablementStage;
	financing_model: GtmFinancingModel;
	default_commission_bps: number;
	clients_reached: number;
	active_clients: number;
	activation_rate_pct: number | null;
	certified_practitioners: number;
	updated_at: string | null;
}

export interface GtmMediaAssetRow {
	id: string;
	slug: string;
	title: string;
	category: string;
	asset_kind: GtmAssetKind;
	editorial_stage: GtmEditorialStage;
	external_url: string | null;
	partner_kit_eligible: boolean;
	audience: string | null;
	updated_at: string | null;
}

export interface GtmChannelEconomicsRow {
	channel: string;
	spend_eur: number;
	new_logos: number;
	expansion_deals: number;
	new_arr_eur: number | null;
	cac_eur: number | null;
	payback_months: number | null;
}

export interface GtmAcquisitionCostRow {
	id: string;
	period_month: string;
	cost_category: string;
	channel: string;
	cluster: string | null;
	partner_org_id: string | null;
	partner_org_name: string | null;
	amount_cents: number;
	currency: string;
	hours_spent: number | null;
	external_ref: string | null;
	notes: string | null;
	created_at: string;
}

export interface GtmOverviewResponse {
	kpis: GtmOverviewKpis;
	clusters: GtmClusterRow[];
	relations: GtmRelationRow[];
	partners: GtmPartnerPlaybookRow[];
	media_assets: GtmMediaAssetRow[];
	channel_economics: GtmChannelEconomicsRow[];
	costs: GtmAcquisitionCostRow[];
}

export interface CreateGtmRelationInput {
	source_org_id: string;
	target_org_id: string;
	relation_kind: GtmRelationKind;
	intermediary_mode?: GtmIntermediaryMode | null;
	deal_id?: string | null;
	occurred_at?: string;
	confidence?: GtmRelationConfidence;
	provenance?: GtmRelationProvenance;
	notes?: string | null;
}

export interface CreateGtmCostInput {
	period_month: string;
	cost_category: string;
	channel: string;
	cluster?: string | null;
	partner_org_id?: string | null;
	amount_cents: number;
	currency?: string;
	hours_spent?: number | null;
	external_ref?: string | null;
	notes?: string | null;
}

export interface UpdatePartnerPlaybookInput {
	org_id: string;
	enablement_stage?: GtmEnablementStage;
	financing_model?: GtmFinancingModel;
	default_commission_bps?: number;
}

export interface UpdateResourceEditorialInput {
	id: string;
	asset_kind?: GtmAssetKind;
	editorial_stage?: GtmEditorialStage;
	external_url?: string | null;
	partner_kit_eligible?: boolean;
	audience?: string | null;
}

export const GTM_CLUSTER_STATUS_META: Record<
	GtmClusterStatus,
	{ label: string; color: StaffBadgeColor }
> = {
	cold: { color: "gray", label: "Cold" },
	emerging: { color: "primary", label: "Emerging" },
	tipping: { color: "green", label: "Tipping" },
};

export const GTM_ENABLEMENT_STAGE_LIST: readonly (KanbanStageDef & {
	id: GtmEnablementStage;
})[] = [
	{ color: "gray", id: "identified", label: "Identified" },
	{ color: "primary", id: "signed", label: "Signed" },
	{ color: "limeYellow", id: "training", label: "Free training" },
	{ color: "primary", id: "first_codelivery", label: "First co-delivery" },
	{ color: "green", id: "repeatable", label: "Repeatable" },
];

export const GTM_ENABLEMENT_STAGE_META: Record<
	GtmEnablementStage,
	{ label: string; color: StaffBadgeColor }
> = {
	first_codelivery: { color: "primary", label: "First co-delivery" },
	identified: { color: "gray", label: "Identified" },
	repeatable: { color: "green", label: "Repeatable" },
	signed: { color: "primary", label: "Signed" },
	training: { color: "limeYellow", label: "Free training" },
};

export const GTM_FINANCING_MODEL_META: Record<
	GtmFinancingModel,
	{ label: string; color: StaffBadgeColor }
> = {
	free_training_grant: { color: "green", label: "Free training grant" },
	infra_split: { color: "primary", label: "Infrastructure split" },
	reseller_bundle: { color: "gray", label: "Reseller bundle" },
	year1_referral: { color: "limeYellow", label: "Year-1 referral" },
};

export const GTM_FINANCING_MODEL_OPTIONS = (
	Object.entries(GTM_FINANCING_MODEL_META) as [
		GtmFinancingModel,
		{ label: string; color: StaffBadgeColor },
	][]
).map(([value, meta]) => ({
	color: meta.color,
	label: meta.label,
	value,
}));

export const GTM_ASSET_KIND_META: Record<
	GtmAssetKind,
	{ label: string; color: StaffBadgeColor }
> = {
	article: { color: "green", label: "Article" },
	deck: { color: "limeYellow", label: "Deck" },
	document: { color: "gray", label: "Document" },
	training_pack: { color: "primary", label: "Training pack" },
	video: { color: "primary", label: "Video" },
};

export const GTM_ASSET_KIND_OPTIONS = (
	Object.entries(GTM_ASSET_KIND_META) as [
		GtmAssetKind,
		{ label: string; color: StaffBadgeColor },
	][]
).map(([value, meta]) => ({
	color: meta.color,
	label: meta.label,
	value,
}));

export const GTM_EDITORIAL_STAGE_LIST: readonly (KanbanStageDef & {
	id: GtmEditorialStage;
})[] = [
	{ color: "gray", id: "idea", label: "Idea" },
	{ color: "gray", id: "draft", label: "Draft" },
	{ color: "limeYellow", id: "review", label: "Review" },
	{ color: "primary", id: "published", label: "Published" },
	{ color: "green", id: "distributed", label: "Distributed" },
];

export const GTM_EDITORIAL_STAGE_META: Record<
	GtmEditorialStage,
	{ label: string; color: StaffBadgeColor }
> = {
	distributed: { color: "green", label: "Distributed" },
	draft: { color: "gray", label: "Draft" },
	idea: { color: "gray", label: "Idea" },
	published: { color: "primary", label: "Published" },
	review: { color: "limeYellow", label: "Review" },
};

export const GTM_RELATION_KIND_OPTIONS = [
	{ label: "Introduced by", value: "introduced_by" },
	{ label: "Peer reference cited", value: "peer_reference_cited" },
	{ label: "Shared DPIA", value: "shared_dpia" },
	{ label: "Co-delivered with", value: "co_delivered_with" },
	{ label: "Association hub member", value: "association_hub_member" },
	{ label: "Regional consortium", value: "regional_consortium" },
	{ label: "Client of", value: "client_of" },
	{ label: "Partner of", value: "partner_of" },
	{ label: "Member of", value: "member_of" },
	{ label: "Funded by", value: "funded_by" },
] as const;

export const GTM_INTERMEDIARY_MODE_OPTIONS = [
	{ label: "Direct unmediated", value: "direct_unmediated" },
	{ label: "Passive partner bundle", value: "passive_partner_bundle" },
	{ label: "Agency shielded PDF", value: "agency_shielded_pdf" },
	{
		label: "Agency co-delivered handoff",
		value: "agency_co_delivered_handoff",
	},
] as const;

export const GTM_RELATION_CONFIDENCE_OPTIONS = [
	{ label: "Verified", value: "verified" },
	{ label: "Reported", value: "reported" },
] as const;

export const GTM_CHANNEL_OPTIONS = [
	{ label: "Warm peer", value: "warm_peer" },
	{ label: "Partner hub", value: "partner_hub" },
	{ label: "Content & media", value: "content_media" },
	{ label: "Direct outbound", value: "direct_outbound" },
	{ label: "Event", value: "event" },
	{ label: "Organic", value: "organic" },
] as const;

export const GTM_COST_CATEGORY_OPTIONS = [
	{ label: "Founder time", value: "founder_time" },
	{ label: "Partner grant", value: "partner_grant" },
	{ label: "Content production", value: "content_production" },
	{ label: "Event sponsorship", value: "event_sponsorship" },
	{ label: "Tooling", value: "tooling" },
	{ label: "Paid media", value: "paid_media" },
	{ label: "Other", value: "other" },
] as const;

export function formatGtmChannelLabel(channel: string): string {
	const match = GTM_CHANNEL_OPTIONS.find((opt) => opt.value === channel);
	if (match) return match.label;
	return channel
		.replace(/_/g, " ")
		.replace(/^\w/, (char) => char.toUpperCase());
}

export function formatGtmRelationKindLabel(kind: string): string {
	const match = GTM_RELATION_KIND_OPTIONS.find((opt) => opt.value === kind);
	if (match) return match.label;
	return kind.replace(/_/g, " ").replace(/^\w/, (char) => char.toUpperCase());
}

export function formatGtmIntermediaryModeLabel(
	mode: string | null | undefined,
): string {
	if (!mode) return "-";
	const match = GTM_INTERMEDIARY_MODE_OPTIONS.find((opt) => opt.value === mode);
	if (match) return match.label;
	return mode.replace(/_/g, " ").replace(/^\w/, (char) => char.toUpperCase());
}

export function formatGtmCostCategoryLabel(category: string): string {
	const match = GTM_COST_CATEGORY_OPTIONS.find((opt) => opt.value === category);
	if (match) return match.label;
	return category
		.replace(/_/g, " ")
		.replace(/^\w/, (char) => char.toUpperCase());
}

async function gtmFetch<T>(
	path: string,
	init: {
		method?: "GET" | "POST" | "PATCH" | "DELETE";
		body?: unknown;
		signal?: AbortSignal;
	} = {},
): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${GTM_BASE}${path}`, {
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

export const gtmKeys = {
	all: ["staff", "gtm"] as const,
	domains: (viewerId: string, state: DomainReviewState, after: string) =>
		[...gtmKeys.all, "domains", viewerId, state, after] as const,
	network: (weeks: number) => [...gtmKeys.all, "network", weeks] as const,
	org: (orgId: string) => [...gtmKeys.all, "org", orgId] as const,
	overview: () => [...gtmKeys.all, "overview"] as const,
	signals: (orgId: string, viewerId: string) =>
		[...gtmKeys.org(orgId), "signals", viewerId] as const,
};

/** email, meeting, shared_people, or a relationship kind such as client_of. */
export type GtmNetworkLinkKind = string;

export interface GtmNetworkNode {
	/** The organisation id, or an opaque prospect id for a reviewed name without an account. */
	key: string;
	org_id: string | null;
	name: string;
	is_customer: boolean;
	status: "customer" | "prospect" | "other";
	region: string | null;
	sector: string | null;
	group: number;
	/** Cluster of nodes more linked to each other than to the rest. */
	community: number;
	links: number;
	customer_links: number;
	momentum: number;
	momentum_change: number;
	/** Momentum at the end of each week, oldest first. */
	momentum_weekly: number[];
}

export interface GtmNetworkGroup {
	group: number;
	size: number;
	customers: number;
	momentum: number;
	top_names: string[];
}

export interface GtmNetworkResponse {
	weeks: number;
	week_starts: string[];
	nodes: GtmNetworkNode[];
	groups: GtmNetworkGroup[];
	edges: {
		a: string;
		b: string;
		weight: number;
		kinds: GtmNetworkLinkKind[];
	}[];
}

export interface GtmOrgLink {
	key: string;
	org_id: string | null;
	name: string;
	status: GtmNetworkNode["status"];
	kinds: string[];
	source_url: string | null;
	evidence: string | null;
}

export interface GtmOrgNetwork {
	week_starts: string[];
	node: GtmNetworkNode | null;
	/** Customers first. */
	links: GtmOrgLink[];
}

export function useGtmOrg(orgId: string, opts?: { enabled?: boolean }) {
	return useQuery({
		enabled: Boolean(orgId) && (opts?.enabled ?? true),
		gcTime: 0,
		queryFn: ({ signal }) =>
			gtmFetch<GtmOrgNetwork>(`/orgs/${orgId}`, { signal }),
		queryKey: gtmKeys.org(orgId),
		retry: false,
		staleTime: 60_000,
	});
}

export type GtmSignalKind =
	| "email_in"
	| "email_out"
	| "email_unknown"
	| "meeting_booked"
	| "meeting_held";
export interface OrgSignals {
	from: string;
	through: string;
	previous_total: number;
	days: { day: string; kind: GtmSignalKind; n: number }[];
	contacts: {
		id: string;
		name: string | null;
		type: "user" | "room_person";
		last_day: string;
		total: number;
		previous_total: number;
		counts: Partial<Record<GtmSignalKind, number>>;
	}[];
}
export type DomainReviewState = "pending" | "prospect";
export interface GtmPendingDomain {
	prospect_name: string | null;
	id: string;
	name: string;
	suggestions: { id: string; name: string }[];
}
export type GtmDomainDecision =
	| { action: "prospect"; name: string }
	| (({ action: "ignore" } | { action: "match"; org_id: string }) & {
			expected_state: DomainReviewState;
	  });

export function useGtmSignals(orgId: string, viewerId: string) {
	return useQuery({
		gcTime: 0,
		queryFn: ({ signal }) =>
			gtmFetch<OrgSignals>(`/orgs/${orgId}/signals`, { signal }),
		queryKey: gtmKeys.signals(orgId, viewerId),
		retry: false,
	});
}
export function useGtmDomains(
	viewerId: string,
	state: DomainReviewState,
	after: string,
) {
	const query = new URLSearchParams({ state });
	if (after) query.set("after", after);
	return useQuery({
		gcTime: 0,
		queryFn: ({ signal }) =>
			gtmFetch<{ domains: GtmPendingDomain[]; next?: string }>(
				`/domains?${query}`,
				{ signal },
			),
		queryKey: gtmKeys.domains(viewerId, state, after),
		retry: false,
	});
}
export function useDecideGtmDomain() {
	const qc = useQueryClient();
	return useMutation({
		gcTime: 0,
		mutationFn: ({
			id,
			decision,
		}: {
			id: string;
			decision: GtmDomainDecision;
		}) =>
			gtmFetch<{ id: string; state: "ignored" | "matched" | "prospect" }>(
				`/domains/${id}/decision`,
				{ body: decision, method: "POST" },
			),
		onSettled: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
		retry: false,
	});
}

export function useGtmNetwork(weeks: number) {
	return useQuery({
		gcTime: 0,
		queryFn: ({ signal }) =>
			gtmFetch<GtmNetworkResponse>(`/network?weeks=${weeks}`, { signal }),
		queryKey: gtmKeys.network(weeks),
		retry: false,
		staleTime: 60_000,
	});
}

export function useGtmOverview() {
	return useQuery({
		queryFn: ({ signal }) =>
			gtmFetch<GtmOverviewResponse>("/overview", { signal }),
		queryKey: gtmKeys.overview(),
		staleTime: 30_000,
	});
}

export function useCreateGtmRelation() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (input: CreateGtmRelationInput) => {
			const res = await gtmFetch<{ relation: GtmRelationRow } | GtmRelationRow>(
				"/relations",
				{
					body: input,
					method: "POST",
				},
			);
			return "relation" in res ? res.relation : res;
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}

export function useDeleteGtmRelation() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (id: string) => {
			await gtmFetch<{ deleted: boolean; id: string } | undefined>(
				`/relations/${encodeURIComponent(id)}`,
				{
					method: "DELETE",
				},
			);
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}

export function useCreateGtmCost() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (input: CreateGtmCostInput) => {
			const res = await gtmFetch<
				{ cost: GtmAcquisitionCostRow } | GtmAcquisitionCostRow
			>("/costs", {
				body: input,
				method: "POST",
			});
			return "cost" in res ? res.cost : res;
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}

export function useDeleteGtmCost() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (id: string) => {
			await gtmFetch<{ deleted: boolean; id: string } | undefined>(
				`/costs/${encodeURIComponent(id)}`,
				{
					method: "DELETE",
				},
			);
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}

export function useUpdatePartnerPlaybook() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ org_id, ...body }: UpdatePartnerPlaybookInput) => {
			const res = await gtmFetch<
				{ partner: GtmPartnerPlaybookRow } | GtmPartnerPlaybookRow
			>(`/partners/${encodeURIComponent(org_id)}/playbook`, {
				body,
				method: "PATCH",
			});
			return "partner" in res ? res.partner : res;
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}

export function useUpdateResourceEditorial() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ id, ...body }: UpdateResourceEditorialInput) => {
			const res = await gtmFetch<
				{ asset: GtmMediaAssetRow } | GtmMediaAssetRow
			>(`/resources/${encodeURIComponent(id)}/editorial`, {
				body,
				method: "PATCH",
			});
			return "asset" in res ? res.asset : res;
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: gtmKeys.all }),
	});
}
