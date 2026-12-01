import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	CloseButton,
	Group,
	Loader,
	Menu,
	Select,
	Stack,
	Text,
	TextInput,
	Title,
	UnstyledButton,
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
	CaretDownIcon,
	ChartBarIcon,
	MagnifyingGlassIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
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
	QuietError,
	StaffStatusBadge,
	useNow,
	WaitClock,
} from "./parts";
import { StaffNewTicketModal } from "./StaffNewTicketModal";
import { Conversation, TicketInfo, TicketState } from "./TicketPanes";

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

/** Staff: every support ticket, as queue, conversation and details side by side. */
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
			<Title order={3} fw={300}>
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

/** Fills the admin page down to its bottom padding, so each panel scrolls on its own. */
function useFillHeight() {
	const ref = useRef<HTMLDivElement>(null);
	const [height, setHeight] = useState<number>();
	useLayoutEffect(() => {
		const el = ref.current;
		const root = el?.closest("[data-app-scroll-root]");
		if (!el || !root) return;
		const measure = () => {
			const top =
				el.getBoundingClientRect().top -
				root.getBoundingClientRect().top +
				root.scrollTop;
			const page = el.closest(".mantine-Container-root");
			const bottom = page
				? Number.parseFloat(getComputedStyle(page).paddingBottom) || 0
				: 0;
			setHeight(Math.max(480, root.clientHeight - top - bottom));
		};
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(root);
		return () => watch.disconnect();
	}, []);
	return { height, ref };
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
	useDocumentTitle(
		ticket && ticketId
			? `#${ticket.number} ${ticket.subject} | dembrane`
			: t`Support | dembrane`,
	);
	const { height, ref } = useFillHeight();
	// The whole list, filtered to the organisation: its chip says what is shown.
	const showOrg = (org: string) =>
		navigate(`/admin/support?${new URLSearchParams({ org, queue: "all" })}`);
	// The queue is the whole page until a ticket opens; closing it keeps the queue, search and org.
	const layout = metrics ? "metrics" : ticketId ? "open" : "list";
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
	// The one after, else the one before, else back to the list.
	const openNext = () => navigate(near(1) ?? near(-1) ?? closeTo);
	const refresh = useRefreshSupport();
	useWindowEvent("focus", refresh);
	// J/K step through the queue, Esc closes the ticket; text fields, menus and dialogs keep their keys.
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
					["j", go(near(1)), keepDefault],
					["k", go(near(-1)), keepDefault],
					["esc", go(closeTo), keepDefault],
				]
			: [],
	);
	return (
		<div
			ref={ref}
			className={classes.page}
			style={{ "--fill": height ? `${height}px` : undefined } as CSSProperties}
		>
			<HealthStrip metrics={metrics} onMetrics={toggleMetrics} />
			<div className={classes.panels} data-layout={layout}>
				<section className={classes.panel} aria-label={t`Tickets`}>
					{layout === "list" ? (
						<ListView
							key={params.get("org") ?? ""}
							list={list}
							write={write}
							params={params}
						/>
					) : (
						<QueueColumn
							list={list}
							params={params}
							write={write}
							closeTo={closeTo}
						/>
					)}
				</section>
				{metrics ? (
					<section className={`${classes.panel} ${classes.scroll}`}>
						<div className={classes.metrics}>
							<MetricsView />
						</div>
					</section>
				) : (
					ticketId && (
						<>
							<section className={classes.panel} aria-label={t`Conversation`}>
								{ticket ? (
									<Conversation
										key={ticket.id}
										ticket={ticket}
										closeTo={closeTo}
										prevTo={near(-1)}
										nextTo={near(1)}
										onNext={openNext}
									/>
								) : (
									<TicketState
										isLoading={isLoading}
										error={error}
										retry={() => refetch()}
									/>
								)}
							</section>
							<section className={classes.panel} aria-label={t`Details`}>
								{ticket && (
									<TicketInfo
										key={ticket.id}
										ticket={ticket}
										onOrg={showOrg}
										ticketPath={(id) => ticketPath(id, params.toString())}
									/>
								)}
							</section>
						</>
					)
				)}
			</div>
		</div>
	);
}

