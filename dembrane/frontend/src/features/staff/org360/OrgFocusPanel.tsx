import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Flex,
	Group,
	Paper,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import type { ReactNode } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import type { AccountCardT } from "@/features/accounts/contract/contract.gen";
import { useBillingRollup } from "@/features/staff/billing/api";
import { kindOf } from "@/features/staff/charts/GtmNetworkMap";
import { MomentumLine } from "@/features/staff/charts/MomentumLine";
import { useGtmOrg } from "@/features/staff/gtm";
import { CRM_DEAL_STAGES } from "@/features/staff/sales-crm/api";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { useOrgCompliance, useOrgDeals } from "./api";

/** A subscription ending within this many days puts renewal on the page. */
export const RENEWAL_WINDOW_DAYS = 90;
const DAY_MS = 24 * 3600 * 1000;
const OPEN_STAGES = new Set<string>(
	CRM_DEAL_STAGES.filter((s) => s.isOpen).map((s) => s.id),
);
const STAGE_LABEL = new Map<string, string>(
	CRM_DEAL_STAGES.map((s) => [s.id, s.label]),
);

export const daysUntil = (iso: string | null | undefined, now = Date.now()) =>
	iso ? Math.ceil((Date.parse(iso) - now) / DAY_MS) : null;

const eur = (cents: number | null) =>
	cents === null
		? null
		: new Intl.NumberFormat("en-GB", {
				currency: "EUR",
				maximumFractionDigits: 0,
				style: "currency",
			}).format(cents / 100);

const date = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});

/**
 * What matters for this organisation now: its renewal when a subscription ends soon, its
 * open deals, and for a prospect its place in the go-to-market network. Shows nothing when
 * none applies.
 */
