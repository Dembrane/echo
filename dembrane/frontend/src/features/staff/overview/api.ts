import { useQuery } from "@tanstack/react-query";
import type { StageTone } from "@/features/staff/charts";
import { apiJson } from "@/lib/apiJson";
import { useStaffPermissions } from "../shell/useStaffGrant";

export interface OverviewSupportPoint extends Record<string, string | number> {
	label: string;
	opened: number;
	resolved: number;
}

export interface OverviewGrowthPoint extends Record<string, string | number> {
	deals: number;
	label: string;
	organisations: number;
}

export interface OverviewDealStage {
	count: number;
	key: string;
	label: string;
	tone?: StageTone;
	valueEur: number;
}

export interface OverviewTierItem {
	activeCount: number;
	count: number;
	tier: string;
}

export interface OverviewCapAccount {
	hint?: string;
	id: string;
	includedHours: number;
	label: string;
	orgId: string | null;
	usedHours: number;
}

export interface OverviewData {
	approachingCap: OverviewCapAccount[];
	certifiedPractitioners: number;
	dealStages: OverviewDealStage[];
	growth: OverviewGrowthPoint[];
	mrrEur: number;
	openDealPipelineCount: number;
	openDealPipelineEur: number;
	openTriageItems: number;
	activeOrganisations: number;
	supportVolume: OverviewSupportPoint[];
	tierDistribution: OverviewTierItem[];
	unassignedTickets: number;
}

export interface RawBillingRollupRow {
	approaching_cap?: boolean;
	at_cap?: boolean;
	audio_hours?: number;
	audio_hours_included?: number | null;
	is_active?: boolean;
	org_id?: string | null;
	org_name?: string | null;
	tier?: string;
	workspace_id?: string;
	workspace_name?: string;
}

export interface RawBillingRollupAccount {
	billing_account_id?: string;
	is_active?: boolean;
	org_id?: string | null;
	org_name?: string | null;
	tier?: string;
	total_forecast_eur?: number;
}

