import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Center,
	Checkbox,
	Collapse,
	Container,
	Divider,
	Drawer,
	Group,
	Loader,
	Modal,
	MultiSelect,
	NumberInput,
	Paper,
	Progress,
	Radio,
	SegmentedControl,
	Select,
	SimpleGrid,
	Skeleton,
	Stack,
	Tabs,
	Text,
	TextInput,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import {
	ArrowSquareOutIcon,
	CaretDownIcon,
	CaretRightIcon,
	DotsThreeIcon,
	DownloadSimpleIcon,
	MagnifyingGlassIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
	useMemo,
	useState,
} from "react";
import {
	Navigate,
	useLocation,
	useParams,
	useSearchParams,
} from "react-router";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { toast } from "@/components/common/Toaster";
import { UsageFreshness } from "@/components/common/UsageFreshness";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { AdminResponseFeedbackPanel } from "@/components/feedback/AdminResponseFeedbackPanel";
import { API_BASE_URL } from "@/config";
import {
	staffBillingKeys,
	useBillingRollup,
} from "@/features/staff/billing/api";
import type { SubscriptionStatFilter } from "@/features/staff/billing/SubscriptionsAnalyticsHeader";
import { StaffI18n } from "@/features/staff/i18n";
import {
	canViewStaffNavItem,
	getStaffNavDescription,
	getStaffNavLabel,
	getVisibleStaffNavItems,
	resolveStaffLegacyRedirect,
	STAFF_NAV_BY_ID,
	type StaffNavId,
	type StaffNavItem,
	staffSubjectFromMe,
} from "@/features/staff/shell/navConfig";
import { StaffLockedNotice } from "@/features/staff/shell/StaffLockedNotice";
import { StaffPageHeader } from "@/features/staff/shell/StaffPageHeader";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	type QuickFilterDef,
	type SavedViewPreset,
	type SelectOption,
	SelectPill,
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import type { AiBudgetOverride } from "@/hooks/useAiCosts";
import { useStaffViewer } from "@/hooks/useStaffViewer";
import { useV2Me } from "@/hooks/useV2Me";
import { ApiRequestError } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";
import { type BillingPeriod, TIER_ORDER, type Tier } from "@/lib/tiers";
import { AiBudgetEditor } from "./AiBudgetEditor";
import { JoinSupportControl } from "./JoinSupportControl";

const _tierRank = (tier: string): number => TIER_ORDER.indexOf(tier as Tier);

const tierColors: Record<string, string> = {
	changemaker: "grape",
	free: "gray",
	guardian: "orange",
	innovator: "violet",
	pilot: "gray",
	pioneer: "primary",
	steward: "teal",
};

type BillingContact = {
	user_id: string | null;
	display_name: string | null;
	email: string | null;
};

type BillingRow = {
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
	// Free, read-only observers — not in the seat pool (Wave G).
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
	billing_period: BillingPeriod | null;
	payment_mode?: string | null;
};

// One billing account: the paying entity, pooling its workspaces' seats. The
// dashboard pivots on this (ISSUE-025); per-workspace detail lives in
// `workspaces` for drill-down.
type AccountRow = {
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
	// Pooled free, read-only observers across the account's workspaces (Wave G).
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
};

const NO_AI_BUDGET_OVERRIDE: AiBudgetOverride = {
	amount_micro_eur: null,
	unlimited: false,
	until: null,
};

type BillingRollup = {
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
};

type ReferralLedgerRow = {
	id: string;
	workspace_id: string | null;
	workspace_name: string | null;
	partner_team_id: string | null;
	partner_team_name: string | null;
	from_org_id: string | null;
	from_org_name: string | null;
	partner_kickback_percent: number | null;
	to_organisation_discount_percent: number | null;
	eur_cap_kickback: number | null;
	starts_at: string | null;
	expires_at: string | null;
	notes: string | null;
};

// Orgs created by externals of a partner — the conversion signal (ISSUE-028).
type ExternalLedOrgRow = {
	org_id: string;
	org_name: string;
	created_at: string | null;
	creator_user_id: string | null;
	creator_email: string | null;
	creator_name: string | null;
	partner_org_names: string[];
};

async function fetchJson<T>(path: string): Promise<T | null> {
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
	});
	if (!res.ok) return null;
	return res.json();
}

const formatEur = (n: number | null | undefined): string => {
	if (n == null) return "";
	if (n === 0) return "€0";
	return `€${Math.round(n).toLocaleString()}`;
};

const formatDate = (iso: string | null | undefined): string => {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
};

/**
 * Period selector. Current month, previous month, 2 months back, 3
 * months back. Negative offsets only (no future). Matches the staff
 * mental model of "this month's invoice run" and "oh wait, what did
 * we bill last month again?".
 */
function PeriodSelector({
	value,
	onChange,
}: {
	value: number;
	onChange: (offset: number) => void;
}) {
	const options: { offset: number; label: string }[] = [
		{ label: t`This month`, offset: 0 },
		{ label: t`Last month`, offset: -1 },
		{ label: t`2 months ago`, offset: -2 },
		{ label: t`3 months ago`, offset: -3 },
	];
	return (
		<SegmentedControl
			size="xs"
			value={String(value)}
			onChange={(next) => onChange(Number(next))}
			data={options.map((opt) => ({
				label: opt.label,
				value: String(opt.offset),
			}))}
		/>
	);
}

/**
 * Inline usage bar. primary under 60 percent, yellow 60 to 90, red over
 * 90. Shows N / cap next to the bar. When cap is null (guardian, pilot
 * with no ceiling) we render the raw count with a dash.
 */
function UsageBar({
	used,
	cap,
	unit = "",
	block,
}: {
	used: number;
	cap: number | null;
	unit?: string;
	block?: boolean;
}) {
	if (cap == null) {
		return (
			<Text size="xs" c="dimmed">
				{used.toFixed(unit === "h" ? 1 : 0)}
				{unit ? ` ${unit}` : ""}
			</Text>
		);
	}
	const pct = cap > 0 ? Math.min(100, (used / cap) * 100) : 0;
	const color = block
		? "red"
		: pct >= 100
			? "red"
			: pct >= 90
				? "red"
				: pct >= 60
					? "yellow"
					: "primary";
	return (
		<Stack gap="xs">
			<Text size="xs" c={color === "red" ? "red" : undefined}>
				{used.toFixed(unit === "h" ? 1 : 0)} / {cap}
				{unit ? ` ${unit}` : ""}
			</Text>
			<Progress value={pct} color={color} size="xs" radius="xs" />
		</Stack>
	);
}

/**
 * Inline discount editor. The discount is canonical on the billing account, so
 * this writes the account row (not the workspace): the account-level value is
 * what every price path reads, and editing the workspace would let the two
 * diverge. Lives on the account in AccountActionsModal.
 */