export function OrgFocusPanel({
	orgId,
	card,
}: {
	orgId: string;
	card: AccountCardT;
}) {
	const deals = useOrgDeals(orgId).data ?? [];
	const { read } = useStaffPermissions();
	const canReadBilling = read("staff:billing");
	const billing = useBillingRollup(0, { enabled: canReadBilling });
	const accounts = (
		canReadBilling ? (billing.data?.accounts ?? []) : []
	).filter((a) => a.org_id === orgId && a.tier_expires_at);
	const ending = accounts.sort(
		(x, y) =>
			Date.parse(x.tier_expires_at ?? "") - Date.parse(y.tier_expires_at ?? ""),
	)[0];
	const daysLeft = daysUntil(ending?.tier_expires_at);
	const openDeals = deals.filter((d) => OPEN_STAGES.has(d.stage));
	const isCustomer =
		card.organisation.account_stage === "customer" ||
		deals.some((d) => d.stage === "won");

	const showRenewal =
		ending !== undefined &&
		daysLeft !== null &&
		daysLeft <= RENEWAL_WINDOW_DAYS;
	const showSales = openDeals.length > 0;
	const showGtm =
		!isCustomer &&
		!showSales &&
		read("staff:gtm_signals") &&
		read("staff:accounts");
	const gtm = useGtmOrg(orgId, { enabled: showGtm });
	const compliance = useOrgCompliance(orgId).data?.records ?? [];

	if (!showRenewal && !showSales && !showGtm) return null;

	const renewalDeal = openDeals.find((d) => d.kind === "renewal");
	const expiringCompliance = compliance.filter((r) => {
		const d = daysUntil(r.expires_at);
		return r.status !== "waived" && d !== null && d <= RENEWAL_WINDOW_DAYS;
	});
	const awaitingSignature = card.documents.filter(
		(d) =>
			d.requires_signature && (d.status === "sent" || d.status === "viewed"),
	);
	const openTasks = card.tasks.filter(
		(task) => task.status === "open" || task.status === "changes_requested",
	);

	return (
		<Stack gap="xs" data-testid="org-focus-panel">
			<Title order={5}>
				<Trans>What matters now</Trans>
			</Title>
			<Flex gap="md" wrap="wrap" align="stretch">
				{showRenewal && ending && (
					<FocusCard title={t`Renewal`} testId="org-focus-renewal">
						<Text size="sm">
							{(daysLeft ?? 0) >= 0 ? (
								<Trans>
									The {ending.tier} subscription ends on{" "}
									{date(ending.tier_expires_at ?? "")}, in {daysLeft} days.
								</Trans>
							) : (
								<Trans>
									The {ending.tier} subscription ended on{" "}
									{date(ending.tier_expires_at ?? "")}, {-(daysLeft ?? 0)} days
									ago.
								</Trans>
							)}
						</Text>
						<Text size="sm" c="dimmed">
							<Trans>
								{ending.seat_count} seats, {ending.active_workspace_count}{" "}
								active workspaces, {card.usage.projects} projects.
							</Trans>
						</Text>
						{renewalDeal ? (
							<Anchor
								component={I18nLink}
								to={`/staff/deals/${renewalDeal.id}`}
								size="sm"
							>
								<Trans>
									Renewal deal: {renewalDeal.name} (
									{STAGE_LABEL.get(renewalDeal.stage) ?? renewalDeal.stage})
								</Trans>
							</Anchor>
						) : (
							<Text size="sm" c="var(--app-warning)">
								<Trans>No renewal deal yet.</Trans>
							</Text>
						)}
						{expiringCompliance.length > 0 && (
							<Text size="sm" c="var(--app-warning)">
								<Trans>
									Also ending within {RENEWAL_WINDOW_DAYS} days:{" "}
									{expiringCompliance
										.map((r) => r.framework.toUpperCase())
										.join(", ")}
									.
								</Trans>
							</Text>
						)}
						<Anchor
							component={I18nLink}
							to="/staff/workflows/renewals"
							size="sm"
						>
							<Trans>Open renewals</Trans>
						</Anchor>
					</FocusCard>
				)}

				{showSales && (
					<FocusCard title={t`Sales`} testId="org-focus-sales">
						{openDeals.slice(0, 3).map((d) => {
							const close = daysUntil(d.expected_close_date);
							return (
								<Stack key={d.id} gap="xs">
									<Group gap="xs" wrap="nowrap">
										<Anchor
											component={I18nLink}
											to={`/staff/deals/${d.id}`}
											size="sm"
										>
											{d.name}
										</Anchor>
										<Badge size="xs" variant="light">
											{STAGE_LABEL.get(d.stage) ?? d.stage}
										</Badge>
									</Group>
									<Text size="xs" c="dimmed">
										{[
											eur(d.expected_value_cents),
											d.expected_close_date &&
												(close !== null && close < 0
													? t`close date passed ${date(d.expected_close_date)}`
													: t`closes ${date(d.expected_close_date)}`),
											d.owner_name ?? d.owner_email,
										]
											.filter(Boolean)
											.join(" · ")}
									</Text>
								</Stack>
							);
						})}
						{openDeals.length > 3 && (
							<Text size="xs" c="dimmed">
								<Trans>{openDeals.length - 3} more open deals below.</Trans>
							</Text>
						)}
						<Text size="sm">
							{plural(awaitingSignature.length, {
								one: "# document waiting for a signature",
								other: "# documents waiting for a signature",
							})}
							,{" "}
							{plural(openTasks.length, {
								one: "# open task for the customer.",
								other: "# open tasks for the customer.",
							})}
						</Text>
					</FocusCard>
				)}

				{showGtm && (
					<FocusCard title={t`Go-to-market`} testId="org-focus-gtm">
						{gtm.isLoading ? (
							<Text size="sm" c="dimmed">
								<Trans>Loading the network...</Trans>
							</Text>
						) : !gtm.data?.node ? (
							<Text size="sm" c="dimmed">
								<Trans>
									No links to other organisations yet. Log a relationship or
									research the organisation on the Go-To-Market page.
								</Trans>
							</Text>
						) : (
							<>
								<Text size="sm">
									<Trans>
										Cluster {gtm.data.node.community}, {gtm.data.node.links}{" "}
										links, {gtm.data.node.customer_links} to customers.
									</Trans>
								</Text>
								<Group gap="xs">
									<Text size="sm">
										<Trans>
											Momentum {gtm.data.node.momentum} (
											{gtm.data.node.momentum_change >= 0 ? "+" : ""}
											{gtm.data.node.momentum_change} in 4 weeks)
										</Trans>
									</Text>
									<Text span c="dimmed">
										<MomentumLine values={gtm.data.node.momentum_weekly} />
									</Text>
								</Group>
								{gtm.data.links.some((l) => l.status === "customer") ? (
									<Stack gap="xs">
										<Text size="xs">
											<Trans>Warm paths through customers</Trans>
										</Text>
										{gtm.data.links
											.filter((l) => l.status === "customer")
											.map((l) => (
												<LinkLine key={l.key} link={l} />
											))}
									</Stack>
								) : (
									<Text size="sm" c="dimmed">
										<Trans>No direct link to a customer yet.</Trans>
									</Text>
								)}
								{gtm.data.links.some((l) => l.status !== "customer") && (
									<Stack gap="xs">
										<Text size="xs">
											<Trans>Other links</Trans>
										</Text>
										{gtm.data.links
											.filter((l) => l.status !== "customer")
											.slice(0, 5)
											.map((l) => (
												<LinkLine key={l.key} link={l} />
											))}
									</Stack>
								)}
							</>
						)}
						<Anchor component={I18nLink} to="/staff/workflows/gtm" size="sm">
							<Trans>Open the network map</Trans>
						</Anchor>
					</FocusCard>
				)}
			</Flex>
		</Stack>
	);
}

function FocusCard({
	title,
	testId,
	children,
}: {
	title: string;
	testId: string;
	children: ReactNode;
}) {
	return (
		<Paper
			withBorder
			p="md"
			radius="md"
			data-testid={testId}
			style={{ flex: "1 1 300px", maxWidth: "100%", minWidth: 0 }}
		>
			<Stack gap={8}>
				<Text>{title}</Text>
				{children}
			</Stack>
		</Paper>
	);
}

function LinkLine({
	link,
}: {
	link: {
		name: string;
		org_id: string | null;
		kinds: string[];
		source_url: string | null;
	};
}) {
	return (
		<Text size="sm">
			{link.org_id ? (
				<Anchor
					component={I18nLink}
					to={`/staff/accounts/${link.org_id}`}
					size="sm"
				>
					{link.name}
				</Anchor>
			) : (
				link.name
			)}{" "}
			<Text span size="xs" c="dimmed">
				{link.kinds.map((k) => kindOf(k).label()).join(", ")}
			</Text>
			{link.source_url && (
				<>
					{" "}
					<Anchor
						href={link.source_url}
						target="_blank"
						rel="noopener"
						size="xs"
					>
						<Trans>source</Trans>
					</Anchor>
				</>
			)}
		</Text>
	);
}
