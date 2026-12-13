import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Button,
	Group,
	Modal,
	Stack,
	Text,
} from "@mantine/core";
import {
	ArrowSquareOut,
	CalendarPlus,
	CheckSquare,
	PencilSimple,
	Plus,
	Trash,
} from "@phosphor-icons/react";
import { format } from "date-fns";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { TrainingRowActions } from "@/components/training/TrainingRowActions";
import { StatStrip, type StatStripItem, TrendChart } from "../charts";
import { StaffPageHeader } from "../shell";
import { useStaffPermissions } from "../shell/useStaffGrant";
import sectionTabStyles from "../staffSectionTabs.module.css";
import {
	type BulkActionDef,
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	type PractitionerCertificate,
	type StaffTrainingRow,
	type TrainingOffering,
	type TrainingSession,
	useAdminTrainings,
	useBulkPractitionerAction,
	useDeleteTrainingSession,
	usePractitioners,
	useTrainingMetrics,
	useTrainingOfferings,
	useTrainingSessions,
} from "./api";
import { BulkRevokeModal } from "./BulkRevokeModal";
import { CertificateDetailDrawer } from "./CertificateDetailDrawer";
import { CreateTrainingModal, type OrgOption } from "./CreateTrainingModal";
import { OfferingModal } from "./OfferingModal";
import { ScheduleSessionModal } from "./ScheduleSessionModal";
import { SessionAttendanceDrawer } from "./SessionAttendanceDrawer";

export type TrainingTabId =
	| "requests"
	| "sessions"
	| "practitioners"
	| "offerings";