function DiscountEditor({
	accountId,
	initialType,
	initialPercent,
}: {
	accountId: string;
	initialType: string | null;
	initialPercent: number | null;
}) {
	const queryClient = useQueryClient();
	const [typeDiscount, setTypeDiscount] = useState<string | null>(initialType);
	const [percentDiscount, setPercentDiscount] = useState<number | string>(
		initialPercent ?? "",
	);

	const hasChanges =
		typeDiscount !== initialType ||
		(percentDiscount !== "" ? Number(percentDiscount) : null) !==
			initialPercent;

	const mutation = useMutation({
		mutationFn: async () => {
			const body: Record<string, unknown> = {};
			if (typeDiscount !== initialType) {
				if (typeDiscount) {
					body.type_discount = typeDiscount;
				} else {
					body.clear_type_discount = true;
				}
			}
			const pct = percentDiscount !== "" ? Number(percentDiscount) : null;
			if (pct !== initialPercent) {
				if (pct != null) {
					body.percent_discount = pct;
				} else {
					body.clear_percent_discount = true;
				}
			}
			const res = await staffFetch(
				`${API_BASE_URL}/v2/admin/billing-accounts/${accountId}/discount`,
				{
					body: JSON.stringify(body),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "PATCH",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json();
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
		},
	});

	return (
		<Paper withBorder p="sm">
			<Stack gap="xs">
				<Text size="sm">
					<Trans>Discount</Trans>
				</Text>
				<SimpleGrid cols={2}>
					<Select
						label={t`Type`}
						data={[
							{ label: t`Scholarship`, value: "scholarship" },
							{
								label: t`Staff discount`,
								value: "staff_discount",
							},
						]}
						value={typeDiscount}
						onChange={setTypeDiscount}
						clearable
						size="xs"
					/>
					<NumberInput
						label={t`Percent`}
						min={0}
						max={100}
						value={percentDiscount}
						onChange={setPercentDiscount}
						size="xs"
					/>
				</SimpleGrid>
				{mutation.isError && <ErrorNotice error={mutation.error} />}
				{mutation.isSuccess && (
					<Text size="xs" c="dimmed">
						<Trans>Saved</Trans>
					</Text>
				)}
				<Button
					size="xs"
					disabled={!hasChanges}
					loading={mutation.isPending}
					onClick={() => mutation.mutate()}
				>
					<Trans>Save discount</Trans>
				</Button>
			</Stack>
		</Paper>
	);
}

/**
 * Account-scope label for a workspace row. An org-scoped billing account is
 * the org's shared account ("Organisation account"); a workspace-scoped one is
 * billed on its own ("Workspace account").
 */
function accountScopeLabel(scope: BillingRow["account_scope"]): string {
	if (scope === "organisation") return t`Organisation account`;
	if (scope === "workspace") return t`Workspace account`;
	return t`Account`;
}

/**
 * Live staff action: toggle the org partner flag (Founder decision D1).
 * A partner org's workspaces self-identify internal vs external client use on
 * creation. There is no secret code, this flag is the whole gate.
 */
function OrgPartnerToggle({
	orgId,
	orgName,
	isPartner,
}: {
	orgId: string;
	orgName: string;
	isPartner: boolean;
}) {
	const queryClient = useQueryClient();
	const mutation = useMutation({
		mutationFn: async (next: boolean) => {
			const res = await staffFetch(
				`${API_BASE_URL}/v2/admin/orgs/${orgId}/partner`,
				{
					body: JSON.stringify({ is_partner: next }),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "PATCH",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json();
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
		},
	});

	return (
		<Paper withBorder p="sm">
			<Group justify="space-between" wrap="nowrap" align="center">
				<Stack gap={0} style={{ minWidth: 0 }}>
					<Text size="sm">
						<Trans>Partner organisation</Trans>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>
							Marks {orgName} as a partner. Its workspaces self-identify
							internal vs external client use on creation.
						</Trans>
					</Text>
					{mutation.isError && <ErrorNotice error={mutation.error} />}
				</Stack>
				<Checkbox
					checked={isPartner}
					disabled={mutation.isPending}
					onChange={(e) => mutation.mutate(e.currentTarget.checked)}
					label={<Trans>Partner</Trans>}
				/>
			</Group>
		</Paper>
	);
}

/**
 * Staff action: change a workspace's tier. Reuses the existing staff endpoint
 * PATCH /v2/workspaces/{id}/tier (downgrade effects + notifications live
 * there). Confirms before applying because a downgrade strips features.
 */
function ChangeTierControl({ row }: { row: BillingRow }) {
	const queryClient = useQueryClient();
	const [tier, setTier] = useState<string | null>(row.tier);
	const [confirmOpen, { open: openConfirm, close: closeConfirm }] =
		useDisclosure(false);

	const mutation = useMutation({
		mutationFn: async () => {
			const res = await staffFetch(
				`${API_BASE_URL}/v2/workspaces/${row.workspace_id}/tier`,
				{
					body: JSON.stringify({ reason: "Staff dashboard tier change", tier }),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "PATCH",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			const json = await res.json();
			// Awaited here (not in onSuccess) so isPending stays true until the
			// modal shows the new tier, keeping the Apply button loading.
			await queryClient.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
			return json;
		},
		onError: (e) => {
			closeConfirm();
			void notifyError(e);
		},
		onSuccess: () => {
			closeConfirm();
			toast.success(t`Tier changed`);
		},
	});

	// Staff move accounts between Free and Changemaker (the only sellable paid
	// tier today). Innovator/Guardian aren't offered from the dashboard.
	const tierData = TIER_ORDER.filter(
		(value) => value === "free" || value === "changemaker",
	).map((value) => ({
		label: value.charAt(0).toUpperCase() + value.slice(1),
		value,
	}));

	// Paid target => account flips to dembrane-managed billing; free does not.
	const isManagedTarget = !!tier && tier !== "free";

	// Only warn about feature limits when this is actually a downgrade.
	const tierRank = TIER_ORDER as readonly string[];
	const fromIdx = tierRank.indexOf(row.tier);
	const toIdx = tier ? tierRank.indexOf(tier) : fromIdx;
	const isDowngrade = fromIdx >= 0 && toIdx >= 0 && toIdx < fromIdx;

	const hasLiveSubscription = row.payment_mode === "mollie";

	return (
		<Paper withBorder p="sm">
			<Stack gap="xs">
				<Text size="sm">
					<Trans>Change tier</Trans>
				</Text>
				<Text size="xs" c="dimmed">
					<Trans>
						A downgrade applies the matrix downgrade effects and notifies
						workspace admins. A paid tier puts the account on dembrane-managed
						billing.
					</Trans>
				</Text>
				{hasLiveSubscription && (
					<Alert color="yellow" variant="light">
						<Trans>
							This account has an active subscription. Ask the customer to
							cancel it from their billing page before you change the tier.
						</Trans>
					</Alert>
				)}
				<Group gap="xs" align="flex-end">
					<Select
						data={tierData}
						value={tier}
						onChange={setTier}
						size="xs"
						style={{ flex: 1 }}
						aria-label={t`New tier`}
					/>
					<Button
						size="xs"
						disabled={!tier || tier === row.tier || hasLiveSubscription}
						loading={mutation.isPending}
						onClick={openConfirm}
					>
						<Trans>Apply</Trans>
					</Button>
				</Group>
			</Stack>
			<ConfirmModal
				opened={confirmOpen}
				onClose={closeConfirm}
				onConfirm={() => mutation.mutate()}
				loading={mutation.isPending}
				title={t`Change tier`}
				data-testid="admin-change-tier-modal"
				confirmLabel={<Trans>Change tier</Trans>}
				message={
					<>
						<Trans>
							Move {row.workspace_name} from {row.tier} to {tier}?
						</Trans>{" "}
						{isDowngrade && (
							<>
								<Trans>A downgrade limits features immediately.</Trans>{" "}
							</>
						)}
						{isManagedTarget ? (
							<Trans>
								This puts the account on dembrane-managed billing: no automatic
								Mollie charges or auto-expiry.
							</Trans>
						) : (
							<Trans>This returns the account to standard free billing.</Trans>
						)}
					</>
				}
			/>
		</Paper>
	);
}

/**
 * Staff switch an account between managed and self-serve billing (both ways), at
 * its current tier. Disabled with a reason while a live Mollie subscription exists.
 */
function BillingModeControl({
	billingAccountId,
	paymentMode,
	tier,
	name,
}: {
	billingAccountId: string | null;
	paymentMode: string | null | undefined;
	tier: string;
	name: string;
}) {
	const queryClient = useQueryClient();
	const [confirmOpen, { open: openConfirm, close: closeConfirm }] =
		useDisclosure(false);

	// Managed accounts move to self-serve; every other mode moves to managed.
	const isManaged = paymentMode === "offline";
	// Self-serve switch options: staff either downgrade to Free, or keep the tier
	// with an expiry date after which it reverts to Free unless they subscribe.
	const [saasMode, setSaasMode] = useState<"free" | "keep">("free");
	const [expiryDate, setExpiryDate] = useState<Date | null>(null);

	const mutation = useMutation({
		mutationFn: async () => {
			const res = await staffFetch(
				isManaged
					? `${API_BASE_URL}/v2/admin/billing-accounts/${billingAccountId}/set-saas`
					: `${API_BASE_URL}/v2/admin/billing-accounts/${billingAccountId}/set-managed`,
				{
					body: JSON.stringify(
						isManaged
							? {
									expires_at:
										saasMode === "keep" && expiryDate
											? expiryDate.toISOString()
											: null,
									to_free: saasMode === "free",
								}
							: { tier },
					),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "POST",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			const json = await res.json();
			await queryClient.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
			return json;
		},
		onError: (e) => {
			closeConfirm();
			void notifyError(e);
		},
		onSuccess: () => {
			closeConfirm();
			toast.success(
				isManaged
					? t`Account moved to self-serve billing.`
					: t`Account set to managed billing.`,
			);
		},
	});

	// A live Mollie subscription must be cancelled before either switch, else it
	// would be orphaned (keeps charging). Explain rather than hide.
	let disabledReason: string | null = null;
	if (!billingAccountId) {
		disabledReason = t`This record has no billing account.`;
	} else if (paymentMode === "mollie") {
		disabledReason = t`This account has a live Mollie subscription. Cancel it first.`;
	}

	// Binary: Managed (offline) vs Self-serve (everything else, incl. unsubscribed "none").
	const modeLabel = isManaged ? t`Managed` : t`Self-serve`;

	return (
		<Paper withBorder p="sm">
			<Stack gap="xs">
				<Group gap="xs" align="center">
					<Text size="sm">
						<Trans>Billing mode</Trans>
					</Text>
					<Badge
						size="xs"
						variant="light"
						color={isManaged ? "primary" : "gray"}
					>
						{modeLabel}
					</Badge>
				</Group>
				<Text size="xs">
					{disabledReason ??
						(isManaged ? (
							<Trans>
								On dembrane-managed billing. Switching to self-serve keeps the
								tier and shows the customer the checkout to set up card payment.
							</Trans>
						) : (
							<Trans>
								Not on managed billing. Set to managed to invoice this account
								at the {tier} tier, with no automatic Mollie charges.
							</Trans>
						))}
				</Text>
				<Group>
					<Button
						size="xs"
						loading={mutation.isPending}
						disabled={!!disabledReason}
						onClick={openConfirm}
					>
						{isManaged ? (
							<Trans>Switch to self-serve billing</Trans>
						) : (
							<Trans>Set to managed billing</Trans>
						)}
					</Button>
				</Group>
			</Stack>
			{isManaged ? (
				<Modal
					opened={confirmOpen}
					onClose={closeConfirm}
					title={t`Switch to self-serve billing`}
					data-testid="admin-billing-mode-modal"
				>
					<Stack gap="md">
						<Text size="sm">
							<Trans>
								Move {name} off dembrane-managed billing. Choose what happens to
								their plan.
							</Trans>
						</Text>
						<Radio.Group
							value={saasMode}
							onChange={(v) => setSaasMode(v as "free" | "keep")}
						>
							<Stack gap="xs">
								<Radio
									value="free"
									label={t`Downgrade to Free now`}
									description={t`Drops to the free tier. They can subscribe to a paid plan anytime.`}
								/>
								<Radio
									value="keep"
									label={t`Keep ${tier} until a date`}
									description={t`Keeps the tier until the date below, then reverts to Free unless they subscribe.`}
								/>
							</Stack>
						</Radio.Group>
						{saasMode === "keep" && (
							<DatePickerInput
								label={t`Access ends on`}
								placeholder={t`Pick a date`}
								value={expiryDate}
								onChange={setExpiryDate}
								minDate={new Date()}
								required
							/>
						)}
						<Group justify="flex-start" gap="sm">
							<Button
								variant="filled"
								loading={mutation.isPending}
								disabled={saasMode === "keep" && !expiryDate}
								onClick={() => mutation.mutate()}
							>
								<Trans>Switch to self-serve</Trans>
							</Button>
							<Button variant="subtle" color="gray" onClick={closeConfirm}>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
					</Stack>
				</Modal>
			) : (
				<ConfirmModal
					opened={confirmOpen}
					onClose={closeConfirm}
					onConfirm={() => mutation.mutate()}
					loading={mutation.isPending}
					title={t`Set to managed billing`}
					data-testid="admin-billing-mode-modal"
					confirmLabel={<Trans>Set to managed</Trans>}
					message={
						<Trans>
							Put {name} on dembrane-managed billing at the {tier} tier? No
							automatic Mollie charges or auto-expiry.
						</Trans>
					}
				/>
			)}
		</Paper>
	);
}

/**
 * Actions modal for a workspace row: change tier (external workspaces only,
 * pooled ones point to the org account) and staff support access.
 */
function WorkspaceActionsModal({
	row,
	opened,
	onClose,
}: {
	row: BillingRow | null;
	opened: boolean;
	onClose: () => void;
}) {
	if (!row) return null;
	// Only external workspaces have their own account; pooled ones would move
	// the whole org, so their tier change belongs in the org-level modal.
	const isExternalWorkspace = row.account_scope === "workspace";
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={
				<Group gap="xs">
					<Text>{row.workspace_name}</Text>
					<Badge
						size="xs"
						color={tierColors[row.tier] ?? "gray"}
						variant="light"
						tt="capitalize"
					>
						{row.tier}
					</Badge>
					<Badge size="xs" color="gray">
						{accountScopeLabel(row.account_scope)}
					</Badge>
				</Group>
			}
			size="md"
		>
			<Stack gap="xs">
				<Text size="xs" c="dimmed">
					<Trans>
						{row.org_name}, workspace id {row.workspace_id.slice(0, 8)}
					</Trans>
				</Text>
				<Divider my={4} />

				{isExternalWorkspace ? (
					<>
						<ChangeTierControl row={row} />
						<BillingModeControl
							billingAccountId={row.billing_account_id}
							paymentMode={row.payment_mode}
							tier={row.tier}
							name={row.workspace_name}
						/>
					</>
				) : (
					<Paper withBorder p="sm">
						<Stack gap={0}>
							<Text size="sm">
								<Trans>Change tier</Trans>
							</Text>
							<Text size="xs" c="dimmed">
								<Trans>
									This workspace shares its organisation's billing. Change the
									tier from the organisation account, where it applies to every
									internal workspace in the org.
								</Trans>
							</Text>
						</Stack>
					</Paper>
				)}
				<JoinSupportControl
					workspaceId={row.workspace_id}
					workspaceName={row.workspace_name}
				/>
			</Stack>
		</Modal>
	);
}

function TierBreakdownPanel({ rows }: { rows: BillingRow[] }) {
	const [opened, { toggle }] = useDisclosure(true);

	const byTier = useMemo(() => {
		const groups = new Map<
			string,
			{ count: number; base: number; active: number }
		>();
		for (const tier of TIER_ORDER) {
			groups.set(tier, { active: 0, base: 0, count: 0 });
		}
		for (const r of rows) {
			const g = groups.get(r.tier) ?? {
				active: 0,
				base: 0,
				count: 0,
			};
			g.count += 1;
			g.base += r.base_price_eur ?? 0;
			if (r.is_active) g.active += 1;
			groups.set(r.tier, g);
		}
		return TIER_ORDER.map((tier) => ({
			tier,
			...(groups.get(tier) ?? { active: 0, base: 0, count: 0 }),
		}));
	}, [rows]);

	return (
		<Paper withBorder p="sm">
			<UnstyledButton onClick={toggle} style={{ width: "100%" }}>
				<Group justify="space-between" wrap="nowrap">
					<Group gap="xs">
						{opened ? (
							<CaretDownIcon size={16} />
						) : (
							<CaretRightIcon size={16} />
						)}
						<Text size="sm">
							<Trans>Breakdown by tier</Trans>
						</Text>
					</Group>
					<Text size="xs" c="dimmed">
						<Plural
							value={rows.length}
							one="# workspace"
							other="# workspaces"
						/>
					</Text>
				</Group>
			</UnstyledButton>
			<Collapse in={opened}>
				<Box mt="sm">
					<SimpleGrid cols={{ base: 2, md: 5, sm: 3 }} spacing="sm">
						{byTier.map((b) => (
							<Paper key={b.tier} withBorder p="sm">
								<Stack gap="xs">
									<Badge
										size="xs"
										color={tierColors[b.tier] ?? "gray"}
										variant="light"
										tt="capitalize"
									>
										{b.tier}
									</Badge>
									<Text size="lg">{b.count}</Text>
									<Text size="xs" c="dimmed">
										<Trans>{b.active} active</Trans>
									</Text>
									<Group gap={4}>
										<Text size="xs" c="dimmed">
											<Trans>Base</Trans>
										</Text>
										<Text size="xs">{formatEur(b.base)}</Text>
									</Group>
								</Stack>
							</Paper>
						))}
					</SimpleGrid>
				</Box>
			</Collapse>
		</Paper>
	);
}

/**
 * Account label for an account row. Mirrors `accountScopeLabel` but reads the
 * account's own scope.
 */
function accountRowScopeLabel(scope: AccountRow["account_scope"]): string {
	if (scope === "organisation") return t`Organisation account`;
	if (scope === "workspace") return t`Workspace account`;
	return t`Account`;
}

/**
 * Human identifying name for an account row. Staff want "who is this", not an
 * id: prefer the org name for an organisation account and the single
 * workspace's name for a workspace account, then fall back to the account
 * label, then a short id.
 */
function accountIdentifyingName(account: AccountRow): string {
	if (account.account_scope === "organisation" && account.org_name) {
		return account.org_name;
	}
	if (account.account_scope === "workspace") {
		const ws = account.workspaces[0];
		if (ws?.workspace_name) return ws.workspace_name;
	}
	if (account.label) return account.label;
	return account.billing_account_id.slice(0, 8);
}

/**
 * Trial / Managed badges for an account. Trial shows the expiry; both add €0 to
 * the paying revenue total (Managed is offline-invoiced and so counts, but we
 * still flag it so staff know there is no Mollie mandate behind it).
 */
function AccountBadges({ account }: { account: AccountRow }) {
	return (
		<>
			{account.is_trial && (
				<Tooltip
					label={
						account.tier_expires_at
							? t`Comped trial. Expires ${formatDate(account.tier_expires_at)}. €0 revenue.`
							: t`Comped trial. €0 revenue.`
					}
					withArrow
				>
					<Badge size="xs" color="orange" variant="light">
						<Trans>Trial</Trans>
					</Badge>
				</Tooltip>
			)}
			{account.is_managed && (
				<Tooltip label={t`Invoiced offline, no Mollie mandate.`} withArrow>
					<Badge size="xs" color="grape" variant="light">
						<Trans>Managed</Trans>
					</Badge>
				</Tooltip>
			)}
		</>
	);
}

/**
 * Account-scoped actions modal. Tier lives on the billing account, so changing
 * it here applies to every workspace the account pools. Grant-trial is keyed on
 * the account id. Workspace-scoped actions (change admin, reset usage, discount)
 * are reached per workspace through `WorkspaceActionsModal`.
 */
function AccountActionsModal({
	account,
	opened,
	onClose,
	onOpenWorkspace,
}: {
	account: AccountRow | null;
	opened: boolean;
	onClose: () => void;
	onOpenWorkspace: (row: BillingRow) => void;
}) {
	if (!account) return null;
	// Tier writes target the account; any of its workspaces routes there via
	// PATCH /v2/workspaces/{id}/tier. Use the first workspace as the handle.
	const tierHandle = account.workspaces[0] ?? null;
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={
				<Group gap="xs">
					<Text>{accountIdentifyingName(account)}</Text>
					<Badge
						size="xs"
						color={tierColors[account.tier] ?? "gray"}
						variant="light"
						tt="capitalize"
					>
						{account.tier}
					</Badge>
					<Badge size="xs" color="gray">
						{accountRowScopeLabel(account.account_scope)}
					</Badge>
					<AccountBadges account={account} />
				</Group>
			}
			size="md"
			styles={{
				body: {
					maxHeight: "calc(85vh - 80px)",
					overflowY: "auto",
				},
			}}
		>
			<Stack gap="xs">
				<Text size="xs" c="dimmed">
					<Trans>
						{account.workspace_count} workspaces,{" "}
						{account.seat_count + account.external_count} seats pooled
						{account.observer_count > 0
							? ` · ${account.observer_count} free observers`
							: ""}
					</Trans>
				</Text>
				<Divider my={4} />

				{/* Partner is an org-level concept, so it lives on the org-scoped
				    account here (not on individual workspaces). It gates the
				    internal-vs-external-client choice when creating workspaces. */}
				{account.account_scope === "organisation" &&
					account.org_id &&
					tierHandle && (
						<OrgPartnerToggle
							orgId={account.org_id}
							orgName={account.org_name ?? account.label}
							isPartner={tierHandle.org_is_partner}
						/>
					)}

				{tierHandle && <ChangeTierControl row={tierHandle} />}

				<BillingModeControl
					billingAccountId={account.billing_account_id}
					paymentMode={account.payment_mode}
					tier={account.tier}
					name={accountIdentifyingName(account)}
				/>

				<DiscountEditor
					accountId={account.billing_account_id}
					initialType={account.type_discount ?? null}
					initialPercent={account.percent_discount ?? null}
				/>

				<AiBudgetEditor
					// A saved or cleared override remounts the editor with fresh values.
					key={JSON.stringify(account.ai_budget ?? null)}
					accountId={account.billing_account_id}
					current={account.ai_budget ?? NO_AI_BUDGET_OVERRIDE}
				/>

				<Divider my={4} />
				<Title order={5}>
					<Trans>Workspaces in this account</Trans>
				</Title>
				{account.workspaces.map((ws) => (
					<Paper key={ws.workspace_id} withBorder p="sm">
						<Group justify="space-between" wrap="nowrap" align="center">
							<Stack gap={0} style={{ minWidth: 0 }}>
								<Text size="sm" truncate>
									{ws.workspace_name}
								</Text>
								<Text size="xs" c="dimmed">
									{ws.is_active ? t`Active` : t`Inactive`},{" "}
									{ws.seat_count + ws.external_count} seats
								</Text>
							</Stack>
							<Button
								size="xs"
								onClick={() => {
									onClose();
									onOpenWorkspace(ws);
								}}
							>
								<Trans>Workspace actions</Trans>
							</Button>
						</Group>
					</Paper>
				))}
			</Stack>
		</Modal>
	);
}

/**
 * Account-primary rollup table. Each row is a billing account; expanding it
 * reveals the account's workspaces with a per-workspace kebab. Comped/trial
 * accounts sort to the bottom (server-side) and never feed the paying total.
 */
function AccountBillingTable({
	accounts,
	onOpenAccount,
	onOpenWorkspace,
	payingTotal,
}: {
	accounts: AccountRow[];
	onOpenAccount: (account: AccountRow) => void;
	onOpenWorkspace: (row: BillingRow) => void;
	payingTotal: number;
}) {
	const [expandedAccountId, setExpandedAccountId] = useState<string | null>(
		null,
	);

	const expandedAccount = useMemo(
		() =>
			accounts.find((a) => a.billing_account_id === expandedAccountId) ?? null,
		[accounts, expandedAccountId],
	);

	const accountColumns = useMemo<readonly StaffColumnDef<AccountRow>[]>(
		() => [
			{
				accessor: (account) => accountIdentifyingName(account),
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				minWidth: 220,
				render: (account) => (
					<Group
						gap="xs"
						wrap="nowrap"
						style={account.is_comped ? { opacity: 0.85 } : undefined}
					>
						<Text size="xs" truncate maw={220}>
							{accountIdentifyingName(account)}
						</Text>
						<AccountBadges account={account} />
					</Group>
				),
				width: 260,
			},
			{
				accessor: (account) => accountRowScopeLabel(account.account_scope),
				id: "scope",
				kind: "text",
				label: t`Scope`,
				minWidth: 110,
				render: (account) => (
					<Text size="xs" c="dimmed">
						{accountRowScopeLabel(account.account_scope)}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (account) => account.tier,
				groupable: true,
				id: "tier",
				kind: "text",
				label: t`Tier`,
				minWidth: 110,
				render: (account) => (
					<Badge
						size="xs"
						color={tierColors[account.tier] ?? "gray"}
						variant="light"
						tt="capitalize"
					>
						{account.tier}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (account) =>
					account.workspaces.reduce(
						(sum, ws) => sum + (ws.audio_hours || 0),
						0,
					),
				align: "right",
				id: "hours",
				kind: "number",
				label: t`Hours`,
				minWidth: 96,
				render: (account) => {
					const totalHours = account.workspaces.reduce(
						(sum, ws) => sum + (ws.audio_hours || 0),
						0,
					);
					return <Text size="xs">{totalHours.toFixed(1)}h</Text>;
				},
				width: 104,
			},
			{
				accessor: (account) => account.seat_count + account.external_count,
				align: "right",
				id: "seats",
				kind: "number",
				label: t`Seats`,
				minWidth: 88,
				render: (account) => (
					<Text size="xs">{account.seat_count + account.external_count}</Text>
				),
				width: 96,
			},
			{
				accessor: (account) =>
					account.is_comped ? 0 : account.total_forecast_eur,
				align: "right",
				id: "forecast",
				kind: "currency_eur",
				label: t`Forecast`,
				minWidth: 110,
				render: (account) =>
					account.is_comped ? (
						<Text size="xs" c="dimmed">
							€0
						</Text>
					) : (
						<Text size="xs">{formatEur(account.total_forecast_eur)}</Text>
					),
				width: 120,
			},
			{
				accessor: (account) => account.workspaces.length,
				filterable: false,
				id: "workspaces",
				kind: "number",
				label: t`Workspaces`,
				minWidth: 120,
				render: (account) => {
					const isOpen = expandedAccountId === account.billing_account_id;
					return (
						<Button
							size="xs"
							variant={isOpen ? "light" : "subtle"}
							color="gray"
							leftSection={
								isOpen ? (
									<CaretDownIcon size={16} />
								) : (
									<CaretRightIcon size={16} />
								)
							}
							onClick={() =>
								setExpandedAccountId((prev) =>
									prev === account.billing_account_id
										? null
										: account.billing_account_id,
								)
							}
							aria-label={t`Expand workspaces`}
						>
							{account.workspaces.length}
						</Button>
					);
				},
				width: 130,
			},
			{
				accessor: (account) => account.billing_account_id,
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 100,
				render: (account) => (
					<ActionIcon
						variant="subtle"
						color="gray"
						onClick={() => onOpenAccount(account)}
						aria-label={t`Open account actions`}
					>
						<DotsThreeIcon size={20} />
					</ActionIcon>
				),
				sortable: false,
				width: 100,
			},
		],
		[expandedAccountId, onOpenAccount],
	);

	const workspaceColumns = useMemo<readonly StaffColumnDef<BillingRow>[]>(
		() => [
			{
				accessor: (ws) => ws.workspace_name,
				id: "workspace_name",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
				minWidth: 180,
				render: (ws) => (
					<Anchor
						component={I18nLink}
						to={`/w/${ws.workspace_id}/settings/billing`}
						size="xs"
					>
						{ws.workspace_name}
					</Anchor>
				),
				width: 240,
			},
			{
				accessor: (ws) => (ws.is_active ? "active" : "inactive"),
				id: "status",
				kind: "text",
				label: t`Status`,
				minWidth: 100,
				render: (ws) =>
					ws.is_active ? (
						<Badge size="xs" color="primary" variant="light">
							<Trans>Active</Trans>
						</Badge>
					) : (
						<Badge size="xs" color="gray" variant="light">
							<Trans>Inactive</Trans>
						</Badge>
					),
				width: 110,
			},
			{
				accessor: (ws) => ws.audio_hours,
				align: "right",
				id: "hours",
				kind: "number",
				label: t`Hours`,
				minWidth: 150,
				render: (ws) => (
					<UsageBar
						used={ws.audio_hours}
						cap={ws.audio_hours_included}
						unit="h"
						block={ws.pilot_hard_block}
					/>
				),
				width: 180,
			},
			{
				accessor: (ws) => ws.seat_count + ws.external_count,
				align: "right",
				id: "seats",
				kind: "number",
				label: t`Seats`,
				minWidth: 88,
				render: (ws) => (
					<Text size="xs">{ws.seat_count + ws.external_count}</Text>
				),
				width: 96,
			},
			{
				accessor: (ws) => ws.workspace_id,
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 100,
				render: (ws) => (
					<ActionIcon
						variant="subtle"
						color="gray"
						onClick={() => onOpenWorkspace(ws)}
						aria-label={t`Open workspace actions`}
					>
						<DotsThreeIcon size={20} />
					</ActionIcon>
				),
				sortable: false,
				width: 100,
			},
		],
		[onOpenWorkspace],
	);

	if (accounts.length === 0) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>No billing accounts match the current filters.</Trans>
			</Text>
		);
	}

	return (
		<Stack gap="md">
			<StaffDataView<AccountRow>
				objectKey="billing_accounts_rollup"
				urlNamespace="billing_accounts"
				enableRemoteViews={false}
				enableCsvExport={false}
				rows={accounts}
				columns={accountColumns}
				getRowId={(account) => account.billing_account_id}
				searchPlaceholder={t`Search accounts`}
				emptyTitle={t`No billing accounts match the current filters.`}
				emptyDescription={t`Adjust the tier, status, or search filters above.`}
			/>
			<Group justify="space-between" align="center" px="xs">
				<Text size="xs" c="dimmed">
					<Trans>Paying revenue</Trans>
				</Text>
				<Text size="xs">{formatEur(payingTotal)}</Text>
			</Group>
			{expandedAccount && (
				<Paper withBorder p="md">
					<Stack gap="sm">
						<Group justify="space-between" align="center">
							<Title order={5}>
								<Trans>
									Workspaces for {accountIdentifyingName(expandedAccount)}
								</Trans>
							</Title>
							<Button
								size="xs"
								variant="subtle"
								color="gray"
								onClick={() => setExpandedAccountId(null)}
							>
								<Trans>Close</Trans>
							</Button>
						</Group>
						<StaffDataView<BillingRow>
							objectKey="billing_account_workspaces"
							urlNamespace="billing_ws"
							enableRemoteViews={false}
							enableCsvExport={false}
							rows={expandedAccount.workspaces}
							columns={workspaceColumns}
							getRowId={(ws) => ws.workspace_id}
							searchPlaceholder={t`Search workspaces`}
							emptyTitle={t`No workspaces`}
							emptyDescription={t`This billing account has no workspaces.`}
						/>
					</Stack>
				</Paper>
			)}
		</Stack>
	);
}

function UsageAndBillingPanel() {
	const [periodOffset, setPeriodOffset] = useState(0);
	const [refreshing, setRefreshing] = useState(false);
	const { data, error, isLoading, dataUpdatedAt, refetch } = useQuery({
		queryFn: () =>
			fetchJson<BillingRollup>(
				`/v2/admin/billing-rollup?month_offset=${periodOffset}`,
			),
		queryKey: ["v2", "admin", "billing-rollup", periodOffset],
		staleTime: 60_000,
	});
	const handleRefresh = async () => {
		setRefreshing(true);
		try {
			await refetch();
		} finally {
			setRefreshing(false);
		}
	};

	const [globalFilter, setGlobalFilter] = useState("");
	const [statusFilter, setStatusFilter] = useState<
		"all" | "active" | "inactive"
	>("all");
	const [tierFilter, setTierFilter] = useState<string[]>([]);
	// Workspace-scoped actions (change admin, reset usage, discount). Reached by
	// drilling into an account row's workspaces.
	const [actionsRow, setActionsRow] = useState<BillingRow | null>(null);
	// Account-scoped actions (change tier, grant trial). Tier lives on the
	// account, so this is the right unit for it.
	const [actionsAccount, setActionsAccount] = useState<AccountRow | null>(null);

	// Account-primary view: filter accounts by the chips. A search/tier/status
	// match on any of an account's workspaces keeps the account.
	const accountsForView = useMemo(() => {
		const accounts = data?.accounts ?? [];
		const q = globalFilter.trim().toLowerCase();
		return accounts.filter((a) => {
			if (statusFilter === "active" && !a.is_active) return false;
			if (statusFilter === "inactive" && a.is_active) return false;
			if (tierFilter.length > 0 && !tierFilter.includes(a.tier)) return false;
			if (q) {
				const haystack = [
					a.label,
					a.org_name ?? "",
					a.tier,
					...a.workspaces.map((w) => w.workspace_name),
					...a.workspaces.flatMap((w) =>
						w.workspace_admins.map((c) => c.email ?? ""),
					),
				]
					.join(" ")
					.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	}, [data, globalFilter, statusFilter, tierFilter]);

	// Workspace rows behind the filtered accounts, for the tier breakdown + CSV.
	const prefiltered = useMemo(
		() => accountsForView.flatMap((a) => a.workspaces),
		[accountsForView],
	);

	// Paying total over the filtered accounts (comped/trial already forecast €0).
	const payingTotal = useMemo(
		() => accountsForView.reduce((s, a) => s + a.total_forecast_eur, 0),
		[accountsForView],
	);
	const compedCount = useMemo(
		() => accountsForView.filter((a) => a.is_comped).length,
		[accountsForView],
	);

	// Re-resolve the open modal's account/row from fresh `data` by id so a tier
	// change reflects in the modal instead of the stale open-time snapshot.
	const liveActionsAccount = useMemo(() => {
		if (!actionsAccount) return null;
		return (
			(data?.accounts ?? []).find(
				(a) => a.billing_account_id === actionsAccount.billing_account_id,
			) ?? actionsAccount
		);
	}, [data, actionsAccount]);

	const liveActionsRow = useMemo(() => {
		if (!actionsRow) return null;
		for (const a of data?.accounts ?? []) {
			const match = a.workspaces.find(
				(w) => w.workspace_id === actionsRow.workspace_id,
			);
			if (match) return match;
		}
		return actionsRow;
	}, [data, actionsRow]);

	if (isLoading) {
		return (
			<Stack gap="md">
				<Skeleton h={40} />
				<Skeleton h={320} />
			</Stack>
		);
	}
	if (!data) {
		return (
			<ErrorNotice
				error={error ?? new Error("rollup unavailable")}
				title={t`Could not load the rollup. Check auth and backend logs.`}
			/>
		);
	}

	const cycleLabel = new Date(data.cycle_start).toLocaleDateString(undefined, {
		month: "long",
		year: "numeric",
	});

	const handleExport = () => {
		const formulaPrefix = /^[=+\-@\t\r]/;
		const escapeCsvCell = (value: unknown): string => {
			const raw = String(value ?? "");
			const safe = formulaPrefix.test(raw) ? `'${raw}` : raw;
			return `"${safe.replace(/"/g, '""')}"`;
		};
		const headers = [
			"billing_account_id",
			"account_label",
			"account_scope",
			"workspace_id",
			"workspace_name",
			"organisation",
			"tier",
			"payment_mode",
			"is_trial",
			"is_managed",
			"tier_expires_at",
			"type_discount",
			"percent_discount",
			"audio_hours",
			"audio_hours_included",
			"seat_count",
			"seats_included",
			"external_count",
			"observer_count",
			"base_price_eur",
			"account_forecast_eur",
			"workspace_admin_email",
			"is_active",
		];
		const lines = accountsForView.flatMap((a) =>
			a.workspaces.map((r) =>
				[
					a.billing_account_id,
					a.label,
					a.account_scope ?? "",
					r.workspace_id,
					r.workspace_name,
					r.billed_to_team_name ?? r.org_name,
					a.tier,
					a.payment_mode ?? "",
					a.is_trial ? "yes" : "no",
					a.is_managed ? "yes" : "no",
					a.tier_expires_at ?? "",
					a.type_discount ?? "",
					a.percent_discount ?? "",
					r.audio_hours.toFixed(2),
					r.audio_hours_included ?? "",
					r.seat_count,
					r.seats_included ?? "",
					r.external_count,
					r.observer_count,
					a.base_price_eur ?? "",
					a.total_forecast_eur,
					r.workspace_admins[0]?.email ?? "",
					r.is_active ? "yes" : "no",
				]
					.map(escapeCsvCell)
					.join(","),
			),
		);
		const csv = [headers.join(","), ...lines].join("\n");
		const blob = new Blob([csv], { type: "text/csv" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = `usage-and-billing-${data.cycle_start.slice(0, 7)}.csv`;
		link.click();
		URL.revokeObjectURL(url);
	};

	const tierOptions = TIER_ORDER.map((t) => ({
		label: t.charAt(0).toUpperCase() + t.slice(1),
		value: t,
	}));

	return (
		<Stack gap="md">
			<Group justify="space-between" align="flex-end" wrap="wrap">
				<Stack gap="xs">
					<Text size="sm" c="dimmed">
						<Trans>Usage and billing, {cycleLabel}</Trans>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>
							{data.account_count} accounts, {data.workspace_count} workspaces,{" "}
							{data.active_workspace_count} active
						</Trans>
					</Text>
				</Stack>
				<PeriodSelector value={periodOffset} onChange={setPeriodOffset} />
			</Group>

			<Group gap="md" wrap="wrap" align="center">
				<Text size="sm">
					<Trans>Paying revenue this month</Trans>{" "}
					<Text span>{formatEur(payingTotal)}</Text>
				</Text>
				{compedCount > 0 && (
					<Tooltip
						label={t`Trial and comped accounts, excluded from the paying total.`}
						withArrow
					>
						<Badge size="sm" color="orange" variant="light">
							<Plural value={compedCount} one="# comped" other="# comped" />
						</Badge>
					</Tooltip>
				)}
			</Group>

			<Group gap="sm" wrap="wrap" align="center">
				<TextInput
					leftSection={<MagnifyingGlassIcon size={16} />}
					placeholder={t`Search account, workspace, organisation, email, tier`}
					value={globalFilter}
					onChange={(e) => setGlobalFilter(e.currentTarget.value)}
					size="sm"
					style={{ flex: 1, maxWidth: 360, minWidth: 220 }}
				/>
				<MultiSelect
					data={tierOptions}
					value={tierFilter}
					onChange={setTierFilter}
					placeholder={t`All tiers`}
					size="xs"
					clearable
					style={{ minWidth: 180 }}
				/>
				<SegmentedControl
					size="xs"
					value={statusFilter}
					onChange={(next) =>
						setStatusFilter(next as "all" | "active" | "inactive")
					}
					data={[
						{ label: t`All`, value: "all" },
						{ label: t`Active`, value: "active" },
						{ label: t`Inactive`, value: "inactive" },
					]}
				/>
				<Button
					size="xs"
					leftSection={<DownloadSimpleIcon size={20} />}
					onClick={handleExport}
				>
					<Trans>Export CSV</Trans>
				</Button>
			</Group>

			<AccountBillingTable
				accounts={accountsForView}
				onOpenAccount={setActionsAccount}
				onOpenWorkspace={setActionsRow}
				payingTotal={payingTotal}
			/>

			<TierBreakdownPanel rows={prefiltered} />

			<UsageFreshness
				dataUpdatedAt={dataUpdatedAt}
				refreshing={refreshing}
				onRefresh={handleRefresh}
			/>

			<AccountActionsModal
				account={liveActionsAccount}
				opened={actionsAccount !== null}
				onClose={() => setActionsAccount(null)}
				onOpenWorkspace={setActionsRow}
			/>

			<WorkspaceActionsModal
				row={liveActionsRow}
				opened={actionsRow !== null}
				onClose={() => setActionsRow(null)}
			/>
		</Stack>
	);
}

function PartnersPanel() {
	const { data, isLoading } = useQuery({
		queryFn: () => fetchJson<ReferralLedgerRow[]>("/v2/admin/referral-ledger"),
		queryKey: ["v2", "admin", "referral-ledger"],
		staleTime: 60_000,
	});
	const columns = useMemo<readonly StaffColumnDef<ReferralLedgerRow>[]>(
		() => [
			{
				accessor: (r) => r.workspace_name ?? "",
				id: "workspace_name",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
				minWidth: 160,
				render: (r) =>
					r.workspace_id ? (
						<Anchor
							component={I18nLink}
							to={`/w/${r.workspace_id}/settings/billing`}
							size="xs"
						>
							{r.workspace_name ?? r.workspace_id.slice(0, 8)}
						</Anchor>
					) : (
						<Text size="xs" c="dimmed">
							.
						</Text>
					),
				width: 200,
			},
			{
				accessor: (r) => r.partner_team_name ?? "",
				id: "partner_team_name",
				kind: "text",
				label: t`Partner organisation`,
				minWidth: 160,
				render: (r) =>
					r.partner_team_id ? (
						<Anchor
							component={I18nLink}
							to={`/o/${r.partner_team_id}`}
							size="xs"
						>
							{r.partner_team_name ?? ""}
						</Anchor>
					) : (
						<Text size="xs" c="dimmed">
							.
						</Text>
					),
				width: 180,
			},
			{
				accessor: (r) => r.from_org_name ?? "",
				id: "from_org_name",
				kind: "text",
				label: t`Client organisation`,
				minWidth: 160,
				render: (r) =>
					r.from_org_id ? (
						<Anchor component={I18nLink} to={`/o/${r.from_org_id}`} size="xs">
							{r.from_org_name ?? ""}
						</Anchor>
					) : (
						<Text size="xs" c="dimmed">
							.
						</Text>
					),
				width: 180,
			},
			{
				accessor: (r) => r.partner_kickback_percent ?? 0,
				align: "right",
				id: "partner_kickback_percent",
				kind: "number",
				label: t`Kickback %`,
				minWidth: 100,
				render: (r) => (
					<Text size="xs">
						{r.partner_kickback_percent == null
							? ""
							: `${r.partner_kickback_percent}%`}
					</Text>
				),
				width: 112,
			},
			{
				accessor: (r) => r.to_organisation_discount_percent ?? 0,
				align: "right",
				id: "to_organisation_discount_percent",
				kind: "number",
				label: t`Client discount %`,
				minWidth: 120,
				render: (r) => (
					<Text size="xs">
						{r.to_organisation_discount_percent == null
							? ""
							: `${r.to_organisation_discount_percent}%`}
					</Text>
				),
				width: 136,
			},
			{
				accessor: (r) => r.eur_cap_kickback ?? 0,
				align: "right",
				id: "eur_cap_kickback",
				kind: "currency_eur",
				label: t`Lifetime cap`,
				minWidth: 110,
				render: (r) => <Text size="xs">{formatEur(r.eur_cap_kickback)}</Text>,
				width: 120,
			},
			{
				accessor: (r) => r.starts_at ?? "",
				id: "starts_at",
				kind: "date",
				label: t`Starts`,
				minWidth: 110,
				render: (r) => <Text size="xs">{formatDate(r.starts_at)}</Text>,
				width: 120,
			},
			{
				accessor: (r) => r.expires_at ?? "",
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				minWidth: 110,
				render: (r) => (
					<Text size="xs">{formatDate(r.expires_at) || t`no expiry`}</Text>
				),
				width: 120,
			},
			{
				accessor: (r) => r.notes ?? "",
				id: "notes",
				kind: "text",
				label: t`Notes`,
				minWidth: 160,
				render: (r) => (
					<Text size="xs" c="dimmed" lineClamp={1} maw={220}>
						{r.notes ?? ""}
					</Text>
				),
				width: 220,
			},
		],
		[],
	);
	if (isLoading) {
		return <Skeleton h={240} />;
	}
	const rows = data ?? [];
	return (
		<Stack gap="lg">
			<Stack gap="sm">
				<Text size="xs" c="dimmed">
					<Plural value={rows.length} one="# agreement" other="# agreements" />
				</Text>
				<StaffDataView<ReferralLedgerRow>
					objectKey="referral_agreements"
					urlNamespace="referrals"
					enableRemoteViews={false}
					rows={rows}
					columns={columns}
					getRowId={(r) => r.id}
					searchPlaceholder={t`Search partner, client, workspace`}
					csvFilename="referral-agreements.csv"
					emptyTitle={t`No referral agreements yet.`}
					emptyDescription={t`Partner referral agreements will appear here once configured.`}
				/>
			</Stack>
			<ExternalLedOrgsSection />
		</Stack>
	);
}

// Staff visibility (ISSUE-028): orgs created by users who are external
// collaborators of a partner: a conversion / upsell signal.
function ExternalLedOrgsSection() {
	const { data, isLoading } = useQuery({
		queryFn: () =>
			fetchJson<ExternalLedOrgRow[]>("/v2/admin/external-led-orgs"),
		queryKey: ["v2", "admin", "external-led-orgs"],
		staleTime: 60_000,
	});
	const columns = useMemo<readonly StaffColumnDef<ExternalLedOrgRow>[]>(
		() => [
			{
				accessor: (r) => r.org_name ?? "",
				id: "org_name",
				isPrimary: true,
				kind: "text",
				label: t`New organisation`,
				minWidth: 180,
				render: (r) => (
					<Anchor component={I18nLink} to={`/o/${r.org_id}/overview`} size="xs">
						{r.org_name || r.org_id.slice(0, 8)}
					</Anchor>
				),
				width: 220,
			},
			{
				accessor: (r) => r.partner_org_names.join(", "),
				id: "partner_org_names",
				kind: "text",
				label: t`External of partner`,
				minWidth: 180,
				render: (r) => <Text size="xs">{r.partner_org_names.join(", ")}</Text>,
				width: 220,
			},
			{
				accessor: (r) => r.creator_email ?? r.creator_name ?? "",
				id: "creator",
				kind: "text",
				label: t`Created by`,
				minWidth: 160,
				render: (r) => (
					<Text size="xs">{r.creator_name || r.creator_email || ""}</Text>
				),
				width: 200,
			},
			{
				accessor: (r) => r.created_at ?? "",
				id: "created_at",
				kind: "date",
				label: t`Created`,
				minWidth: 110,
				render: (r) => <Text size="xs">{formatDate(r.created_at)}</Text>,
				width: 130,
			},
		],
		[],
	);
	if (isLoading) {
		return <Skeleton h={160} />;
	}
	const rows = data ?? [];
	return (
		<Stack gap="sm">
			<Title order={4}>
				<Trans>Client orgs from partners</Trans>
			</Title>
			<Text size="xs" c="dimmed">
				<Trans>
					Organisations created by people who are external collaborators of a
					partner. A signal they may want their own plan.
				</Trans>
			</Text>
			<StaffDataView<ExternalLedOrgRow>
				objectKey="external_led_orgs"
				urlNamespace="ext_led"
				enableRemoteViews={false}
				rows={rows}
				columns={columns}
				getRowId={(r) => r.org_id}
				searchPlaceholder={t`Search organisations`}
				csvFilename="external-led-orgs.csv"
				emptyTitle={t`No external-led organisations yet.`}
				emptyDescription={t`Organisations created by partner collaborators will appear here.`}
			/>
		</Stack>
	);
}

type PaymentRow = {
	payment_id: string;
	billing_account_id: string | null;
	account_label: string | null;
	org_id: string | null;
	org_name: string | null;
	tier: string | null;
	created_at: string | null;
	amount: string | null;
	currency: string;
	status: string | null;
	sequence_type: string | null;
	method: string | null;
	description: string;
	dashboard_url: string | null;
};

type PaymentsRollup = {
	mollie_enabled: boolean;
	mollie_test_mode: boolean;
	mollie_dashboard_url: string;
	accounts_with_customer: number;
	payment_count: number;
	paid_eur: number;
	failed_count: number;
	open_count: number;
	rows: PaymentRow[];
};

// Mollie payment status to a brand-safe badge color. Paid is primary (Royal
// Blue), trouble states red, in-flight gray.
const paymentStatusColor = (status: string | null): string => {
	switch (status) {
		case "paid":
			return "primary";
		case "failed":
		case "expired":
		case "canceled":
			return "red";
		default:
			return "gray";
	}
};

const formatPaymentAmount = (
	amount: string | null,
	currency: string,
): string => {
	if (!amount) return "";
	const n = Number(amount);
	if (Number.isNaN(n)) return amount;
	const symbol = currency === "EUR" ? "€" : `${currency} `;
	return `${symbol}${n.toLocaleString(undefined, {
		maximumFractionDigits: 2,
		minimumFractionDigits: 2,
	})}`;
};

/**
 * Payments rollup (Wave B). Read-only view of recent Mollie transactions
 * pooled across every billing account, newest first, plus a deep link to the
 * Mollie dashboard. dembrane never auto-blocks for non-payment, so this is how
 * staff spot failed / overdue charges and decide who to chase.
 */
const paymentMonthLabel = (iso: string | null): string => {
	if (!iso) return t`Unknown date`;
	const key = iso.slice(0, 7);
	return new Date(`${key}-01T00:00:00`).toLocaleDateString(undefined, {
		month: "long",
		year: "numeric",
	});
};

type PaymentStatusFilter = "all" | "paid" | "failed" | "pending" | "open";

// Maps the filter chip to the Mollie statuses it covers. "failed" folds in
// expired + canceled (the same bucket the headline "Failed" counter uses).
const paymentMatchesStatus = (
	status: string | null,
	filter: PaymentStatusFilter,
): boolean => {
	if (filter === "all") return true;
	if (filter === "failed")
		return status === "failed" || status === "expired" || status === "canceled";
	return status === filter;
};

function PaymentsPanel() {
	const { data, error, isLoading } = useQuery({
		queryFn: () => fetchJson<PaymentsRollup>("/v2/admin/payments"),
		queryKey: ["v2", "admin", "payments"],
		staleTime: 60_000,
	});
	const [statusFilter, setStatusFilter] = useState<PaymentStatusFilter>("all");

	const columns = useMemo<readonly StaffColumnDef<PaymentRow>[]>(
		() => [
			{
				accessor: (r) => r.created_at ?? "",
				id: "created_at",
				kind: "date",
				label: t`Date`,
				minWidth: 110,
				render: (r) => <Text size="xs">{formatDate(r.created_at)}</Text>,
				width: 120,
			},
			{
				accessor: (r) => paymentMonthLabel(r.created_at),
				defaultHidden: true,
				groupable: true,
				id: "month",
				kind: "text",
				label: t`Month`,
				minWidth: 130,
				width: 140,
			},
			{
				accessor: (r) => r.account_label ?? r.org_name ?? "",
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				minWidth: 160,
				render: (r) =>
					r.org_id ? (
						<Anchor component={I18nLink} to={`/o/${r.org_id}`} size="xs">
							{r.account_label ??
								r.org_name ??
								r.billing_account_id?.slice(0, 8) ??
								"."}
						</Anchor>
					) : (
						<Text size="xs">
							{r.account_label ?? r.billing_account_id?.slice(0, 8) ?? "."}
						</Text>
					),
				width: 200,
			},
			{
				accessor: (r) => r.tier ?? "",
				groupable: true,
				id: "tier",
				kind: "text",
				label: t`Tier`,
				minWidth: 100,
				render: (r) =>
					r.tier ? (
						<Badge
							size="xs"
							color={tierColors[r.tier] ?? "gray"}
							variant="light"
							tt="capitalize"
						>
							{r.tier}
						</Badge>
					) : null,
				width: 110,
			},
			{
				accessor: (r) => (r.amount ? Number(r.amount) : 0),
				align: "right",
				id: "amount",
				kind: "currency_eur",
				label: t`Amount`,
				minWidth: 100,
				render: (r) => (
					<Text size="xs">{formatPaymentAmount(r.amount, r.currency)}</Text>
				),
				width: 110,
			},
			{
				accessor: (r) => r.status ?? "",
				groupable: true,
				id: "status",
				kind: "text",
				label: t`Status`,
				minWidth: 100,
				render: (r) => (
					<Badge
						size="xs"
						color={paymentStatusColor(r.status)}
						variant="light"
						tt="capitalize"
					>
						{r.status ?? "."}
					</Badge>
				),
				width: 110,
			},
			{
				accessor: (r) => r.sequence_type ?? "",
				id: "sequence_type",
				kind: "text",
				label: t`Type`,
				minWidth: 96,
				render: (r) => {
					const seq = r.sequence_type;
					const label =
						seq === "first"
							? t`Initial`
							: seq === "recurring"
								? t`Renewal`
								: seq === "oneoff"
									? t`One-off`
									: (seq ?? "");
					return (
						<Text size="xs" c="dimmed">
							{label}
						</Text>
					);
				},
				width: 110,
			},
			{
				accessor: (r) => r.description ?? "",
				id: "description",
				kind: "text",
				label: t`Description`,
				minWidth: 180,
				render: (r) => (
					<Text size="xs" c="dimmed" lineClamp={1} maw={280}>
						{r.description}
					</Text>
				),
				width: 240,
			},
			{
				accessor: (r) => r.dashboard_url ?? "",
				filterable: false,
				id: "dashboard",
				kind: "url",
				label: t`Mollie`,
				minWidth: 96,
				render: (r) =>
					r.dashboard_url ? (
						<Anchor
							href={r.dashboard_url}
							target="_blank"
							rel="noopener noreferrer"
							size="xs"
						>
							<Group gap={4} wrap="nowrap">
								<Trans>Open</Trans>
								<ArrowSquareOutIcon size={16} />
							</Group>
						</Anchor>
					) : null,
				sortable: false,
				width: 104,
			},
		],
		[],
	);

	if (isLoading) {
		return (
			<Stack gap="md">
				<Skeleton h={40} />
				<Skeleton h={320} />
			</Stack>
		);
	}
	if (!data) {
		return (
			<ErrorNotice
				error={error ?? new Error("payments unavailable")}
				title={t`Could not load payments. Check auth and backend logs.`}
			/>
		);
	}

	const filteredRows = data.rows.filter((r) =>
		paymentMatchesStatus(r.status, statusFilter),
	);

	const statusChips: { value: PaymentStatusFilter; label: string }[] = [
		{ label: t`All`, value: "all" },
		{ label: t`Paid`, value: "paid" },
		{ label: t`Failed`, value: "failed" },
		{ label: t`Pending`, value: "pending" },
		{ label: t`Open`, value: "open" },
	];

	return (
		<Stack gap="md">
			<Group justify="space-between" align="flex-end" wrap="wrap">
				<Stack gap="xs">
					<Group gap="xs" align="center">
						<Text size="sm" c="dimmed">
							<Trans>Recent payments across all accounts</Trans>
						</Text>
						{data.mollie_test_mode && (
							<Badge size="xs" color="gray" variant="light">
								<Trans>test mode</Trans>
							</Badge>
						)}
					</Group>
					<Text size="xs" c="dimmed">
						<Trans>
							No one is auto-blocked for non-payment. Watch failed charges here
							and follow up.
						</Trans>
					</Text>
				</Stack>
				<Button
					component="a"
					href={data.mollie_dashboard_url}
					target="_blank"
					rel="noopener noreferrer"
					size="xs"
					rightSection={<ArrowSquareOutIcon size={20} />}
				>
					<Trans>Open Mollie dashboard</Trans>
				</Button>
			</Group>

			{!data.mollie_enabled && (
				<Paper withBorder p="sm">
					<Text size="xs" c="dimmed">
						<Trans>
							Mollie is not configured in this environment, so no live
							transactions are shown. The dashboard link still points to the
							right Mollie environment.
						</Trans>
					</Text>
				</Paper>
			)}

			<SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
				<Paper withBorder p="sm">
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Paid</Trans>
						</Text>
						<Text size="lg">{formatEur(data.paid_eur)}</Text>
					</Stack>
				</Paper>
				<Paper withBorder p="sm">
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Failed</Trans>
						</Text>
						<Text size="lg" c={data.failed_count > 0 ? "red" : undefined}>
							{data.failed_count}
						</Text>
					</Stack>
				</Paper>
				<Paper withBorder p="sm">
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Pending</Trans>
						</Text>
						<Text size="lg">{data.open_count}</Text>
					</Stack>
				</Paper>
				<Paper withBorder p="sm">
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Accounts billed</Trans>
						</Text>
						<Text size="lg">{data.accounts_with_customer}</Text>
					</Stack>
				</Paper>
			</SimpleGrid>

			<Group gap="sm" wrap="wrap" align="center">
				<Text size="xs" c="dimmed">
					<Plural
						value={filteredRows.length}
						one="# payment"
						other="# payments"
					/>
				</Text>
				<SegmentedControl
					size="xs"
					value={statusFilter}
					onChange={(next) => setStatusFilter(next as PaymentStatusFilter)}
					data={statusChips}
				/>
			</Group>

			<StaffDataView<PaymentRow>
				objectKey="admin_payments"
				urlNamespace="payments"
				enableRemoteViews={false}
				defaultState={{
					groupBy: "month",
					sorts: [{ direction: "desc", field: "created_at" }],
				}}
				rows={filteredRows}
				columns={columns}
				getRowId={(r) => r.payment_id}
				searchPlaceholder={t`Search account, status, description`}
				csvFilename="payments.csv"
				emptyTitle={t`No payments match the filter.`}
				emptyDescription={t`Payments matching the selected status will appear here.`}
			/>
		</Stack>
	);
}

/**
 * Staff managed-billing controls (Wave C / ISSUE-021). Pick an account, set it
 * managed (offline payment_mode), assign a dembrane account manager, and issue
 * an offline payment link or a new sales invoice, including one for a payment
 * already received outside Mollie. All writes
 * hit the admin_managed router under /v2/admin. Reads reuse the billing-rollup
 * BFF, so the account picker shows the same identifying names as the usage view.
 */
interface ManagedStaffOptionResponse {
	readonly people?: ReadonlyArray<{
		readonly person_id?: string;
		readonly app_user_id?: string | null;
		readonly display_name?: string | null;
		readonly email?: string | null;
		readonly kind?: string;
	}>;
}

const MANAGED_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PAID_MANAGED_TIERS: readonly Tier[] = TIER_ORDER.filter(
	(value): value is Tier => value !== "free",
);

function billingTarget(account: AccountRow) {
	const name = accountIdentifyingName(account);
	const workspace = account.workspaces?.[0]?.workspace_name;
	const scope =
		workspace && workspace !== name
			? workspace
			: account.label !== name
				? account.label
				: null;
	return [name, scope, account.billing_account_id.slice(-8)]
		.filter(Boolean)
		.join(" · ");
}
function validBillingAmount(value: number | string, tier: string) {
	return value === ""
		? Boolean(tier && tier !== "free")
		: Number.isFinite(Number(value)) && Number(value) >= 0.01;
}

function ManagedBillingPanel() {
	const { read, write } = useStaffPermissions();
	const canBill = write("staff:billing");
	const canSetTier = write("staff:set_tier");
	const queryClient = useQueryClient();
	const { data: me } = useV2Me();
	const { data, isLoading, isError, error, refetch } = useQuery({
		queryFn: () => fetchJson<BillingRollup>("/v2/admin/billing-rollup"),
		queryKey: ["v2", "admin", "billing-rollup", 0],
		staleTime: 60_000,
	});
	const {
		data: staffPeopleData,
		isLoading: staffPeopleLoading,
		isError: staffPeopleError,
	} = useQuery({
		enabled: canBill && read("staff:accounts"),
		queryFn: () =>
			fetchJson<ManagedStaffOptionResponse>(
				"/v2/admin/crm/people?kind=app_user&q=%40dembrane.com",
			),
		queryKey: ["v2", "admin", "crm", "people", "managed-staff"],
		retry: false,
		staleTime: 60_000,
	});

	const [accountId, setAccountId] = useState<string | null>(null);
	const [tier, setTier] = useState<string | null>(null);
	const [managerId, setManagerId] = useState("");
	const [manualManagerMode, setManualManagerMode] = useState(false);
	const [linkAmount, setLinkAmount] = useState<number | string>("");
	const [invoiceAmount, setInvoiceAmount] = useState<number | string>("");
	const [isEinvoice, setIsEinvoice] = useState(false);
	const [paymentReference, setPaymentReference] = useState("");
	const [review, setReview] = useState<"paid" | "issue" | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const accounts = data?.accounts ?? [];
	const targets = accounts.filter((a) => a.billing_account_id === accountId);
	const selected = targets.length === 1 ? targets[0] : undefined;
	const selectedAccountId = selected?.billing_account_id ?? null;
	const selectedTier = selected?.tier ?? null;

	const selectAccount = (next: string | null) => {
		if (next === accountId || busy) return;
		setReview(null);
		setAccountId(next);
		setLinkAmount("");
		setInvoiceAmount("");
		setManagerId("");
		setPaymentReference("");
		setIsEinvoice(false);
	};

	// Preserve the selected account's current tier (e.g. Guardian stays Guardian)
	// so selecting an existing paid account can never silently downgrade to changemaker.
	useEffect(() => {
		if (!selectedAccountId) {
			setTier(null);
			return;
		}
		const currentTier = selectedTier?.trim().toLowerCase() ?? "";
		if (currentTier && currentTier !== "free") {
			setTier(currentTier);
		} else {
			setTier(null);
		}
	}, [selectedAccountId, selectedTier]);

	const accountOptions = useMemo(
		() =>
			accounts.map((a) => ({
				label: `${billingTarget(a)} · ${a.tier}${a.is_managed ? " (managed)" : ""}`,
				value: a.billing_account_id,
			})),
		[accounts],
	);

	const managedAccounts = useMemo(
		() => accounts.filter((a) => a.is_managed),
		[accounts],
	);

	const managedAccountColumns = useMemo<readonly StaffColumnDef<AccountRow>[]>(
		() => [
			{
				accessor: (acc) => billingTarget(acc),
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				minWidth: 180,
				render: (acc) => {
					const isSelected = acc.billing_account_id === accountId;
					return (
						<Text size="sm" c={isSelected ? "primary" : undefined}>
							{billingTarget(acc)}
						</Text>
					);
				},
				width: 240,
			},
			{
				accessor: (acc) => acc.tier,
				groupable: true,
				id: "tier",
				kind: "text",
				label: t`Tier`,
				minWidth: 132,
				render: (acc) => (
					<Badge
						size="sm"
						variant="light"
						color={tierColors[acc.tier] ?? "gray"}
						tt="capitalize"
						styles={{
							label: { overflow: "visible" },
							root: { flexShrink: 0, maxWidth: "none" },
						}}
					>
						{acc.tier}
					</Badge>
				),
				width: 144,
			},
			{
				accessor: (acc) => acc.seat_count,
				align: "right",
				id: "seats",
				kind: "number",
				label: t`Seats`,
				minWidth: 96,
				render: (acc) => <Text size="sm">{acc.seat_count}</Text>,
				width: 110,
			},
			{
				accessor: (acc) => acc.workspace_count,
				align: "right",
				id: "workspaces",
				kind: "number",
				label: t`Workspaces`,
				minWidth: 110,
				render: (acc) => <Text size="sm">{acc.workspace_count}</Text>,
				width: 120,
			},
		],
		[accountId],
	);

	const tierOptions = useMemo(() => {
		const values: string[] = [...PAID_MANAGED_TIERS];
		const currentTier = selectedTier?.trim().toLowerCase();
		if (
			currentTier &&
			currentTier !== "free" &&
			!values.includes(currentTier)
		) {
			values.push(currentTier);
		}
		return values.map((value) => ({
			label: value,
			value,
		}));
	}, [selectedTier]);

	const staffManagerOptions = useMemo(() => {
		const seen = new Set<string>();
		const out: Array<{ label: string; value: string }> = [];
		const addCandidate = (
			id: string | null | undefined,
			email: string | null | undefined,
			name: string | null | undefined,
		) => {
			const cleanId = id?.trim() ?? "";
			const cleanEmail = email?.trim() ?? "";
			if (!cleanId || !MANAGED_UUID_RE.test(cleanId)) return;
			if (!cleanEmail.toLowerCase().endsWith("@dembrane.com")) return;
			if (seen.has(cleanId)) return;
			seen.add(cleanId);
			const cleanName = name?.trim();
			out.push({
				label: cleanName ? `${cleanName} (${cleanEmail})` : cleanEmail,
				value: cleanId,
			});
		};

		for (const person of staffPeopleData?.people ?? []) {
			const candidateId =
				person.app_user_id ??
				(person.kind === "app_user" ? person.person_id : null);
			addCandidate(candidateId, person.email, person.display_name);
		}
		if (me?.id && me.email) {
			addCandidate(me.id, me.email, me.display_name);
		}
		return out.sort((a, b) => a.label.localeCompare(b.label));
	}, [me?.display_name, me?.email, me?.id, staffPeopleData?.people]);

	const selectedRank = selected ? _tierRank(selected.tier) : -1;
	const chosenRank = tier ? _tierRank(tier) : -1;
	const isTierDowngrade =
		selectedRank > 0 && chosenRank >= 0 && chosenRank < selectedRank;
	const showManualManagerInput =
		manualManagerMode ||
		(!staffPeopleLoading &&
			(staffPeopleError || staffManagerOptions.length === 0));

	const refresh = () => {
		void queryClient.invalidateQueries({ queryKey: staffBillingKeys.all });
		queryClient.invalidateQueries({
			queryKey: ["v2", "admin", "billing-rollup", 0],
		});
	};

	// Every write is a POST/DELETE to the admin_managed router. One helper keeps
	// the busy-flag + toast + refresh consistent across all five actions.
	const callAction = async (
		key: string,
		path: string,
		body: Record<string, unknown> | null,
		successMessage: string,
		method: "POST" | "DELETE" = "POST",
	) => {
		if (
			!accountId ||
			!selected ||
			busy ||
			(key === "set-managed" ? !canSetTier : !canBill)
		)
			return null;
		setBusy(key);
		try {
			const res = await staffFetch(
				`${API_BASE_URL}/v2/admin/billing-accounts/${accountId}${path}`,
				{
					body: body ? JSON.stringify(body) : undefined,
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method,
				},
			);
			if (!res.ok) {
				const detail = await res.json().catch(() => null);
				void notifyError(new ApiRequestError(res.status, detail));
				return null;
			}
			toast.success(successMessage);
			setReview(null);
			refresh();
			return res.json().catch(() => null);
		} catch (error) {
			void notifyError(error);
			return null;
		} finally {
			setBusy(null);
		}
	};

	const onSetManaged = () => {
		if (!tier) return null;
		return callAction(
			"set-managed",
			"/set-managed",
			{
				account_manager_id: null,
				tier,
			},
			t`Account set to managed.`,
		);
	};

	const onAssignManager = () =>
		callAction(
			"assign-manager",
			"/account-manager",
			{ account_manager_id: managerId.trim() },
			t`Account manager assigned.`,
		);

	const onIssueLink = async () => {
		if (!selected || !validBillingAmount(linkAmount, selected.tier)) return;
		const out = await callAction(
			"issue-link",
			"/issue-payment-link",
			{ amount_eur: linkAmount === "" ? null : Number(linkAmount) },
			t`Payment link issued.`,
		);
		if (out?.url) window.open(out.url, "_blank", "noopener");
	};

	const onIssueInvoice = () =>
		callAction(
			"issue-invoice",
			"/issue-invoice",
			{
				amount_eur: invoiceAmount === "" ? null : Number(invoiceAmount),
				is_einvoice: isEinvoice,
			},
			t`Sales invoice issued.`,
		);

	const onMarkPaid = () =>
		callAction(
			"mark-paid",
			"/mark-invoice-paid",
			{
				amount_eur: invoiceAmount === "" ? null : Number(invoiceAmount),
				is_einvoice: isEinvoice,
				payment_reference: paymentReference.trim() || null,
				payment_source: "bank-transfer",
			},
			t`New paid invoice created.`,
		);

	if (isError)
		return (
			<ErrorNotice inSupport error={error} onRetry={() => void refetch()} />
		);
	if (isLoading) {
		return <Skeleton h={320} />;
	}

	return (
		<Stack gap="md">
			{managedAccounts.length > 0 && (
				<Paper withBorder p="lg">
					<Stack gap="sm">
						<Group justify="space-between" align="center">
							<Title order={4}>
								<Trans>Managed accounts</Trans>
							</Title>
							<Text size="xs" c="dimmed">
								<Plural
									value={managedAccounts.length}
									one="# account"
									other="# accounts"
								/>
							</Text>
						</Group>
						<StaffDataView<AccountRow>
							objectKey="managed_accounts"
							urlNamespace="managed_accounts"
							enableRemoteViews={false}
							enableCsvExport={false}
							rows={managedAccounts}
							columns={managedAccountColumns}
							getRowId={(acc) => acc.billing_account_id}
							onRowClick={(acc) => selectAccount(acc.billing_account_id)}
							searchPlaceholder={t`Search managed accounts`}
							emptyTitle={t`No managed accounts`}
							emptyDescription={t`Managed accounts will appear here once configured.`}
						/>
					</Stack>
				</Paper>
			)}

			<Paper withBorder p="lg">
				<Stack gap="md">
					<Title order={4}>
						<Trans>Managed billing</Trans>
					</Title>
					<Text size="xs">
						<Trans>
							Managed accounts pay by invoice, not by card. Setting an account
							managed keeps every feature on and turns off auto-charging,
							dunning, and expiry. Assign a dembrane account manager so the
							client knows who to contact.
						</Trans>
					</Text>
					<Select
						label={t`Account`}
						placeholder={t`Pick an account`}
						data={accountOptions}
						value={accountId}
						disabled={!!busy}
						onChange={selectAccount}
						searchable
						nothingFoundMessage={t`No accounts`}
					/>

					{selected && (
						<>
							<Divider />
							<Group gap="xs" align="center">
								<Text size="sm">{billingTarget(selected)}</Text>
								<AccountBadges account={selected} />
							</Group>

							{canSetTier && (
								<Stack gap="xs">
									<Group align="flex-end" gap="sm" wrap="wrap">
										<Select
											label={t`Tier`}
											placeholder={t`Pick a tier`}
											data={tierOptions}
											value={tier}
											onChange={setTier}
											tt="capitalize"
											w={200}
										/>
										<Button
											loading={busy === "set-managed"}
											disabled={!tier}
											onClick={onSetManaged}
										>
											<Trans>Set managed</Trans>
										</Button>
									</Group>
									{isTierDowngrade && tier && (
										<Alert color="yellow" variant="light">
											<Text size="xs">
												<Trans>
													This will downgrade the account from{" "}
													<b>{selected.tier}</b> to <b>{tier}</b>.
												</Trans>
											</Text>
										</Alert>
									)}
								</Stack>
							)}

							{canBill && (
								<Stack gap="xs">
									<Group align="flex-end" gap="sm" wrap="wrap">
										{showManualManagerInput ? (
											<TextInput
												label={t`Account manager`}
												description={t`A dembrane staff app_user UUID. The server checks the @dembrane.com address.`}
												placeholder={t`00000000-0000-4000-8000-000000000000`}
												value={managerId}
												onChange={(e) => setManagerId(e.currentTarget.value)}
												w={340}
											/>
										) : (
											<Select
												label={t`Account manager`}
												description={t`Search dembrane staff (@dembrane.com) to assign as account manager.`}
												placeholder={
													staffPeopleLoading
														? t`Loading dembrane staff...`
														: t`Search dembrane staff`
												}
												data={staffManagerOptions}
												value={
													staffManagerOptions.some((o) => o.value === managerId)
														? managerId
														: null
												}
												onChange={(value) => setManagerId(value ?? "")}
												searchable
												clearable
												nothingFoundMessage={t`No matching dembrane staff`}
												w={340}
											/>
										)}
										<Button
											loading={busy === "assign-manager"}
											disabled={!managerId.trim()}
											onClick={onAssignManager}
										>
											<Trans>Assign</Trans>
										</Button>
									</Group>
									{staffManagerOptions.length > 0 && (
										<Group>
											<UnstyledButton
												onClick={() => setManualManagerMode((prev) => !prev)}
											>
												<Text size="xs" c="dimmed" td="underline">
													{manualManagerMode ? (
														<Trans>Pick from dembrane staff list</Trans>
													) : (
														<Trans>Enter app_user ID manually</Trans>
													)}
												</Text>
											</UnstyledButton>
										</Group>
									)}
								</Stack>
							)}
						</>
					)}
				</Stack>
			</Paper>

			{canBill && selected && (
				<Paper withBorder p="lg">
					<Stack gap="md">
						<Title order={4}>
							<Trans>Invoicing</Trans>
						</Title>
						<Text size="xs">
							<Trans>
								Leave the amount blank to use the plan price and seat count.
								Enter a positive amount for a free account.
							</Trans>
						</Text>

						<Group align="flex-end" gap="sm">
							<NumberInput
								label={t`Payment link amount, EUR`}
								error={
									!validBillingAmount(linkAmount, selected.tier)
										? t`Enter a positive amount.`
										: undefined
								}
								decimalScale={2}
								placeholder={t`Default`}
								value={linkAmount}
								onChange={setLinkAmount}
								min={0}
								w={220}
							/>
							<Button
								disabled={
									!!busy || !validBillingAmount(linkAmount, selected.tier)
								}
								loading={busy === "issue-link"}
								onClick={onIssueLink}
							>
								<Trans>Issue payment link</Trans>
							</Button>
						</Group>

						<Divider />

						<Group align="flex-end" gap="sm">
							<NumberInput
								label={t`Invoice amount, EUR`}
								error={
									!validBillingAmount(invoiceAmount, selected.tier)
										? t`Enter a positive amount.`
										: undefined
								}
								decimalScale={2}
								placeholder={t`Default`}
								value={invoiceAmount}
								onChange={setInvoiceAmount}
								min={0}
								w={220}
							/>
							<Checkbox
								label={t`E-invoice`}
								checked={isEinvoice}
								onChange={(e) => setIsEinvoice(e.currentTarget.checked)}
							/>
						</Group>
						<TextInput
							label={t`Payment reference`}
							description={t`Only when recording an invoice already paid out-of-band.`}
							value={paymentReference}
							onChange={(e) => setPaymentReference(e.currentTarget.value)}
							w={320}
						/>
						<Group gap="sm">
							<Button
								loading={busy === "issue-invoice"}
								disabled={
									!!busy || !validBillingAmount(invoiceAmount, selected.tier)
								}
								onClick={() => setReview("issue")}
							>
								<Trans>Issue invoice</Trans>
							</Button>
							<Button
								variant="default"
								disabled={
									!!busy || !validBillingAmount(invoiceAmount, selected.tier)
								}
								loading={busy === "mark-paid"}
								onClick={() => setReview("paid")}
							>
								<Trans>Create paid invoice</Trans>
							</Button>
						</Group>
						<ConfirmModal
							focusBody
							opened={review !== null}
							onClose={() => {
								if (!busy) setReview(null);
							}}
							title={
								review === "paid"
									? t`Create a new paid invoice?`
									: t`Issue a new invoice?`
							}
							message={
								review === "paid"
									? t`Mollie will create a new invoice for a payment already received. Existing invoices will stay unchanged.`
									: t`Mollie will issue a new invoice for this billing account.`
							}
							detail={
								<Stack gap={4}>
									<Text size="sm">{billingTarget(selected)}</Text>
									<Text size="sm">
										{invoiceAmount === ""
											? t`The plan and seat count determine the amount.`
											: Number(invoiceAmount).toLocaleString("en-GB", {
													currency: "EUR",
													style: "currency",
												})}
									</Text>
									{isEinvoice && (
										<Text size="sm">
											<Trans>E-invoice</Trans>
										</Text>
									)}
									{review === "paid" && paymentReference.trim() && (
										<Text size="sm">
											<Trans>Payment reference</Trans> · {paymentReference}
										</Text>
									)}
								</Stack>
							}
							confirmLabel={
								review === "paid" ? t`Create paid invoice` : t`Issue invoice`
							}
							onConfirm={() => {
								if (!validBillingAmount(invoiceAmount, selected.tier)) return;
								if (review === "paid") void onMarkPaid();
								else if (review === "issue") void onIssueInvoice();
							}}
							loading={!!busy}
						/>
					</Stack>
				</Paper>
			)}
		</Stack>
	);
}

// Its own chunk: the accounts screens carry their own catalog and contract parsing.
const AccountsPanel = lazy(() =>
	import("@/features/accounts/staff/AccountsPanel").then((m) => ({
		default: m.AccountsPanel,
	})),
);

const InboxPanel = lazy(() =>
	import("@/features/support/staff/InboxPanel").then((m) => ({
		default: m.InboxPanel,
	})),
);

const FreeLimitsPanel = lazy(() =>
	import("./FreeLimitsPanel").then((m) => ({
		default: m.FreeLimitsPanel,
	})),
);

const AiCostsPanel = lazy(() =>
	import("./AiCostsPanel").then((m) => ({
		default: m.AiCostsPanel,
	})),
);

const OverviewPanel = lazy(() =>
	import("@/features/staff/overview/OverviewPanel").then((m) => ({
		default: m.OverviewPanel,
	})),
);

const TriagePanel = lazy(() =>
	import("@/features/staff/triage/TriagePanel").then((m) => ({
		default: m.TriagePanel,
	})),
);

const OrganisationsDirectory = lazy(() =>
	import("@/features/staff/sales-crm/OrganisationsDirectory").then((m) => ({
		default: m.OrganisationsDirectory,
	})),
);

const DealsPanel = lazy(() =>
	import("@/features/staff/sales-crm/DealsPanel").then((m) => ({
		default: m.DealsPanel,
	})),
);

const DealDetailPage = lazy(() =>
	import("@/features/staff/sales-crm/DealDetailPage").then((m) => ({
		default: m.DealDetailPage,
	})),
);

const QuotesPanel = lazy(() =>
	import("@/features/staff/sales-crm/QuotesPanel").then((m) => ({
		default: m.QuotesPanel,
	})),
);

const PeopleDirectory = lazy(() =>
	import("@/features/staff/people/PeopleDirectory").then((m) => ({
		default: m.PeopleDirectory,
	})),
);

const Person360Page = lazy(() =>
	import("@/features/staff/people/Person360Page").then((m) => ({
		default: m.Person360Page,
	})),
);

const StaffMembersPage = lazy(() =>
	import("@/features/staff/staff-members/StaffMembersPage").then((m) => ({
		default: m.StaffMembersPage,
	})),
);

const SharedWorkspacesPanel = lazy(() =>
	import("@/features/staff/shared-workspaces/SharedWorkspacesPanel").then(
		(m) => ({
			default: m.SharedWorkspacesPanel,
		}),
	),
);

const ResourcesPage = lazy(() =>
	import("@/features/staff/resources/ResourcesPage").then((m) => ({
		default: m.ResourcesPage,
	})),
);

const CommunicationsPage = lazy(() =>
	import("@/features/staff/communications/CommunicationsPage").then((m) => ({
		default: m.CommunicationsPage,
	})),
);

const SubscriptionsAnalyticsHeader = lazy(() =>
	import("@/features/staff/billing/SubscriptionsAnalyticsHeader").then((m) => ({
		default: m.SubscriptionsAnalyticsHeader,
	})),
);

const SubscriptionsDataView = lazy(() =>
	import("@/features/staff/billing/SubscriptionsDataView").then((m) => ({
		default: m.SubscriptionsDataView,
	})),
);

const InvoicesLedgerView = lazy(() =>
	import("@/features/staff/billing/InvoicesLedgerView").then((m) => ({
		default: m.InvoicesLedgerView,
	})),
);

const StaffTrainingWorkspace = lazy(() =>
	import("@/features/staff/training/StaffTrainingWorkspace").then((m) => ({
		default: m.StaffTrainingWorkspace,
	})),
);

const PartnersHubPanel = lazy(() =>
	import("@/features/staff/partners/PartnersHubPanel").then((m) => ({
		default: m.PartnersHubPanel,
	})),
);

const Partner360Page = lazy(() =>
	import("@/features/staff/partners/Partner360Page").then((m) => ({
		default: m.Partner360Page,
	})),
);

const ComplianceGovernancePanel = lazy(() =>
	import("@/features/staff/governance/ComplianceGovernancePanel").then((m) => ({
		default: m.ComplianceGovernancePanel,
	})),
);

const TicketsObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.TicketsObjectPage,
	})),
);

const SupportSessionsObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.SupportSessionsObjectPage,
	})),
);

const CannedRepliesObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.CannedRepliesObjectPage,
	})),
);

const CampaignsObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.CampaignsObjectPage,
	})),
);

const InAppBannersObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.InAppBannersObjectPage,
	})),
);

const ConsentObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.ConsentObjectPage,
	})),
);

const SuppressionsObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.SuppressionsObjectPage,
	})),
);

const PolicyGrantsObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.PolicyGrantsObjectPage,
	})),
);

const PoliciesObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.PoliciesObjectPage,
	})),
);

const SystemsObjectPage = lazy(() =>
	import("@/features/staff/access-matrix").then((m) => ({
		default: m.SystemsObjectPage,
	})),
);

const SystemAccessObjectPage = lazy(() =>
	import("@/features/staff/access-matrix").then((m) => ({
		default: m.SystemAccessObjectPage,
	})),
);

const StaffApiKeysObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.StaffApiKeysObjectPage,
	})),
);

const AuditLogObjectPage = lazy(() =>
	import("@/features/staff/objects").then((m) => ({
		default: m.AuditLogObjectPage,
	})),
);

const AutomationsPage = lazy(() =>
	import("@/features/staff/automations").then((m) => ({
		default: m.AutomationsPage,
	})),
);

const AutomationRunsPage = lazy(() =>
	import("@/features/staff/automations").then((m) => ({
		default: m.AutomationRunsPage,
	})),
);

