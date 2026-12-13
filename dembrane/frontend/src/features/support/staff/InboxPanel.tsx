import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	CloseButton,
	Group,
	SimpleGrid,
	Skeleton,
	Stack,
	Tabs,
	Text,
	Title,
} from "@mantine/core";
import {
	useDebouncedValue,
	useDisclosure,
	useDocumentTitle,
	useHotkeys,
	useMediaQuery,
	useWindowEvent,
} from "@mantine/hooks";
import { ChartBarIcon, PlusIcon } from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { MeterList, TrendChart } from "@/features/staff/charts";
import { StaffI18n } from "@/features/staff/i18n";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	resolveSupportLanguage,
	SlaCountdownBadge,
	type TicketMeta,
	useTicketsMetaBatch,
} from "@/features/staff/support-enhancements";
import {
	DateCell,
	EmptyCell,
	type QuickFilterDef,
	type SavedViewPreset,
	SelectCell,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { CATEGORY_ORDER, categoryLabel } from "../labels";
import {
	type InboxListRow,
	type InboxQuery,
	type Queue,
	type StaffTicket,
	type SupportMetrics,
	useInbox,
	useRefreshSupport,
	useStaffTicket,
	useSupportMetrics,
} from "./api";
import classes from "./inbox.module.css";
import {
	humanDuration,
	minutesSince,
	placeLabel,
	requesterLabel,
	waitColor,
} from "./labels";
import { MetricsView } from "./MetricsView";
import {
	AssigneeMark,
	Drawer,
	QuietError,
	StaffStatusMark,
	useNow,
} from "./parts";
import { StaffNewTicketModal } from "./StaffNewTicketModal";
import { TicketState, TicketView } from "./TicketPanes";

/** The list's own address keys, so they never meet the page's `view` tab or `org`. */
const NS = "inbox";
const VIEW_PARAM = `${NS}.view`;
const SEARCH_PARAM = `${NS}.q`;

type PresetId =
	| "open"
	| "waiting_on_dembrane"
	| "waiting_on_customer"
	| "closed"
	| "all";

/** Each preset: its name, the server queue that holds it, and the status it keeps. */
const PRESETS: {
	id: PresetId;
	name: () => string;
	queue: Queue | null;
	keeps: (row: InboxListRow) => boolean;
	count?: (open: SupportMetrics["open"]) => number;
}[] = [
	{
		count: (o) => o.all,
		id: "open",
		keeps: (r) => r.status !== "resolved",
		name: () => t`Open / Active`,
		queue: "all",
	},
	{
		count: (o) => o.waiting_on_dembrane,
		id: "waiting_on_dembrane",
		keeps: (r) => r.status === "waiting_on_dembrane",
		name: () => t`Waiting on dembrane`,
		queue: "waiting_on_dembrane",
	},
	{
		count: (o) => o.answered,
		id: "waiting_on_customer",
		keeps: (r) => r.status === "waiting_on_customer" && r.scope !== "internal",
		name: () => t`Waiting on customer`,
		queue: "answered",
	},
	{
		id: "closed",
		keeps: (r) => r.status === "resolved",
		name: () => t`Closed`,
		queue: "resolved",
	},
	// No server queue holds every ticket: All reads the open and the resolved lists together.
	{ id: "all", keeps: () => true, name: () => t`All`, queue: null },
];

/** The address's preset; an organisation's link without one shows all its tickets. */
const presetOf = (params: URLSearchParams) =>
	PRESETS.find(
		(p) => p.id === (params.get(VIEW_PARAM) ?? (params.get("org") && "all")),
	) ?? PRESETS[0];
const ALL_VIEW = { activeViewId: "all" };

/** The list's filters as an address query, leaving metrics. */
function listQuery(search: string | URLSearchParams) {
	const keep = new URLSearchParams(search);
	keep.delete("metrics");
	if (keep.get("queue") === "metrics") keep.delete("queue");
	return keep.size ? `?${keep}` : "";
}

const ticketPath = (id: string, search: string) =>
	`/staff/support/${id}${listQuery(search)}`;

/** The queue a ticket sits in for `me`: a link without one opens there, not in Unassigned. */
const ownQueue = (ticket: StaffTicket, me: string | undefined): Queue => {
	if (ticket.status === "resolved") return "resolved";
	if (!ticket.assignee_user_id) return "unassigned";
	return ticket.assignee_user_id === me ? "mine" : "all";
};

type Write = (change: (p: URLSearchParams) => void) => void;

// Loaded with its tab, so the inbox itself never waits on the automations code.
const WorkflowAutomationsSection = lazy(() =>
	import("@/features/staff/automations").then((m) => ({
		default: m.WorkflowAutomationsSection,
	})),
);

type InboxView = "inbox" | "insights" | "automations";
const asInboxView = (v: string | null): InboxView =>
	v === "insights" || v === "automations" ? v : "inbox";

const byUpdated = (a: InboxListRow, b: InboxListRow) =>
	b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id);

