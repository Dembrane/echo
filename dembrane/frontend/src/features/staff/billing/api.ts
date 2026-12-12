import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiBudgetOverride } from "@/hooks/useAiCosts";
import { apiJson } from "@/lib/apiJson";
import type { BillingPeriod } from "@/lib/tiers";

const BASE = "/v2/admin";

// ---------------------------------------------------------------------------
// Billing rollup types (GET /api/v2/admin/billing-rollup)
// Matches packages/staff/src/rollup.ts and AdminSettingsRoute.tsx.
// ---------------------------------------------------------------------------

export interface BillingContact {
	user_id: string | null;
	display_name: string | null;
	email: string | null;
}

export interface BillingRow {
	workspace_id: string;
	workspace_name: string;
	org_id: string;
	org_name: string;
	billing_account_id: string | null;
	account_scope: "organisation" | "workspace" | null;
	tier: string;
	is_partner_owned: boolean;
	org_is_partner: boolean;
	billed_to_team_id: string | null;
	billed_to_team_name: string | null;
	audio_hours: number;
	audio_hours_included: number | null;
	hours_pct: number | null;
	over_hours: number;
	hour_overage_eur: number;
	seat_count: number;
	seats_included: number | null;
	over_seats: number;
	seat_overage_eur: number;
	external_count: number;
	observer_count: number;
	base_price_eur: number | null;
	total_forecast_eur: number | null;
	pilot_hard_block: boolean;
	approaching_cap: boolean;
	at_cap: boolean;
	downgraded_at: string | null;
	downgraded_from_tier: string | null;
	is_active: boolean;
	workspace_admins: BillingContact[];
	tier_expires_at: string | null;
	type_discount: string | null;
	percent_discount: number | null;
	billing_period: BillingPeriod | string | null;
	payment_mode?: string | null;
}

export interface AccountRow {
	billing_account_id: string;
	label: string;
	account_scope: "organisation" | "workspace" | null;
	org_id: string | null;
	org_name: string | null;
	tier: string;
	workspace_count: number;
	active_workspace_count: number;
	seat_count: number;
	external_count: number;
	observer_count: number;
	base_price_eur: number | null;
	total_forecast_eur: number;
	is_trial: boolean;
	is_managed: boolean;
	is_comped: boolean;
	is_active: boolean;
	tier_expires_at: string | null;
	type_discount: string | null;
	percent_discount: number | null;
	payment_mode: string | null;
	ai_budget?: AiBudgetOverride;
	workspaces: BillingRow[];
}

export interface BillingRollup {
	cycle_start: string;
	cycle_end_exclusive: string;
	workspace_count: number;
	active_workspace_count: number;
	account_count: number;
	active_account_count: number;
	trial_account_count: number;
	managed_account_count: number;
	comped_account_count: number;
	total_base_eur: number;
	total_overage_eur: number;
	total_forecast_eur: number;
	mrr_eur: number;
	logins_last_30d: number;
	accounts: AccountRow[];
	rows: BillingRow[];
}

// ---------------------------------------------------------------------------
// Billing metrics types (GET /api/v2/admin/billing/metrics)
// ---------------------------------------------------------------------------

export interface BillingMonthlySeriesPoint {
	month: string;
	invoiced_eur: number;
	collected_eur: number;
	mrr_eur?: number;
}

export interface BillingTierBreakdownItem {
	tier: string;
	count: number;
	mrr_eur: number;
	seats?: number;
}

export interface BillingMetricsResponse {
	mrr_eur: number;
	arr_eur: number;
	forecast_overage_eur: number;
	paid_account_count: number;
	trial_account_count: number;
	managed_account_count: number;
	comped_account_count: number;
	at_or_near_cap_count: number;
	has_overage_metric?: boolean;
	has_cap_metric?: boolean;
	open_invoices_eur: number;
	overdue_invoices_eur: number;
	overdue_invoice_count: number;
	paid_last_30d_eur: number;
	monthly_series: BillingMonthlySeriesPoint[];
	by_tier: BillingTierBreakdownItem[];
}

