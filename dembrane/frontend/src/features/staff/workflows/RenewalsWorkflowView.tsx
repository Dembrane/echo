import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	Group,
	SegmentedControl,
	Skeleton,
	Stack,
	Tabs,
	Text,
} from "@mantine/core";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo } from "react";
import { roles, tagTints } from "@/colors";
import { I18nLink } from "@/components/common/i18nLink";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import {
	type AccountRow,
	useBillingRollup,
} from "@/features/staff/billing/api";
import {
	MeterList,
	type MeterListItem,
	StatStrip,
	type StatStripItem,
	TrendChart,
} from "@/features/staff/charts";
import {
	type ComplianceRegisterRecord,
	useComplianceRegister,
} from "@/features/staff/governance/api";
import overviewClasses from "@/features/staff/overview/overview.module.css";
import {
	billingRecordPath,
	useSelectedRecord,
	useWorkflowTab,
} from "@/features/staff/shell/recordNavigation";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	type PractitionerCertificate,
	usePractitioners,
} from "@/features/staff/training/api";
import { CertificateDetailDrawer } from "@/features/staff/training/CertificateDetailDrawer";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { hasOwn } from "@/lib/hasOwn";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const AMBER_BADGE_STYLE: CSSProperties = {
	...TABULAR,
	backgroundColor: tagTints.amber,
	color: roles.text,
};
const MS_PER_DAY = 86_400_000;

type RenewalHorizon = "30" | "60" | "90" | "expired" | "all";

const FRAMEWORK_LABELS: Readonly<Record<string, string>> = {
	ai_act: "AI Act",
	bio_iso27001: "BIO / ISO 27001",
	data_residency: "Data residency",
	dpa: "DPA",
	dpia: "DPIA",
	gibit: "GIBIT",
	subprocessor_notice: "Subprocessor notice",
};

function formatFrameworkLabel(raw: string): string {
	const key = raw.trim().toLowerCase();
	if (hasOwn(FRAMEWORK_LABELS, key)) return FRAMEWORK_LABELS[key];
	return raw.replace(/_/g, " ");
}