/** Staff: every support ticket, as one queue with the open one over it. */
export function InboxPanel() {
	const { data: me, isLoading } = useV2Me();
	// Staff answer at a desk; a phone gets a note instead of the inbox.
	const phone = useMediaQuery("(max-width: 40em)", undefined, {
		getInitialValueInEffect: false,
	});
	if (isLoading) return null;
	if (!me?.is_staff || !me.staff_policies?.includes("staff:support"))
		return <StaffOnlyNotice />;
	return phone ? (
		<Stack gap="md">
			<Title order={2}>
				<Trans>Support</Trans>
			</Title>
			<Text size="sm" c="dimmed">
				<Trans>Open Support on a computer to answer tickets.</Trans>
			</Text>
		</Stack>
	) : (
		<Inbox />
	);
}

function Inbox() {
	const { ticketId } = useParams();
	const [params, setParams] = useSearchParams();
	const navigate = useI18nNavigate();
	const preset = presetOf(params);
	// Older links searched with `q`: the view's search box takes it over.
	const legacyQ = params.get("q");
	useEffect(() => {
		if (legacyQ === null) return;
		setParams(
			(p) => {
				if (!p.has(SEARCH_PARAM)) p.set(SEARCH_PARAM, legacyQ);
				p.delete("q");
				return p;
			},
			{ replace: true },
		);
	}, [legacyQ, setParams]);
	const org = params.get("org") ?? "";
	// The view's search box writes every keystroke; the server hears it once typing pauses.
	const [q] = useDebouncedValue((params.get(SEARCH_PARAM) ?? "").trim(), 250);
	// A search or an organisation looks through every ticket on the server; the preset then keeps its status.
	const everywhere = Boolean(q || org);
	const list = useInbox({
		category: "",
		org,
		q,
		queue: everywhere ? "all" : (preset.queue ?? "all"),
	});
	const resolved = useInbox(
		{ category: "", org: "", q: "", queue: "resolved" },
		!everywhere && preset.queue === null,
	);
	const both = !everywhere && preset.queue === null;
	const lists = both ? [list, resolved] : [list];
	const write: Write = (change) =>
		setParams(
			(p) => {
				change(p);
				return p;
			},
			{ replace: true },
		);
	// Older links asked for metrics as a queue.
	const metrics = params.has("metrics") || params.get("queue") === "metrics";
	const { automations } = useStaffPermissions();
	const requestedView = asInboxView(params.get("view"));
	const view =
		requestedView === "automations" && !automations ? "inbox" : requestedView;
	const toggleMetrics = () =>
		write((p) => {
			if (metrics) p.delete("metrics");
			else p.set("metrics", "1");
			if (p.get("queue") === "metrics") p.delete("queue");
		});
	const {
		data: ticket,
		isLoading,
		error,
		refetch,
	} = useStaffTicket(ticketId ?? "", !!ticketId);
	const { data: me } = useV2Me();
	// Bell and email links name no queue: the list and the crumb follow the ticket's own.
	const linkQueue =
		ticket && ticket.id === ticketId && me
			? ownQueue(ticket, me.directus_user_id)
			: null;
	const named = ["queue", "q", "org"].some((k) => params.has(k));
	useEffect(() => {
		if (!linkQueue || named) return;
		setParams(
			(p) => {
				p.set("queue", linkQueue);
				return p;
			},
			{ replace: true },
		);
	}, [linkQueue, named, setParams]);
	useDocumentTitle(
		ticket && ticketId
			? `#${ticket.number} ${ticket.subject} | dembrane`
			: t`Support | dembrane`,
	);
	// Every ticket of the organisation, open and resolved: its chip says what is shown.
	const showOrg = (id: string) =>
		navigate(
			`/staff/support?${new URLSearchParams({ org: id, [VIEW_PARAM]: "all" })}`,
		);
	// Closing the open ticket keeps the preset, search and organisation.
	const closeTo = `/staff/support${listQuery(params)}`;
	const loaded = useMemo(() => {
		if (!both) return list.data?.tickets ?? [];
		const seen = new Set<string>();
		return [...(list.data?.tickets ?? []), ...(resolved.data?.tickets ?? [])]
			.filter((r) => !seen.has(r.id) && !!seen.add(r.id))
			.sort(byUpdated);
	}, [both, list.data, resolved.data]);
	const rows = useMemo(() => loaded.filter(preset.keeps), [loaded, preset]);
	const { data: meta } = useTicketsMetaBatch(loaded.map((r) => r.id));
	const ids = rows.map((r) => r.id);
	const at = ids.indexOf(ticketId ?? "");
	// The list as it last showed the open ticket, so stepping keeps its place once the ticket leaves.
	const shown = useRef<string[]>([]);
	useEffect(() => {
		if (at >= 0) shown.current = ids;
	});
	// The nearest still-listed ticket that way in that list; null when none or never listed.
	const near = (step: 1 | -1) => {
		const order = at >= 0 ? ids : shown.current;
		const i = order.indexOf(ticketId ?? "");
		const side = step > 0 ? order.slice(i + 1) : order.slice(0, i).reverse();
		const to = i < 0 ? undefined : side.find((x) => ids.includes(x));
		return to ? ticketPath(to, params.toString()) : null;
	};
	const openNext = () => navigate(near(1) ?? near(-1) ?? closeTo);
	const refresh = useRefreshSupport();
	useWindowEvent("focus", refresh);
	// K steps to the next ticket, J to the previous, Esc closes it; text fields, menus and dialogs keep their keys.
	const isInsideOverlay = (e: KeyboardEvent) =>
		e.target instanceof Element &&
		Boolean(
			e.target.closest('[role="dialog"], [role="menu"], [role="listbox"]'),
		);
	const go = (to: string | null) => (e: KeyboardEvent) => {
		if (to && !isInsideOverlay(e)) navigate(to);
	};
	const closeMetrics = (e: KeyboardEvent) => {
		if (!isInsideOverlay(e)) toggleMetrics();
	};
	const keepDefault = { preventDefault: false };
	useHotkeys(
		ticketId
			? [
					["k", go(near(1)), keepDefault],
					["j", go(near(-1)), keepDefault],
					["esc", go(closeTo), keepDefault],
				]
			: metrics
				? [["esc", closeMetrics, keepDefault]]
				: [],
	);
	const orgName = list.data?.org?.name;
	const listName = q
		? t`Search results`
		: org
			? orgName
				? t`Organisation: ${orgName}`
				: t`Organisation`
			: preset.name();
	const open = !!ticketId && !metrics;
	if (open) {
		return (
			<div
				className={classes.workspacePage}
				data-testid="support-ticket-workspace"
			>
				{ticket ? (
					<TicketView
						key={ticket.id}
						ticket={ticket}
						closeTo={closeTo}
						prevTo={near(-1)}
						nextTo={near(1)}
						onNext={openNext}
						listName={listName}
						onOrg={showOrg}
						ticketPath={(id) => ticketPath(id, params.toString())}
					/>
				) : (
					<TicketState
						isLoading={isLoading}
						error={error}
						retry={() => refetch()}
						closeTo={closeTo}
					/>
				)}
			</div>
		);
	}
	return (
		<div className={classes.page}>
			<PageHead metrics={metrics} onMetrics={toggleMetrics} />
			<StatStrip />
			<Tabs
				value={view}
				onChange={(v) =>
					write((p) => {
						if (asInboxView(v) === "inbox") p.delete("view");
						else p.set("view", asInboxView(v));
					})
				}
				keepMounted={false}
			>
				<Tabs.List>
					<Tabs.Tab value="inbox">
						<Trans>Inbox</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="insights">
						<Trans>Insights</Trans>
					</Tabs.Tab>
					{automations && (
						<Tabs.Tab value="automations">
							<Trans>Automations</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>
				<Tabs.Panel value="inbox" pt="md">
					<section aria-label={t`Tickets`}>
						<TicketList
							lists={lists}
							rows={rows}
							meta={meta}
							org={org}
							orgName={orgName}
							onClearOrg={() => write((p) => p.delete("org"))}
						/>
					</section>
				</Tabs.Panel>
				<Tabs.Panel value="insights" pt="md">
					<SupportInsights onOrg={showOrg} />
				</Tabs.Panel>
				{automations && (
					<Tabs.Panel value="automations" pt="md">
						<Suspense fallback={<Skeleton h={240} />}>
							<WorkflowAutomationsSection domain="support" />
						</Suspense>
					</Tabs.Panel>
				)}
			</Tabs>
			{metrics && (
				<Drawer onClose={toggleMetrics} label={t`All metrics`}>
					<div className={`${classes.drawerHead} ${classes.plainHead}`}>
						<div className={classes.crumbRow}>
							<Title order={4}>
								<Trans>All metrics</Trans>
							</Title>
							<CloseButton onClick={toggleMetrics} aria-label={t`Close`} />
						</div>
					</div>
					<div className={`${classes.scroll} ${classes.metrics}`}>
						<MetricsView />
					</div>
				</Drawer>
			)}
		</div>
	);
}

/** The page's name and the metrics it opens. */
function PageHead({
	metrics,
	onMetrics,
}: {
	metrics: boolean;
	onMetrics: () => void;
}) {
	return (
		<div className={classes.head}>
			<div className={classes.headText}>
				<Title order={2}>
					<Trans>Support</Trans>
				</Title>
				<Text size="sm" c="dimmed">
					<Trans>Every customer question, across organisations.</Trans>
				</Text>
			</div>
			<Button
				variant="subtle"
				leftSection={<ChartBarIcon size={16} />}
				aria-pressed={metrics}
				onClick={onMetrics}
			>
				<Trans>All metrics</Trans>
			</Button>
		</div>
	);
}

/** Who resolves the tickets, which organisations raise them, and how the SLA holds. */
function SupportInsights({ onOrg }: { onOrg: (org: string) => void }) {
	const { data, error, refetch } = useSupportMetrics();
	if (!data && error)
		return (
			<QuietError onRetry={() => refetch()}>
				<Trans>The insights did not load.</Trans>
			</QuietError>
		);
	if (!data) return <Skeleton h={240} />;
	const byStaff = [...(data.by_staff ?? [])].sort(
		(a, b) => b.resolved_count - a.resolved_count,
	);
	const byOrg = [...(data.by_org ?? [])]
		.sort((a, b) => b.total_tickets - a.total_tickets)
		.slice(0, 10);
	const trend = [...(data.sla_trend ?? [])]
		.sort((a, b) => a.month.localeCompare(b.month))
		.map(({ month, met, breached }) => ({ breached, met, month }));
	const reply = (m: number | null) =>
		m == null ? t`No first replies` : t`First reply in ${humanDuration(m)}`;
	return (
		<Stack gap="lg" data-testid="support-insights">
			<SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
				<MeterList
					title={t`Tickets resolved by staff member`}
					emptyMessage={t`No resolved tickets in this period.`}
					items={byStaff.map((row) => ({
						hint: t`${row.open_count} open, ${reply(row.avg_first_reply_minutes)}`,
						id: row.staff_user_id ?? "unassigned",
						label: row.staff_name,
						value: row.resolved_count,
					}))}
				/>
				<MeterList
					title={t`Tickets by organisation`}
					emptyMessage={t`No tickets in this period.`}
					items={byOrg.map(
						({
							org_id,
							org_name,
							open_tickets,
							breached_sla,
							total_tickets,
						}) => ({
							hint:
								breached_sla === 1
									? t`${open_tickets} open, 1 SLA breach`
									: t`${open_tickets} open, ${breached_sla} SLA breaches`,
							id: org_id ?? "none",
							label: org_name,
							// Opens the inbox filtered to that organisation.
							onClick: org_id ? () => onOrg(org_id) : undefined,
							tone: breached_sla > 0 ? "danger" : "primary",
							value: total_tickets,
						}),
					)}
				/>
			</SimpleGrid>
			<TrendChart
				title={t`SLA compliance`}
				subtitle={t`Tickets that met or breached their SLA, per month.`}
				data={trend}
				xKey="month"
				kind="bar"
				series={[
					{ key: "met", label: t`Met`, tone: "positive" },
					{ key: "breached", label: t`Breached`, tone: "danger" },
				]}
				emptyMessage={t`No SLA history yet.`}
			/>
		</Stack>
	);
}

/** Open work and this month's pace, in one strip of five. */
function StatStrip() {
	const { data, error, refetch } = useSupportMetrics();
	const now = useNow();
	const month = data?.months[0];
	const oldest = data?.open.oldest_waiting_since;
	const waited = oldest ? minutesSince(oldest, now) : null;
	const median = (m: number | null | undefined) =>
		m == null ? t`None` : humanDuration(m);
	// The queues' counts come from the same request, so this line speaks for them too.
	if (!data && error)
		return (
			<div className={`${classes.stats} ${classes.statsError}`}>
				<QuietError onRetry={() => refetch()}>
					<Trans>The counts did not load.</Trans>
				</QuietError>
			</div>
		);
	return (
		<div className={classes.stats}>
			<Stat label={t`Open`} value={data?.open.all} dot="var(--app-action)" />
			<Stat
				label={t`Unassigned`}
				value={data?.open.unassigned}
				dot="var(--app-muted)"
			/>
			<Stat
				label={t`Oldest waiting`}
				value={data && (waited === null ? t`None` : humanDuration(waited))}
				dot={waited === null ? "var(--app-success)" : waitColor(waited)}
				color={waited === null ? undefined : waitColor(waited)}
				testId="support-oldest-waiting"
			/>
			<Stat
				label={t`First reply this month`}
				value={data && median(month?.median_first_response_minutes)}
				dot="var(--app-success)"
			/>
			<Stat
				label={t`Resolve this month`}
				value={data && median(month?.median_resolve_minutes)}
				dot="var(--app-success)"
			/>
		</div>
	);
}

function Stat({
	label,
	value,
	dot,
	color,
	testId,
}: {
	label: string;
	value: string | number | undefined;
	dot: string;
	color?: string;
	testId?: string;
}) {
	return (
		<div className={classes.stat} data-testid={testId}>
			<span className={classes.statLabel}>
				<span className={classes.dot} style={{ background: dot }} />
				{label}
			</span>
			<span className={classes.statValue} style={{ color }}>
				{value ?? " "}
			</span>
		</div>
	);
}

type TicketRow = InboxListRow & {
	subject_en?: string | null;
	detected_language_code?: string | null;
	locale?: string | null;
};

const PRIORITY_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Urgent", value: "urgent" },
	{ color: "limeYellow", label: "High", value: "high" },
	{ color: "primary", label: "Normal", value: "normal" },
	{ color: "gray", label: "Low", value: "low" },
];

const STATUS_OPTIONS: SelectOption[] = [
	{ label: "Waiting on dembrane", value: "waiting_on_dembrane" },
	{ label: "Waiting on customer", value: "waiting_on_customer" },
	{ label: "Resolved", value: "resolved" },
];

/** The English subject of a ticket written in another language, else its own. */
const subjectOf = (row: TicketRow) => {
	const lang = resolveSupportLanguage(row.detected_language_code ?? row.locale);
	const english = lang && lang.code !== "en" ? row.subject_en?.trim() : "";
	return english || row.subject;
};

const SNOOZE_CLAUSE_ID = "qf:hide_snoozed:0";

/** The loaded tickets of the preset as one Objects table, with the organisation and paging around it. */
function TicketList({
	lists,
	rows,
	meta,
	org,
	orgName,
	onClearOrg,
}: {
	lists: InboxQuery[];
	rows: InboxListRow[];
	meta: Record<string, TicketMeta> | undefined;
	org: string;
	orgName: string | undefined;
	onClearOrg: () => void;
}) {
	const navigate = useI18nNavigate();
	const { search } = useLocation();
	const { data: me } = useV2Me();
	const { data: counts } = useSupportMetrics();
	const [creating, create] = useDisclosure(false);
	const canCreate = useStaffPermissions().write("staff:support");
	const now = useNow();
	const meId = me?.directus_user_id ?? "";

	const presets = useMemo<SavedViewPreset[]>(
		() =>
			PRESETS.map((p) => ({
				badgeCount: counts && p.count ? p.count(counts.open) : undefined,
				// Waiting on dembrane hides snoozed tickets until they wake, as the queue always has.
				filters:
					p.id === "waiting_on_dembrane"
						? [
								{
									field: "snoozed",
									id: SNOOZE_CLAUSE_ID,
									operator: "eq",
									value: false,
								},
							]
						: undefined,
				id: p.id,
				name: p.name(),
			})),
		[counts],
	);

	const quickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "assignee_id", operator: "is_empty" }],
				id: "unassigned",
				label: t`Unassigned`,
			},
			{
				clauses: [{ field: "assignee_id", operator: "eq", value: meId }],
				id: "mine",
				label: t`Mine`,
			},
			{
				clauses: [{ field: "snoozed", operator: "eq", value: false }],
				id: "hide_snoozed",
				label: t`Hide snoozed`,
			},
		],
		[meId],
	);

	const columns = useMemo<StaffColumnDef<TicketRow>[]>(() => {
		const snoozed = (row: TicketRow) => {
			const until = meta?.[row.id]?.snoozed_until;
			const at = until ? Date.parse(until) : Number.NaN;
			return !Number.isNaN(at) && at > now;
		};
		return [
			{
				accessor: (row) => row.number,
				align: "right",
				id: "number",
				kind: "number",
				label: t`Number`,
				minWidth: 104,
				render: (row) => (
					<Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
						#{row.number}
					</Text>
				),
				width: 104,
			},
			{
				accessor: subjectOf,
				id: "subject",
				isPrimary: true,
				kind: "text",
				label: t`Subject`,
				minWidth: 220,
				render: (row) => (
					<Group
						gap={8}
						wrap="nowrap"
						miw={0}
						title={
							row.last_message?.visibility === "public"
								? row.last_message.body
								: undefined
						}
						data-testid="support-inbox-row"
					>
						{row.waiting_since && (
							<span
								className={classes.dot}
								role="img"
								aria-label={t`Waiting on dembrane`}
								style={{ background: "var(--app-action)" }}
								data-testid="support-inbox-unread"
							/>
						)}
						<Text
							size="sm"
							truncate
							c={row.status === "resolved" ? "dimmed" : undefined}
							data-testid="support-inbox-subject"
						>
							{subjectOf(row)}
						</Text>
					</Group>
				),
				width: 320,
			},
			{
				accessor: placeLabel,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (row) =>
					placeLabel(row) ? (
						<Text size="sm" truncate data-testid="support-inbox-place">
							{placeLabel(row)}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 180,
			},
			{
				accessor: requesterLabel,
				id: "requester",
				kind: "text",
				label: t`Requester`,
				render: (row) => (
					<Text size="sm" truncate data-testid="support-inbox-who">
						{requesterLabel(row)}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) => <StaffStatusMark row={row} />,
				width: 184,
			},
			{
				accessor: (row) => meta?.[row.id]?.priority ?? null,
				groupable: true,
				id: "priority",
				kind: "select",
				label: t`Priority`,
				options: PRIORITY_OPTIONS,
				render: (row) => (
					<SelectCell
						value={meta?.[row.id]?.priority}
						options={PRIORITY_OPTIONS}
					/>
				),
				width: 110,
			},
			{
				accessor: (row) => row.category,
				groupable: true,
				id: "category",
				kind: "select",
				label: t`Category`,
				options: CATEGORY_ORDER.map((c) => ({
					label: categoryLabel(c),
					value: c,
				})),
				render: (row) =>
					row.category ? (
						<Text size="sm" truncate data-testid="support-inbox-category">
							{categoryLabel(row.category)}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 140,
			},
			{
				accessor: (row) => meta?.[row.id]?.sla_due_at ?? null,
				id: "sla",
				kind: "date",
				label: t`SLA`,
				render: (row) => {
					const m = meta?.[row.id];
					return m ? (
						<StaffI18n fallback={null}>
							<SlaCountdownBadge
								slaDueAt={m.sla_due_at}
								snoozedUntil={m.snoozed_until}
								status={row.status}
								now={new Date(now)}
							/>
						</StaffI18n>
					) : (
						<EmptyCell />
					);
				},
				width: 140,
			},
			{
				accessor: (row) => row.assignee_name,
				groupable: true,
				id: "assignee",
				kind: "text",
				label: t`Assignee`,
				render: (row) => <AssigneeMark row={row} />,
				width: 170,
			},
			{
				accessor: (row) => row.updated_at,
				id: "updated",
				kind: "date",
				label: t`Updated`,
				render: (row) => <DateCell value={row.updated_at} />,
				width: 120,
			},
			// Hidden, for search and the quick filters: everything the server matches, and who holds it.
			{
				accessor: (row) =>
					[
						`#${row.number}`,
						row.subject,
						row.org_name,
						row.requester_name,
						row.requester_email,
					]
						.filter(Boolean)
						.join(" "),
				defaultHidden: true,
				filterable: false,
				id: "search_text",
				kind: "text",
				label: t`Search text`,
				width: 200,
			},
			{
				accessor: (row) => row.assignee_user_id,
				defaultHidden: true,
				id: "assignee_id",
				kind: "text",
				label: t`Assignee ID`,
				width: 200,
			},
			{
				accessor: snoozed,
				defaultHidden: true,
				id: "snoozed",
				kind: "boolean",
				label: t`Snoozed`,
				width: 100,
			},
		];
	}, [meta, now]);

	const failed = lists.find((l) => l.error && !l.isFetchNextPageError);
	const pageFailed = lists.find((l) => l.isFetchNextPageError);
	const more = lists.filter((l) => l.hasNextPage);
	const total = `${rows.length}${more.length > 0 ? "+" : ""}`;
	return (
		<Stack gap="sm">
			{org && (
				<Group gap="sm">
					<span className={classes.orgChip} data-testid="support-inbox-org">
						{orgName ? (
							<Trans>Organisation: {orgName}</Trans>
						) : (
							<Trans>Organisation</Trans>
						)}
						<CloseButton
							size="sm"
							onClick={onClearOrg}
							aria-label={t`Clear organisation`}
						/>
					</span>
					<span className={classes.scopeNote}>
						<Trans>All tickets of this organisation, open and resolved.</Trans>
					</span>
				</Group>
			)}
			{failed && (
				<ErrorNotice
					error={failed.error}
					onRetry={() => failed.refetch()}
					inSupport
				/>
			)}
			<StaffDataView<TicketRow>
				objectKey="support_inbox"
				urlNamespace={NS}
				enableRemoteViews={false}
				defaultState={org ? ALL_VIEW : undefined}
				rows={rows}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				quickFilters={quickFilters}
				isLoading={lists.some((l) => l.isLoading)}
				onRowClick={(row) => navigate(ticketPath(row.id, search))}
				searchPlaceholder={t`Number, subject, organisation, email`}
				csvFilename="support-tickets.csv"
				emptyTitle={t`No tickets here.`}
				emptyDescription={t`Tickets in this view will appear here.`}
				primaryAction={
					canCreate && (
						<Button
							size="xs"
							variant="filled"
							leftSection={<PlusIcon size={16} />}
							onClick={create.open}
							data-testid="support-staff-new-ticket"
						>
							<Trans>New ticket</Trans>
						</Button>
					)
				}
			/>
			{canCreate && (
				<StaffNewTicketModal opened={creating} onClose={create.close} />
			)}
			{pageFailed && (
				<ErrorNotice
					error={pageFailed.error}
					onRetry={() => pageFailed.fetchNextPage()}
					inSupport
				/>
			)}
			<Group justify="space-between">
				<Text size="xs" c="dimmed">
					<Trans>Showing {total} tickets</Trans>
				</Text>
				{more.length > 0 && (
					<Button
						variant="default"
						size="xs"
						loading={more.some((l) => l.isFetchingNextPage)}
						onClick={() => {
							for (const l of more) l.fetchNextPage();
						}}
					>
						<Trans>Show more</Trans>
					</Button>
				)}
			</Group>
		</Stack>
	);
}