export interface StaffTrainingWorkspaceProps {
	defaultTab?: TrainingTabId;
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

/** Each tab's StaffDataView keeps its URL state under its own prefix. */
const TAB_URL_NAMESPACE: Record<TrainingTabId, string> = {
	offerings: "training-offerings",
	practitioners: "practitioners",
	requests: "trainings",
	sessions: "training-sessions",
};

function formatShortDate(iso: string | null): string {
	if (!iso) return "-";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return format(d, "d MMM yyyy");
}

function formatDateTime(iso: string | null): string {
	if (!iso) return "-";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return format(d, "d MMM yyyy, HH:mm");
}

function formatEur(value: number | null): string {
	if (value === null || !Number.isFinite(value)) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(value);
}

function effectiveTrainingStatus(row: StaffTrainingRow): string {
	if (
		row.status === "completed" &&
		row.grants_license &&
		row.license_count === 0
	) {
		return row.scheduled_at ? "scheduled" : "requested";
	}
	return row.status;
}

function trainingStatusColor(
	status: string,
): "primary" | "green" | "red" | "gray" {
	switch (status) {
		case "completed":
			return "green";
		case "cancelled":
			return "red";
		case "scheduled":
		case "requested":
			return "primary";
		default:
			return "gray";
	}
}

function trainingStatusLabel(status: string): string {
	switch (status) {
		case "requested":
			return t`Requested`;
		case "scheduled":
			return t`Scheduled`;
		case "in_progress":
			return t`In progress`;
		case "completed":
			return t`Completed`;
		case "cancelled":
			return t`Cancelled`;
		default: {
			const cleaned = status.replace(/[_-]+/g, " ").trim();
			return cleaned
				? cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
				: status;
		}
	}
}

function trainingDeliveryLabel(delivery: string): string {
	switch (delivery) {
		case "in_person":
			return t`In person`;
		case "hybrid":
			return t`Hybrid`;
		case "flex":
			return t`Flex`;
		case "remote":
		case "online":
			return t`Online`;
		default:
			return delivery;
	}
}

function sessionStatusColor(
	status: TrainingSession["status"],
): "primary" | "green" | "red" | "gray" {
	switch (status) {
		case "completed":
			return "green";
		case "cancelled":
			return "red";
		case "in_progress":
		case "scheduled":
			return "primary";
		default:
			return "gray";
	}
}

type PractitionerLifecycle = "active" | "expiring_60d" | "expired" | "revoked";

function practitionerLifecycle(
	row: PractitionerCertificate,
): PractitionerLifecycle {
	if (row.status === "revoked") return "revoked";
	if (
		row.status === "expired" ||
		(row.days_until_expiry !== null && row.days_until_expiry < 0)
	) {
		return "expired";
	}
	if (row.days_until_expiry !== null && row.days_until_expiry <= 60) {
		return "expiring_60d";
	}
	return "active";
}

function practitionerStatusMeta(lifecycle: PractitionerLifecycle): {
	label: string;
	color: "green" | "primary" | "red" | "gray";
} {
	switch (lifecycle) {
		case "active":
			return { color: "green", label: t`Active` };
		case "expiring_60d":
			return { color: "primary", label: t`Expiring <60d` };
		case "expired":
			return { color: "gray", label: t`Expired` };
		case "revoked":
			return { color: "red", label: t`Revoked` };
	}
}

function formatDurationMinutes(minutes: number): string {
	if (minutes < 60) return `${minutes} min`;
	const hrs = Math.floor(minutes / 60);
	const rem = minutes % 60;
	return rem === 0 ? `${hrs} h` : `${hrs} h ${rem} min`;
}

export function StaffTrainingWorkspace({
	defaultTab = "requests",
	enableRemoteViews = true,
	enableCustomFields = true,
}: StaffTrainingWorkspaceProps) {
	const { read, write } = useStaffPermissions();
	const manage = write("staff:training");
	const canOpenPerson = read("staff:accounts");
	const [searchParams, setSearchParams] = useSearchParams();

	const urlTab = searchParams.get("tab") as TrainingTabId | null;
	const validTab: TrainingTabId =
		urlTab === "requests" ||
		urlTab === "sessions" ||
		urlTab === "practitioners" ||
		urlTab === "offerings"
			? urlTab
			: defaultTab;

	const [activeTab, setActiveTab] = useState<TrainingTabId>(validTab);

	// Modals and drawers
	const [createTrainingOpen, setCreateTrainingOpen] = useState(false);
	const [scheduleSessionOpen, setScheduleSessionOpen] = useState(false);
	const [editingSession, setEditingSession] = useState<TrainingSession | null>(
		null,
	);
	const [attendanceSessionId, setAttendanceSessionId] = useState<string | null>(
		null,
	);
	const [selectedCertificateId, setSelectedCertificateId] = useState<
		string | null
	>(null);
	const [deleteTargetSession, setDeleteTargetSession] =
		useState<TrainingSession | null>(null);
	const [offeringModalOpen, setOfferingModalOpen] = useState(false);
	const [editingOffering, setEditingOffering] =
		useState<TrainingOffering | null>(null);
	const [revokeTargets, setRevokeTargets] = useState<PractitionerCertificate[]>(
		[],
	);
	const [clearBulkSelection, setClearBulkSelection] = useState<
		(() => void) | null
	>(null);

	// Queries
	const metricsQuery = useTrainingMetrics();
	const trainingsQuery = useAdminTrainings();
	const sessionsQuery = useTrainingSessions();
	const practitionersQuery = usePractitioners();
	const offeringsQuery = useTrainingOfferings();

	const bulkPractitionerMutation = useBulkPractitionerAction();
	const deleteSessionMutation = useDeleteTrainingSession();

	const trainings = trainingsQuery.data ?? [];
	const sessions = sessionsQuery.data ?? [];
	const practitioners = practitionersQuery.data ?? [];
	const offerings = offeringsQuery.data ?? [];

	const selectTab = useCallback(
		(nextTab: TrainingTabId, presetViewId?: string) => {
			setActiveTab(nextTab);
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					next.set("tab", nextTab);
					if (presetViewId) {
						// A stat link opens the tab fresh on that preset.
						const prefix = `${TAB_URL_NAMESPACE[nextTab]}.`;
						for (const key of [...next.keys()]) {
							if (key.startsWith(prefix)) next.delete(key);
						}
						next.set(`${prefix}view`, presetViewId);
					}
					return next;
				},
				{ replace: true },
			);
		},
		[setSearchParams],
	);

	// Derived fallback metrics when /metrics is loading or unavailable
	const derivedMetrics = useMemo(() => {
		const activePractitioners = practitioners.filter(
			(p) => p.status === "active",
		).length;
		const expiring60d = practitioners.filter(
			(p) => practitionerLifecycle(p) === "expiring_60d",
		).length;
		const openRequests = trainings.filter(
			(tr) => effectiveTrainingStatus(tr) === "requested",
		).length;
		const nowMs = Date.now();
		const upcomingSessions = sessions.filter(
			(s) =>
				s.status === "scheduled" &&
				!Number.isNaN(Date.parse(s.starts_at)) &&
				Date.parse(s.starts_at) >= nowMs,
		).length;
		const currentYear = new Date().getFullYear();
		const issuedYtd = practitioners.filter((p) => {
			if (!p.completed_at) return false;
			const d = new Date(p.completed_at);
			return !Number.isNaN(d.getTime()) && d.getFullYear() === currentYear;
		}).length;

		return {
			active_practitioners: activePractitioners,
			expiring_60d: expiring60d,
			issued_ytd: issuedYtd,
			monthly_issued: [],
			open_requests: openRequests,
			upcoming_sessions: upcomingSessions,
		};
	}, [practitioners, sessions, trainings]);

	const metrics = metricsQuery.data ?? derivedMetrics;

	// Known org options extracted from existing trainings & practitioners for the Create training modal
	const knownOrgOptions = useMemo<OrgOption[]>(() => {
		const map = new Map<string, string>();
		for (const tr of trainings) {
			if (tr.org_id && tr.org_name) map.set(tr.org_id, tr.org_name);
		}
		for (const p of practitioners) {
			for (const o of p.orgs) {
				if (o.id && o.name) map.set(o.id, o.name);
			}
		}
		return [...map.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [practitioners, trainings]);

	// -------------------------------------------------------------------------
	// Top 5-cell StatStrip
	// -------------------------------------------------------------------------
	const statItems = useMemo<StatStripItem[]>(
		() => [
			{
				active: activeTab === "practitioners",
				id: "active-practitioners",
				label: t`Certified hosts`,
				onClick: () => selectTab("practitioners", "active"),
				tone: "positive",
				value: String(metrics.active_practitioners),
			},
			{
				id: "expiring-60d",
				label: t`Expiring <60d`,
				onClick: () => selectTab("practitioners", "expiring_60d"),
				tone: metrics.expiring_60d > 0 ? "danger" : "default",
				value: String(metrics.expiring_60d),
			},
			{
				active: activeTab === "requests",
				id: "open-requests",
				label: t`Open requests`,
				onClick: () => selectTab("requests", "requested"),
				tone: metrics.open_requests > 0 ? "primary" : "default",
				value: String(metrics.open_requests),
			},
			{
				active: activeTab === "sessions",
				id: "upcoming-sessions",
				label: t`Upcoming sessions`,
				onClick: () => selectTab("sessions", "scheduled"),
				tone: "default",
				value: String(metrics.upcoming_sessions),
			},
			{
				id: "issued-ytd",
				label: t`Issued YTD`,
				onClick: () => selectTab("practitioners"),
				tone: "primary",
				value: String(metrics.issued_ytd),
			},
		],
		[activeTab, metrics, selectTab],
	);

	// -------------------------------------------------------------------------
	// Tab 1: Requests & engagements
	// -------------------------------------------------------------------------
	const requestPresets = useMemo<SavedViewPreset[]>(() => {
		const countStatus = (st: string) =>
			trainings.filter((tr) => effectiveTrainingStatus(tr) === st).length;
		return [
			{ badgeCount: trainings.length, id: "all", name: t`All` },
			{
				badgeCount: countStatus("requested"),
				filters: [{ field: "status", operator: "eq", value: "requested" }],
				id: "requested",
				name: t`Requested`,
			},
			{
				badgeCount: countStatus("scheduled"),
				filters: [{ field: "status", operator: "eq", value: "scheduled" }],
				id: "scheduled",
				name: t`Scheduled`,
			},
			{
				badgeCount: countStatus("completed"),
				filters: [{ field: "status", operator: "eq", value: "completed" }],
				id: "completed",
				name: t`Completed`,
			},
			{
				badgeCount: countStatus("cancelled"),
				filters: [{ field: "status", operator: "eq", value: "cancelled" }],
				id: "cancelled",
				name: t`Cancelled`,
			},
		];
	}, [trainings]);

	const requestColumns = useMemo<StaffColumnDef<StaffTrainingRow>[]>(
		() => [
			{
				accessor: (r) => r.org_name ?? r.org_id ?? "",
				aggregation: { kind: "count" },
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				render: (r) => (
					<Text size="sm" truncate>
						<b>{r.org_name ?? r.org_id ?? "-"}</b>
					</Text>
				),
			},
			{
				accessor: (r) => r.notes || null,
				id: "notes",
				kind: "text",
				label: t`Notes`,
				width: 240,
			},
			{
				accessor: (r) => r.type,
				groupable: true,
				id: "type",
				kind: "select",
				label: t`Type`,
				options: [
					{ label: t`Online`, value: "online" },
					{ label: t`In person`, value: "in_person" },
					{ label: t`Flex`, value: "flex" },
				],
				render: (r) => <Text size="sm">{trainingDeliveryLabel(r.type)}</Text>,
			},
			{
				accessor: (r) =>
					(r.included_participants ?? 0) + (r.extra_participants ?? 0),
				align: "right",
				id: "participants",
				kind: "number",
				label: t`Participants`,
				render: (_r, val) => (
					<Text size="sm" style={TABULAR}>
						{String(val)}
					</Text>
				),
			},
			{
				accessor: (r) => r.extra_participants ?? 0,
				align: "right",
				defaultHidden: true,
				id: "extra_participants",
				kind: "number",
				label: t`Extra seats`,
			},
			{
				accessor: (r) =>
					(r.base_price_eur ?? 0) +
					(r.extra_price_eur ?? 0) * (r.extra_participants ?? 0),
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "estimated_cost",
				kind: "currency_eur",
				label: t`Est. cost`,
				render: (_r, val) => (
					<Text size="sm" style={TABULAR}>
						{formatEur(typeof val === "number" ? val : null)}
					</Text>
				),
			},
			{
				accessor: (r) => effectiveTrainingStatus(r),
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "primary", label: t`Requested`, value: "requested" },
					{ color: "primary", label: t`Scheduled`, value: "scheduled" },
					{ color: "green", label: t`Completed`, value: "completed" },
					{ color: "red", label: t`Cancelled`, value: "cancelled" },
				],
				render: (r) => {
					const st = effectiveTrainingStatus(r);
					const partial =
						st === "completed" &&
						r.license_count > 0 &&
						r.org_member_count > 0 &&
						r.license_count < r.org_member_count;
					return (
						<Badge
							color={partial ? "primary" : trainingStatusColor(st)}
							variant={st === "requested" ? "filled" : "outline"}
						>
							{partial ? t`Partially completed` : trainingStatusLabel(st)}
						</Badge>
					);
				},
			},
			{
				accessor: (r) => r.scheduled_at,
				id: "scheduled_at",
				kind: "date",
				label: t`Scheduled`,
				render: (r) => (
					<Text
						size="sm"
						c={r.scheduled_at ? undefined : "dimmed"}
						style={TABULAR}
					>
						{formatShortDate(r.scheduled_at)}
					</Text>
				),
			},
			{
				accessor: (r) => r.requested_by_name ?? r.requested_by_email ?? "",
				id: "requested_by",
				kind: "text",
				label: t`Requested by`,
				render: (r) => (
					<Text
						size="sm"
						c={
							r.requested_by_name || r.requested_by_email ? undefined : "dimmed"
						}
					>
						{r.requested_by_name ?? r.requested_by_email ?? "-"}
					</Text>
				),
			},
			{
				accessor: (r) => r.license_count,
				align: "right",
				id: "license_count",
				kind: "number",
				label: t`Certificates`,
				render: (r) => (
					<Text size="sm" style={TABULAR}>
						{r.grants_license ? r.license_count : "-"}
					</Text>
				),
			},
			{
				accessor: (r) => r.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (r) => (manage ? <TrainingRowActions training={r} /> : null),
				resizable: false,
				sortable: false,
				width: 112,
			},
		],
		[manage],
	);

	// -------------------------------------------------------------------------
	// Tab 2: Sessions & attendance
	// -------------------------------------------------------------------------
	const sessionPresets = useMemo<SavedViewPreset[]>(
		() => [
			{ badgeCount: sessions.length, id: "all", name: t`All` },
			{
				badgeCount: sessions.filter((s) => s.status === "scheduled").length,
				filters: [{ field: "status", operator: "eq", value: "scheduled" }],
				id: "scheduled",
				name: t`Scheduled`,
			},
			{
				badgeCount: sessions.filter((s) => s.status === "completed").length,
				filters: [{ field: "status", operator: "eq", value: "completed" }],
				id: "completed",
				name: t`Completed`,
			},
			{
				badgeCount: sessions.filter((s) => s.status === "cancelled").length,
				filters: [{ field: "status", operator: "eq", value: "cancelled" }],
				id: "cancelled",
				name: t`Cancelled`,
			},
		],
		[sessions],
	);

	const sessionColumns = useMemo<StaffColumnDef<TrainingSession>[]>(
		() => [
			{
				accessor: (s) => s.title,
				aggregation: { kind: "count" },
				id: "title",
				kind: "text",
				label: t`Session`,
				render: (s) => (
					<Text size="sm" truncate>
						<b>{s.title}</b>
					</Text>
				),
			},
			{
				accessor: (s) => s.offering_title || null,
				id: "offering_title",
				kind: "text",
				label: t`Offering`,
				width: 200,
			},
			{
				accessor: (s) => s.org_name || null,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				width: 200,
			},
			{
				accessor: (s) => s.starts_at,
				id: "starts_at",
				kind: "date",
				label: t`Date & time`,
				render: (s) => (
					<Text size="sm" style={TABULAR}>
						{formatDateTime(s.starts_at)}
					</Text>
				),
			},
			{
				accessor: (s) => s.duration_minutes,
				align: "right",
				id: "duration_minutes",
				kind: "number",
				label: t`Duration`,
				render: (s) => (
					<Text size="sm" style={TABULAR}>
						{formatDurationMinutes(s.duration_minutes)}
					</Text>
				),
			},
			{
				accessor: (s) => s.trainer_name ?? "",
				id: "trainer_name",
				kind: "text",
				label: t`Trainer`,
				render: (s) => (
					<Text size="sm" c={s.trainer_name ? undefined : "dimmed"}>
						{s.trainer_name ?? "-"}
					</Text>
				),
			},
			{
				accessor: (s) => s.location ?? s.meeting_url ?? "",
				id: "location",
				kind: "text",
				label: t`Location`,
				render: (s) => (
					<Group gap="xs" wrap="nowrap">
						<Text size="sm" c={s.location ? undefined : "dimmed"} lineClamp={1}>
							{s.location ?? (s.meeting_url ? t`Online` : "-")}
						</Text>
						{s.meeting_url && (
							<ActionIcon
								component="a"
								href={s.meeting_url}
								target="_blank"
								rel="noreferrer"
								variant="subtle"
								color="primary"
								size="xs"
								aria-label={t`Open video link for ${s.title}`}
								onClick={(e) => e.stopPropagation()}
							>
								<ArrowSquareOut size={16} weight="light" />
							</ActionIcon>
						)}
					</Group>
				),
			},
			{
				accessor: (s) => s.registered_count,
				align: "right",
				id: "capacity",
				kind: "number",
				label: t`Capacity`,
				render: (s) => (
					<Text size="sm" style={TABULAR}>
						{s.capacity
							? `${s.registered_count} / ${s.capacity}`
							: String(s.registered_count)}
					</Text>
				),
			},
			{
				accessor: (s) => s.attended_count,
				align: "right",
				id: "attended_count",
				kind: "number",
				label: t`Attended`,
				render: (s) => (
					<Text size="sm" style={TABULAR}>
						{s.attended_count}
					</Text>
				),
			},
			{
				accessor: (s) => s.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "primary", label: t`Scheduled`, value: "scheduled" },
					{ color: "primary", label: t`In progress`, value: "in_progress" },
					{ color: "green", label: t`Completed`, value: "completed" },
					{ color: "red", label: t`Cancelled`, value: "cancelled" },
				],
				render: (s) => (
					<Badge color={sessionStatusColor(s.status)} variant="outline">
						{trainingStatusLabel(s.status)}
					</Badge>
				),
			},
			{
				accessor: (s) => s.id,
				filterable: false,
				hideable: false,
				id: "attendance_action",
				kind: "text",
				label: t`Actions`,
				minWidth: 208,
				render: (s) => (
					<Group gap="xs" wrap="nowrap" style={{ whiteSpace: "nowrap" }}>
						<Button
							size="xs"
							variant="outline"
							radius={0}
							style={{ flexShrink: 0 }}
							leftSection={<CheckSquare size={16} weight="light" />}
							onClick={(e) => {
								e.stopPropagation();
								setAttendanceSessionId(s.id);
							}}
						>
							<Trans>Attendance</Trans>
						</Button>
						{manage && (
							<>
								<ActionIcon
									variant="subtle"
									color="gray"
									size="sm"
									aria-label={t`Edit session ${s.title}`}
									title={t`Edit session`}
									onClick={(e) => {
										e.stopPropagation();
										setEditingSession(s);
										setScheduleSessionOpen(true);
									}}
								>
									<PencilSimple size={16} weight="light" />
								</ActionIcon>
								<ActionIcon
									variant="subtle"
									color="red"
									size="sm"
									aria-label={t`Delete session ${s.title}`}
									title={t`Delete session`}
									onClick={(e) => {
										e.stopPropagation();
										setDeleteTargetSession(s);
									}}
								>
									<Trash size={16} weight="light" />
								</ActionIcon>
							</>
						)}
					</Group>
				),
				resizable: false,
				sortable: false,
				width: 208,
			},
		],
		[manage],
	);

	const activeSessionIndex = useMemo(
		() => sessions.findIndex((s) => s.id === attendanceSessionId),
		[attendanceSessionId, sessions],
	);
	const activeSession =
		activeSessionIndex >= 0 ? sessions[activeSessionIndex] : null;

	// -------------------------------------------------------------------------
	// Tab 3: Practitioners & certificates
	// -------------------------------------------------------------------------
	const practitionerPresets = useMemo<SavedViewPreset[]>(() => {
		const countLifecycle = (lc: PractitionerLifecycle) =>
			practitioners.filter((p) => practitionerLifecycle(p) === lc).length;
		return [
			{ badgeCount: practitioners.length, id: "all", name: t`All` },
			{
				badgeCount: countLifecycle("active") + countLifecycle("expiring_60d"),
				filters: [{ field: "status", operator: "eq", value: "active" }],
				id: "active",
				name: t`Active`,
			},
			{
				badgeCount: countLifecycle("expiring_60d"),
				filters: [
					{ field: "lifecycle", operator: "eq", value: "expiring_60d" },
				],
				id: "expiring_60d",
				name: t`Expiring within 60d`,
			},
			{
				badgeCount: countLifecycle("expired"),
				filters: [{ field: "lifecycle", operator: "eq", value: "expired" }],
				id: "expired",
				name: t`Expired`,
			},
			{
				badgeCount: countLifecycle("revoked"),
				filters: [{ field: "lifecycle", operator: "eq", value: "revoked" }],
				id: "revoked",
				name: t`Revoked`,
			},
		];
	}, [practitioners]);

	const practitionerColumns = useMemo<
		StaffColumnDef<PractitionerCertificate>[]
	>(
		() => [
			{
				accessor: (p) => p.user_name,
				aggregation: { kind: "count" },
				id: "user_name",
				kind: "text",
				label: t`Certified host`,
				render: (p) => (
					<Text size="sm" truncate>
						<b>{p.user_name}</b>
					</Text>
				),
			},
			{
				accessor: (p) => p.user_email || null,
				id: "user_email",
				kind: "email",
				label: t`Email`,
				width: 220,
			},
			{
				accessor: (p) => p.certificate_code ?? "",
				id: "certificate_code",
				kind: "text",
				label: t`Certificate code`,
				render: (p) => (
					<Text
						size="xs"
						c={p.certificate_code ? undefined : "dimmed"}
						style={{ fontFamily: "var(--mantine-font-family-monospace)" }}
					>
						{p.certificate_code ?? "-"}
					</Text>
				),
			},
			{
				accessor: (p) => practitionerLifecycle(p),
				groupable: true,
				id: "lifecycle",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "primary", label: t`Expiring <60d`, value: "expiring_60d" },
					{ color: "gray", label: t`Expired`, value: "expired" },
					{ color: "red", label: t`Revoked`, value: "revoked" },
				],
				render: (p) => {
					const lc = practitionerLifecycle(p);
					const meta = practitionerStatusMeta(lc);
					return (
						<Badge color={meta.color} variant="outline">
							{meta.label}
						</Badge>
					);
				},
			},
			{
				accessor: (p) => p.status,
				defaultHidden: true,
				id: "status",
				kind: "select",
				label: t`Raw status`,
				options: [
					{ label: t`Active`, value: "active" },
					{ label: t`Expired`, value: "expired" },
					{ label: t`Revoked`, value: "revoked" },
				],
			},
			{
				accessor: (p) => p.orgs.map((o) => o.name).join(", "),
				id: "organisations",
				kind: "text",
				label: t`Organisations`,
				width: 220,
			},
			{
				accessor: (p) => p.completed_at,
				id: "completed_at",
				kind: "date",
				label: t`Issued`,
				render: (p) => (
					<Text size="sm" style={TABULAR}>
						{formatShortDate(p.completed_at)}
					</Text>
				),
			},
			{
				accessor: (p) => p.expires_at,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (p) => (
					<Text size="sm" style={TABULAR}>
						{formatShortDate(p.expires_at)}
					</Text>
				),
			},
			{
				accessor: (p) => (p.status === "active" ? p.days_until_expiry : null),
				align: "right",
				id: "days_until_expiry",
				kind: "number",
				label: t`Days left`,
				render: (p) =>
					p.status === "active" && p.days_until_expiry !== null ? (
						<Text
							size="sm"
							c={
								p.days_until_expiry >= 0 && p.days_until_expiry <= 60
									? "red"
									: undefined
							}
							style={TABULAR}
						>
							{p.days_until_expiry}
						</Text>
					) : null,
				width: 112,
			},
			{
				accessor: (p) => p.app_user_id,
				filterable: false,
				hideable: false,
				id: "person_link",
				kind: "text",
				label: t`Profile`,
				minWidth: 132,
				render: (p) =>
					canOpenPerson && p.app_user_id ? (
						<Button
							component={I18nLink}
							to={`/staff/people/${p.app_user_id}`}
							size="xs"
							variant="outline"
							radius={0}
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							onClick={(e) => e.stopPropagation()}
						>
							<Trans>Person 360°</Trans>
						</Button>
					) : null,
				resizable: false,
				sortable: false,
				width: 132,
			},
		],
		[canOpenPerson],
	);

	const activeCertificateIndex = useMemo(
		() => practitioners.findIndex((p) => p.id === selectedCertificateId),
		[practitioners, selectedCertificateId],
	);
	const activeCertificate =
		activeCertificateIndex >= 0 ? practitioners[activeCertificateIndex] : null;

	const practitionerBulkActions = useMemo<
		BulkActionDef<PractitionerCertificate>[]
	>(
		() => [
			{
				id: "bulk-renew",
				label: t`Bulk renew +1y`,
				onExecute: (selected, clearSelection) => {
					if (selected.length === 0) return;
					bulkPractitionerMutation.mutate(
						{
							action: "renew",
							extend_days: 365,
							license_ids: selected.map((r) => r.id),
						},
						{
							onSuccess: () => clearSelection(),
						},
					);
				},
			},
			{
				color: "red",
				id: "bulk-revoke",
				label: t`Bulk revoke`,
				onExecute: (selected, clearSelection) => {
					if (selected.length === 0) return;
					setRevokeTargets([...selected]);
					setClearBulkSelection(() => clearSelection);
				},
			},
		],
		[bulkPractitionerMutation],
	);

	// -------------------------------------------------------------------------
	// Tab 4: Offerings & curriculum
	// -------------------------------------------------------------------------
	const offeringPresets = useMemo<SavedViewPreset[]>(
		() => [
			{ badgeCount: offerings.length, id: "all", name: t`All` },
			{
				badgeCount: offerings.filter((o) => o.active).length,
				filters: [{ field: "active", operator: "eq", value: true }],
				id: "active",
				name: t`Active`,
			},
			{
				badgeCount: offerings.filter((o) => !o.active).length,
				filters: [{ field: "active", operator: "eq", value: false }],
				id: "inactive",
				name: t`Inactive`,
			},
		],
		[offerings],
	);

	const offeringColumns = useMemo<StaffColumnDef<TrainingOffering>[]>(
		() => [
			{
				accessor: (o) => o.title,
				aggregation: { kind: "count" },
				id: "title",
				kind: "text",
				label: t`Title`,
				render: (o) => (
					<Text size="sm" truncate>
						<b>{o.title}</b>
					</Text>
				),
			},
			{
				accessor: (o) => o.slug || null,
				id: "slug",
				kind: "text",
				label: t`Slug`,
				render: (o) => (
					<Text
						size="xs"
						c="dimmed"
						truncate
						style={{ fontFamily: "var(--mantine-font-family-monospace)" }}
					>
						{o.slug}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (o) => o.syllabus.join(", ") || null,
				id: "syllabus",
				kind: "text",
				label: t`Syllabus`,
				width: 260,
			},
			{
				accessor: (o) => o.delivery_type,
				groupable: true,
				id: "delivery_type",
				kind: "select",
				label: t`Delivery`,
				options: [
					{ label: t`Online`, value: "online" },
					{ label: t`In person`, value: "in_person" },
					{ label: t`Hybrid`, value: "hybrid" },
					{ label: t`Flex`, value: "flex" },
				],
				render: (o) => (
					<Text size="sm">{trainingDeliveryLabel(o.delivery_type)}</Text>
				),
			},
			{
				accessor: (o) => o.duration_hours,
				align: "right",
				id: "duration_hours",
				kind: "number",
				label: t`Duration`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{`${o.duration_hours} h`}
					</Text>
				),
			},
			{
				accessor: (o) => o.included_participants,
				align: "right",
				id: "included_participants",
				kind: "number",
				label: t`Included seats`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{o.included_participants}
					</Text>
				),
			},
			{
				accessor: (o) => o.base_price_eur,
				align: "right",
				id: "base_price_eur",
				kind: "currency_eur",
				label: t`Base price`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{formatEur(o.base_price_eur)}
					</Text>
				),
			},
			{
				accessor: (o) => o.extra_price_eur,
				align: "right",
				id: "extra_price_eur",
				kind: "currency_eur",
				label: t`Extra seat`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{formatEur(o.extra_price_eur)}
					</Text>
				),
			},
			{
				accessor: (o) => o.validity_days,
				align: "right",
				id: "validity_days",
				kind: "number",
				label: t`Validity`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{t`${o.validity_days}d`}
					</Text>
				),
			},
			{
				accessor: (o) => o.syllabus.length,
				align: "right",
				id: "syllabus_count",
				kind: "number",
				label: t`Modules`,
				render: (o) => (
					<Text size="sm" style={TABULAR}>
						{o.syllabus.length}
					</Text>
				),
			},
			{
				accessor: (o) => o.active,
				groupable: true,
				id: "active",
				kind: "boolean",
				label: t`Status`,
				render: (o) => (
					<Badge color={o.active ? "green" : "gray"} variant="outline">
						{o.active ? t`Active` : t`Inactive`}
					</Badge>
				),
			},
			{
				accessor: (o) => o.id,
				filterable: false,
				hideable: false,
				id: "edit_offering",
				kind: "text",
				label: t`Edit`,
				render: (o) =>
					manage && (
						<ActionIcon
							variant="subtle"
							color="gray"
							size="sm"
							aria-label={t`Edit ${o.title}`}
							onClick={(e) => {
								e.stopPropagation();
								setEditingOffering(o);
								setOfferingModalOpen(true);
							}}
						>
							<PencilSimple size={16} weight="light" />
						</ActionIcon>
					),
				sortable: false,
			},
		],
		[manage],
	);

	const tabs: ReadonlyArray<{
		id: TrainingTabId;
		label: string;
		count?: number;
	}> = [
		{
			count: trainings.length,
			id: "requests",
			label: t`Requests & engagements`,
		},
		{
			count: sessions.length,
			id: "sessions",
			label: t`Sessions & attendance`,
		},
		{
			count: practitioners.length,
			id: "practitioners",
			label: t`Certified hosts & certificates`,
		},
		{
			count: offerings.length,
			id: "offerings",
			label: t`Offerings & curriculum`,
		},
	];

	const primaryAction = !manage ? undefined : activeTab === "sessions" ? (
		<Button
			variant="filled"
			size="xs"
			leftSection={<CalendarPlus size={16} weight="light" />}
			onClick={() => setScheduleSessionOpen(true)}
		>
			<Trans>Schedule session</Trans>
		</Button>
	) : activeTab === "offerings" ? (
		<Button
			variant="filled"
			size="xs"
			leftSection={<Plus size={16} weight="light" />}
			onClick={() => {
				setEditingOffering(null);
				setOfferingModalOpen(true);
			}}
		>
			<Trans>New offering</Trans>
		</Button>
	) : (
		<Button
			variant="filled"
			size="xs"
			leftSection={<Plus size={16} weight="light" />}
			onClick={() => setCreateTrainingOpen(true)}
		>
			<Trans>Create training</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			<StaffPageHeader
				title={t`Training & certificates`}
				description={t`Manage training engagements, cohort sessions, portable host certificates, and course offerings.`}
				primaryAction={primaryAction}
			/>

			<StatStrip ariaLabel={t`Training overview metrics`} items={statItems} />

			<TrendChart
				title={t`Monthly host certificates issued`}
				subtitle={t`Certificates issued across cohort sessions and completed engagements`}
				data={metrics.monthly_issued}
				xKey="month"
				kind="bar"
				format="number"
				height={220}
				emptyMessage={t`No certificates issued yet`}
				series={[{ key: "issued", label: t`Issued`, tone: "primary" }]}
			/>

			<div
				role="tablist"
				aria-label={t`Training workbench sections`}
				className={sectionTabStyles.tabList}
			>
				{tabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						role="tab"
						aria-selected={activeTab === tab.id}
						onClick={() => selectTab(tab.id)}
						className={sectionTabStyles.tab}
					>
						<span>{tab.label}</span>
						{tab.count !== undefined && (
							<span className={sectionTabStyles.count}>{tab.count}</span>
						)}
					</button>
				))}
			</div>

			{activeTab === "requests" && (
				<Stack gap="md">
					<StaffDataView
						objectKey="training"
						urlNamespace={TAB_URL_NAMESPACE.requests}
						quickFilters={[
							{
								clauses: [
									{
										field: "scheduled_at",
										operator: "in_next_days",
										value: 30,
									},
								],
								id: "next-30d",
								label: t`Scheduled in 30 days`,
							},
						]}
						rows={trainings}
						columns={requestColumns}
						getRowId={(r) => r.id}
						presets={requestPresets}
						enableRemoteViews={enableRemoteViews}
						enableCustomFields={enableCustomFields}
						availableLayouts={["table"]}
						csvFilename="training-requests.csv"
						searchPlaceholder={t`Search organisation, requester, or notes...`}
						isLoading={trainingsQuery.isLoading}
						emptyTitle={t`No training requests match`}
						emptyDescription={t`Create a training directly or adjust your filters.`}
					/>
				</Stack>
			)}

			{activeTab === "sessions" && (
				<Stack gap="md">
					<StaffDataView
						objectKey="training_session"
						urlNamespace={TAB_URL_NAMESPACE.sessions}
						quickFilters={[
							{
								clauses: [
									{ field: "starts_at", operator: "in_next_days", value: 30 },
								],
								id: "next-30d",
								label: t`Next 30 days`,
							},
						]}
						rows={sessions}
						columns={sessionColumns}
						getRowId={(s) => s.id}
						presets={sessionPresets}
						enableRemoteViews={enableRemoteViews}
						enableCustomFields={false}
						availableLayouts={["table"]}
						csvFilename="training-sessions.csv"
						searchPlaceholder={t`Search session, trainer, or location...`}
						onRowClick={(s) => setAttendanceSessionId(s.id)}
						isLoading={sessionsQuery.isLoading}
						emptyTitle={t`No cohort sessions scheduled`}
						emptyDescription={t`Schedule a session to track cohort attendance and issue certificates.`}
					/>
				</Stack>
			)}

			{activeTab === "practitioners" && (
				<StaffDataView
					objectKey="practitioner"
					urlNamespace={TAB_URL_NAMESPACE.practitioners}
					rows={practitioners}
					columns={practitionerColumns}
					getRowId={(p) => p.id}
					presets={practitionerPresets}
					enableRemoteViews={enableRemoteViews}
					enableCustomFields={enableCustomFields}
					availableLayouts={["table"]}
					selectable
					bulkActions={manage ? practitionerBulkActions : undefined}
					enableCsvExport
					csvFilename="certified-hosts-certificates.csv"
					searchPlaceholder={t`Search certified host, email, certificate code, or organisation...`}
					onRowClick={(p) => setSelectedCertificateId(p.id)}
					isLoading={practitionersQuery.isLoading}
					emptyTitle={t`No host certificates match`}
					emptyDescription={t`Issue certificates from a cohort session or completed training.`}
				/>
			)}

			{activeTab === "offerings" && (
				<Stack gap="md">
					<StaffDataView
						objectKey="training_offering"
						urlNamespace={TAB_URL_NAMESPACE.offerings}
						rows={offerings}
						columns={offeringColumns}
						getRowId={(o) => o.id}
						presets={offeringPresets}
						enableRemoteViews={enableRemoteViews}
						enableCustomFields={false}
						availableLayouts={["table"]}
						csvFilename="training-offerings.csv"
						searchPlaceholder={t`Search offering title or syllabus...`}
						onRowClick={
							manage
								? (o) => {
										setEditingOffering(o);
										setOfferingModalOpen(true);
									}
								: undefined
						}
						isLoading={offeringsQuery.isLoading}
						emptyTitle={t`No training offerings configured`}
						emptyDescription={t`Create an offering to define pricing, duration, validity, and syllabus.`}
					/>
				</Stack>
			)}

			{/* Modals & attendance SplitDrawer */}
			<CreateTrainingModal
				opened={manage && createTrainingOpen}
				onClose={() => setCreateTrainingOpen(false)}
				orgOptions={knownOrgOptions}
			/>

			<ScheduleSessionModal
				opened={manage && scheduleSessionOpen}
				editingSession={editingSession}
				onClose={() => {
					setScheduleSessionOpen(false);
					setEditingSession(null);
				}}
				offerings={offerings}
			/>

			<SessionAttendanceDrawer
				session={activeSession}
				opened={activeSession !== null}
				onClose={() => setAttendanceSessionId(null)}
				hasPrevious={activeSessionIndex > 0}
				hasNext={
					activeSessionIndex >= 0 && activeSessionIndex < sessions.length - 1
				}
				onPrevious={() => {
					if (activeSessionIndex > 0) {
						setAttendanceSessionId(sessions[activeSessionIndex - 1].id);
					}
				}}
				onNext={() => {
					if (
						activeSessionIndex >= 0 &&
						activeSessionIndex < sessions.length - 1
					) {
						setAttendanceSessionId(sessions[activeSessionIndex + 1].id);
					}
				}}
			/>

			<CertificateDetailDrawer
				license={activeCertificate}
				opened={activeCertificate !== null}
				onClose={() => setSelectedCertificateId(null)}
				hasPrevious={activeCertificateIndex > 0}
				hasNext={
					activeCertificateIndex >= 0 &&
					activeCertificateIndex < practitioners.length - 1
				}
				onPrevious={() => {
					if (activeCertificateIndex > 0) {
						setSelectedCertificateId(
							practitioners[activeCertificateIndex - 1].id,
						);
					}
				}}
				onNext={() => {
					if (
						activeCertificateIndex >= 0 &&
						activeCertificateIndex < practitioners.length - 1
					) {
						setSelectedCertificateId(
							practitioners[activeCertificateIndex + 1].id,
						);
					}
				}}
			/>

			<OfferingModal
				opened={manage && offeringModalOpen}
				offering={editingOffering}
				onClose={() => {
					setOfferingModalOpen(false);
					setEditingOffering(null);
				}}
			/>

			<Modal
				opened={manage && deleteTargetSession !== null}
				onClose={() => setDeleteTargetSession(null)}
				title={t`Delete session`}
				size="sm"
			>
				<Stack gap="md">
					<Text size="sm">
						{deleteTargetSession
							? t`Delete "${deleteTargetSession.title}" and its attendance records? Issued practitioner certificates remain active.`
							: ""}
					</Text>
					<Group justify="flex-start" gap="sm">
						<Button
							variant="filled"
							color="red"
							loading={deleteSessionMutation.isPending}
							onClick={() => {
								if (!deleteTargetSession) return;
								const targetId = deleteTargetSession.id;
								deleteSessionMutation.mutate(targetId, {
									onSuccess: () => {
										if (attendanceSessionId === targetId) {
											setAttendanceSessionId(null);
										}
										setDeleteTargetSession(null);
									},
								});
							}}
						>
							<Trans>Delete session</Trans>
						</Button>
						<Button
							variant="subtle"
							color="gray"
							onClick={() => setDeleteTargetSession(null)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>

			<BulkRevokeModal
				opened={manage && revokeTargets.length > 0}
				count={revokeTargets.length}
				targets={revokeTargets}
				loading={bulkPractitionerMutation.isPending}
				onClose={() => {
					setRevokeTargets([]);
					setClearBulkSelection(null);
				}}
				onConfirm={(reason) => {
					const ids = revokeTargets.map((r) => r.id);
					bulkPractitionerMutation.mutate(
						{
							action: "revoke",
							license_ids: ids,
							reason,
						},
						{
							onSuccess: () => {
								setRevokeTargets([]);
								clearBulkSelection?.();
								setClearBulkSelection(null);
							},
						},
					);
				}}
			/>
		</Stack>
	);
}