// ---------------------------------------------------------------------------
// Invoices ledger types (GET /api/v2/admin/billing/invoices)
// ---------------------------------------------------------------------------

export type BillingInvoiceStatus =
	| "open"
	| "overdue"
	| "paid"
	| "void"
	| "draft";

export type BillingInvoiceChannel =
	| "peppol"
	| "managed"
	| "mollie"
	| "bank_transfer"
	| "other";

export interface BillingInvoiceRow {
	id: string;
	invoice_number: string;
	org_id: string | null;
	org_name: string;
	billing_account_id: string | null;
	document_id: string | null;
	status: BillingInvoiceStatus;
	channel: BillingInvoiceChannel;
	amount_eur: number;
	currency: string;
	issued_at: string | null;
	due_at: string | null;
	paid_at: string | null;
	days_overdue: number;
	reminded_at: string | null;
	reminder_count: number;
	pdf_url: string | null;
	payment_url: string | null;
	reference: string | null;
	exact_id: string | null;
}

export interface BillingInvoicesSummary {
	open_eur: number;
	overdue_eur: number;
	overdue_count: number;
	paid_30d_eur: number;
}

export interface BillingInvoicesResponse {
	invoices: BillingInvoiceRow[];
	summary: BillingInvoicesSummary;
}

export interface RemindInvoicePayload {
	invoiceId: string;
	note?: string;
}

export interface RemindInvoiceResponse {
	ok?: boolean;
	invoice_id?: string;
	reminded_at?: string | null;
	reminder_count?: number;
	detail?: string;
}

export interface BillingInvoicesFilterParams {
	status?: string;
	channel?: string;
	orgId?: string;
}

// ---------------------------------------------------------------------------
// Normalization helpers (resilient to minor API envelope variations)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function asNumber(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function asNullableString(value: unknown): string | null {
	if (typeof value === "string" && value.trim().length > 0) return value.trim();
	return null;
}

function normalizeStatus(raw: unknown): BillingInvoiceStatus {
	const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (
		value === "open" ||
		value === "overdue" ||
		value === "paid" ||
		value === "void" ||
		value === "draft"
	) {
		return value;
	}
	if (value === "sent" || value === "unpaid" || value === "pending") {
		return "open";
	}
	if (value === "settled" || value === "completed") {
		return "paid";
	}
	if (value === "cancelled" || value === "canceled" || value === "credited") {
		return "void";
	}
	return "open";
}

function normalizeChannel(raw: unknown): BillingInvoiceChannel {
	const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (value.includes("peppol") || value.includes("e_invoice")) return "peppol";
	if (value.includes("mollie") || value.includes("online") || value === "saas")
		return "mollie";
	if (
		value.includes("managed") ||
		value === "manual" ||
		value.includes("offline") ||
		value.includes("exact")
	) {
		return "managed";
	}
	if (value.includes("bank") || value.includes("transfer")) {
		return "bank_transfer";
	}
	return "other";
}

function computeDaysOverdue(
	dueAt: string | null,
	status: BillingInvoiceStatus,
	nowMs = Date.now(),
): number {
	if (status === "paid" || status === "void" || !dueAt) return 0;
	const dueMs = Date.parse(dueAt);
	if (Number.isNaN(dueMs)) return 0;
	const diffDays = Math.floor((nowMs - dueMs) / 86_400_000);
	return diffDays > 0 ? diffDays : 0;
}