export interface RawBillingRollupResponse {
	account_count?: number;
	accounts?: RawBillingRollupAccount[];
	active_account_count?: number;
	mrr_eur?: number;
	rows?: RawBillingRollupRow[];
	total_forecast_eur?: number;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as UnknownRecord)
		: {};
}

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function asNumber(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function stageToneForKey(key: string): StageTone {
	switch (key.toLowerCase()) {
		case "won":
		case "closed_won":
			return "positive";
		case "lost":
		case "closed_lost":
			return "danger";
		case "proposal":
		case "negotiation":
		case "qualified":
			return "primary";
		default:
			return "muted";
	}
}

function formatStageLabel(key: string): string {
	const cleaned = key.replace(/[_-]+/g, " ").trim();
	if (!cleaned) return "Stage";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatTierLabel(tier: string): string {
	const cleaned = tier.replace(/[_-]+/g, " ").trim();
	if (!cleaned) return "Free";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function normalizeOverviewResponse(
	rawOverview: unknown,
	billingRollup?: RawBillingRollupResponse | null,
): OverviewData {
	const root = asRecord(rawOverview);
	const kpis = asRecord(root.kpis ?? root.metrics ?? root.summary ?? root);

	const rawMrr =
		billingRollup?.mrr_eur ??
		kpis.mrr_eur ??
		kpis.mrrEur ??
		root.mrr_eur ??
		(kpis.mrr_cents != null ? asNumber(kpis.mrr_cents) / 100 : undefined) ??
		0;

	const activeOrganisations = asNumber(
		kpis.active_organisations ??
			kpis.active_orgs ??
			kpis.activeOrganisations ??
			root.active_organisations ??
			root.active_orgs ??
			billingRollup?.active_account_count,
		0,
	);

	const openDealPipelineEur =
		kpis.open_deal_pipeline_eur != null
			? asNumber(kpis.open_deal_pipeline_eur)
			: kpis.open_pipeline_eur != null
				? asNumber(kpis.open_pipeline_eur)
				: kpis.open_deal_pipeline_cents != null
					? asNumber(kpis.open_deal_pipeline_cents) / 100
					: kpis.open_pipeline_cents != null
						? asNumber(kpis.open_pipeline_cents) / 100
						: asNumber(root.open_deal_pipeline_eur, 0);

	const openDealPipelineCount = asNumber(
		kpis.open_deals ??
			kpis.open_deal_count ??
			kpis.openDealCount ??
			root.open_deals,
		0,
	);

	const openTriageItems = asNumber(
		kpis.open_triage_items ??
			kpis.open_triage_count ??
			kpis.open_triage ??
			kpis.triage_open ??
			root.open_triage_items ??
			root.open_triage,
		0,
	);

	const unassignedTickets = asNumber(
		kpis.unassigned_tickets ??
			kpis.unassigned_support_tickets ??
			root.unassigned_tickets,
		0,
	);

	const certifiedPractitioners = asNumber(
		kpis.certified_practitioners ??
			kpis.active_practitioners ??
			kpis.active_licenses ??
			kpis.active_licences ??
			root.certified_practitioners,
		0,
	);

	const rawSupport = asArray(
		root.support_volume ??
			root.tickets_monthly ??
			root.support_trend ??
			asRecord(root.charts).support_volume ??
			asRecord(root.trends).support_volume,
	);
	const supportVolume: OverviewSupportPoint[] = rawSupport.map((entry, idx) => {
		const row = asRecord(entry);
		return {
			label: asString(
				row.label ?? row.period ?? row.month ?? row.week ?? row.date,
				`P${idx + 1}`,
			),
			opened: asNumber(row.opened ?? row.created ?? row.open, 0),
			resolved: asNumber(row.resolved ?? row.closed ?? row.solved, 0),
		};
	});

	const rawGrowth = asArray(
		root.growth ??
			root.signups_monthly ??
			root.org_deal_growth ??
			root.organisation_deal_growth ??
			asRecord(root.charts).growth ??
			asRecord(root.trends).growth,
	);
	const growth: OverviewGrowthPoint[] = rawGrowth.map((entry, idx) => {
		const row = asRecord(entry);
		return {
			deals: asNumber(row.deals ?? row.new_deals ?? row.deals_created, 0),
			label: asString(
				row.label ?? row.period ?? row.month ?? row.week ?? row.date,
				`P${idx + 1}`,
			),
			organisations: asNumber(
				row.organisations ??
					row.orgs ??
					row.orgs_created ??
					row.new_organisations ??
					row.new_orgs,
				0,
			),
		};
	});

	const rawStages = asArray(
		root.deal_pipeline ??
			root.deal_stages ??
			root.deals_by_stage ??
			root.pipeline_by_stage ??
			asRecord(root.charts).deal_pipeline,
	);
	const dealStages: OverviewDealStage[] = rawStages.map((entry, idx) => {
		const row = asRecord(entry);
		const key = asString(row.stage ?? row.key ?? row.id, `stage-${idx + 1}`);
		const valueEur =
			row.value_eur != null
				? asNumber(row.value_eur)
				: row.total_eur != null
					? asNumber(row.total_eur)
					: row.value_cents != null
						? asNumber(row.value_cents) / 100
						: row.expected_value_cents != null
							? asNumber(row.expected_value_cents) / 100
							: 0;
		return {
			count: asNumber(row.count ?? row.deals, 0),
			key,
			label: asString(row.label ?? row.name, formatStageLabel(key)),
			tone: stageToneForKey(key),
			valueEur,
		};
	});

	const rawTiers = asArray(
		root.tier_distribution ??
			root.tier_breakdown ??
			root.tiers ??
			asRecord(root.charts).tier_distribution,
	);
	let tierDistribution: OverviewTierItem[] = rawTiers.map((entry) => {
		const row = asRecord(entry);
		const tier = asString(row.tier ?? row.key ?? row.label, "free");
		return {
			activeCount: asNumber(row.active_count ?? row.active, 0),
			count: asNumber(row.count ?? row.accounts ?? row.workspaces, 0),
			tier: formatTierLabel(tier),
		};
	});

	if (tierDistribution.length === 0 && billingRollup?.accounts?.length) {
		const grouped = new Map<string, { active: number; count: number }>();
		for (const account of billingRollup.accounts) {
			const tierKey = (account.tier ?? "free").toLowerCase();
			const existing = grouped.get(tierKey) ?? { active: 0, count: 0 };
			existing.count += 1;
			if (account.is_active) existing.active += 1;
			grouped.set(tierKey, existing);
		}
		tierDistribution = [...grouped.entries()]
			.sort((a, b) => b[1].count - a[1].count)
			.map(([tier, stats]) => ({
				activeCount: stats.active,
				count: stats.count,
				tier: formatTierLabel(tier),
			}));
	}

	const rawCap = asArray(
		root.approaching_cap ??
			root.accounts_approaching_cap ??
			root.at_risk ??
			asRecord(root.charts).approaching_cap,
	);
	let approachingCap: OverviewCapAccount[] = rawCap.map((entry, idx) => {
		const row = asRecord(entry);
		const usedHours = asNumber(
			row.audio_hours ?? row.used_hours ?? row.used,
			0,
		);
		const includedHours = asNumber(
			row.audio_hours_included ?? row.included_hours ?? row.cap ?? row.limit,
			100,
		);
		return {
			hint: asString(row.tier ?? row.detail ?? row.reason, "") || undefined,
			id: asString(
				row.workspace_id ?? row.billing_account_id ?? row.org_id ?? row.id,
				`cap-${idx + 1}`,
			),
			includedHours: includedHours > 0 ? includedHours : 100,
			label: asString(
				row.org_name ?? row.workspace_name ?? row.name ?? row.label,
				"Organisation",
			),
			orgId: asString(row.org_id, "") || null,
			usedHours,
		};
	});

	if (approachingCap.length === 0 && billingRollup?.rows?.length) {
		approachingCap = billingRollup.rows
			.filter(
				(row) =>
					(row.approaching_cap || row.at_cap) &&
					row.audio_hours_included != null &&
					row.audio_hours_included > 0,
			)
			.sort((a, b) => {
				const ratioA = (a.audio_hours ?? 0) / (a.audio_hours_included ?? 1);
				const ratioB = (b.audio_hours ?? 0) / (b.audio_hours_included ?? 1);
				return ratioB - ratioA;
			})
			.slice(0, 6)
			.map((row, idx) => ({
				hint: row.tier ? formatTierLabel(row.tier) : undefined,
				id: row.workspace_id ?? `rollup-cap-${idx + 1}`,
				includedHours: row.audio_hours_included ?? 100,
				label: row.org_name || row.workspace_name || "Organisation",
				orgId: row.org_id ?? null,
				usedHours: row.audio_hours ?? 0,
			}));
	}

	const derivedPipelineEur =
		openDealPipelineEur > 0
			? openDealPipelineEur
			: dealStages
					.filter((s) => !/lost|won/.test(s.key.toLowerCase()))
					.reduce((sum, stage) => sum + stage.valueEur, 0);

	const derivedPipelineCount =
		openDealPipelineCount > 0
			? openDealPipelineCount
			: dealStages
					.filter((s) => !/lost|won/.test(s.key.toLowerCase()))
					.reduce((sum, stage) => sum + stage.count, 0);

	return {
		activeOrganisations,
		approachingCap,
		certifiedPractitioners,
		dealStages,
		growth,
		mrrEur: asNumber(rawMrr, 0),
		openDealPipelineCount: derivedPipelineCount,
		openDealPipelineEur: derivedPipelineEur,
		openTriageItems,
		supportVolume,
		tierDistribution,
		unassignedTickets,
	};
}

export const staffOverviewKeys = {
	billing: ["v2", "admin", "billing-rollup", "overview"] as const,
	overview: ["v2", "admin", "overview"] as const,
};

export function useStaffOverview() {
	const { read, write, viewerId } = useStaffPermissions();
	const accounts = read("staff:accounts");
	const billing = accounts && read("staff:billing");
	const support = read("staff:support");
	const training = read("staff:training");
	const feedback = read("staff:feedback");
	const overviewQuery = useQuery({
		enabled: accounts,
		gcTime: 0,
		queryFn: ({ signal }) => apiJson<unknown>("/v2/admin/overview", { signal }),
		queryKey: [
			...staffOverviewKeys.overview,
			viewerId,
			billing,
			support,
			training,
			feedback,
		],
		staleTime: 30_000,
	});

	const billingQuery = useQuery({
		enabled: billing,
		gcTime: 0,
		queryFn: ({ signal }) =>
			apiJson<RawBillingRollupResponse>("/v2/admin/billing-overview", {
				signal,
			}),
		queryKey: [...staffOverviewKeys.billing, viewerId],
		retry: false,
		staleTime: 60_000,
	});

	const figures =
		billing &&
		!billingQuery.isError &&
		typeof billingQuery.data?.mrr_eur === "number"
			? billingQuery.data
			: undefined;
	const data =
		accounts && overviewQuery.data
			? normalizeOverviewResponse(overviewQuery.data, figures)
			: null;

	return {
		billing,
		billingReady: Boolean(figures),
		canEdit: write("staff:accounts"),
		data,
		error: overviewQuery.error,
		isError: overviewQuery.isError,
		isLoading: overviewQuery.isLoading,
		refetch: async () => {
			if (!accounts) return;
			await Promise.all([
				overviewQuery.refetch(),
				billing && billingQuery.refetch(),
			]);
		},
		support,
		training,
	};
}