/** Open work and this month's pace, above the list and the ticket alike. */
function HealthStrip({
	metrics,
	onMetrics,
}: {
	metrics: boolean;
	onMetrics: () => void;
}) {
	const { data, error, refetch } = useSupportMetrics();
	const now = useNow();
	const [opening, open] = useDisclosure(false);
	const month = data?.months[0];
	const oldest = data?.open.oldest_waiting_since;
	const waited = oldest ? minutesSince(oldest, now) : null;
	const median = (m: number | null | undefined) =>
		m == null ? t`None` : humanDuration(m);
	return (
		<div className={classes.strip}>
			<Group gap="lg" wrap="wrap" align="baseline" style={{ rowGap: 4 }}>
				<Title order={3} fw={300}>
					<Trans>Support</Trans>
				</Title>
				{/* The queues' tab counts come from the same request, so this line speaks for them too. */}
				{!data && error ? (
					<QuietError onRetry={() => refetch()}>
						<Trans>The counts did not load.</Trans>
					</QuietError>
				) : (
					<>
						<Stat label={t`Open`} value={data?.open.all} />
						<Stat label={t`Unassigned`} value={data?.open.unassigned} />
						<Stat
							label={t`Oldest waiting`}
							value={
								data && (waited === null ? t`None` : humanDuration(waited))
							}
							color={waited === null ? undefined : waitColor(waited)}
							testId="support-oldest-waiting"
						/>
						<Stat
							label={t`First reply this month`}
							value={data && median(month?.median_first_response_minutes)}
						/>
						<Stat
							label={t`Resolve this month`}
							value={data && median(month?.median_resolve_minutes)}
						/>
					</>
				)}
			</Group>
			<Group gap={6} wrap="nowrap">
				<Button
					variant="subtle"
					size="xs"
					leftSection={<ChartBarIcon size={16} />}
					aria-pressed={metrics}
					onClick={onMetrics}
				>
					<Trans>All metrics</Trans>
				</Button>
				<Button
					size="xs"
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

function Stat({
	label,
	value,
	color,
	testId,
}: {
	label: string;
	value: string | number | undefined;
	color?: string;
	testId?: string;
}) {
	return (
		<Group gap={6} wrap="nowrap" align="baseline" data-testid={testId}>
			<Text size="xs" c="dimmed">
				{label}
			</Text>
			<Text size="sm" c={color} style={{ fontVariantNumeric: "tabular-nums" }}>
				{value ?? " "}
			</Text>
		</Group>
	);
}

/** No ticket open: the views as tabs over the filters and the table. */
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
		<div className={classes.list}>
			<Views queue={everywhere ? null : queue} onQueue={pickQueue} />
			<Stack gap="sm" className={classes.head}>
				<Group gap={6} wrap="nowrap" maw={640}>
					<TextInput
						style={{ flex: 1, minWidth: 0 }}
						aria-label={t`Search`}
						placeholder={t`Number, subject, organisation or email`}
						leftSection={<MagnifyingGlassIcon size={16} />}
						size="xs"
						value={search}
						onChange={(e) => {
							setSearch(e.currentTarget.value);
							writeSearch(e.currentTarget.value);
						}}
						maxLength={255}
					/>
					<Select
						w={180}
						size="xs"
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
				</Group>
				{org && (
					<Group gap="xs">
						<Badge
							size="lg"
							color="blue"
							rightSection={
								<CloseButton
									size="xs"
									onClick={() => write((p) => p.delete("org"))}
									aria-label={t`Clear organisation`}
								/>
							}
							data-testid="support-inbox-org"
						>
							{orgName ? (
								<Trans>Organisation: {orgName}</Trans>
							) : (
								<Trans>Organisation</Trans>
							)}
						</Badge>
					</Group>
				)}
				{q ? (
					<Text size="xs" c="dimmed">
						<Trans>Results in all tickets, open and resolved.</Trans>
					</Text>
				) : (
					org && (
						<Text size="xs" c="dimmed">
							<Trans>
								All tickets of this organisation, open and resolved.
							</Trans>
						</Text>
					)
				)}
			</Stack>
			<ListState list={list} />
			{tickets && tickets.length > 0 && <Table list={list} tickets={tickets} />}
		</div>
	);
}