const SalesWorkflowView = lazy(() =>
	import("@/features/staff/workflows/SalesWorkflowView").then((m) => ({
		default: m.SalesWorkflowView,
	})),
);

const GtmWorkflowView = lazy(() =>
	import("@/features/staff/workflows/GtmWorkflowView").then((m) => ({
		default: m.GtmWorkflowView,
	})),
);

const RenewalsWorkflowView = lazy(() =>
	import("@/features/staff/workflows/RenewalsWorkflowView").then((m) => ({
		default: m.RenewalsWorkflowView,
	})),
);

const AccountingWorkflowView = lazy(() =>
	import("@/features/staff/workflows/AccountingWorkflowView").then((m) => ({
		default: m.AccountingWorkflowView,
	})),
);

const AnalyticsWorkflowView = lazy(() =>
	import("@/features/staff/workflows/AnalyticsWorkflowView").then((m) => ({
		default: m.AnalyticsWorkflowView,
	})),
);

const AccessWorkflowView = lazy(() =>
	import("@/features/staff/workflows/AccessWorkflowView").then((m) => ({
		default: m.AccessWorkflowView,
	})),
);

// The cost view; the 3 dots open the account modal from this month's rollup.
function AiCostsTab() {
	const { data } = useQuery({
		queryFn: () =>
			fetchJson<BillingRollup>("/v2/admin/billing-rollup?month_offset=0"),
		queryKey: ["v2", "admin", "billing-rollup", 0],
		staleTime: 60_000,
	});
	const [accountId, setAccountId] = useState<string | null>(null);
	const [workspaceId, setWorkspaceId] = useState<string | null>(null);
	const accounts = data?.accounts;
	const account =
		accounts?.find((a) => a.billing_account_id === accountId) ?? null;
	const workspace =
		accounts
			?.flatMap((a) => a.workspaces)
			.find((w) => w.workspace_id === workspaceId) ?? null;

	return (
		<>
			<Suspense fallback={<Skeleton h={240} />}>
				<AiCostsPanel onOpenAccount={setAccountId} />
			</Suspense>
			<AccountActionsModal
				account={account}
				opened={account !== null}
				onClose={() => setAccountId(null)}
				onOpenWorkspace={(row) => setWorkspaceId(row.workspace_id)}
			/>
			<WorkspaceActionsModal
				row={workspace}
				opened={workspace !== null}
				onClose={() => setWorkspaceId(null)}
			/>
		</>
	);
}