export function normalizeBillingMetrics(raw: unknown): BillingMetricsResponse {
	const rec = asRecord(raw);
	const summary = asRecord(rec.summary);
	const mrr = asNumber(
		rec.mrr_eur ?? rec.mrr ?? summary.mrr_eur ?? summary.mrr,
		0,
	);
	const arr = asNumber(
		rec.arr_eur ?? rec.arr ?? summary.arr_eur ?? summary.arr,
		mrr * 12,
	);
	const rawForecastOverage =
		rec.forecast_overage_eur ??
		summary.forecast_overage_eur ??
		rec.total_overage_eur ??
		summary.total_overage_eur ??
		rec.overage_eur ??
		summary.overage_eur;
	const hasOverageMetric =
		rawForecastOverage !== undefined && rawForecastOverage !== null;
	const forecastOverage = asNumber(rawForecastOverage, 0);
	const paidAccounts = asNumber(
		rec.paid_account_count ??
			rec.paid_accounts ??
			rec.paying_account_count ??
			summary.paid_accounts ??
			summary.paid_account_count,
		0,
	);
	const trials = asNumber(
		rec.trial_account_count ??
			rec.trial_accounts ??
			rec.trials ??
			summary.trial_accounts ??
			summary.trial_account_count,
		0,
	);
	const managed = asNumber(
		rec.managed_account_count ??
			rec.managed_accounts ??
			summary.managed_accounts ??
			summary.managed_account_count,
		0,
	);
	const comped = asNumber(
		rec.comped_account_count ??
			rec.comped_accounts ??
			summary.comped_accounts ??
			summary.comped_account_count,
		0,
	);
	const rawExplicitCap =
		rec.at_or_near_cap_count ??
		summary.at_or_near_cap_count ??
		rec.at_or_near_cap ??
		summary.at_or_near_cap;
	const rawSplitCap =
		rec.at_cap_count ??
		summary.at_cap_count ??
		rec.approaching_cap_count ??
		summary.approaching_cap_count;
	const hasCapMetric =
		(rawExplicitCap !== undefined && rawExplicitCap !== null) ||
		(rawSplitCap !== undefined && rawSplitCap !== null);
	const atOrNearCap = asNumber(
		rawExplicitCap ??
			asNumber(rec.at_cap_count ?? summary.at_cap_count, 0) +
				asNumber(rec.approaching_cap_count ?? summary.approaching_cap_count, 0),
		0,
	);

	const rawSeries = Array.isArray(rec.monthly_series)
		? rec.monthly_series
		: Array.isArray(rec.monthly_revenue)
			? rec.monthly_revenue
			: Array.isArray(rec.monthly)
				? rec.monthly
				: Array.isArray(rec.series)
					? rec.series
					: [];

	const monthlySeries: BillingMonthlySeriesPoint[] = rawSeries.map((entry) => {
		const point = asRecord(entry);
		const month =
			asNullableString(point.month ?? point.label ?? point.period) ?? "";
		return {
			collected_eur: asNumber(
				point.collected_eur ?? point.collected ?? point.paid_eur,
				0,
			),
			invoiced_eur: asNumber(
				point.invoiced_eur ?? point.invoiced ?? point.billed_eur,
				0,
			),
			month,
			mrr_eur:
				point.mrr_eur !== undefined ? asNumber(point.mrr_eur, 0) : undefined,
		};
	});

	const rawTiers = Array.isArray(rec.by_tier)
		? rec.by_tier
		: Array.isArray(rec.tier_mix)
			? rec.tier_mix
			: Array.isArray(rec.tiers)
				? rec.tiers
				: Array.isArray(rec.tier_breakdown)
					? rec.tier_breakdown
					: [];

	const byTier: BillingTierBreakdownItem[] = rawTiers.map((entry) => {
		const item = asRecord(entry);
		return {
			count: asNumber(item.count ?? item.accounts ?? item.account_count, 0),
			mrr_eur: asNumber(item.mrr_eur ?? item.mrr ?? item.forecast_eur, 0),
			seats: item.seats !== undefined ? asNumber(item.seats, 0) : undefined,
			tier: asNullableString(item.tier ?? item.name ?? item.key) ?? "free",
		};
	});

	return {
		arr_eur: arr,
		at_or_near_cap_count: atOrNearCap,
		by_tier: byTier,
		comped_account_count: comped,
		forecast_overage_eur: forecastOverage,
		has_cap_metric: hasCapMetric,
		has_overage_metric: hasOverageMetric,
		managed_account_count: managed,
		monthly_series: monthlySeries,
		mrr_eur: mrr,
		open_invoices_eur: asNumber(
			rec.open_invoices_eur ?? rec.open_eur ?? summary.open_invoices_eur,
			0,
		),
		overdue_invoice_count: asNumber(
			rec.overdue_invoice_count ??
				rec.overdue_count ??
				summary.overdue_invoices_count,
			0,
		),
		overdue_invoices_eur: asNumber(
			rec.overdue_invoices_eur ??
				rec.overdue_eur ??
				summary.overdue_invoices_eur,
			0,
		),
		paid_account_count: paidAccounts,
		paid_last_30d_eur: asNumber(
			rec.paid_last_30d_eur ?? rec.paid_30d_eur ?? rec.collected_30d_eur,
			0,
		),
		trial_account_count: trials,
	};
}

