import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Skeleton, Stack, Text } from "@mantine/core";
import { ArrowClockwise, Folders, Kanban, Tray } from "@phosphor-icons/react";
import {
	MeterList,
	type MeterListItem,
	StageFunnelBar,
	type StageFunnelItem,
	StatStrip,
	type StatStripItem,
	TrendChart,
} from "@/features/staff/charts";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useStaffOverview } from "./api";
import classes from "./overview.module.css";

function formatEur(value: number): string {
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(Math.round(value));
}

function formatNumber(value: number): string {
	return new Intl.NumberFormat("en-GB").format(value);
}

export function OverviewPanel() {
	const navigate = useI18nNavigate();
	const {
		data,
		isLoading,
		isError,
		refetch,
		billing,
		billingReady,
		support,
		training,
		canEdit,
	} = useStaffOverview();

	if (isLoading) {
		return (
			<Stack gap="lg" data-testid="staff-overview-loading">
				<Skeleton h={80} />
				<Group gap="sm">
					<Skeleton h={32} w={120} />
					<Skeleton h={32} w={120} />
					<Skeleton h={32} w={200} />
					<Skeleton h={32} w={120} />
				</Group>
				<div className={classes.analyticsGrid}>
					<div className={classes.analyticsCell}>
						<Skeleton h={220} />
					</div>
					<div className={classes.analyticsCell}>
						<Skeleton h={220} />
					</div>
					<div className={classes.analyticsCell}>
						<Skeleton h={220} />
					</div>
					<div className={classes.analyticsCell}>
						<Skeleton h={220} />
					</div>
				</div>
			</Stack>
		);
	}

	if (isError || !data) {
		return (
			<Box className={classes.errorBox} data-testid="staff-overview-error">
				<Stack gap="sm" align="flex-start">
					<Text size="sm">
						<Trans>Could not load the staff overview.</Trans>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>
							Check your connection and permissions, then try loading the
							metrics again.
						</Trans>
					</Text>
					<Button
						size="xs"
						variant="outline"
						leftSection={<ArrowClockwise size={16} weight="light" />}
						onClick={() => void refetch()}
					>
						<Trans>Try again</Trans>
					</Button>
				</Stack>
			</Box>
		);
	}

	const metrics: StatStripItem[] = [
		{
			id: "mrr",
			label: t`Monthly recurring revenue`,
			onClick: () => navigate("/staff/subscriptions"),
			tone: "primary",
			value: formatEur(data.mrrEur),
		},
		{
			id: "organisations",
			label: t`Active organisations`,
			onClick: () => navigate("/staff/organisations"),
			value: formatNumber(data.activeOrganisations),
		},
		{
			hint:
				data.openDealPipelineCount > 0
					? t`${data.openDealPipelineCount} open`
					: undefined,
			id: "deals",
			label: t`Open deal pipeline`,
			onClick: () => navigate("/staff/deals"),
			value: formatEur(data.openDealPipelineEur),
		},
		{
			id: "triage",
			label: t`Open triage items`,
			onClick: () => navigate("/staff/triage"),
			tone: data.openTriageItems > 0 ? "danger" : "default",
			value: formatNumber(data.openTriageItems),
		},
		{
			id: "support",
			label: t`Unassigned tickets`,
			onClick: () => navigate("/staff/support"),
			tone: data.unassignedTickets > 0 ? "danger" : "default",
			value: formatNumber(data.unassignedTickets),
		},
		{
			id: "training",
			label: t`Certified hosts`,
			onClick: () => navigate("/staff/training"),
			tone: "positive",
			value: formatNumber(data.certifiedPractitioners),
		},
	];

	const kpiItems = metrics.filter(({ id }) => {
		if (id === "mrr") return billingReady;
		if (id === "support") return support;
		if (id === "training") return training;
		return true;
	});

	const funnelItems: StageFunnelItem[] = data.dealStages.map((stage) => ({
		count: stage.count,
		key: stage.key,
		label: stage.label,
		onClick: () =>
			navigate(`/staff/deals?stage=${encodeURIComponent(stage.key)}`),
		tone: stage.tone,
		valueLabel: stage.valueEur > 0 ? formatEur(stage.valueEur) : undefined,
	}));

	const totalTierCount = data.tierDistribution.reduce(
		(sum, item) => sum + item.count,
		0,
	);
	const tierMeterItems: MeterListItem[] = data.tierDistribution.map((item) => ({
		hint: item.activeCount > 0 ? t`${item.activeCount} active` : undefined,
		id: `tier-${item.tier}`,
		label: item.tier,
		max: totalTierCount > 0 ? totalTierCount : undefined,
		onClick: () => navigate("/staff/subscriptions"),
		tone: "primary",
		value: item.count,
		valueLabel: formatNumber(item.count),
	}));

	const capMeterItems: MeterListItem[] = data.approachingCap.map((item) => ({
		capLabel: `${item.includedHours} h`,
		hint: item.hint,
		id: `cap-${item.id}`,
		label: item.label,
		max: item.includedHours,
		onClick: () =>
			navigate(
				item.orgId
					? `/staff/accounts/${encodeURIComponent(item.orgId)}`
					: "/staff/subscriptions",
			),
		value: item.usedHours,
		valueLabel: `${item.usedHours.toFixed(1)} h`,
	}));

	return (
		<Stack gap="lg" data-testid="staff-overview-panel">
			<StatStrip ariaLabel={t`Staff overview metrics`} items={kpiItems} />

			<Box className={classes.quickActionsBar}>
				<Group gap="sm" wrap="wrap">
					{canEdit && (
						<Button
							size="xs"
							variant="filled"
							leftSection={<Kanban size={16} weight="light" />}
							onClick={() => navigate("/staff/deals?new=1")}
						>
							<Trans>New deal</Trans>
						</Button>
					)}
					<Button
						size="xs"
						variant="outline"
						leftSection={<Tray size={16} weight="light" />}
						onClick={() => navigate("/staff/triage")}
					>
						<Trans>Open triage</Trans>
					</Button>
					{canEdit && (
						<Button
							size="xs"
							variant="outline"
							leftSection={<Folders size={16} weight="light" />}
							onClick={() => navigate("/staff/shared-workspaces?new=1")}
						>
							<Trans>Provision shared workspace</Trans>
						</Button>
					)}
				</Group>
			</Box>

			<div className={classes.analyticsGrid}>
				{support && (
					<div className={classes.analyticsCell}>
						<TrendChart
							title={t`Support volume: opened vs resolved`}
							data={data.supportVolume}
							xKey="label"
							kind="bar"
							format="number"
							height={220}
							emptyMessage={t`No support activity recorded yet`}
							series={[
								{ key: "opened", label: t`Opened`, tone: "primary" },
								{ key: "resolved", label: t`Resolved`, tone: "positive" },
							]}
						/>
					</div>
				)}

				<div className={classes.analyticsCell}>
					<TrendChart
						title={t`Organisation & deal growth`}
						data={data.growth}
						xKey="label"
						kind="area"
						format="number"
						height={220}
						emptyMessage={t`No growth data recorded yet`}
						series={[
							{
								key: "organisations",
								label: t`Organisations`,
								tone: "primary",
							},
							{ key: "deals", label: t`Deals`, tone: "positive" },
						]}
					/>
				</div>

				<div className={classes.analyticsCell}>
					<StageFunnelBar
						title={t`Deal pipeline by stage`}
						items={funnelItems}
						emptyMessage={t`No deals in pipeline`}
					/>
				</div>

				{billing && (
					<div className={classes.analyticsCell}>
						<Stack gap="lg">
							<MeterList
								title={t`Tier distribution`}
								items={tierMeterItems}
								emptyMessage={t`No active tiers yet`}
							/>
							{billingReady && (
								<MeterList
									title={t`Accounts approaching cap`}
									items={capMeterItems}
									emptyMessage={t`No accounts approaching their usage cap`}
								/>
							)}
						</Stack>
					</div>
				)}
			</div>
		</Stack>
	);
}