// The headline numbers filter the table below them.
function SubscriptionsOverview() {
	const [filter, setFilter] = useState<SubscriptionStatFilter | null>(null);
	const [tier, setTier] = useState<string | null>(null);
	const {
		data: rollup,
		isLoading,
		isError,
		error,
		refetch,
	} = useBillingRollup(0);
	if (isError)
		return (
			<ErrorNotice inSupport error={error} onRetry={() => void refetch()} />
		);
	const loading = <Skeleton h={240} />;
	return (
		<Stack gap="md">
			<Suspense fallback={loading}>
				<SubscriptionsAnalyticsHeader
					rollup={rollup ?? null}
					activeFilter={filter}
					activeTier={tier}
					onSelectFilter={setFilter}
					onSelectTier={setTier}
				/>
			</Suspense>
			<Suspense fallback={loading}>
				<SubscriptionsDataView
					rollup={rollup ?? null}
					isLoading={isLoading}
					externalFilter={filter}
					externalTier={tier}
					onClearExternalFilter={() => {
						setFilter(null);
						setTier(null);
					}}
				/>
			</Suspense>
		</Stack>
	);
}

// Two panels on one staff page; ?view= picks the second (old bookmarks land there).
function PanelTabs({
	panels,
}: {
	panels: readonly { label: string; value: string; panel: ReactNode }[];
}) {
	const [params] = useSearchParams();
	const view = params.get("view");
	const initial = panels.some((p) => p.value === view)
		? (view as string)
		: panels[0].value;
	return (
		<Tabs defaultValue={initial} keepMounted={false}>
			<Tabs.List>
				{panels.map((p) => (
					<Tabs.Tab key={p.value} value={p.value}>
						{p.label}
					</Tabs.Tab>
				))}
			</Tabs.List>
			{panels.map((p) => (
				<Tabs.Panel key={p.value} value={p.value} pt="md">
					{p.panel}
				</Tabs.Panel>
			))}
		</Tabs>
	);
}