export function isSafeHttpUrl(url: string | null | undefined): url is string {
	if (!url) return false;
	return /^https?:\/\//i.test(url.trim());
}

export function formatInvoiceEur(value: number, locale = "en-GB"): string {
	const rounded = Math.round(value * 100) / 100;
	const hasCents = !Number.isInteger(rounded);
	return new Intl.NumberFormat(locale, {
		currency: "EUR",
		maximumFractionDigits: hasCents ? 2 : 0,
		minimumFractionDigits: hasCents ? 2 : 0,
		style: "currency",
	}).format(rounded);
}

/**
 * Returns every billing account in the rollup plus synthesized workspace-scoped
 * entries for any unattached workspaces (for example free-tier workspaces with
 * no billing_account_id) so tier counts and the Subscriptions table stay aligned.
 */
export function collectRollupAccounts(
	rollup: BillingRollup | null | undefined,
): AccountRow[] {
	if (!rollup) return [];
	const accounts: AccountRow[] = [...rollup.accounts];
	const knownIds = new Set(accounts.map((a) => a.billing_account_id));
	const attachedWorkspaceIds = new Set<string>();
	for (const acc of accounts) {
		for (const ws of acc.workspaces) {
			attachedWorkspaceIds.add(ws.workspace_id);
		}
	}

	for (const ws of rollup.rows) {
		if (attachedWorkspaceIds.has(ws.workspace_id)) continue;
		if (ws.billing_account_id && knownIds.has(ws.billing_account_id)) continue;
		const syntheticId = ws.billing_account_id ?? `workspace:${ws.workspace_id}`;
		if (knownIds.has(syntheticId)) continue;
		knownIds.add(syntheticId);
		const tier = (ws.tier || "free").trim().toLowerCase();
		accounts.push({
			account_scope: ws.account_scope ?? "workspace",
			active_workspace_count: ws.is_active ? 1 : 0,
			ai_budget: { amount_micro_eur: null, unlimited: false, until: null },
			base_price_eur: ws.base_price_eur,
			billing_account_id: syntheticId,
			external_count: ws.external_count,
			is_active: ws.is_active,
			is_comped: false,
			is_managed: ws.payment_mode === "offline",
			is_trial: ws.type_discount === "trial",
			label: ws.workspace_name || ws.org_name || ws.workspace_id,
			observer_count: ws.observer_count,
			org_id: ws.org_id || null,
			org_name: ws.org_name || null,
			payment_mode: ws.payment_mode ?? null,
			percent_discount: ws.percent_discount,
			seat_count: ws.seat_count,
			tier,
			tier_expires_at: ws.tier_expires_at,
			total_forecast_eur: ws.total_forecast_eur ?? 0,
			type_discount: ws.type_discount,
			workspace_count: 1,
			workspaces: [ws],
		});
	}

	return accounts;
}

