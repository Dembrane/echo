import { t } from "@lingui/core/macro";
import { Box, SimpleGrid, Skeleton, Stack } from "@mantine/core";
import { useCallback, useMemo } from "react";
import { hasOwn } from "@/lib/hasOwn";
import {
	formatTrendValue,
	StageFunnelBar,
	type StageFunnelItem,
	type StageTone,
	StatStrip,
	type StatStripItem,
	TrendChart,
} from "../charts";
import {
	type BillingMetricsResponse,
	type BillingRollup,
	deriveMetricsFromRollup,
	useBillingMetrics,
} from "./api";

export type SubscriptionStatFilter =
	| "all"
	| "paid"
	| "trials"
	| "at_cap"
	| "overage";

export interface SubscriptionsAnalyticsHeaderProps {
	metrics?: BillingMetricsResponse | null;
	rollup?: BillingRollup | null;
	months?: number;
	fetchMetrics?: boolean;
	activeFilter?: SubscriptionStatFilter | null;
	activeTier?: string | null;
	onSelectFilter?: (filter: SubscriptionStatFilter | null) => void;
	onSelectTier?: (tier: string | null) => void;
	isLoading?: boolean;
	locale?: string;
}

const TIER_LABELS: Readonly<Record<string, string>> = {
	changemaker: "Changemaker",
	free: "Free",
	guardian: "Guardian",
	innovator: "Innovator",
	pilot: "Pilot",
	pioneer: "Pioneer",
};

const TIER_TONES: Readonly<Record<string, StageTone>> = {
	changemaker: "primary",
	free: "muted",
	guardian: "positive",
	innovator: "default",
	pilot: "muted",
	pioneer: "primary",
};

function formatTierLabel(tier: string): string {
	const key = tier.toLowerCase();
	if (hasOwn(TIER_LABELS, key)) return TIER_LABELS[key];
	if (!tier) return "Other";
	return tier.charAt(0).toUpperCase() + tier.slice(1);
}

