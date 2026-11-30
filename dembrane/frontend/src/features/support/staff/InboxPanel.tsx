import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	Checkbox,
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
} from "@mantine/hooks";
import {
	CaretDownIcon,
	ChartBarIcon,
	MagnifyingGlassIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { useV2Me } from "@/hooks/useV2Me";
import type { TicketCategory } from "../api";
import { CATEGORY_ORDER, categoryLabel } from "../labels";
import { IdeaBadge } from "../parts";
import {
	type BulkChange,
	type CategoryFilter,
	type InboxFilter,
	type InboxListRow,
	type Queue,
	useInbox,
	useStaffBulk,
	useStaffList,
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
	shortWhen,
	waitColor,
} from "./labels";
import { MetricsView } from "./MetricsView";
import { AssigneeMark, StaffStatusBadge, useNow, WaitClock } from "./parts";
import { StaffNewTicketModal } from "./StaffNewTicketModal";
import { Conversation, TicketInfo, TicketState } from "./TicketPanes";
import { useSavedViews, viewParams } from "./views";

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

/** A ticket's address, keeping the list's filters and leaving metrics. */
function ticketPath(id: string, search: string) {
	const keep = new URLSearchParams(search);
	keep.delete("metrics");
	if (keep.get("queue") === "metrics") keep.delete("queue");
	return `/admin/support/${id}${keep.size ? `?${keep}` : ""}`;
}

type Write = (change: (p: URLSearchParams) => void) => void;

/** Staff: every support ticket, as queue, conversation and details side by side. */
export function InboxPanel() {
	const { data: me, isLoading } = useV2Me();
	if (isLoading) return null;
	return me?.is_staff ? <Inbox /> : <StaffOnlyNotice />;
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
	const { data: listed } = useInbox(filterOf(params));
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
	const showOrg = (org: string) =>
		write((p) => {
			p.set("org", org);
			p.delete("q");
			p.delete("category");
		});
	// The queue is the whole page until a ticket opens; closing it keeps the queue, search and org.
	const layout = metrics ? "metrics" : ticketId ? "open" : "list";
	const keep = new URLSearchParams(params);
	keep.delete("metrics");
	const closeTo = `/admin/support${keep.size ? `?${keep}` : ""}`;
	const rows = listed?.tickets ?? [];
	const at = rows.findIndex((r) => r.id === ticketId);
	const near = (step: number) => {
		const to = at < 0 ? undefined : rows[at + step];
		return to ? ticketPath(to.id, params.toString()) : null;
	};
	// The one after it in the list as shown, else the one before; none left goes back to the list.
	const openNext = (id: string) => {
		const i = rows.findIndex((r) => r.id === id);
		const to = rows[i + 1] ?? rows[i - 1];
		navigate(to ? ticketPath(to.id, params.toString()) : closeTo);
	};
	return (
		<div ref={ref} className={classes.page} style={{ height }}>
			<HealthStrip metrics={metrics} onMetrics={toggleMetrics} />
			<div className={classes.panels} data-layout={layout}>
				<section className={classes.panel} aria-label={t`Tickets`}>
					{layout === "list" ? (
						<ListView
							key={params.get("org") ?? ""}
							write={write}
							params={params}
						/>
					) : (
						<QueueColumn params={params} write={write} closeTo={closeTo} />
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
										onNext={() => openNext(ticket.id)}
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
	const { data } = useSupportMetrics();
	const now = useNow();
	const [opening, open] = useDisclosure(false);
	const month = data?.months[0];
	const oldest = data?.open.oldest_waiting_since;
	const waited = oldest ? minutesSince(oldest, now) : null;
	const median = (m: number | null | undefined) =>
		m == null ? t`None` : humanDuration(m);
	return (
		<div className={classes.strip}>
			<Group gap="xl" wrap="wrap" style={{ rowGap: 8 }}>
				<Title order={3} fw={300}>
					<Trans>Support</Trans>
				</Title>
				<Stat label={t`Open`} value={data?.open.all} />
				<Stat label={t`Unassigned`} value={data?.open.unassigned} />
				<Stat
					label={t`Oldest waiting`}
					value={data && (waited === null ? t`None` : humanDuration(waited))}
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
		<Stack gap={0} data-testid={testId}>
			<Text size="xs" c="dimmed">
				{label}
			</Text>
			<Text size="md" c={color} style={{ fontVariantNumeric: "tabular-nums" }}>
				{value ?? " "}
			</Text>
		</Stack>
	);
}

/** No ticket open: the views on the left, the filters and the table beside them. */
function ListView({
	params,
	write,
}: {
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
	// A search or an org spans every queue, so picking a queue leaves both (and any pending keystroke).
	const pickQueue = (v: Queue) => {
		setSearch("");
		writeSearch("");
		write((p) => {
			p.set("queue", v);
			p.delete("q");
			p.delete("org");
		});
	};
	// A saved view replaces every filter with its own.
	const pickSaved = (saved: string) => {
		const next = new URLSearchParams(saved);
		const nextQ = next.get("q") ?? "";
		setSearch(nextQ);
		writeSearch(nextQ);
		write((p) => {
			for (const k of [...p.keys()]) p.delete(k);
			for (const [k, v] of next) p.set(k, v);
		});
	};
	const { data, isLoading, error, refetch } = useInbox(filter);
	const tickets = data?.tickets;
	const orgName = data?.org?.name;
	return (
		<div className={classes.listLayout}>
			<div className={classes.listMain}>
				<Views
					params={params}
					queue={everywhere ? null : queue}
					onQueue={pickQueue}
					onSaved={pickSaved}
				/>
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
				{isLoading && <Loader size="sm" m="md" />}
				{error && (
					<Stack p="md">
						<ErrorNotice error={error} onRetry={() => refetch()} />
					</Stack>
				)}
				{tickets?.length === 0 && (
					<Text size="sm" c="dimmed" p="md">
						<Trans>No tickets here.</Trans>
					</Text>
				)}
				{tickets && tickets.length > 0 && (
					<Table key={viewParams(params)} tickets={tickets} />
				)}
			</div>
		</div>
	);
}

/** The queues with their counts, then the views saved in this browser, as one row of tabs over the list. */
function Views({
	params,
	queue,
	onQueue,
	onSaved,
}: {
	params: URLSearchParams;
	/** Null while a search or an organisation spans every queue. */
	queue: Queue | null;
	onQueue: (q: Queue) => void;
	onSaved: (params: string) => void;
}) {
	const { data: counts } = useSupportMetrics();
	const saved = useSavedViews();
	const [naming, setNaming] = useState<string | null>(null);
	const here = viewParams(params);
	const save = () => {
		const name = naming?.trim();
		if (!name) return;
		saved.save(name, here);
		setNaming(null);
	};
	return (
		<nav className={classes.views} aria-label={t`Views`}>
			{QUEUES.map((x) => {
				const n = x.value === "resolved" ? undefined : counts?.open[x.value];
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
			<span className={classes.viewsDivider} aria-hidden="true" />
			{saved.views.map((v) => (
				<span key={v.name} className={classes.savedRow}>
					<button
						type="button"
						className={classes.view}
						aria-pressed={v.params === here}
						onClick={() => onSaved(v.params)}
						data-testid="support-saved-view"
					>
						{v.name}
					</button>
					<CloseButton
						size="xs"
						aria-label={t`Remove ${v.name}`}
						onClick={() => saved.remove(v.name)}
					/>
				</span>
			))}
			{naming === null ? (
				<button
					type="button"
					className={classes.saveView}
					onClick={() => setNaming("")}
				>
					<PlusIcon size={14} aria-hidden />
					<Trans>Save current filters</Trans>
				</button>
			) : (
				<form
					className={classes.nameView}
					onSubmit={(e) => {
						e.preventDefault();
						save();
					}}
				>
					<TextInput
						size="xs"
						aria-label={t`View name`}
						placeholder={t`Name this view`}
						value={naming}
						onChange={(e) => setNaming(e.currentTarget.value)}
						maxLength={60}
						data-autofocus
						autoFocus
					/>
					<Button size="xs" type="submit" disabled={!naming.trim()}>
						<Trans>Save</Trans>
					</Button>
					<Button size="xs" variant="subtle" onClick={() => setNaming(null)}>
						<Trans>Cancel</Trans>
					</Button>
				</form>
			)}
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
	count: number | undefined;
}) {
	const { data: counts } = useSupportMetrics();
	const saved = useSavedViews();
	const here = viewParams(params);
	const { queue, q, org } = filterOf(params);
	const current = q || org ? null : queue;
	const pickQueue = (v: Queue) =>
		write((p) => {
			p.set("queue", v);
			p.delete("q");
			p.delete("org");
		});
	const pickSaved = (saved: string) =>
		write((p) => {
			for (const k of [...p.keys()]) p.delete(k);
			for (const [k, v] of new URLSearchParams(saved)) p.set(k, v);
		});
	return (
		<Menu position="bottom-start" width={260}>
			<Menu.Target>
				<UnstyledButton className={classes.viewMenu} aria-label={t`Views`}>
					<span className={classes.truncate} data-testid="support-queue-name">
						{name}
					</span>
					{count !== undefined && (
						<span className={classes.count}>{count}</span>
					)}
					<CaretDownIcon size={14} aria-hidden />
				</UnstyledButton>
			</Menu.Target>
			<Menu.Dropdown>
				<Menu.Label>
					<Trans>Views</Trans>
				</Menu.Label>
				{QUEUES.map((x) => {
					const n = x.value === "resolved" ? undefined : counts?.open[x.value];
					return (
						<Menu.Item
							key={x.value}
							onClick={() => pickQueue(x.value)}
							rightSection={n}
							color={current === x.value ? "blue" : undefined}
						>
							{x.label()}
						</Menu.Item>
					);
				})}
				{saved.views.length > 0 && (
					<>
						<Menu.Divider />
						<Menu.Label>
							<Trans>Saved by you</Trans>
						</Menu.Label>
						{saved.views.map((v) => (
							<Menu.Item
								key={v.name}
								onClick={() => pickSaved(v.params)}
								color={v.params === here ? "blue" : undefined}
							>
								{v.name}
							</Menu.Item>
						))}
					</>
				)}
			</Menu.Dropdown>
		</Menu>
	);
}

/** The rows with a box each; picking any shows what can be done to all of them at once. */
function Table({ tickets }: { tickets: InboxListRow[] }) {
	const now = useNow();
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	// Only rows still listed count as picked.
	const ids = tickets.filter((r) => picked.has(r.id)).map((r) => r.id);
	const all = ids.length === tickets.length;
	const toggle = (id: string, on: boolean) =>
		setPicked((s) => {
			const next = new Set(s);
			if (on) next.add(id);
			else next.delete(id);
			return next;
		});
	return (
		<>
			{ids.length > 0 && (
				<BulkBar ids={ids} onDone={() => setPicked(new Set())} />
			)}
			<div className={classes.scroll}>
				<div className={classes.tableRow} data-head>
					<Checkbox
						size="xs"
						aria-label={t`Select all`}
						checked={all}
						indeterminate={ids.length > 0 && !all}
						onChange={() =>
							setPicked(new Set(all ? [] : tickets.map((r) => r.id)))
						}
					/>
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
							<Trans>Category</Trans>
						</span>
						<span>
							<Trans>Waiting or updated</Trans>
						</span>
						<span>
							<Trans>Assignee</Trans>
						</span>
					</div>
				</div>
				<ul className={classes.rows}>
					{tickets.map((row) => (
						<TableRow
							key={row.id}
							row={row}
							now={now}
							picked={picked.has(row.id)}
							onPick={(on) => toggle(row.id, on)}
						/>
					))}
				</ul>
			</div>
			<div className={classes.footer}>
				{plural(tickets.length, { one: "# ticket", other: "# tickets" })}
			</div>
		</>
	);
}

const NOT_SET = "none";

function BulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
	const bulk = useStaffBulk();
	const { data: me } = useV2Me();
	const { data: staff } = useStaffList();
	const run = (change: BulkChange) =>
		bulk.mutate({ change, ids }, { onSuccess: onDone });
	const others = (staff ?? []).filter((s) => s.id !== me?.directus_user_id);
	const count = ids.length;
	const categories: (TicketCategory | typeof NOT_SET)[] = [
		...CATEGORY_ORDER,
		NOT_SET,
	];
	return (
		<div>
			<div
				className={classes.bulk}
				role="toolbar"
				aria-label={t`Selected tickets`}
				data-testid="support-bulk"
			>
				<span>{t`${count} selected`}</span>
				<Menu position="bottom-start">
					<Menu.Target>
						<button
							type="button"
							className={classes.bulkButton}
							disabled={bulk.isPending}
						>
							<Trans>Assign to</Trans>
						</button>
					</Menu.Target>
					<Menu.Dropdown>
						<Menu.Item onClick={() => run({ assignee: "me" })}>
							<Trans>You</Trans>
						</Menu.Item>
						{others.map((s) => (
							<Menu.Item key={s.id} onClick={() => run({ assignee: s.id })}>
								{s.name}
							</Menu.Item>
						))}
						<Menu.Item onClick={() => run({ assignee: null })}>
							<Trans>Unassigned</Trans>
						</Menu.Item>
					</Menu.Dropdown>
				</Menu>
				<Menu position="bottom-start">
					<Menu.Target>
						<button
							type="button"
							className={classes.bulkButton}
							disabled={bulk.isPending}
						>
							<Trans>Set category</Trans>
						</button>
					</Menu.Target>
					<Menu.Dropdown>
						{categories.map((c) => (
							<Menu.Item
								key={c}
								onClick={() => run({ category: c === NOT_SET ? null : c })}
							>
								{c === NOT_SET ? t`Not set` : categoryLabel(c)}
							</Menu.Item>
						))}
					</Menu.Dropdown>
				</Menu>
				<button
					type="button"
					className={classes.bulkButton}
					disabled={bulk.isPending}
					onClick={() => run("resolve")}
				>
					<Trans>Resolve</Trans>
				</button>
				{bulk.isPending && <Loader size="xs" color="var(--app-action)" />}
				<button
					type="button"
					className={classes.bulkClear}
					onClick={() => {
						bulk.reset();
						onDone();
					}}
				>
					<Trans>Clear</Trans>
				</button>
			</div>
			<ErrorNotice error={bulk.error} />
		</div>
	);
}

function TableRow({
	row,
	now,
	picked,
	onPick,
}: {
	row: InboxListRow;
	now: number;
	picked: boolean;
	onPick: (on: boolean) => void;
}) {
	const { search } = useLocation();
	const { language } = useLanguage();
	const resolved = row.status === "resolved";
	const place = row.scope === "internal" ? "" : placeLabel(row);
	const last = row.last_message;
	const number = row.number;
	return (
		<li className={classes.tableRow} data-picked={picked || undefined}>
			<Checkbox
				size="xs"
				aria-label={t`Select #${number}`}
				checked={picked}
				onChange={(e) => onPick(e.currentTarget.checked)}
			/>
			<I18nLink
				to={ticketPath(row.id, search)}
				className={classes.rowLink}
				data-testid="support-inbox-row"
			>
				<div className={classes.stack}>
					<Text
						size="sm"
						className={classes.truncate}
						c={resolved ? "dimmed" : undefined}
						data-testid="support-inbox-subject"
					>
						<Text span c="dimmed" inherit>
							#{row.number}
						</Text>{" "}
						{row.subject}
					</Text>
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
				<Group gap={6} wrap="nowrap" miw={0}>
					<StaffStatusBadge row={row} />
					<IdeaBadge kind={row.kind} />
				</Group>
				<Text
					size="sm"
					c={row.category ? undefined : "dimmed"}
					className={classes.truncate}
					data-testid="support-inbox-category"
				>
					{row.category ? categoryLabel(row.category) : t`Not set`}
				</Text>
				<When row={row} now={now} language={language} />
				<div className={classes.cell}>
					<AssigneeMark row={row} />
				</div>
			</I18nLink>
		</li>
	);
}

// A waiting ticket shows how long it has waited; any other when it last moved.
function When({
	row,
	now,
	language,
}: {
	row: InboxListRow;
	now: number;
	language: string;
}) {
	return row.waiting_since ? (
		<WaitClock since={row.waiting_since} now={now} />
	) : (
		<Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
			{shortWhen(row.updated_at, language)}
		</Text>
	);
}

/** Beside an open ticket or metrics: the list as compact rows under its view's name. */
function QueueColumn({
	params,
	write,
	closeTo,
}: {
	params: URLSearchParams;
	write: Write;
	closeTo: string;
}) {
	const filter = filterOf(params);
	const { data, isLoading, error, refetch } = useInbox(filter);
	const { ticketId } = useParams();
	const { search } = useLocation();
	const { language } = useLanguage();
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
					count={tickets?.length}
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
				{isLoading && <Loader size="sm" m="md" />}
				{error && (
					<Stack p="md">
						<ErrorNotice error={error} onRetry={() => refetch()} />
					</Stack>
				)}
				{tickets?.length === 0 && (
					<Text size="sm" c="dimmed" p="md">
						<Trans>No tickets here.</Trans>
					</Text>
				)}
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
									<When row={row} now={now} language={language} />
								</div>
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
							</I18nLink>
						</li>
					))}
				</ul>
			</div>
		</>
	);
}