/** The queues with their counts, as one row of tabs over the list. */
function Views({
	queue,
	onQueue,
}: {
	/** Null while a search or an organisation spans every queue. */
	queue: Queue | null;
	onQueue: (q: Queue) => void;
}) {
	const { data: counts } = useSupportMetrics();
	return (
		<nav className={classes.views} aria-label={t`Views`}>
			{QUEUES.map((x) => {
				const n = openCount(counts, x.value);
				return (
					<button
						key={x.value}
						type="button"
						className={classes.view}
						aria-pressed={queue === x.value}
						onClick={() => onQueue(x.value)}
						data-testid="support-queue"
					>
						{x.label()}
						{n !== undefined && <span className={classes.count}>{n}</span>}
					</button>
				);
			})}
		</nav>
	);
}

/** The same views as the list's tabs, in a menu at the top of the queue beside an open ticket. */
function ViewMenu({
	params,
	write,
	name,
	count,
}: {
	params: URLSearchParams;
	write: Write;
	name: string;
	/** What the list carries, a floor when it stops at its cap. */
	count: string | undefined;
}) {
	const { data: counts } = useSupportMetrics();
	const { queue, q, org } = filterOf(params);
	const current = q || org ? null : queue;
	// An open queue shows its true count, as its tab does; a search, an organisation or Resolved what it lists.
	const shown =
		current && current !== "resolved" ? counts?.open[current] : count;
	return (
		<Menu position="bottom-start" width={260}>
			<Menu.Target>
				<UnstyledButton className={classes.viewMenu} aria-label={t`Views`}>
					<span className={classes.truncate} data-testid="support-queue-name">
						{name}
					</span>
					{shown !== undefined && (
						<span className={classes.count}>{shown}</span>
					)}
					<CaretDownIcon size={14} aria-hidden />
				</UnstyledButton>
			</Menu.Target>
			<Menu.Dropdown>
				<Menu.Label>
					<Trans>Views</Trans>
				</Menu.Label>
				{QUEUES.map((x) => {
					const n = openCount(counts, x.value);
					return (
						<Menu.Item
							key={x.value}
							onClick={() => toQueue(write, x.value)}
							rightSection={n}
							color={current === x.value ? "blue" : undefined}
						>
							{x.label()}
						</Menu.Item>
					);
				})}
			</Menu.Dropdown>
		</Menu>
	);
}

/** The list as a table: ticket, requester, status with category, waiting, assignee. */
function Table({
	list,
	tickets,
}: {
	list: InboxQuery;
	tickets: InboxListRow[];
}) {
	const now = useNow();
	const count = tickets.length;
	return (
		<>
			<div className={classes.scroll}>
				<div className={classes.columns} aria-hidden="true">
					<span>
						<Trans>Ticket</Trans>
					</span>
					<span>
						<Trans>Requester</Trans>
					</span>
					<span>
						<Trans>Status</Trans>
					</span>
					<span>
						<Trans>Waiting or updated</Trans>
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
				<ShowMore list={list} />
			</div>
			<div className={classes.footer}>
				{plural(count, { one: "# ticket", other: "# tickets" })}
			</div>
		</>
	);
}

function TableRow({ row, now }: { row: InboxListRow; now: number }) {
	const { search } = useLocation();
	const place = row.scope === "internal" ? "" : placeLabel(row);
	const last = row.last_message;
	return (
		<li>
			<I18nLink
				to={ticketPath(row.id, search)}
				className={classes.rowLink}
				data-testid="support-inbox-row"
			>
				<div className={classes.stack}>
					<RowSubject row={row} />
					{last && (
						<Text
							size="xs"
							c="dimmed"
							className={classes.truncate}
							data-testid="support-inbox-preview"
						>
							{last.visibility === "internal_note"
								? t`Note: ${last.body}`
								: last.body}
						</Text>
					)}
				</div>
				<div className={classes.stack} data-testid="support-inbox-who">
					<Text size="sm" className={classes.truncate}>
						{requesterLabel(row)}
					</Text>
					{place && (
						<Text size="xs" c="dimmed" className={classes.truncate}>
							{place}
						</Text>
					)}
				</div>
				{/* Status, then its category under it. */}
				<div className={classes.stack}>
					<Group gap={6} wrap="nowrap" miw={0}>
						<StaffStatusBadge row={row} />
						<IdeaBadge kind={row.kind} />
					</Group>
					<Text
						size="xs"
						c="dimmed"
						className={classes.truncate}
						data-testid="support-inbox-category"
					>
						{row.category ? categoryLabel(row.category) : t`Category not set`}
					</Text>
				</div>
				<When row={row} now={now} />
				<div className={classes.cell}>
					<AssigneeMark row={row} />
				</div>
			</I18nLink>
		</li>
	);
}

