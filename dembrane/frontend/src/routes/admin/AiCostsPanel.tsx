import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Group,
	Progress,
	SegmentedControl,
	SimpleGrid,
	Skeleton,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
	CaretDownIcon,
	CaretRightIcon,
	DotsThreeIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { MemoryRouter, useInRouterContext } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import {
	type AiCostAccount,
	formatMicroEur,
	useAiCosts,
} from "@/hooks/useAiCosts";
import {
	exactAiCost,
	formatAiCost,
	formatShare,
	type GroupCost,
	groupFeatures,
	providerName,
	sharePercents,
} from "./aiCostBreakdown";

const nowrap = { whiteSpace: "nowrap" } as const;
// A value with more behind it on hover.
const hover = { cursor: "help", whiteSpace: "nowrap" } as const;

// The phone layout.
const NARROW = "(max-width: 48em)";

// The stored end is the start of the day after; show the last covered day like the editor.
const formatUntil = (iso: string, locale: string) =>
	new Date(Date.parse(iso) - 86_400_000).toLocaleDateString(locale, {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
		year: "numeric",
	});

const tierName = (tier: string | null) =>
	tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : t`No tier`;

function accountContext(a: AiCostAccount): string {
	const tier = tierName(a.tier);
	if (a.account_scope === "organisation")
		return t`${tier}, organisation account`;
	if (a.account_scope === "workspace") return t`${tier}, workspace account`;
	return tier;
}

function budgetLine(a: AiCostAccount, locale: string): string {
	const until = a.override_until ? formatUntil(a.override_until, locale) : null;
	if (a.unlimited) return until ? t`No limit until ${until}` : t`No limit`;
	if (a.budget_micro_eur === null) return t`Paid plan`;
	const amount = formatMicroEur(a.budget_micro_eur);
	if (!a.custom_budget) return t`${amount} default`;
	return until ? t`${amount} until ${until}` : t`${amount} custom`;
}

function UsedCell({ account: a }: { account: AiCostAccount }) {
	const percent = a.percent_used;
	if (percent === null)
		return (
			<Text size="xs" c="dimmed">
				-
			</Text>
		);
	const color = percent >= 100 ? "red" : percent >= 80 ? "yellow" : "primary";
	const spent = a.budget_spent_micro_eur ?? null;
	const counted = formatAiCost(spent ?? 0);
	const exact = exactAiCost(spent ?? 0);
	return (
		<Stack gap={0}>
			<Group gap="xs" wrap="nowrap">
				<Progress
					value={Math.min(100, percent)}
					color={color}
					size="sm"
					w={72}
					aria-hidden
				/>
				<Text size="xs" c={percent >= 100 ? "red" : undefined}>
					{`${percent}%`}
				</Text>
			</Group>
			{/* Only when the budget ledger and the month's cost differ. */}
			{spent !== null && spent !== a.cost_micro_eur && (
				<Tooltip
					multiline
					w={260}
					label={t`The budget counted ${exact} this period; the cost column covers every call this month.`}
				>
					<Text
						size="xs"
						c="dimmed"
						w="fit-content"
						style={hover}
						data-testid="ai-cost-counted"
					>
						<Trans>{counted} counted</Trans>
					</Text>
				</Tooltip>
			)}
		</Stack>
	);
}

// One breakdown line: name, calls, cost, share, and a bar unless `bar` is unset.
function ShareLine({
	name,
	secondary,
	calls,
	cost,
	share,
	percent,
	bar,
	testId,
}: {
	name: string;
	secondary?: ReactNode;
	calls?: number;
	cost: number;
	share: number;
	percent: number;
	bar?: "thick" | "thin";
	testId?: string;
}) {
	const strong = bar === "thick";
	const size = strong ? "sm" : "xs";
	// On a phone the name wraps and the call count sits under it, so neither is cut off.
	const narrow = useMediaQuery(NARROW) ?? false;
	const callCount = calls !== undefined && (
		<Text size="xs" c="dimmed" style={nowrap}>
			<Plural value={calls} one="# call" other="# calls" />
		</Text>
	);
	return (
		<Stack gap="xs" data-testid={testId}>
			<Group justify="space-between" wrap="nowrap" gap="sm" align="flex-start">
				<Stack gap={0} style={{ minWidth: 0 }}>
					<Text size={size} truncate={narrow ? undefined : true} title={name}>
						{name}
					</Text>
					{secondary}
					{narrow && callCount}
				</Stack>
				<Group gap={8} wrap="nowrap" style={{ flexShrink: 0 }}>
					{!narrow && callCount}
					<Tooltip label={exactAiCost(cost)}>
						<Text size={size} style={hover}>
							{formatAiCost(cost)}
						</Text>
					</Tooltip>
					<Text size="xs" c="dimmed" w={36} ta="right">
						{formatShare(percent, cost)}
					</Text>
				</Group>
			</Group>
			{bar && (
				<Progress value={share * 100} size={strong ? 4 : 2} aria-hidden />
			)}
		</Stack>
	);
}