export function deriveMetricsFromRollup(
	rollup: BillingRollup,
): BillingMetricsResponse {
	const allAccounts = collectRollupAccounts(rollup);
	const paidAccounts = allAccounts.filter(
		(a) => !a.is_comped && !a.is_trial && a.total_forecast_eur > 0,
	).length;
	const atOrNearCap = allAccounts.filter((a) =>
		a.workspaces.some((w) => w.at_cap || w.approaching_cap),
	).length;

	const tierMap = new Map<string, { count: number; mrr: number }>();
	for (const acc of allAccounts) {
		const key = (acc.tier || "free").trim().toLowerCase();
		const prev = tierMap.get(key) ?? { count: 0, mrr: 0 };
		prev.count += 1;
		prev.mrr += acc.total_forecast_eur;
		tierMap.set(key, prev);
	}

	const byTier: BillingTierBreakdownItem[] = [...tierMap.entries()].map(
		([tier, stats]) => ({
			count: stats.count,
			mrr_eur: Math.round(stats.mrr * 100) / 100,
			tier,
		}),
	);

	return {
		arr_eur: Math.round(rollup.mrr_eur * 12 * 100) / 100,
		at_or_near_cap_count: atOrNearCap,
		by_tier: byTier,
		comped_account_count: rollup.comped_account_count,
		forecast_overage_eur: rollup.total_overage_eur,
		managed_account_count: rollup.managed_account_count,
		monthly_series: [],
		mrr_eur: rollup.mrr_eur,
		open_invoices_eur: 0,
		overdue_invoice_count: 0,
		overdue_invoices_eur: 0,
		paid_account_count: paidAccounts,
		paid_last_30d_eur: 0,
		trial_account_count: rollup.trial_account_count,
	};
}

export function normalizeBillingInvoiceRow(raw: unknown): BillingInvoiceRow {
	const rec = asRecord(raw);
	const dueAt = asNullableString(rec.due_at ?? rec.due_on ?? rec.due_date);
	const issuedAt = asNullableString(
		rec.issued_at ?? rec.issued_on ?? rec.created_at,
	);
	const paidAt = asNullableString(rec.paid_at ?? rec.settled_at);
	const status = normalizeStatus(rec.status);
	const explicitDays =
		rec.days_overdue !== undefined && rec.days_overdue !== null
			? asNumber(rec.days_overdue, 0)
			: computeDaysOverdue(dueAt, status);
	const resolvedStatus: BillingInvoiceStatus =
		status === "open" && explicitDays > 0 ? "overdue" : status;

	const cents = rec.amount_cents ?? rec.total_cents ?? rec.subtotal_cents;
	const amountEur =
		rec.amount_eur !== undefined && rec.amount_eur !== null
			? asNumber(rec.amount_eur, 0)
			: cents !== undefined && cents !== null
				? Math.round(asNumber(cents, 0)) / 100
				: asNumber(rec.total_eur ?? rec.amount, 0);

	const id =
		asNullableString(rec.id ?? rec.invoice_id) ??
		asNullableString(rec.invoice_number ?? rec.number) ??
		"unknown";

	return {
		amount_eur: amountEur,
		billing_account_id: asNullableString(rec.billing_account_id),
		channel: normalizeChannel(
			rec.channel ?? rec.payment_channel ?? rec.delivery ?? rec.payment_mode,
		),
		currency: asNullableString(rec.currency) ?? "EUR",
		days_overdue: explicitDays,
		document_id:
			asNullableString(rec.document_id) ??
			(rec.source === "invoice_document" ? asNullableString(rec.id) : null),
		due_at: dueAt,
		exact_id: asNullableString(rec.exact_id),
		id,
		invoice_number:
			asNullableString(rec.invoice_number ?? rec.number) ?? id.slice(0, 12),
		issued_at: issuedAt,
		org_id: asNullableString(rec.org_id ?? rec.organisation_id),
		org_name:
			asNullableString(rec.org_name ?? rec.organisation_name ?? rec.customer) ??
			"Unknown organisation",
		paid_at: paidAt,
		payment_url: asNullableString(rec.payment_url ?? rec.checkout_url),
		pdf_url: asNullableString(rec.pdf_url ?? rec.document_url ?? rec.file_url),
		reference: asNullableString(rec.reference ?? rec.po_number),
		reminded_at: asNullableString(rec.reminded_at ?? rec.last_reminded_at),
		reminder_count: asNumber(
			rec.reminder_count ?? rec.reminders_sent,
			rec.reminded_at || rec.last_reminded_at ? 1 : 0,
		),
		status: resolvedStatus,
	};
}