/** Its number, then its subject on one line; dimmed once resolved. */
const RowSubject = ({ row }: { row: InboxListRow }) => (
	<Text
		size="sm"
		className={classes.truncate}
		c={row.status === "resolved" ? "dimmed" : undefined}
		data-testid="support-inbox-subject"
	>
		<Text span c="dimmed" inherit>
			#{row.number}
		</Text>{" "}
		{row.subject}
	</Text>
);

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

/** Beside an open ticket or metrics: the list as compact rows under its view's name. */
function QueueColumn({
	list,
	params,
	write,
	closeTo,
}: {
	list: InboxQuery;
	params: URLSearchParams;
	write: Write;
	closeTo: string;
}) {
	const filter = filterOf(params);
	const data = list.data;
	const { ticketId } = useParams();
	const { search } = useLocation();
	const now = useNow();
	const tickets = data?.tickets;
	const name = filter.q
		? t`Search results`
		: filter.org
			? data?.org
				? t`Organisation: ${data.org.name}`
				: t`Organisation`
			: (QUEUES.find((x) => x.value === filter.queue)?.label() ?? "");
	return (
		<>
			<div className={classes.queueHead}>
				<ViewMenu
					params={params}
					write={write}
					name={name}
					count={tickets && `${tickets.length}${data?.more ? "+" : ""}`}
				/>
				<I18nLink
					to={closeTo}
					className={classes.backLink}
					data-testid="support-back-to-list"
				>
					<Trans>Back to list</Trans>
				</I18nLink>
			</div>
			<div className={classes.scroll}>
				<ListState list={list} />
				<ul className={classes.rows}>
					{tickets?.map((row) => (
						<li key={row.id}>
							<I18nLink
								to={ticketPath(row.id, search)}
								className={classes.row}
								aria-current={row.id === ticketId ? "page" : undefined}
								data-testid="support-inbox-row"
							>
								<div className={classes.line}>
									<Text
										size="xs"
										c="dimmed"
										className={classes.truncate}
										data-testid="support-inbox-who"
									>
										{requesterLabel(row)}
									</Text>
									<When row={row} now={now} />
								</div>
								<RowSubject row={row} />
							</I18nLink>
						</li>
					))}
				</ul>
				<ShowMore list={list} />
			</div>
		</>
	);
}

/** The list while it loads, fails or holds nothing. */
function ListState({ list }: { list: InboxQuery }) {
	return (
		<>
			{list.isLoading && <Loader size="sm" m="md" />}
			{list.error && !list.isFetchNextPageError && (
				<Stack p="md">
					<ErrorNotice
						error={list.error}
						onRetry={() => list.refetch()}
						inSupport
					/>
				</Stack>
			)}
			{list.data?.tickets.length === 0 && (
				<Text size="sm" c="dimmed" p="md">
					<Trans>No tickets here.</Trans>
				</Text>
			)}
		</>
	);
}

/** At the end of the list while more is left; a failed page asks again here. */
function ShowMore({ list }: { list: InboxQuery }) {
	if (!list.hasNextPage) return null;
	return (
		<Stack gap="xs" p="sm" align="flex-start">
			{list.isFetchNextPageError && (
				<ErrorNotice
					error={list.error}
					onRetry={() => list.fetchNextPage()}
					inSupport
				/>
			)}
			<Button
				variant="subtle"
				size="xs"
				loading={list.isFetchingNextPage}
				onClick={() => list.fetchNextPage()}
			>
				<Trans>Show more</Trans>
			</Button>
		</Stack>
	);
}