function GroupBlock({ group }: { group: GroupCost }) {
	return (
		<Stack gap="xs" data-testid={`ai-cost-group-${group.group}`}>
			<ShareLine
				name={group.label}
				calls={group.calls}
				cost={group.cost_micro_eur}
				share={group.share}
				percent={group.percent}
				bar="thick"
			/>
			<Stack gap="xs" pl="md">
				{group.operations.map((op) => (
					<ShareLine
						key={op.operation}
						name={op.label}
						secondary={
							op.operation && op.label !== op.operation ? (
								<Text size="xs" c="dimmed" truncate title={op.operation}>
									{op.operation}
								</Text>
							) : undefined
						}
						cost={op.cost_micro_eur}
						share={op.share}
						percent={op.percent}
					/>
				))}
			</Stack>
		</Stack>
	);
}

function Breakdown({ account }: { account: AiCostAccount }) {
	const groups = groupFeatures(account.by_feature);
	const total = account.by_model.reduce((s, m) => s + m.cost_micro_eur, 0);
	const percents = sharePercents(account.by_model.map((m) => m.cost_micro_eur));
	return (
		<SimpleGrid cols={{ base: 1, md: 2 }} spacing="xl" px="md" py="sm">
			<Stack gap="sm">
				<Text size="xs" c="dimmed">
					<Trans>By feature group</Trans>
				</Text>
				{groups.map((g) => (
					<GroupBlock key={g.group} group={g} />
				))}
			</Stack>
			<Stack gap="sm">
				<Text size="xs" c="dimmed">
					<Trans>By model</Trans>
				</Text>
				{account.by_model.map((m, i) => (
					<ShareLine
						key={`${m.model} ${m.provider}`}
						testId={`ai-cost-model-${m.provider}-${m.model}`}
						name={m.model}
						secondary={
							<Text size="xs" c="dimmed">
								{providerName(m.provider)}
							</Text>
						}
						calls={m.calls}
						cost={m.cost_micro_eur}
						share={total > 0 ? m.cost_micro_eur / total : 0}
						percent={percents[i] ?? 0}
						bar="thin"
					/>
				))}
			</Stack>
		</SimpleGrid>
	);
}

function Stat({
	label,
	value,
	caption,
	testId,
	title,
}: {
	label: string;
	value: string;
	caption: string;
	testId: string;
	title?: string;
}) {
	return (
		<Box p="sm" style={tileStyle}>
			<Text size="xs" c="dimmed">
				{label}
			</Text>
			<Tooltip label={title} disabled={!title} position="top-start">
				<Text
					size="lg"
					data-testid={testId}
					w="fit-content"
					style={title ? hover : undefined}
				>
					{value}
				</Text>
			</Tooltip>
			<Text size="xs" c="dimmed">
				{caption}
			</Text>
		</Box>
	);
}

const LINE = "var(--mantine-color-default-border)";

// Tiles grow to fill each line; their left and top lines are clipped at the strip's edge.
const tileStyle = {
	boxShadow: `-1px 0 0 ${LINE}, 0 -1px 0 ${LINE}`,
	flex: "1 1 200px",
	minWidth: 0,
} as const;

// Single top and bottom rule; children draw their own top rule, clipped on the first line.
const stripStyle = {
	borderBottom: `1px solid ${LINE}`,
	borderTop: `1px solid ${LINE}`,
	display: "flex",
	flexWrap: "wrap",
	overflow: "hidden",
} as const;