export function SubscriptionsAnalyticsHeader({
	metrics: externalMetrics,
	rollup,
	months = 6,
	fetchMetrics = true,
	activeFilter = null,
	activeTier = null,
	onSelectFilter,
	onSelectTier,
	isLoading: externalLoading,
	locale = "en-GB",
}: SubscriptionsAnalyticsHeaderProps) {
	const shouldFetch = externalMetrics === undefined && fetchMetrics;
	const metricsQuery = useBillingMetrics({ enabled: shouldFetch, months });

	const resolvedMetrics = useMemo<BillingMetricsResponse | null>(() => {
		const derived = rollup ? deriveMetricsFromRollup(rollup) : null;
		const base = externalMetrics ?? metricsQuery.data ?? null;
		if (!base) return derived;
		if (!derived) return base;
		return {
			...base,
			at_or_near_cap_count:
				base.has_cap_metric !== false &&
				(base.at_or_near_cap_count > 0 || externalMetrics !== undefined)
					? base.at_or_near_cap_count
					: derived.at_or_near_cap_count || base.at_or_near_cap_count,
			by_tier:
				externalMetrics === undefined && derived.by_tier.length > 0
					? derived.by_tier
					: base.by_tier,
			forecast_overage_eur:
				base.has_overage_metric !== false &&
				(base.forecast_overage_eur > 0 || externalMetrics !== undefined)
					? base.forecast_overage_eur
					: derived.forecast_overage_eur || base.forecast_overage_eur,
		};
	}, [externalMetrics, metricsQuery.data, rollup]);

	const isLoading =
		externalLoading ?? (shouldFetch && metricsQuery.isLoading && !rollup);

	const handleToggleFilter = useCallback(
		(target: SubscriptionStatFilter) => {
			if (!onSelectFilter) return;
			if (target === "all") {
				onSelectFilter(null);
				return;
			}
			onSelectFilter(activeFilter === target ? null : target);
		},
		[activeFilter, onSelectFilter],
	);

	const statItems = useMemo<StatStripItem[]>(() => {
		const m = resolvedMetrics;
		const mrr = m?.mrr_eur ?? 0;
		const arr = m?.arr_eur ?? mrr * 12;
		const overage = m?.forecast_overage_eur ?? 0;
		const paid = m?.paid_account_count ?? 0;
		const trials = m?.trial_account_count ?? 0;
		const atCap = m?.at_or_near_cap_count ?? 0;
		const clickable = Boolean(onSelectFilter);

		return [
			{
				active: activeFilter === "paid",
				hint: t`Recurring monthly`,
				id: "mrr",
				label: t`MRR`,
				onClick: clickable ? () => handleToggleFilter("paid") : undefined,
				tone: "primary",
				value: formatTrendValue(mrr, "currency_eur", locale),
			},
			{
				active: activeFilter === "all",
				hint: t`Annualised run rate`,
				id: "arr",
				label: t`ARR`,
				onClick: clickable ? () => handleToggleFilter("all") : undefined,
				tone: "default",
				value: formatTrendValue(arr, "currency_eur", locale),
			},
			{
				active: activeFilter === "overage",
				hint: overage > 0 ? t`Metered above cap` : t`Within included limits`,
				id: "forecast-overage",
				label: t`Forecast overage`,
				onClick: clickable ? () => handleToggleFilter("overage") : undefined,
				tone: overage > 0 ? "danger" : "default",
				value: formatTrendValue(overage, "currency_eur", locale),
			},
			{
				active: activeFilter === "paid",
				hint:
					m && m.managed_account_count > 0
						? t`${m.managed_account_count} managed`
						: t`Active paying`,
				id: "paid-accounts",
				label: t`Paid accounts`,
				onClick: clickable ? () => handleToggleFilter("paid") : undefined,
				tone: "positive",
				value: paid.toLocaleString(locale),
			},
			{
				active: activeFilter === "trials",
				hint: t`Evaluation window`,
				id: "trials",
				label: t`Trials`,
				onClick: clickable ? () => handleToggleFilter("trials") : undefined,
				tone: "default",
				value: trials.toLocaleString(locale),
			},
			{
				active: activeFilter === "at_cap",
				hint: atCap > 0 ? t`80% or more used` : t`No accounts near cap`,
				id: "at-or-near-cap",
				label: t`At or near cap`,
				onClick: clickable ? () => handleToggleFilter("at_cap") : undefined,
				tone: atCap > 0 ? "danger" : "default",
				value: atCap.toLocaleString(locale),
			},
		];
	}, [
		resolvedMetrics,
		activeFilter,
		locale,
		onSelectFilter,
		handleToggleFilter,
	]);

	const tierFunnelItems = useMemo<StageFunnelItem[]>(() => {
		const rawTiers = resolvedMetrics?.by_tier ?? [];
		return rawTiers.map((item) => {
			const tierKey = item.tier.toLowerCase();
			return {
				active: activeTier === item.tier,
				count: item.count,
				key: item.tier,
				label: formatTierLabel(item.tier),
				onClick: onSelectTier
					? () => onSelectTier(activeTier === item.tier ? null : item.tier)
					: undefined,
				tone: TIER_TONES[tierKey],
				valueLabel:
					item.mrr_eur > 0
						? formatTrendValue(item.mrr_eur, "currency_eur", locale)
						: undefined,
			};
		});
	}, [resolvedMetrics, activeTier, locale, onSelectTier]);

	const monthlySeries = useMemo(
		() =>
			(resolvedMetrics?.monthly_series ?? []).map((point) => ({
				collected_eur: point.collected_eur,
				invoiced_eur: point.invoiced_eur,
				month: point.month,
			})),
		[resolvedMetrics],
	);

	if (isLoading && !resolvedMetrics) {
		return (
			<Stack gap="lg" aria-busy="true">
				<Skeleton height={80} />
				<SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
					<Skeleton height={220} />
					<Skeleton height={220} />
				</SimpleGrid>
			</Stack>
		);
	}

	return (
		<Stack gap="lg">
			<StatStrip
				ariaLabel={t`Commercial and usage summary`}
				items={statItems}
			/>

			<SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
				<Box>
					<TrendChart
						title={t`Monthly invoiced vs collected EUR`}
						subtitle={t`Invoiced amount compared with settled payments`}
						data={monthlySeries}
						xKey="month"
						kind="bar"
						format="currency_eur"
						height={220}
						locale={locale}
						emptyMessage={t`No monthly billing history recorded yet`}
						series={[
							{ key: "invoiced_eur", label: t`Invoiced`, tone: "primary" },
							{ key: "collected_eur", label: t`Collected`, tone: "positive" },
						]}
					/>
				</Box>

				<Box>
					<StageFunnelBar
						title={t`Active accounts by tier`}
						items={tierFunnelItems}
						locale={locale}
						emptyMessage={t`No active accounts across tiers`}
					/>
				</Box>
			</SimpleGrid>
		</Stack>
	);
}