function formatComplianceStatus(raw: string): string {
	const normalized = raw.replace(/_/g, " ").trim();
	if (!normalized) return "-";
	return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function matchesHorizon(
	days: number | null,
	horizon: RenewalHorizon,
	alwaysInclude = false,
): boolean {
	if (horizon === "all") return true;
	if (horizon === "expired") return days !== null && days < 0;
	if (alwaysInclude && days === null) return true;
	const limit = Number(horizon);
	return days !== null && days <= limit;
}

function daysUntil(iso: string | null | undefined): number | null {
	if (!iso) return null;
	const ts = Date.parse(iso);
	if (Number.isNaN(ts)) return null;
	return Math.ceil((ts - Date.now()) / MS_PER_DAY);
}

function formatEur(value: number | null | undefined): string {
	if (value == null) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(Math.round(value));
}

function DaysBadge({ days }: { days: number | null }) {
	if (days === null) {
		return (
			<Text size="sm" c="dimmed">
				-
			</Text>
		);
	}
	if (days < 0) {
		return (
			<Badge size="sm" variant="light" color="red" style={TABULAR}>
				{t`${Math.abs(days)}d overdue`}
			</Badge>
		);
	}
	if (days <= 14) {
		return (
			<Badge size="sm" variant="light" color="red" style={TABULAR}>
				{t`${days}d left`}
			</Badge>
		);
	}
	return (
		<Badge size="sm" variant="filled" style={AMBER_BADGE_STYLE}>
			{t`${days}d left`}
		</Badge>
	);
}

function capitalize(raw: string): string {
	return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
}

type SubscriptionRow = { account: AccountRow; days: number | null };
type CertificateRow = { cert: PractitionerCertificate; days: number | null };
type ComplianceRow = { record: ComplianceRegisterRecord; days: number | null };

function complianceRowId(row: ComplianceRow): string {
	return row.record.id ?? `${row.record.org_id}:${row.record.framework}`;
}

function billableSeatsLabel(account: AccountRow): string {
	const billable = account.seat_count + account.external_count;
	const included = account.workspaces.reduce<number | null>(
		(sum, ws) =>
			ws.seats_included == null ? sum : (sum ?? 0) + ws.seats_included,
		null,
	);
	return included == null ? String(billable) : `${billable} / ${included}`;
}

function toYearMonth(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const ts = Date.parse(iso);
	if (Number.isNaN(ts)) return null;
	const d = new Date(ts);
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function RenewalsWorkflowView() {
	const navigate = useI18nNavigate();
	const { read, automations } = useStaffPermissions();
	const billing = read("staff:billing");
	const training = read("staff:training");
	const accounts = read("staff:accounts");
	const { activeTab, setActiveTab, params, change } = useWorkflowTab(
		billing && "subscriptions",
		billing && "upsell",
		training && "certificates",
		accounts && "compliance",
		automations && "automations",
	);
	const horizon =
		(["30", "60", "90", "expired", "all"] as const).find(
			(v) => v === params.get("horizon"),
		) ?? "60";
	const rollupQuery = useBillingRollup(0, { enabled: billing });
	const practitionersQuery = usePractitioners(undefined, training);
	const complianceQuery = useComplianceRegister(accounts);

	const rollupData =
		billing && !rollupQuery.isError ? rollupQuery.data : undefined;
	const complianceData =
		accounts && !complianceQuery.isError ? complianceQuery.data : undefined;
	const practitionersData =
		training && !practitionersQuery.isError
			? practitionersQuery.data
			: undefined;
	const failed =
		(billing && rollupQuery.isError) ||
		(training && practitionersQuery.isError) ||
		(accounts && complianceQuery.isError);
	const expiryWall = useMemo(() => {
		const now = new Date();
		const baseYear = now.getUTCFullYear();
		const baseMonth = now.getUTCMonth();
		const buckets = Array.from({ length: 6 }, (_, offset) => {
			const d = new Date(Date.UTC(baseYear, baseMonth + offset, 1));
			const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
			const label = d.toLocaleDateString("en-GB", {
				month: "short",
				timeZone: "UTC",
				year: "2-digit",
			});
			return {
				certificates: 0,
				compliance: 0,
				governanceAndCerts: 0,
				label,
				month: key,
				subscriptions: 0,
			};
		});
		const byMonth = new Map(buckets.map((b) => [b.month, b]));

		for (const account of rollupData?.accounts ?? []) {
			const key = toYearMonth(account.tier_expires_at);
			if (!key) continue;
			const bucket = byMonth.get(key);
			if (bucket) bucket.subscriptions += 1;
		}

		for (const record of complianceData?.records ?? []) {
			if (record.status === "waived") continue;
			const key = toYearMonth(record.expires_at);
			if (!key) continue;
			const bucket = byMonth.get(key);
			if (bucket) {
				bucket.compliance += 1;
				bucket.governanceAndCerts += 1;
			}
		}

		for (const cert of practitionersData ?? []) {
			if (cert.status === "revoked") continue;
			const key = toYearMonth(cert.expires_at);
			if (!key) continue;
			const bucket = byMonth.get(key);
			if (bucket) {
				bucket.certificates += 1;
				bucket.governanceAndCerts += 1;
			}
		}

		const totalSubs = buckets.reduce((s, b) => s + b.subscriptions, 0);
		const totalCompliance = buckets.reduce((s, b) => s + b.compliance, 0);
		const totalCerts = buckets.reduce((s, b) => s + b.certificates, 0);
		const hasAny = totalSubs + totalCompliance + totalCerts > 0;

		return {
			data: hasAny ? buckets : [],
			totalCerts,
			totalCompliance,
			totalSubs,
		};
	}, [rollupData, complianceData, practitionersData]);

	const pressureMeterItems = useMemo<MeterListItem[]>(() => {
		const complianceByOrg = new Map<string, number>();
		for (const record of complianceData?.records ?? []) {
			if (record.status === "waived") continue;
			const days = daysUntil(record.expires_at);
			if (
				record.status === "expired" ||
				record.status === "expiring" ||
				(days !== null && days <= 90)
			) {
				complianceByOrg.set(
					record.org_id,
					(complianceByOrg.get(record.org_id) ?? 0) + 1,
				);
			}
		}

		const certsByOrg = new Map<string, number>();
		for (const cert of practitionersData ?? []) {
			if (cert.status === "revoked" || !cert.org_id) continue;
			const days = cert.days_until_expiry ?? daysUntil(cert.expires_at);
			if (cert.status === "expired" || (days !== null && days <= 90)) {
				certsByOrg.set(cert.org_id, (certsByOrg.get(cert.org_id) ?? 0) + 1);
			}
		}

		interface Candidate {
			account: AccountRow;
			score: number;
			usedHours: number;
			includedHours: number;
			hoursPct: number;
			usedSeats: number;
			includedSeats: number;
			seatsPct: number;
			subDays: number | null;
			compCount: number;
			certCount: number;
		}

		const candidates: Candidate[] = [];
		for (const account of rollupData?.accounts ?? []) {
			let usedHours = 0;
			let includedHours = 0;
			let maxWsHoursPct = 0;
			let includedSeats = 0;
			let hasAtCap = false;
			let hasApproachingCap = false;

			for (const ws of account.workspaces) {
				usedHours += ws.audio_hours ?? 0;
				if (ws.audio_hours_included != null && ws.audio_hours_included > 0) {
					includedHours += ws.audio_hours_included;
				}
				if (ws.hours_pct != null && ws.hours_pct > maxWsHoursPct) {
					maxWsHoursPct = ws.hours_pct;
				}
				if (ws.seats_included != null && ws.seats_included > 0) {
					includedSeats += ws.seats_included;
				}
				if (ws.at_cap) hasAtCap = true;
				if (ws.approaching_cap) hasApproachingCap = true;
			}

			const hoursPct =
				includedHours > 0
					? Math.round((usedHours / includedHours) * 100)
					: Math.round(maxWsHoursPct);
			const usedSeats = account.seat_count + account.external_count;
			const seatsPct =
				includedSeats > 0 ? Math.round((usedSeats / includedSeats) * 100) : 0;
			const capPct = Math.max(
				hoursPct,
				seatsPct,
				hasAtCap ? 100 : hasApproachingCap ? 85 : 0,
			);
			const subDays = daysUntil(account.tier_expires_at);
			const isImminentSub =
				(subDays !== null && subDays <= 90) || account.is_trial;
			const compCount = account.org_id
				? (complianceByOrg.get(account.org_id) ?? 0)
				: 0;
			const certCount = account.org_id
				? (certsByOrg.get(account.org_id) ?? 0)
				: 0;

			if (
				!hasAtCap &&
				!hasApproachingCap &&
				capPct < 75 &&
				!isImminentSub &&
				compCount === 0 &&
				certCount === 0
			) {
				continue;
			}

			let score = 0;
			if (hasAtCap || capPct >= 100) score += 50;
			else if (hasApproachingCap || capPct >= 75) score += 30;
			if (subDays !== null) {
				if (subDays < 0) score += 45;
				else if (subDays <= 14) score += 35;
				else if (subDays <= 30) score += 25;
				else if (subDays <= 60) score += 15;
				else if (subDays <= 90) score += 8;
			} else if (account.is_trial) {
				score += 12;
			}
			score += Math.min(30, compCount * 15);
			score += Math.min(20, certCount * 10);

			candidates.push({
				account,
				certCount,
				compCount,
				hoursPct,
				includedHours,
				includedSeats,
				score,
				seatsPct,
				subDays,
				usedHours,
				usedSeats,
			});
		}

		candidates.sort(
			(a, b) =>
				b.score - a.score ||
				b.account.total_forecast_eur - a.account.total_forecast_eur,
		);

		return candidates.slice(0, 6).map((c): MeterListItem => {
			const hintParts: string[] = [c.account.tier];
			if (c.subDays !== null) {
				hintParts.push(
					c.subDays < 0
						? t`Expired ${Math.abs(c.subDays)}d ago`
						: t`Renews in ${c.subDays}d`,
				);
			} else if (c.account.is_trial) {
				hintParts.push(t`Trial`);
			}
			if (c.compCount > 0) {
				hintParts.push(t`${c.compCount} compliance`);
			}
			if (c.certCount > 0) {
				hintParts.push(c.certCount === 1 ? t`1 cert` : t`${c.certCount} certs`);
			}
			if (c.account.total_forecast_eur > 0) {
				hintParts.push(formatEur(c.account.total_forecast_eur));
			}

			const onClick = () =>
				navigate(
					billingRecordPath({
						billingAccountId: c.account.billing_account_id,
						workflow: "renewals",
					}),
				);

			const label = c.account.org_name ?? c.account.label;
			const hint = hintParts.join(", ");

			if (c.includedHours > 0 && c.hoursPct >= c.seatsPct) {
				return {
					capLabel: `${c.includedHours} h`,
					hint,
					id: `pressure-${c.account.billing_account_id}`,
					label,
					max: c.includedHours,
					onClick,
					value: c.usedHours,
					valueLabel: `${c.usedHours.toFixed(1)} h`,
				};
			}

			if (c.includedSeats > 0) {
				return {
					capLabel:
						c.includedSeats === 1 ? t`1 seat` : t`${c.includedSeats} seats`,
					hint,
					id: `pressure-${c.account.billing_account_id}`,
					label,
					max: c.includedSeats,
					onClick,
					value: c.usedSeats,
					valueLabel: `${c.usedSeats}`,
				};
			}

			const urgencyValue =
				c.subDays !== null ? Math.min(90, Math.max(5, 90 - c.subDays)) : 45;
			return {
				hint,
				id: `pressure-${c.account.billing_account_id}`,
				label,
				onClick,
				tone:
					(c.subDays !== null && c.subDays <= 14) || c.compCount > 0
						? "danger"
						: "primary",
				value: urgencyValue,
				valueLabel:
					c.subDays !== null
						? c.subDays < 0
							? t`${Math.abs(c.subDays)}d overdue`
							: t`${c.subDays}d left`
						: c.compCount > 0
							? t`${c.compCount} compliance`
							: c.certCount === 1
								? t`1 cert`
								: t`${c.certCount} certs`,
			};
		});
	}, [rollupData, complianceData, practitionersData, navigate]);

	const analyticsLoading =
		(billing && rollupQuery.isLoading) ||
		(training && practitionersQuery.isLoading) ||
		(accounts && complianceQuery.isLoading);

	const expiringSubscriptions = useMemo<SubscriptionRow[]>(() => {
		const accounts = rollupData?.accounts ?? [];
		return accounts
			.map((account) => ({
				account,
				days: daysUntil(account.tier_expires_at),
			}))
			.filter(({ account, days }) =>
				matchesHorizon(days, horizon, account.is_trial),
			)
			.sort((a, b) => {
				const aVal = a.days ?? Number.POSITIVE_INFINITY;
				const bVal = b.days ?? Number.POSITIVE_INFINITY;
				return aVal - bVal;
			});
	}, [rollupData, horizon]);

	const upsellAccounts = useMemo<AccountRow[]>(() => {
		const accounts = rollupData?.accounts ?? [];
		return accounts
			.filter((acc) =>
				acc.workspaces.some((w) => w.at_cap || w.approaching_cap),
			)
			.sort((a, b) => b.total_forecast_eur - a.total_forecast_eur);
	}, [rollupData]);

	const expiringCertificates = useMemo<CertificateRow[]>(() => {
		const list = practitionersData ?? [];
		return list
			.filter((cert) => cert.status !== "revoked")
			.map((cert) => ({
				cert,
				days: cert.days_until_expiry ?? daysUntil(cert.expires_at),
			}))
			.filter(({ cert, days }) =>
				horizon === "expired"
					? cert.status === "expired" || (days !== null && days < 0)
					: cert.status === "expired" || matchesHorizon(days, horizon),
			)
			.sort((a, b) => {
				const aVal = a.days ?? Number.POSITIVE_INFINITY;
				const bVal = b.days ?? Number.POSITIVE_INFINITY;
				return aVal - bVal;
			});
	}, [practitionersData, horizon]);

	const expiringCompliance = useMemo<ComplianceRow[]>(() => {
		const records = complianceData?.records ?? [];
		return records
			.map((record) => ({
				days: daysUntil(record.expires_at),
				record,
			}))
			.filter(({ record, days }) => {
				if (horizon === "expired") {
					return record.status === "expired" || (days !== null && days < 0);
				}
				return (
					record.status === "expiring" ||
					record.status === "expired" ||
					matchesHorizon(days, horizon)
				);
			})
			.sort((a, b) => {
				const aVal = a.days ?? Number.POSITIVE_INFINITY;
				const bVal = b.days ?? Number.POSITIVE_INFINITY;
				return aVal - bVal;
			});
	}, [complianceData, horizon]);

	const openAccount = useCallback(
		(account: AccountRow) =>
			navigate(
				billingRecordPath({
					billingAccountId: account.billing_account_id,
					workflow: "renewals",
				}),
			),
		[navigate],
	);
	const openSubscription = useCallback(
		(row: SubscriptionRow) => openAccount(row.account),
		[openAccount],
	);
	const certificate = useSelectedRecord(
		"certificate_id",
		expiringCertificates.map((row) => row.cert),
	);
	const openCertificate = (row: CertificateRow) =>
		certificate.select(row.cert.id);
	const openCompliance = useCallback(
		(row: ComplianceRow) => navigate(`/staff/accounts/${row.record.org_id}`),
		[navigate],
	);

	const windowColumn = useMemo(
		() => ({
			accessor: (row: { days: number | null }) => row.days,
			align: "right" as const,
			id: "window",
			kind: "number" as const,
			label: t`Window`,
			render: (row: { days: number | null }) => <DaysBadge days={row.days} />,
			sortable: true,
			width: 130,
		}),
		[],
	);

	const subscriptionColumns = useMemo<StaffColumnDef<SubscriptionRow>[]>(
		() => [
			{
				accessor: ({ account }) => account.org_name ?? account.label,
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				minWidth: 160,
				sortable: true,
				width: 240,
			},
			{
				accessor: ({ account }) => capitalize(account.tier),
				groupable: true,
				id: "tier",
				kind: "select",
				label: t`Tier`,
				width: 120,
			},
			{
				accessor: ({ account }) =>
					account.is_trial
						? "trial"
						: account.is_managed
							? "managed"
							: "self_serve",
				groupable: true,
				id: "mode",
				kind: "select",
				label: t`Mode`,
				options: [
					{ color: "limeYellow", label: t`Trial`, value: "trial" },
					{ color: "primary", label: t`Managed`, value: "managed" },
					{ color: "gray", label: t`Self-serve`, value: "self_serve" },
				],
				width: 130,
			},
			{
				accessor: ({ account }) => account.tier_expires_at,
				deadline: true,
				id: "expires",
				kind: "date",
				label: t`Expires`,
				sortable: true,
				width: 140,
			},
			windowColumn,
			{
				accessor: ({ account }) => account.total_forecast_eur,
				align: "right",
				id: "forecast",
				kind: "currency_eur",
				label: t`Monthly forecast`,
				sortable: true,
				width: 160,
			},
		],
		[windowColumn],
	);

	const upsellColumns = useMemo<StaffColumnDef<AccountRow>[]>(
		() => [
			{
				accessor: (account) => account.org_name ?? account.label,
				id: "account",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				minWidth: 160,
				sortable: true,
				width: 240,
			},
			{
				accessor: (account) => capitalize(account.tier),
				groupable: true,
				id: "tier",
				kind: "select",
				label: t`Tier`,
				width: 120,
			},
			{
				accessor: (account) =>
					account.workspaces.some((w) => w.at_cap) ? "at_cap" : "approaching",
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "red", label: t`At cap`, value: "at_cap" },
					{
						color: "limeYellow",
						label: t`Approaching cap`,
						value: "approaching",
					},
				],
				width: 160,
			},
			{
				accessor: (account) => billableSeatsLabel(account),
				align: "right",
				id: "seats",
				kind: "text",
				label: t`Seats`,
				width: 110,
			},
			{
				accessor: (account) => account.total_forecast_eur,
				align: "right",
				id: "forecast",
				kind: "currency_eur",
				label: t`Monthly forecast`,
				sortable: true,
				width: 160,
			},
		],
		[],
	);

	const certificateColumns = useMemo<StaffColumnDef<CertificateRow>[]>(
		() => [
			{
				accessor: ({ cert }) => cert.user_name || cert.user_email || cert.id,
				id: "practitioner",
				isPrimary: true,
				kind: "text",
				label: t`Practitioner`,
				minWidth: 160,
				sortable: true,
				width: 200,
			},
			{
				accessor: ({ cert }) => cert.user_email ?? "",
				id: "email",
				kind: "email",
				label: t`Email`,
				width: 220,
			},
			{
				accessor: ({ cert }) => cert.org_name ?? cert.org_id ?? "",
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				sortable: true,
				width: 200,
			},
			{
				accessor: ({ cert }) =>
					cert.certificate_code ?? cert.training_type ?? "",
				id: "certificate",
				kind: "text",
				label: t`Certificate`,
				width: 160,
			},
			{
				accessor: ({ cert }) => cert.expires_at,
				deadline: true,
				id: "expires",
				kind: "date",
				label: t`Expires`,
				sortable: true,
				width: 140,
			},
			windowColumn,
		],
		[windowColumn],
	);

	const complianceColumns = useMemo<StaffColumnDef<ComplianceRow>[]>(
		() => [
			{
				accessor: ({ record }) => record.org_name,
				id: "organisation",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: ({ record }) => formatFrameworkLabel(record.framework),
				groupable: true,
				id: "framework",
				kind: "select",
				label: t`Framework`,
				width: 170,
			},
			{
				accessor: ({ record }) => formatComplianceStatus(record.status),
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "red", label: t`Expired`, value: "Expired" },
					{ color: "limeYellow", label: t`Expiring`, value: "Expiring" },
				],
				width: 130,
			},
			{
				accessor: ({ record }) => record.owner_email ?? "",
				groupable: true,
				id: "owner",
				kind: "email",
				label: t`Owner`,
				width: 200,
			},
			{
				accessor: ({ record }) => record.expires_at,
				deadline: true,
				id: "expires",
				kind: "date",
				label: t`Expires`,
				sortable: true,
				width: 140,
			},
			windowColumn,
		],
		[windowColumn],
	);

	const horizonLabel =
		horizon === "expired"
			? t`Expired items`
			: horizon === "all"
				? t`All dated renewals`
				: t`Within ${horizon} days`;

	const statItems: StatStripItem[] = [
		{
			active: activeTab === "subscriptions",
			hint: horizonLabel,
			id: "expiring-subscriptions",
			label: t`Expiring trials & subscriptions`,
			onClick: () => setActiveTab("subscriptions"),
			tone: expiringSubscriptions.length > 0 ? "danger" : "default",
			value: expiringSubscriptions.length,
		},
		{
			active: activeTab === "upsell",
			hint: t`At or near usage cap`,
			id: "cap-upsell",
			label: t`Upsell candidates`,
			onClick: () => setActiveTab("upsell"),
			tone: upsellAccounts.length > 0 ? "primary" : "default",
			value: upsellAccounts.length,
		},
		{
			active: activeTab === "certificates",
			hint: horizonLabel,
			id: "expiring-certificates",
			label: t`Certificates expiring`,
			onClick: () => setActiveTab("certificates"),
			tone: expiringCertificates.length > 0 ? "primary" : "default",
			value: expiringCertificates.length,
		},
		{
			active: activeTab === "compliance",
			hint: t`DPA, GIBIT, DPIA, and security reviews`,
			id: "expiring-compliance",
			label: t`Expiring compliance records`,
			onClick: () => setActiveTab("compliance"),
			tone: expiringCompliance.length > 0 ? "danger" : "default",
			value: expiringCompliance.length,
		},
	];

	return (
		<Stack gap="md" data-testid="renewals-workflow-view">
			{failed && (
				<Alert color="red">
					<Trans>
						Some renewal records could not be loaded. Counts include only the
						available records.
					</Trans>
					<Button
						size="xs"
						variant="default"
						onClick={() => {
							if (billing && rollupQuery.isError) void rollupQuery.refetch();
							if (accounts && complianceQuery.isError)
								void complianceQuery.refetch();
							if (training && practitionersQuery.isError)
								void practitionersQuery.refetch();
						}}
					>
						<Trans>Try again</Trans>
					</Button>
				</Alert>
			)}
			<StatStrip
				items={statItems.filter((item) =>
					item.id === "expiring-certificates"
						? Boolean(practitionersData)
						: item.id === "expiring-compliance"
							? Boolean(complianceData)
							: Boolean(rollupData),
				)}
				ariaLabel={t`Renewals queue summary`}
			/>

			<div className={overviewClasses.analyticsGrid}>
				<div className={overviewClasses.analyticsCell}>
					{analyticsLoading ? (
						<Skeleton h={220} />
					) : (
						<TrendChart
							title={t`6-month expiry wall`}
							subtitle={[
								rollupData &&
									(expiryWall.totalSubs === 1
										? t`1 subscription`
										: t`${expiryWall.totalSubs} subscriptions`),
								complianceData && t`${expiryWall.totalCompliance} compliance`,
								practitionersData &&
									(expiryWall.totalCerts === 1
										? t`1 certificate`
										: t`${expiryWall.totalCerts} certificates`),
							]
								.filter(Boolean)
								.join(", ")}
							data={expiryWall.data}
							xKey="label"
							kind="bar"
							format="number"
							height={220}
							emptyMessage={t`No upcoming expiries in the next 6 months`}
							series={[
								...(billing
									? [
											{
												key: "subscriptions",
												label: t`Subscriptions & trials`,
												tone: "primary" as const,
											},
										]
									: []),
								...(training || accounts
									? [
											{
												key: "governanceAndCerts",
												label:
													training && accounts
														? t`Compliance & certificates`
														: accounts
															? t`Compliance`
															: t`Certificates`,
												tone: "danger" as const,
											},
										]
									: []),
							]}
						/>
					)}
				</div>

				{billing && (
					<div className={overviewClasses.analyticsCell}>
						{analyticsLoading ? (
							<Skeleton h={220} />
						) : (
							<MeterList
								title={t`Capacity & renewal pressure`}
								items={pressureMeterItems}
								emptyMessage={t`No accounts facing cap or renewal pressure right now`}
							/>
						)}
					</div>
				)}
			</div>

			<Group justify="space-between" align="center" wrap="wrap" gap="sm">
				<Text size="xs" c="dimmed">
					<Trans>Renewal horizon</Trans>
				</Text>
				<SegmentedControl
					size="xs"
					value={horizon}
					onChange={(v) => change({ horizon: v === "60" ? null : v })}
					data={[
						{ label: t`30d`, value: "30" },
						{ label: t`60d`, value: "60" },
						{ label: t`90d`, value: "90" },
						{ label: t`Expired`, value: "expired" },
						{ label: t`All`, value: "all" },
					]}
				/>
			</Group>

			<Tabs
				value={activeTab}
				onChange={(val) => setActiveTab(val ?? "subscriptions")}
				keepMounted={false}
			>
				<Tabs.List style={{ flexWrap: "wrap", rowGap: 4 }}>
					{billing && (
						<Tabs.Tab value="subscriptions" style={{ whiteSpace: "nowrap" }}>
							<Trans>Trials & subscriptions</Trans>{" "}
							{rollupQuery.isSuccess && `(${expiringSubscriptions.length})`}
						</Tabs.Tab>
					)}
					{billing && (
						<Tabs.Tab value="upsell" style={{ whiteSpace: "nowrap" }}>
							<Trans>Cap approaching</Trans>{" "}
							{rollupQuery.isSuccess && `(${upsellAccounts.length})`}
						</Tabs.Tab>
					)}
					{training && (
						<Tabs.Tab value="certificates" style={{ whiteSpace: "nowrap" }}>
							<Trans>Certificates</Trans>{" "}
							{practitionersQuery.isSuccess &&
								`(${expiringCertificates.length})`}
						</Tabs.Tab>
					)}
					{accounts && (
						<Tabs.Tab value="compliance" style={{ whiteSpace: "nowrap" }}>
							<Trans>Compliance</Trans>{" "}
							{complianceQuery.isSuccess && `(${expiringCompliance.length})`}
						</Tabs.Tab>
					)}
					{automations && (
						<Tabs.Tab value="automations" style={{ whiteSpace: "nowrap" }}>
							<Trans>Automations</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>

				{billing && (
					<Tabs.Panel value="subscriptions" pt="md">
						{!rollupQuery.isError && (
							<>
								<Stack gap="sm">
									<Group justify="space-between" align="center" wrap="wrap">
										<Text size="sm" c="dimmed">
											<Trans>
												Active trials and subscriptions matching the selected
												renewal horizon.
											</Trans>
										</Text>
										<Button
											component={I18nLink}
											to="/staff/subscriptions?workflow=renewals"
											size="xs"
											variant="outline"
											rightSection={<ArrowSquareOut size={16} />}
										>
											<Trans>All subscriptions</Trans>
										</Button>
									</Group>

									<StaffDataView
										objectKey="renewals_subscription"
										urlNamespace="renewals_subscriptions"
										rows={expiringSubscriptions}
										columns={subscriptionColumns}
										getRowId={(row) => row.account.billing_account_id}
										enableRemoteViews={false}
										availableLayouts={["table"]}
										defaultState={{ aggregations: { forecast: "sum" } }}
										csvFilename="expiring-subscriptions"
										isLoading={rollupQuery.isLoading}
										onRowClick={openSubscription}
										onOpenFull={openSubscription}
										searchPlaceholder={t`Search accounts or tiers`}
										emptyTitle={t`No trials or subscriptions match this renewal horizon`}
										emptyDescription={t`Pick a wider horizon above to see more renewals.`}
									/>
								</Stack>
							</>
						)}
					</Tabs.Panel>
				)}

				{billing && (
					<Tabs.Panel value="upsell" pt="md">
						{!rollupQuery.isError && (
							<>
								<Stack gap="sm">
									<Group justify="space-between" align="center" wrap="wrap">
										<Text size="sm" c="dimmed">
											<Trans>
												Accounts with workspaces approaching or exceeding
												included audio or seat caps.
											</Trans>
										</Text>
										<Button
											component={I18nLink}
											to="/staff/subscriptions?workflow=renewals"
											size="xs"
											variant="outline"
											rightSection={<ArrowSquareOut size={16} />}
										>
											<Trans>All subscriptions</Trans>
										</Button>
									</Group>

									<StaffDataView
										objectKey="renewals_upsell"
										urlNamespace="renewals_upsell"
										rows={upsellAccounts}
										columns={upsellColumns}
										getRowId={(account) => account.billing_account_id}
										enableRemoteViews={false}
										availableLayouts={["table"]}
										defaultState={{ aggregations: { forecast: "sum" } }}
										csvFilename="cap-approaching"
										isLoading={rollupQuery.isLoading}
										onRowClick={openAccount}
										onOpenFull={openAccount}
										searchPlaceholder={t`Search accounts or tiers`}
										emptyTitle={t`No accounts are near their usage cap right now`}
										emptyDescription={t`Accounts appear here when a workspace nears its audio or seat cap.`}
									/>
								</Stack>
							</>
						)}
					</Tabs.Panel>
				)}

				{training && (
					<Tabs.Panel value="certificates" pt="md">
						{!practitionersQuery.isError && (
							<>
								<CertificateDetailDrawer
									opened={!!certificate.selected}
									license={certificate.selected}
									onClose={() => certificate.select(null)}
								/>
								{certificate.missing && !practitionersQuery.isLoading && (
									<Alert
										role="status"
										withCloseButton
										onClose={() => certificate.select(null)}
									>
										<Trans>
											This certificate is outside the current renewal queue.
										</Trans>
									</Alert>
								)}
								<Stack gap="sm">
									<Group justify="space-between" align="center" wrap="wrap">
										<Text size="sm" c="dimmed">
											<Trans>
												Practitioner facilitation certificates matching the
												selected renewal horizon.
											</Trans>
										</Text>
										<Button
											component={I18nLink}
											to="/staff/training?workflow=renewals&tab=practitioners"
											size="xs"
											variant="outline"
											rightSection={<ArrowSquareOut size={16} />}
										>
											<Trans>All certificates</Trans>
										</Button>
									</Group>

									<StaffDataView
										objectKey="renewals_certificate"
										urlNamespace="renewals_certificates"
										rows={expiringCertificates}
										columns={certificateColumns}
										getRowId={(row) => row.cert.id}
										enableRemoteViews={false}
										availableLayouts={["table"]}
										csvFilename="expiring-certificates"
										isLoading={practitionersQuery.isLoading}
										onRowClick={openCertificate}
										onOpenFull={openCertificate}
										searchPlaceholder={t`Search practitioners or organisations`}
										emptyTitle={t`No certificates match this renewal horizon`}
										emptyDescription={t`Pick a wider horizon above to see more certificates.`}
									/>
								</Stack>
							</>
						)}
					</Tabs.Panel>
				)}

				{accounts && (
					<Tabs.Panel value="compliance" pt="md">
						{!complianceQuery.isError && (
							<>
								<Stack gap="sm">
									<Group justify="space-between" align="center" wrap="wrap">
										<Text size="sm" c="dimmed">
											<Trans>
												Compliance register records flagged as expiring,
												expired, or matching the selected horizon.
											</Trans>
										</Text>
										<Button
											component={I18nLink}
											to="/staff/compliance?workflow=renewals"
											size="xs"
											variant="outline"
											rightSection={<ArrowSquareOut size={16} />}
										>
											<Trans>Compliance register</Trans>
										</Button>
									</Group>

									<StaffDataView
										objectKey="renewals_compliance"
										urlNamespace="renewals_compliance"
										rows={expiringCompliance}
										columns={complianceColumns}
										getRowId={complianceRowId}
										enableRemoteViews={false}
										availableLayouts={["table"]}
										csvFilename="expiring-compliance"
										isLoading={complianceQuery.isLoading}
										onRowClick={openCompliance}
										onOpenFull={openCompliance}
										searchPlaceholder={t`Search organisations, frameworks, or owners`}
										emptyTitle={t`No compliance records match this renewal horizon`}
										emptyDescription={t`Pick a wider horizon above to see more records.`}
									/>
								</Stack>
							</>
						)}
					</Tabs.Panel>
				)}
				{automations && (
					<Tabs.Panel value="automations" pt="md">
						<WorkflowAutomationsSection domain="renewals" />
					</Tabs.Panel>
				)}
			</Tabs>
		</Stack>
	);
}