// One labelled row of tiles with a single top and bottom border.
function Strip({ title, children }: { title: string; children: ReactNode }) {
	return (
		<Stack gap={4}>
			<Title order={5}>{title}</Title>
			<Box style={stripStyle}>{children}</Box>
		</Stack>
	);
}

type RowProps = {
	account: AiCostAccount;
	open: boolean;
	onToggle: () => void;
	onOpenAccount?: (billingAccountId: string) => void;
};

function ToggleButton({ open, onToggle }: Pick<RowProps, "open" | "onToggle">) {
	return (
		<ActionIcon
			variant="subtle"
			color="gray"
			aria-label={t`Show breakdown`}
			aria-expanded={open}
			onClick={(e) => {
				e.stopPropagation();
				onToggle();
			}}
		>
			{open ? <CaretDownIcon size={20} /> : <CaretRightIcon size={20} />}
		</ActionIcon>
	);
}

// Same affordance as the Usage and billing table: the dots open the account modal.
function ActionsButton({
	id,
	onOpenAccount,
}: {
	id: string;
	onOpenAccount?: (billingAccountId: string) => void;
}) {
	return (
		<ActionIcon
			variant="subtle"
			color="gray"
			onClick={(e) => {
				e.stopPropagation();
				onOpenAccount?.(id);
			}}
			aria-label={t`Open account actions`}
		>
			<DotsThreeIcon size={20} />
		</ActionIcon>
	);
}

function AccountName({ account: a }: { account: AiCostAccount }) {
	return (
		<Stack gap={0} style={{ minWidth: 0 }}>
			<Text size="xs" truncate maw={260} title={a.name || a.billing_account_id}>
				{a.name || a.billing_account_id}
			</Text>
			<Group gap="xs">
				<Text size="xs" c="dimmed" style={nowrap}>
					{accountContext(a)}
				</Text>
				{a.deleted && (
					<Badge
						size="xs"
						color="gray"
						variant="light"
						data-testid="ai-cost-deleted"
					>
						<Trans>Deleted</Trans>
					</Badge>
				)}
			</Group>
		</Stack>
	);
}

function BudgetText({ account: a }: { account: AiCostAccount }) {
	const { i18n } = useLingui();
	return (
		<Text
			size="xs"
			c={a.budget_micro_eur === null && !a.unlimited ? "dimmed" : undefined}
			style={nowrap}
		>
			{budgetLine(a, i18n.locale)}
		</Text>
	);
}

function TopGroup({ account: a }: { account: AiCostAccount }) {
	const top = groupFeatures(a.by_feature)[0];
	if (!top)
		return (
			<Text size="xs" c="dimmed">
				-
			</Text>
		);
	return (
		<Text size="xs" style={nowrap} data-testid="ai-cost-top-group">
			{top.label}{" "}
			<Text span size="xs" c="dimmed">
				{formatShare(top.percent, top.cost_micro_eur)}
			</Text>
		</Text>
	);
}

function UsedBarCell({ account: a }: { account: AiCostAccount }) {
	const percent = a.percent_used;
	if (percent === null) {
		return (
			<Text size="xs" c="dimmed">
				-
			</Text>
		);
	}
	const color = percent >= 100 ? "red" : percent >= 80 ? "yellow" : "primary";
	return (
		<Group gap="xs" wrap="nowrap">
			<Progress
				value={Math.min(100, percent)}
				color={color}
				size="sm"
				w={72}
				aria-hidden
			/>
			<Text size="xs" c={percent >= 100 ? "red" : undefined}>
				{`${percent}%`}
			</Text>
		</Group>
	);
}

function BudgetCountedCell({ account: a }: { account: AiCostAccount }) {
	const spent = a.budget_spent_micro_eur ?? null;
	if (a.percent_used === null || spent === null || spent === a.cost_micro_eur) {
		return (
			<Text size="xs" c="dimmed">
				-
			</Text>
		);
	}
	const counted = formatAiCost(spent);
	const exact = exactAiCost(spent);
	return (
		<Tooltip
			multiline
			w={260}
			label={t`The budget counted ${exact} this period; the cost column covers every call this month.`}
		>
			<Text
				size="xs"
				c="dimmed"
				w="fit-content"
				style={hover}
				data-testid="ai-cost-counted"
			>
				<Trans>{counted} counted</Trans>
			</Text>
		</Tooltip>
	);
}