export function computeInvoicesSummary(
	invoices: readonly BillingInvoiceRow[],
	nowMs = Date.now(),
): BillingInvoicesSummary {
	const thirtyDaysAgo = nowMs - 30 * 86_400_000;
	let openEur = 0;
	let overdueEur = 0;
	let overdueCount = 0;
	let paid30dEur = 0;

	for (const inv of invoices) {
		if (inv.status === "open") {
			openEur += inv.amount_eur;
		} else if (inv.status === "overdue") {
			openEur += inv.amount_eur;
			overdueEur += inv.amount_eur;
			overdueCount += 1;
		} else if (inv.status === "paid") {
			const paidMs = inv.paid_at ? Date.parse(inv.paid_at) : Number.NaN;
			if (!Number.isNaN(paidMs) && paidMs >= thirtyDaysAgo) {
				paid30dEur += inv.amount_eur;
			}
		}
	}

	return {
		open_eur: Math.round(openEur * 100) / 100,
		overdue_count: overdueCount,
		overdue_eur: Math.round(overdueEur * 100) / 100,
		paid_30d_eur: Math.round(paid30dEur * 100) / 100,
	};
}

export function normalizeBillingInvoices(
	raw: unknown,
): BillingInvoicesResponse {
	const rec = asRecord(raw);
	const rawList = Array.isArray(raw)
		? raw
		: Array.isArray(rec.invoices)
			? rec.invoices
			: Array.isArray(rec.items)
				? rec.items
				: [];

	const invoices = rawList.map(normalizeBillingInvoiceRow);
	const computed = computeInvoicesSummary(invoices);
	const rawSummary = asRecord(rec.summary);

	return {
		invoices,
		summary: {
			open_eur:
				rawSummary.open_eur !== undefined
					? asNumber(rawSummary.open_eur, computed.open_eur)
					: computed.open_eur,
			overdue_count:
				rawSummary.overdue_count !== undefined
					? asNumber(rawSummary.overdue_count, computed.overdue_count)
					: computed.overdue_count,
			overdue_eur:
				rawSummary.overdue_eur !== undefined
					? asNumber(rawSummary.overdue_eur, computed.overdue_eur)
					: computed.overdue_eur,
			paid_30d_eur:
				rawSummary.paid_30d_eur !== undefined
					? asNumber(rawSummary.paid_30d_eur, computed.paid_30d_eur)
					: rawSummary.paid_last_30d_eur !== undefined
						? asNumber(rawSummary.paid_last_30d_eur, computed.paid_30d_eur)
						: computed.paid_30d_eur,
		},
	};
}

// ---------------------------------------------------------------------------
// Query keys & hooks
// ---------------------------------------------------------------------------

export const staffBillingKeys = {
	all: ["v2", "admin", "billing"] as const,
	invoices: (params?: BillingInvoicesFilterParams) =>
		[
			"v2",
			"admin",
			"billing",
			"invoices",
			params?.status ?? "all",
			params?.channel ?? "all",
			params?.orgId ?? "all",
		] as const,
	metrics: (months = 6) =>
		["v2", "admin", "billing", "metrics", months] as const,
	orgSummary: (orgId: string) =>
		["v2", "admin", "billing-rollup", "organisation", orgId] as const,
	rollup: (monthOffset = 0) =>
		["v2", "admin", "billing-rollup", monthOffset] as const,
};

export function useBillingMetrics(opts?: {
	months?: number;
	enabled?: boolean;
}) {
	const months = opts?.months ?? 6;
	const enabled = opts?.enabled ?? true;
	return useQuery({
		enabled,
		queryFn: async () => {
			const q = new URLSearchParams({ months: String(months) });
			const res = await apiJson<unknown>(`${BASE}/billing/metrics?${q}`);
			return normalizeBillingMetrics(res);
		},
		queryKey: staffBillingKeys.metrics(months),
		staleTime: 60_000,
	});
}

