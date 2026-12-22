import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	CloseButton,
	Group,
	Loader,
	Select,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import {
	useDebouncedCallback,
	useDisclosure,
	useDocumentTitle,
	useHotkeys,
	useMediaQuery,
	useWindowEvent,
} from "@mantine/hooks";
import {
	ChartBarIcon,
	CheckIcon,
	MagnifyingGlassIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { useSupportDates } from "../dates";
import { CATEGORY_ORDER, categoryLabel } from "../labels";
import { IdeaBadge } from "../parts";
import {
	type CategoryFilter,
	type InboxFilter,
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
	QUEUES,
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
	WaitClock,
} from "./parts";
import { StaffNewTicketModal } from "./StaffNewTicketModal";
import { TicketState, TicketView } from "./TicketPanes";

const asQueue = (v: string | null): Queue =>
	QUEUES.find((q) => q.value === v)?.value ?? "unassigned";

const CATEGORY_FILTERS: CategoryFilter[] = [...CATEGORY_ORDER, "none"];
const asCategory = (v: string | null): CategoryFilter | "" =>
	CATEGORY_FILTERS.find((c) => c === v) ?? "";
const ANY = "any";

/** The list as the address asks for it: queue, search, organisation and category. */
const filterOf = (params: URLSearchParams): InboxFilter => ({
	category: asCategory(params.get("category")),
	org: params.get("org") ?? "",
	q: params.get("q") ?? "",
	queue: asQueue(params.get("queue")),
});

/** The list's filters as an address query, leaving metrics. */
function listQuery(search: string | URLSearchParams) {
	const keep = new URLSearchParams(search);
	keep.delete("metrics");
	if (keep.get("queue") === "metrics") keep.delete("queue");
	return keep.size ? `?${keep}` : "";
}

const ticketPath = (id: string, search: string) =>
	`/admin/support/${id}${listQuery(search)}`;

type Write = (change: (p: URLSearchParams) => void) => void;

/** The queue a ticket sits in for `me`: a link without one opens there, not in Unassigned. */
const ownQueue = (ticket: StaffTicket, me: string | undefined): Queue => {
	if (ticket.status === "resolved") return "resolved";
	if (!ticket.assignee_user_id) return "unassigned";
	return ticket.assignee_user_id === me ? "mine" : "all";
};

/** A queue alone: a search or an organisation spans every queue, so picking one leaves both. */
const toQueue = (write: Write, v: Queue) =>
	write((p) => {
		p.set("queue", v);
		p.delete("q");
		p.delete("org");
	});

/** What an open queue truly holds; Resolved has no count. */
const openCount = (counts: SupportMetrics | undefined, q: Queue) =>
	q === "resolved" ? undefined : counts?.open[q];

/** What the list is showing: a queue by name, a search, or one organisation. */
const listName = (filter: InboxFilter, orgName: string | undefined) => {
	if (filter.q) return t`Search results`;
	if (filter.org)
		return orgName ? t`Organisation: ${orgName}` : t`Organisation`;
	return QUEUES.find((x) => x.value === filter.queue)?.label() ?? "";
};

/** Staff: every support ticket, as one queue with the open one over it. */
export function InboxPanel() {
	const { data: me, isLoading } = useV2Me();
	// Staff answer at a desk; a phone gets a note instead of the inbox.
	const phone = useMediaQuery("(max-width: 40em)", undefined, {
		getInitialValueInEffect: false,
	});
	if (isLoading) return null;
	if (!me?.is_staff) return <StaffOnlyNotice />;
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
	const list = useInbox(filterOf(params));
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
	// The whole list, filtered to the organisation: its chip says what is shown.
	const showOrg = (org: string) =>
		navigate(`/admin/support?${new URLSearchParams({ org, queue: "all" })}`);
	// Closing the open ticket keeps the queue, search and organisation.
	const closeTo = `/admin/support${listQuery(params)}`;
	const rows = list.data?.tickets ?? [];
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
	const refresh = useRefreshSupport();
	useWindowEvent("focus", refresh);
	// K steps to the next ticket, J to the previous, Esc closes it; text fields, menus and dialogs keep their keys.
	const go = (to: string | null) => (e: KeyboardEvent) => {
		const inside =
			e.target instanceof Element &&
			e.target.closest('[role="dialog"], [role="menu"], [role="listbox"]');
		if (to && !inside) navigate(to);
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
				? [["esc", toggleMetrics, keepDefault]]
				: [],
	);
	const open = !!ticketId && !metrics;
	return (
		<div className={classes.page}>
			<PageHead metrics={metrics} onMetrics={toggleMetrics} />
			<StatStrip />
			<section aria-label={t`Tickets`}>
				<ListView
					key={params.get("org") ?? ""}
					list={list}
					write={write}
					params={params}
				/>
			</section>
			{metrics && (
				<Drawer onClose={toggleMetrics} label={t`All metrics`}>
					<div className={`${classes.drawerHead} ${classes.plainHead}`}>
						<div className={classes.crumbRow}>
							<Title order={4}>
								<Trans>All metrics</Trans>
							</Title>
							<CloseButton
								data-testid="inbox-close-close-button"
								onClick={toggleMetrics}
								aria-label={t`Close`}
							/>
						</div>
					</div>
					<div className={`${classes.scroll} ${classes.metrics}`}>
						<MetricsView />
					</div>
				</Drawer>
			)}
			{open && (
				<Drawer onClose={() => navigate(closeTo)} label={t`Ticket`}>
					{ticket ? (
						<TicketView
							key={ticket.id}
							ticket={ticket}
							closeTo={closeTo}
							prevTo={near(-1)}
							nextTo={near(1)}
							listName={listName(filterOf(params), list.data?.org?.name)}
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
				</Drawer>
			)}
		</div>
	);
}

/** The page's name and what staff do from here. */
function PageHead({
	metrics,
	onMetrics,
}: {
	metrics: boolean;
	onMetrics: () => void;
}) {
	const [opening, open] = useDisclosure(false);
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
			<Group gap="xs" wrap="nowrap">
				<Button
					data-testid="page-head-all-metrics-button"
					variant="subtle"
					leftSection={<ChartBarIcon size={16} />}
					aria-pressed={metrics}
					onClick={onMetrics}
				>
					<Trans>All metrics</Trans>
				</Button>
				<Button
					variant="filled"
					leftSection={<PlusIcon size={16} />}
					onClick={open.open}
					data-testid="support-staff-new-ticket"
				>
					<Trans>New ticket</Trans>
				</Button>
			</Group>
			<StaffNewTicketModal opened={opening} onClose={open.close} />
		</div>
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

/** The queues, the filters and the table of tickets. */
function ListView({
	list,
	params,
	write,
}: {
	list: InboxQuery;
	params: URLSearchParams;
	write: Write;
}) {
	const filter = filterOf(params);
	// The account card's link: one organisation's tickets, open and resolved.
	const { queue, q, org, category } = filter;
	const everywhere = Boolean(q || org);
	const [search, setSearch] = useState(q);
	const writeSearch = useDebouncedCallback(
		(v: string) =>
			write((p) => {
				if (v.trim()) p.set("q", v.trim());
				else p.delete("q");
			}),
		250,
	);
	// Any pending keystroke goes too.
	const pickQueue = (v: Queue) => {
		setSearch("");
		writeSearch("");
		toQueue(write, v);
	};
	const tickets = list.data?.tickets;
	const orgName = list.data?.org?.name;
	return (
		<Stack gap="sm">
			<div className={classes.toolbar}>
				<Queues queue={everywhere ? null : queue} onQueue={pickQueue} />
				<div className={classes.filters}>
					<TextInput
						w={282}
						size="xs"
						classNames={{ input: classes.filterInput }}
						aria-label={t`Search`}
						placeholder={t`Number, subject, organisation, email`}
						leftSection={<MagnifyingGlassIcon size={16} />}
						rightSectionPointerEvents="auto"
						rightSection={
							search ? (
								<CloseButton
									data-testid="list-view-clear-search-close-button"
									size="sm"
									aria-label={t`Clear search`}
									onClick={() => {
										setSearch("");
										writeSearch("");
									}}
								/>
							) : undefined
						}
						value={search}
						onChange={(e) => {
							setSearch(e.currentTarget.value);
							writeSearch(e.currentTarget.value);
						}}
						maxLength={255}
					/>
					<Select
						w={164}
						size="xs"
						classNames={{ input: classes.filterInput }}
						aria-label={t`Filter by category`}
						data={[
							{ label: t`Any category`, value: ANY },
							...CATEGORY_ORDER.map((c) => ({
								label: categoryLabel(c),
								value: c,
							})),
							{ label: t`Not set`, value: "none" },
						]}
						value={category || ANY}
						onChange={(v) =>
							write((p) => {
								const c = asCategory(v);
								if (c) p.set("category", c);
								else p.delete("category");
							})
						}
						allowDeselect={false}
						comboboxProps={{ position: "bottom-end", width: 200 }}
						data-testid="support-category-filter"
					/>
					{org && (
						<span className={classes.orgChip} data-testid="support-inbox-org">
							{orgName ? (
								<Trans>Organisation: {orgName}</Trans>
							) : (
								<Trans>Organisation</Trans>
							)}
							<CloseButton
								data-testid="list-view-clear-organisation-close-button"
								size="sm"
								onClick={() => write((p) => p.delete("org"))}
								aria-label={t`Clear organisation`}
							/>
						</span>
					)}
				</div>
			</div>
			{q ? (
				<span className={classes.scopeNote}>
					<Trans>Results in all tickets, open and resolved.</Trans>
				</span>
			) : (
				org && (
					<span className={classes.scopeNote}>
						<Trans>All tickets of this organisation, open and resolved.</Trans>
					</span>
				)
			)}
			<div className={classes.table}>
				<div className={classes.grid}>
					<ListState list={list} />
					{tickets && tickets.length > 0 && (
						<Table list={list} tickets={tickets} filter={filter} />
					)}
				</div>
			</div>
		</Stack>
	);
}

/** The queues with their counts, as one segmented control over the table. */
function Queues({
	queue,
	onQueue,
}: {
	/** Null while a search or an organisation spans every queue. */
	queue: Queue | null;
	onQueue: (q: Queue) => void;
}) {
	const { data: counts } = useSupportMetrics();
	return (
		<nav className={classes.queues} aria-label={t`Views`}>
			{QUEUES.map((x) => {
				const n = openCount(counts, x.value);
				return (
					<button
						key={x.value}
						type="button"
						className={classes.queue}
						aria-pressed={queue === x.value}
						onClick={() => onQueue(x.value)}
						data-testid="support-queue"
					>
						{x.value === "resolved" && (
							<CheckIcon
								size={16}
								className={classes.queueCheck}
								aria-hidden="true"
							/>
						)}
						{x.label()}
						{n !== undefined && <span className={classes.count}>{n}</span>}
					</button>
				);
			})}
		</nav>
	);
}

/** The list as a table of single-line rows, with how much of it is shown. */
function Table({
	list,
	tickets,
	filter,
}: {
	list: InboxQuery;
	tickets: InboxListRow[];
	filter: InboxFilter;
}) {
	const now = useNow();
	const { data: counts } = useSupportMetrics();
	const shown = tickets.length;
	// An open queue knows its true count; a search, a filter or Resolved gives a floor.
	const whole =
		filter.q || filter.org || filter.category
			? undefined
			: openCount(counts, filter.queue);
	const total = whole ?? `${shown}${list.data?.more ? "+" : ""}`;
	return (
		<>
			<div className={classes.columns} aria-hidden="true">
				<span>
					<Trans>No.</Trans>
				</span>
				<span>
					<Trans>Ticket</Trans>
				</span>
				<span>
					<Trans>Organisation</Trans>
				</span>
				<span className={classes.categoryCell}>
					<Trans>Category</Trans>
				</span>
				<span>
					<Trans>Status</Trans>
				</span>
				<span>
					<Trans>Waiting</Trans>
				</span>
				<span>
					<Trans>Assignee</Trans>
				</span>
			</div>
			<ul className={classes.rows}>
				{tickets.map((row) => (
					<TableRow key={row.id} row={row} now={now} />
				))}
			</ul>
			{list.isFetchNextPageError && (
				<div className={classes.listState}>
					<ErrorNotice
						error={list.error}
						onRetry={() => list.fetchNextPage()}
						inSupport
					/>
				</div>
			)}
			<div className={classes.footer}>
				<span>
					<Trans>
						Showing {shown} of {total} tickets
					</Trans>
				</span>
				{list.hasNextPage && (
					<Button
						data-testid="table-show-more-button"
						variant="default"
						size="xs"
						loading={list.isFetchingNextPage}
						onClick={() => list.fetchNextPage()}
					>
						<Trans>Show more</Trans>
					</Button>
				)}
			</div>
		</>
	);
}

function TableRow({ row, now }: { row: InboxListRow; now: number }) {
	const { ticketId } = useParams();
	const { search } = useLocation();
	const last = row.last_message;
	return (
		<li>
			<I18nLink
				to={ticketPath(row.id, search)}
				className={classes.rowLink}
				aria-current={row.id === ticketId ? "page" : undefined}
				title={
					last
						? last.visibility === "internal_note"
							? t`Note: ${last.body}`
							: last.body
						: undefined
				}
				data-testid="support-inbox-row"
			>
				<Text size="xs" c="dimmed">
					#{row.number}
				</Text>
				<span className={classes.ticketCell}>
					<IdeaBadge kind={row.kind} />
					<Text
						size="sm"
						c={row.status === "resolved" ? "dimmed" : undefined}
						data-testid="support-inbox-subject"
						className={`${classes.truncate} ${classes.rowSubject}`}
					>
						{row.subject}
					</Text>
					<Text
						size="xs"
						c="dimmed"
						className={`${classes.truncate} ${classes.rowWho}`}
						data-testid="support-inbox-who"
					>
						{requesterLabel(row)}
					</Text>
				</span>
				<Text
					size="xs"
					className={classes.truncate}
					data-testid="support-inbox-place"
				>
					{placeLabel(row)}
				</Text>
				<Text
					size="xs"
					c={row.category ? undefined : "dimmed"}
					className={`${classes.truncate} ${classes.categoryCell}`}
					data-testid="support-inbox-category"
				>
					{row.category ? categoryLabel(row.category) : t`Not set`}
				</Text>
				<span className={classes.cell}>
					<StaffStatusMark row={row} />
				</span>
				<When row={row} now={now} />
				<span className={classes.cell}>
					<AssigneeMark row={row} />
				</span>
			</I18nLink>
		</li>
	);
}

// A waiting ticket shows how long it has waited; any other when it last moved.
function When({ row, now }: { row: InboxListRow; now: number }) {
	const dates = useSupportDates();
	return row.waiting_since ? (
		<WaitClock since={row.waiting_since} now={now} />
	) : (
		<Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
			{dates.short(row.updated_at)}
		</Text>
	);
}

/** The list while it loads, fails or holds nothing. */
function ListState({ list }: { list: InboxQuery }) {
	return (
		<>
			{list.isLoading && <Loader size="sm" m="md" />}
			{list.error && !list.isFetchNextPageError && (
				<div className={classes.listState}>
					<ErrorNotice
						error={list.error}
						onRetry={() => list.refetch()}
						inSupport
					/>
				</div>
			)}
			{list.data?.tickets.length === 0 && (
				<Text size="sm" c="dimmed" className={classes.listState}>
					<Trans>No tickets here.</Trans>
				</Text>
			)}
		</>
	);
}