const WORKFLOW_PARAM_TO_NAV_ID: Readonly<Record<string, StaffNavId>> = {
	access: "workflow-access",
	accounting: "workflow-accounting",
	analytics: "workflow-analytics",
	gtm: "workflow-gtm",
	renewals: "workflow-renewals",
	sales: "workflow-sales",
};

const SELF_HEADER_TABS = new Set<StaffNavId>([
	"organisations",
	"people",
	"staff-members",
	"deals",
	"quotes",
	"shared-workspaces",
	"resources",
	"communications",
	"support",
	"training",
	"partners",
	"compliance",
	"tickets",
	"support-sessions",
	"canned-replies",
	"campaigns",
	"in-app-banners",
	"email-consent",
	"email-suppressions",
	"policies",
	"policy-grants",
	"systems",
	"system-access",
	"staff-api-keys",
	"audit-log",
	"automations",
	"automation-runs",
]);

interface TierEntitlementRow {
	readonly tier: "free" | "innovator" | "changemaker" | "steward" | "guardian";
	readonly label: string;
	readonly billingType: "free" | "paid";
	readonly hostingType: "shared_eu" | "dedicated";
	readonly summary: string;
	readonly governance: string;
	readonly hosting: string;
	readonly term: string;
	readonly pricingModel: string;
	readonly aiCapRule: string;
}