export function toBackendInvoiceChannelParam(
	channel: string | undefined,
): string | null {
	if (!channel) return null;
	const normalized = channel.trim().toLowerCase();
	if (!normalized || normalized === "all") return normalized || null;
	if (
		normalized === "managed" ||
		normalized === "manual" ||
		normalized === "offline" ||
		normalized === "bank_transfer"
	) {
		return "manual";
	}
	if (normalized === "peppol" || normalized === "mollie") {
		return normalized;
	}
	return null;
}

export function useBillingInvoices(
	params?: BillingInvoicesFilterParams,
	opts?: { enabled?: boolean },
) {
	const enabled = opts?.enabled ?? true;
	return useQuery({
		enabled,
		queryFn: async () => {
			const q = new URLSearchParams();
			if (params?.status && params.status !== "all") {
				q.set("status", params.status);
			}
			const mappedChannel = toBackendInvoiceChannelParam(params?.channel);
			if (mappedChannel && mappedChannel !== "all") {
				q.set("channel", mappedChannel);
			}
			if (params?.orgId) q.set("org_id", params.orgId);
			const suffix = q.toString() ? `?${q}` : "";
			const res = await apiJson<unknown>(`${BASE}/billing/invoices${suffix}`);
			return normalizeBillingInvoices(res);
		},
		queryKey: staffBillingKeys.invoices(params),
		staleTime: 30_000,
	});
}

export function useRemindInvoice() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ invoiceId, note }: RemindInvoicePayload) =>
			apiJson<RemindInvoiceResponse>(
				`${BASE}/billing/invoices/${encodeURIComponent(invoiceId)}/remind`,
				{
					body: note ? { note } : {},
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffBillingKeys.all });
		},
	});
}

export interface MarkInvoicePaidPayload {
	billingAccountId: string;
	amountEur?: number;
	isEInvoice?: boolean;
	paymentSource?: string;
	paymentReference?: string;
}

export function useMarkInvoicePaid() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			billingAccountId,
			amountEur,
			isEInvoice = false,
			paymentSource = "bank-transfer",
			paymentReference,
		}: MarkInvoicePaidPayload) =>
			apiJson<Record<string, unknown>>(
				`${BASE}/billing-accounts/${encodeURIComponent(billingAccountId)}/mark-invoice-paid`,
				{
					body: {
						...(amountEur != null && amountEur > 0
							? { amount_eur: amountEur }
							: {}),
						is_einvoice: isEInvoice,
						...(paymentReference?.trim()
							? { payment_reference: paymentReference.trim() }
							: {}),
						payment_source: paymentSource,
					},
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffBillingKeys.all });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
		},
	});
}

type OrgPlan = Pick<
	AccountRow,
	| "billing_account_id"
	| "org_id"
	| "tier"
	| "tier_expires_at"
	| "type_discount"
	| "percent_discount"
	| "payment_mode"
	| "seat_count"
	| "external_count"
	| "active_workspace_count"
	| "total_forecast_eur"
> & { primary_workspace_id: string | null };

export function useOrgBillingSummary(orgId: string, enabled = true) {
	return useQuery({
		enabled: enabled && Boolean(orgId),
		gcTime: 0,
		queryFn: ({ signal }) =>
			apiJson<{ accounts: OrgPlan[] }>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/billing-summary`,
				{ signal },
			),
		queryKey: staffBillingKeys.orgSummary(orgId),
		staleTime: 60_000,
	});
}

export function useBillingRollup(
	monthOffset = 0,
	opts?: { enabled?: boolean },
) {
	const enabled = opts?.enabled ?? true;
	return useQuery({
		enabled,
		queryFn: () =>
			apiJson<BillingRollup>(
				`${BASE}/billing-rollup?month_offset=${monthOffset}`,
			),
		queryKey: staffBillingKeys.rollup(monthOffset),
		staleTime: 60_000,
	});
}