function RowTestIdAnchor({
	id,
	children,
}: {
	id: string;
	children: ReactNode;
}) {
	const setRef = useCallback(
		(node: HTMLSpanElement | null) => {
			const tr = node?.closest("tr");
			if (tr) tr.setAttribute("data-testid", `ai-cost-row-${id}`);
		},
		[id],
	);
	return <span ref={setRef}>{children}</span>;
}

const cardStyle = {
	boxShadow: `0 -1px 0 ${LINE}`,
	flex: "1 1 100%",
	minWidth: 0,
} as const;

// The phone layout: one card per account, same pieces as the table row.
function CostCard({ account: a, open, onToggle, onOpenAccount }: RowProps) {
	const id = a.billing_account_id;
	return (
		<Box style={cardStyle}>
			<Group
				gap="xs"
				p="xs"
				wrap="nowrap"
				align="flex-start"
				data-testid={`ai-cost-row-${id}`}
				onClick={onToggle}
				style={{ cursor: "pointer" }}
			>
				<ToggleButton open={open} onToggle={onToggle} />
				<Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
					<Group gap="xs" wrap="nowrap" align="flex-start">
						<Box style={{ flex: 1, minWidth: 0 }}>
							<AccountName account={a} />
						</Box>
						<Tooltip label={exactAiCost(a.cost_micro_eur)}>
							<Text size="sm" style={hover}>
								{formatAiCost(a.cost_micro_eur)}
							</Text>
						</Tooltip>
						<ActionsButton id={id} onOpenAccount={onOpenAccount} />
					</Group>
					<Group justify="space-between" wrap="nowrap" gap="sm">
						<BudgetText account={a} />
						<UsedCell account={a} />
					</Group>
					<Group gap="xs" wrap="nowrap">
						<Text size="xs" c="dimmed">
							<Trans>Top feature group</Trans>
						</Text>
						<TopGroup account={a} />
					</Group>
				</Stack>
			</Group>
			{open && (
				<Box
					data-testid={`ai-cost-detail-${id}`}
					bg="var(--mantine-color-default-hover)"
				>
					<Breakdown account={a} />
				</Box>
			)}
		</Box>
	);
}