const PLAN_TIER_PILL_COLOR: Record<
	TierEntitlementRow["tier"],
	StaffBadgeColor
> = {
	changemaker: "limeYellow",
	free: "gray",
	guardian: "red",
	innovator: "primary",
	steward: "green",
};

function PlansAndLimitsSection() {
	const [selectedTier, setSelectedTier] = useState<
		TierEntitlementRow["tier"] | null
	>(null);

	const rows = useMemo<readonly TierEntitlementRow[]>(
		() => [
			{
				aiCapRule: t`Free-tier monthly budget defaults (editable below)`,
				billingType: "free",
				governance: t`Standard terms & DPA`,
				hosting: t`Shared EU cloud`,
				hostingType: "shared_eu",
				label: t`Free`,
				pricingModel: t`EUR 0 (no subscription required)`,
				summary: t`Core recording, transcription, and analysis within free monthly allowance`,
				term: t`Ongoing`,
				tier: "free",
			},
			{
				aiCapRule: t`50% of agreed subscription or event price (enforced in code)`,
				billingType: "paid",
				governance: t`Standard terms and DPA. The DPIA and security questionnaire cost EUR 1,500.`,
				hosting: t`Shared EU cloud (99.5% uptime)`,
				hostingType: "shared_eu",
				label: t`Innovator`,
				pricingModel: t`Held on subscription (by organisation size) or event`,
				summary: t`Unmetered recording & analysis for everyone in org, own workspaces, 150+ languages, free read-only observers`,
				term: t`3 months, then yearly`,
				tier: "innovator",
			},
			{
				aiCapRule: t`50% of agreed subscription or event price (enforced in code)`,
				billingType: "paid",
				governance: t`Roles & permissions, audit log, standard terms & DPA`,
				hosting: t`Shared EU cloud (99.5% uptime)`,
				hostingType: "shared_eu",
				label: t`Changemaker`,
				pricingModel: t`Held on subscription (by organisation size) or event`,
				summary: t`Everything in Innovator plus roles, audit log, and online support during events`,
				term: t`3 months, then yearly`,
				tier: "changemaker",
			},
			{
				aiCapRule: t`50% of agreed subscription or event price (enforced in code)`,
				billingType: "paid",
				governance: t`SSO on org domains, custom contract/DPA/SLA, DPIA & security questionnaire included, client privacy help`,
				hosting: t`Shared EU cloud (99.5% uptime)`,
				hostingType: "shared_eu",
				label: t`Steward`,
				pricingModel: t`Held on subscription (by organisation size) or event`,
				summary: t`Everything in Changemaker plus client project workspaces and enterprise procurement terms`,
				term: t`3 months, then yearly`,
				tier: "steward",
			},
			{
				aiCapRule: t`No usage limit (dedicated infrastructure)`,
				billingType: "paid",
				governance: t`Custom contract, DPA, SLA, SSO, and full client privacy & security support`,
				hosting: t`Dedicated EU instance or on-premises deployment`,
				hostingType: "dedicated",
				label: t`Guardian`,
				pricingModel: t`Held on subscription (annual commitment + setup fee)`,
				summary: t`Dedicated instance in the EU or on customer servers, updates and support from dembrane`,
				term: t`1 year + setup`,
				tier: "guardian",
			},
		],
		[],
	);

	const tierOptions = useMemo<SelectOption[]>(
		() =>
			rows.map((row) => ({
				color: PLAN_TIER_PILL_COLOR[row.tier],
				label: row.label,
				value: row.tier,
			})),
		[rows],
	);

	const billingOptions = useMemo<SelectOption[]>(
		() => [
			{ color: "gray", label: t`Free`, value: "free" },
			{ color: "primary", label: t`Paid`, value: "paid" },
		],
		[],
	);

	const hostingOptions = useMemo<SelectOption[]>(
		() => [
			{ color: "primary", label: t`Shared EU cloud`, value: "shared_eu" },
			{ color: "green", label: t`Dedicated`, value: "dedicated" },
		],
		[],
	);

	const columns = useMemo<readonly StaffColumnDef<TierEntitlementRow>[]>(
		() => [
			{
				accessor: (row) => row.tier,
				aggregation: { kind: "count" },
				csvValue: (row) => row.label,
				filterable: true,
				groupable: true,
				id: "tier",
				isPrimary: true,
				kind: "select",
				label: t`Tier`,
				minWidth: 164,
				options: tierOptions,
				render: (row) => (
					<SelectPill
						color={PLAN_TIER_PILL_COLOR[row.tier]}
						label={row.label}
					/>
				),
				sortable: true,
				width: 176,
			},
			{
				accessor: (row) => row.billingType,
				filterable: true,
				groupable: true,
				id: "billing_type",
				kind: "select",
				label: t`Billing`,
				minWidth: 104,
				options: billingOptions,
				sortable: true,
				width: 112,
			},
			{
				accessor: (row) => row.pricingModel,
				filterable: true,
				id: "pricing_model",
				kind: "text",
				label: t`Pricing model`,
				minWidth: 220,
				render: (row) => (
					<Text size="xs" truncate title={row.pricingModel}>
						{row.pricingModel}
					</Text>
				),
				sortable: true,
				width: 260,
			},
			{
				accessor: (row) => row.aiCapRule,
				filterable: true,
				id: "ai_cap_rule",
				kind: "text",
				label: t`AI spend cap`,
				minWidth: 220,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate title={row.aiCapRule}>
						{row.aiCapRule}
					</Text>
				),
				sortable: true,
				width: 260,
			},
			{
				accessor: (row) => row.hostingType,
				csvValue: (row) => row.hosting,
				filterable: true,
				groupable: true,
				id: "hosting",
				kind: "select",
				label: t`Hosting`,
				minWidth: 180,
				options: hostingOptions,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate title={row.hosting}>
						{row.hosting}
					</Text>
				),
				sortable: true,
				width: 210,
			},
			{
				accessor: (row) => row.term,
				filterable: true,
				groupable: true,
				id: "term",
				kind: "text",
				label: t`Term`,
				minWidth: 140,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate title={row.term}>
						{row.term}
					</Text>
				),
				sortable: true,
				width: 164,
			},
			{
				accessor: (row) => row.summary,
				filterable: true,
				id: "summary",
				kind: "text",
				label: t`Capabilities`,
				minWidth: 240,
				render: (row) => (
					<Text size="xs" truncate title={row.summary}>
						{row.summary}
					</Text>
				),
				sortable: true,
				width: 280,
			},
			{
				accessor: (row) => row.governance,
				filterable: true,
				id: "governance",
				kind: "text",
				label: t`Governance & security`,
				minWidth: 240,
				render: (row) => (
					<Text size="xs" c="dimmed" truncate title={row.governance}>
						{row.governance}
					</Text>
				),
				sortable: true,
				width: 280,
			},
		],
		[tierOptions, billingOptions, hostingOptions],
	);

	const presets = useMemo<SavedViewPreset[]>(() => {
		const paidCount = rows.filter((row) => row.billingType === "paid").length;
		return [
			{ badgeCount: rows.length, id: "all", name: t`All tiers` },
			{
				badgeCount: rows.length,
				hiddenColumns: ["billing_type", "pricing_model", "ai_cap_rule"],
				id: "capabilities",
				name: t`Capabilities & governance`,
			},
			{
				badgeCount: rows.length,
				hiddenColumns: ["summary", "governance", "hosting"],
				id: "pricing",
				name: t`Pricing & AI caps`,
			},
			{
				badgeCount: paidCount,
				filters: [{ field: "billing_type", operator: "eq", value: "paid" }],
				id: "paid",
				name: t`Paid tiers`,
			},
		];
	}, [rows]);

	const quickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "hosting", operator: "eq", value: "shared_eu" }],
				id: "shared-eu",
				label: t`Shared EU cloud`,
			},
			{
				clauses: [{ field: "hosting", operator: "eq", value: "dedicated" }],
				id: "dedicated",
				label: t`Dedicated`,
			},
		],
		[],
	);

	const selected = useMemo(
		() => rows.find((row) => row.tier === selectedTier) ?? null,
		[rows, selectedTier],
	);

	return (
		<Stack gap="lg" data-testid="plans-and-limits-section">
			<Stack gap="xs">
				<Title order={4}>
					<Trans>Tier entitlements, pricing & AI spend caps</Trans>
				</Title>
				<Text size="sm" c="dimmed">
					<Trans>
						Each tier defines features, governance, hosting and AI spending
						limits. The subscription or event records the seat count or
						organisation size and the agreed price.
					</Trans>
				</Text>
			</Stack>

			<StaffDataView
				objectKey="plan"
				urlNamespace="plans"
				rows={rows}
				columns={columns}
				getRowId={(row) => row.tier}
				presets={presets}
				quickFilters={quickFilters}
				enableRemoteViews
				enableCsvExport
				csvFilename="plans-and-limits"
				searchPlaceholder={t`Search tiers, capabilities, governance, or pricing...`}
				onOpenPeek={(row) => setSelectedTier(row.tier)}
				emptyTitle={t`No tiers configured`}
				emptyDescription={t`Plan tiers and entitlement rules appear here.`}
			/>

			<Drawer
				opened={selected !== null}
				onClose={() => setSelectedTier(null)}
				position="right"
				size="md"
				padding="xl"
				title={
					selected ? (
						<Group gap="xs" wrap="nowrap">
							<SelectPill
								color={PLAN_TIER_PILL_COLOR[selected.tier]}
								label={selected.label}
							/>
							<Title order={4}>
								<Trans>Tier entitlements (read-only)</Trans>
							</Title>
						</Group>
					) : null
				}
			>
				{selected ? (
					<Stack gap="md">
						<Stack gap={4}>
							<Title order={5}>
								<Trans>Capabilities</Trans>
							</Title>
							<Text size="sm">{selected.summary}</Text>
						</Stack>
						<Stack gap={4}>
							<Title order={5}>
								<Trans>Governance & security</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								{selected.governance}
							</Text>
						</Stack>
						<Stack gap={4}>
							<Title order={5}>
								<Trans>Hosting</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								{selected.hosting}
							</Text>
						</Stack>
						<Stack gap={4}>
							<Title order={5}>
								<Trans>Term</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								{selected.term}
							</Text>
						</Stack>
						<Stack gap={4}>
							<Title order={5}>
								<Trans>Pricing model</Trans>
							</Title>
							<Text size="sm">{selected.pricingModel}</Text>
						</Stack>
						<Stack gap={4}>
							<Title order={5}>
								<Trans>AI spend cap rule</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								{selected.aiCapRule}
							</Text>
						</Stack>
					</Stack>
				) : null}
			</Drawer>

			<Suspense fallback={<Skeleton h={240} />}>
				<FreeLimitsPanel />
			</Suspense>
		</Stack>
	);
}

function StaffPanel({ id, recordId }: { id: StaffNavId; recordId?: string }) {
	const loading = <Skeleton h={240} />;
	switch (id) {
		case "overview":
			return (
				<Suspense fallback={loading}>
					<OverviewPanel />
				</Suspense>
			);
		case "triage":
			return (
				<Suspense fallback={loading}>
					<TriagePanel />
				</Suspense>
			);
		case "workflow-sales":
			return (
				<Suspense fallback={loading}>
					<SalesWorkflowView />
				</Suspense>
			);
		case "workflow-gtm":
			return (
				<Suspense fallback={loading}>
					<GtmWorkflowView />
				</Suspense>
			);
		case "workflow-renewals":
			return (
				<Suspense fallback={loading}>
					<RenewalsWorkflowView />
				</Suspense>
			);
		case "workflow-accounting":
			return (
				<Suspense fallback={loading}>
					<AccountingWorkflowView />
				</Suspense>
			);
		case "workflow-analytics":
			return (
				<Suspense fallback={loading}>
					<AnalyticsWorkflowView />
				</Suspense>
			);
		case "organisations":
			return (
				<PanelTabs
					panels={[
						{
							label: t`Directory`,
							panel: (
								<Suspense fallback={loading}>
									<OrganisationsDirectory />
								</Suspense>
							),
							value: "directory",
						},
						{
							label: t`Legacy accounts`,
							panel: (
								<Stack gap="md">
									<StaffHeader id="organisations" />
									<Suspense fallback={loading}>
										<AccountsPanel />
									</Suspense>
								</Stack>
							),
							value: "legacy",
						},
					]}
				/>
			);
		case "people":
			return (
				<Suspense fallback={loading}>
					{recordId ? (
						<Person360Page personId={recordId} />
					) : (
						<PeopleDirectory />
					)}
				</Suspense>
			);
		case "staff-members":
			return (
				<Suspense fallback={loading}>
					<StaffMembersPage />
				</Suspense>
			);
		case "deals":
			return (
				<Suspense fallback={loading}>
					{recordId ? <DealDetailPage dealId={recordId} /> : <DealsPanel />}
				</Suspense>
			);
		case "quotes":
			return (
				<Suspense fallback={loading}>
					<QuotesPanel />
				</Suspense>
			);
		case "shared-workspaces":
			return (
				<Suspense fallback={loading}>
					<SharedWorkspacesPanel />
				</Suspense>
			);
		case "resources":
			return (
				<Suspense fallback={loading}>
					<ResourcesPage />
				</Suspense>
			);
		case "communications":
			return (
				<Suspense fallback={loading}>
					<CommunicationsPage />
				</Suspense>
			);
		case "support":
			return (
				<Suspense fallback={loading}>
					<InboxPanel />
				</Suspense>
			);
		case "response-feedback":
			return <AdminResponseFeedbackPanel />;
		case "training":
			return (
				<Suspense fallback={loading}>
					<StaffTrainingWorkspace />
				</Suspense>
			);
		case "partners":
			return recordId ? (
				<Suspense fallback={loading}>
					<Partner360Page partnerOrgId={recordId} />
				</Suspense>
			) : (
				<PanelTabs
					panels={[
						{
							label: t`Partner hub`,
							panel: (
								<Suspense fallback={loading}>
									<PartnersHubPanel />
								</Suspense>
							),
							value: "hub",
						},
						{
							label: t`Referral ledger`,
							panel: (
								<Stack gap="md">
									<StaffHeader id="partners" />
									<PartnersPanel />
								</Stack>
							),
							value: "ledger",
						},
					]}
				/>
			);
		case "plans":
			return <PlansAndLimitsSection />;
		case "subscriptions":
			return (
				<PanelTabs
					panels={[
						{
							label: t`Subscriptions`,
							panel: <SubscriptionsOverview />,
							value: "overview",
						},
						{
							label: t`Usage and billing`,
							panel: <UsageAndBillingPanel />,
							value: "usage",
						},
						{ label: t`AI costs`, panel: <AiCostsTab />, value: "ai-costs" },
					]}
				/>
			);
		case "invoices":
			return (
				<PanelTabs
					panels={[
						{
							label: t`Ledger`,
							panel: (
								<Suspense fallback={loading}>
									<InvoicesLedgerView />
								</Suspense>
							),
							value: "ledger",
						},
						{
							label: t`Managed billing`,
							panel: <ManagedBillingPanel />,
							value: "managed-billing",
						},
						{ label: t`Payments`, panel: <PaymentsPanel />, value: "payments" },
					]}
				/>
			);
		case "compliance":
			return (
				<Suspense fallback={loading}>
					<ComplianceGovernancePanel />
				</Suspense>
			);
		case "workflow-access":
			return (
				<Suspense fallback={loading}>
					<AccessWorkflowView />
				</Suspense>
			);
		case "tickets":
			return (
				<Suspense fallback={loading}>
					<TicketsObjectPage />
				</Suspense>
			);
		case "support-sessions":
			return (
				<Suspense fallback={loading}>
					<SupportSessionsObjectPage />
				</Suspense>
			);
		case "canned-replies":
			return (
				<Suspense fallback={loading}>
					<CannedRepliesObjectPage />
				</Suspense>
			);
		case "campaigns":
			return (
				<Suspense fallback={loading}>
					<CampaignsObjectPage />
				</Suspense>
			);
		case "in-app-banners":
			return (
				<Suspense fallback={loading}>
					<InAppBannersObjectPage />
				</Suspense>
			);
		case "email-consent":
			return (
				<Suspense fallback={loading}>
					<ConsentObjectPage />
				</Suspense>
			);
		case "email-suppressions":
			return (
				<Suspense fallback={loading}>
					<SuppressionsObjectPage />
				</Suspense>
			);
		case "policy-grants":
			return (
				<Suspense fallback={loading}>
					<PolicyGrantsObjectPage />
				</Suspense>
			);
		case "policies":
			return (
				<Suspense fallback={loading}>
					<PoliciesObjectPage />
				</Suspense>
			);
		case "systems":
			return (
				<Suspense fallback={loading}>
					<SystemsObjectPage />
				</Suspense>
			);
		case "system-access":
			return (
				<Suspense fallback={loading}>
					<SystemAccessObjectPage />
				</Suspense>
			);
		case "staff-api-keys":
			return (
				<Suspense fallback={loading}>
					<StaffApiKeysObjectPage />
				</Suspense>
			);
		case "audit-log":
			return (
				<Suspense fallback={loading}>
					<AuditLogObjectPage />
				</Suspense>
			);
		case "automations":
			return (
				<Suspense fallback={loading}>
					<AutomationsPage />
				</Suspense>
			);
		case "automation-runs":
			return (
				<Suspense fallback={loading}>
					<AutomationRunsPage />
				</Suspense>
			);
	}
}

export const AdminSettingsRoute = () => {
	const {
		data: me,
		isLoading: meLoading,
		isError: meError,
		access,
	} = useStaffViewer();
	const {
		language,
		tab,
		workflow,
		object,
		ticketId,
		personId,
		dealId,
		partnerOrgId,
	} = useParams();
	const active =
		workflow !== undefined
			? (WORKFLOW_PARAM_TO_NAV_ID[workflow] ?? `workflow-${workflow}`)
			: (object ??
				tab ??
				(ticketId
					? "support"
					: personId
						? "people"
						: dealId
							? "deals"
							: partnerOrgId
								? "partners"
								: "overview"));
	const recordId = personId ?? dealId ?? partnerOrgId;
	// The support inbox and the record pages title themselves.
	const support = active === "support";
	const bare = support || recordId !== undefined;
	useDocumentTitle(support ? "" : t`Staff dashboard, dembrane`);

	const { search, hash } = useLocation();
	const prefix = language ? `/${language}` : "";
	const legacy = resolveStaffLegacyRedirect(active, search);
	if (legacy) return <Navigate to={`${prefix}${legacy}${hash}`} replace />;
	const item = STAFF_NAV_BY_ID[active as StaffNavId] as
		| StaffNavItem
		| undefined;
	if (!item) return <Navigate to={`${prefix}/staff/overview`} replace />;
	if (meLoading) {
		return (
			<Center mih="50vh">
				<Loader size="sm" />
			</Center>
		);
	}
	if (me?.staff_locked) return <StaffLockedNotice />;
	if (meError || me?.is_staff !== true) return <StaffOnlyNotice />;
	const subject = staffSubjectFromMe(me);
	if (!canViewStaffNavItem(subject, item)) {
		if (item.id === "overview") {
			const allowed = getVisibleStaffNavItems(subject);
			const home =
				allowed.find((entry) => entry.section === "workflows") ?? allowed[0];
			if (home) return <Navigate to={`${prefix}${home.to}`} replace />;
		}
		return (
			<Container size="sm" py="xl">
				<StaffI18n>
					<Stack align="center" gap="sm" mt="15vh">
						<Title order={2}>
							<Trans>Access restricted</Trans>
						</Title>
						<Text c="dimmed" size="sm" ta="center">
							<Trans>
								Your staff account does not have permission to view this page.
							</Trans>
						</Text>
						{item.id !== "overview" && (
							<Button
								component={I18nLink}
								to="/staff/overview"
								variant="outline"
								size="sm"
							>
								<Trans>Back to overview</Trans>
							</Button>
						)}
					</Stack>
				</StaffI18n>
			</Container>
		);
	}
	const selfHeader = SELF_HEADER_TABS.has(item.id);

	return (
		// The support inbox is a workbench: no page header, so the work starts at the top.
		<Container size="xl" py={bare ? "md" : "xl"} px="lg">
			<StaffI18n>
				<Stack gap="md">
					{!bare && !selfHeader && <StaffHeader id={item.id} />}
					<StaffPanel
						key={`${access}-${item.id}`}
						id={item.id}
						recordId={recordId}
					/>
				</Stack>
			</StaffI18n>
		</Container>
	);
};

// Rendered inside StaffI18n, so the labels read from the staff catalog.
const StaffHeader = ({ id }: { id: StaffNavId }) => (
	<StaffPageHeader
		title={getStaffNavLabel(id)}
		description={getStaffNavDescription(id)}
	/>
);