/** Staff view of AI cost per billing account, every tier, in euros. */
export function AiCostsPanel({
	onOpenAccount,
}: {
	onOpenAccount?: (billingAccountId: string) => void;
}) {
	const { i18n } = useLingui();
	const inRouter = useInRouterContext();
	const [offset, setOffset] = useState<0 | 1>(0);
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const { data, error, isLoading, refetch } = useAiCosts(offset);
	const narrow = useMediaQuery(NARROW) ?? false;

	const accounts = useMemo(
		() =>
			[...(data?.accounts ?? [])].sort(
				(a, b) => b.cost_micro_eur - a.cost_micro_eur,
			),
		[data],
	);
	const total = useMemo(
		() => (data?.by_provider ?? []).reduce((s, p) => s + p.cost_micro_eur, 0),
		[data],
	);
	const toggleRow = useCallback((id: string) => {
		setExpanded((x) => ({ ...x, [id]: !(x[id] ?? false) }));
	}, []);
	const rowProps = (a: AiCostAccount): RowProps => {
		const id = a.billing_account_id;
		const open = expanded[id] ?? false;
		return {
			account: a,
			onOpenAccount,
			onToggle: () => toggleRow(id),
			open,
		};
	};

	const accountColumns = useMemo<StaffColumnDef<AiCostAccount>[]>(
		() => [
			{
				accessor: (a) => a.name || a.billing_account_id,
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				render: (a) => (
					<RowTestIdAnchor id={a.billing_account_id}>
						<Text
							size="xs"
							truncate
							maw={260}
							title={a.name || a.billing_account_id}
						>
							{a.name || a.billing_account_id}
						</Text>
					</RowTestIdAnchor>
				),
				width: 220,
			},
			{
				accessor: (a) => accountContext(a),
				id: "context",
				kind: "text",
				label: t`Plan`,
				render: (a) => (
					<Text size="xs" c="dimmed" style={nowrap}>
						{accountContext(a)}
					</Text>
				),
				width: 190,
			},
			{
				accessor: (a) => (a.deleted ? "deleted" : "active"),
				id: "state",
				kind: "text",
				label: t`State`,
				render: (a) =>
					a.deleted ? (
						<Badge
							size="xs"
							color="gray"
							variant="light"
							data-testid="ai-cost-deleted"
						>
							<Trans>Deleted</Trans>
						</Badge>
					) : (
						<Text size="xs" c="dimmed">
							-
						</Text>
					),
				width: 90,
			},
			{
				accessor: (a) => a.cost_micro_eur,
				align: "right",
				id: "cost",
				kind: "number",
				label: t`Cost`,
				render: (a) => (
					<Tooltip label={exactAiCost(a.cost_micro_eur)}>
						<Text span size="xs" style={hover}>
							{formatAiCost(a.cost_micro_eur)}
						</Text>
					</Tooltip>
				),
				width: 110,
			},
			{
				accessor: (a) => budgetLine(a, i18n.locale),
				id: "budget",
				kind: "text",
				label: t`Budget`,
				render: (a) => <BudgetText account={a} />,
				width: 180,
			},
			{
				accessor: (a) => a.percent_used ?? -1,
				id: "used",
				kind: "number",
				label: t`Used`,
				render: (a) => <UsedBarCell account={a} />,
				width: 140,
			},
			{
				accessor: (a) => a.budget_spent_micro_eur ?? -1,
				id: "counted",
				kind: "number",
				label: t`Counted`,
				render: (a) => <BudgetCountedCell account={a} />,
				width: 130,
			},
			{
				accessor: (a) => groupFeatures(a.by_feature)[0]?.label ?? "",
				id: "top_group",
				kind: "text",
				label: t`Top feature group`,
				render: (a) => <TopGroup account={a} />,
				width: 180,
			},
			{
				accessor: () => "",
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 110,
				render: (a) => {
					const id = a.billing_account_id;
					const open = expanded[id] ?? false;
					return (
						<Group gap={4} justify="flex-end" wrap="nowrap">
							<ToggleButton open={open} onToggle={() => toggleRow(id)} />
							<ActionsButton id={id} onOpenAccount={onOpenAccount} />
						</Group>
					);
				},
				sortable: false,
				width: 110,
			},
		],
		[expanded, i18n.locale, onOpenAccount, toggleRow],
	);

	const expandedAccounts = useMemo(
		() => accounts.filter((a) => expanded[a.billing_account_id]),
		[accounts, expanded],
	);
	const charged =
		accounts.reduce((s, a) => s + a.cost_micro_eur, 0) +
		(data?.deleted_accounts_micro_eur ?? 0);
	const deleted = formatAiCost(data?.deleted_accounts_micro_eur ?? 0);
	// A provider with only unpriced calls gets no tile.
	const providerPercents = sharePercents(
		(data?.by_provider ?? []).map((p) => p.cost_micro_eur),
	);
	const providers = (data?.by_provider ?? [])
		.map((p, i) => ({ ...p, percent: providerPercents[i] ?? 0 }))
		.filter((p) => p.cost_micro_eur > 0);
	const overBudget = accounts.filter(
		(a) => a.percent_used !== null && a.percent_used >= 100,
	).length;
	const month = data
		? new Date(data.period_start).toLocaleDateString(i18n.locale, {
				month: "long",
				timeZone: "UTC",
				year: "numeric",
			})
		: "";

	return (
		<Stack gap="sm">
			<Group justify="space-between" align="flex-end" wrap="wrap">
				<Stack gap="xs">
					<Title order={4}>
						<Trans>AI costs</Trans>
					</Title>
					<Text size="xs" c="dimmed">
						<Trans>
							Every AI call on every tier, priced in euros. Free accounts show
							their budget. Click a row for its breakdown.
						</Trans>
					</Text>
				</Stack>
				<SegmentedControl
					size="xs"
					value={String(offset)}
					onChange={(v) => setOffset(v === "1" ? 1 : 0)}
					data={[
						{ label: t`This month`, value: "0" },
						{ label: t`Last month`, value: "1" },
					]}
				/>
			</Group>
			{isLoading ? (
				<Skeleton h={320} />
			) : !data ? (
				<ErrorNotice
					error={error ?? new Error("ai costs unavailable")}
					onRetry={() => void refetch()}
					title={t`Could not load the AI costs.`}
				/>
			) : (
				<>
					<Text size="sm">{month}</Text>
					{total === 0 && accounts.length === 0 ? (
						<Text size="sm" c="dimmed">
							{offset === 0 ? (
								<Trans>No AI costs recorded this month.</Trans>
							) : (
								<Trans>No AI costs recorded for {month}.</Trans>
							)}
						</Text>
					) : (
						<Stack gap="md">
							<Stack gap="md" data-testid="ai-cost-summary">
								<Strip title={t`Spend`}>
									<Stat
										label={t`Total cost`}
										value={formatAiCost(total)}
										title={exactAiCost(total)}
										caption={t`Every priced AI call, all tiers`}
										testId="ai-cost-total"
									/>
									<Stat
										label={t`Charged to accounts`}
										value={formatAiCost(charged)}
										title={exactAiCost(charged)}
										caption={
											data.deleted_accounts_micro_eur > 0
												? t`incl. ${deleted} from removed accounts`
												: accounts.length === 0
													? t`No account was charged`
													: t`The account rows below`
										}
										testId="ai-cost-charged"
									/>
									<Stat
										label={t`Unattributed`}
										value={formatAiCost(data.unattributed_micro_eur)}
										title={exactAiCost(data.unattributed_micro_eur)}
										caption={t`Calls no account could be matched to`}
										testId="ai-cost-unattributed"
									/>
									<Stat
										label={t`Internal`}
										value={formatAiCost(data.internal_micro_eur)}
										title={exactAiCost(data.internal_micro_eur)}
										caption={t`Staff demos and voice outside projects`}
										testId="ai-cost-internal"
									/>
								</Strip>
								<Strip title={t`Accounts and providers`}>
									<Stat
										label={t`Accounts with AI calls`}
										value={String(accounts.length)}
										caption={t`Billing accounts that made AI calls`}
										testId="ai-cost-accounts"
									/>
									<Stat
										label={t`Free accounts at or over budget`}
										value={String(overBudget)}
										caption={t`Free accounts at 100% or more`}
										testId="ai-cost-over-budget"
									/>
									{providers.map((p) => {
										const provider = providerName(p.provider);
										const share = formatShare(p.percent, p.cost_micro_eur);
										return (
											<Stat
												key={p.provider}
												label={t`Provider: ${provider}`}
												value={formatAiCost(p.cost_micro_eur)}
												title={exactAiCost(p.cost_micro_eur)}
												caption={t`${share} of the total`}
												testId={`ai-cost-provider-${p.provider}`}
											/>
										);
									})}
								</Strip>
							</Stack>
							<Stack gap={4}>
								<Title order={5}>
									<Trans>By account</Trans>
								</Title>
								{accounts.length === 0 ? (
									<Text size="sm" c="dimmed">
										{offset === 0 ? (
											<Trans>No account was charged this month.</Trans>
										) : (
											<Trans>No account was charged in {month}.</Trans>
										)}
									</Text>
								) : narrow ? (
									// One strip like the tiles: cards split by single rules.
									<Box style={stripStyle}>
										{accounts.map((a) => (
											<CostCard key={a.billing_account_id} {...rowProps(a)} />
										))}
									</Box>
								) : (
									<Stack gap="sm">
										{(() => {
											const dataView = (
												<StaffDataView
													objectKey="ai_costs_by_account"
													urlNamespace="ai_costs"
													rows={accounts}
													columns={accountColumns}
													getRowId={(a) => a.billing_account_id}
													onRowClick={(a) => toggleRow(a.billing_account_id)}
													enableRemoteViews={false}
													enableCsvExport
													searchPlaceholder={t`Search accounts, plans, features...`}
													emptyTitle={t`No accounts charged`}
													emptyDescription={t`Billing accounts with AI calls will appear here.`}
												/>
											);
											return inRouter ? (
												dataView
											) : (
												<MemoryRouter>{dataView}</MemoryRouter>
											);
										})()}
										{expandedAccounts.map((a) => (
											<Box
												key={a.billing_account_id}
												data-testid={`ai-cost-detail-${a.billing_account_id}`}
												bg="var(--mantine-color-default-hover)"
												style={{ border: `1px solid ${LINE}` }}
											>
												<Breakdown account={a} />
											</Box>
										))}
									</Stack>
								)}
							</Stack>
						</Stack>
					)}
				</>
			)}
		</Stack>
	);
}
