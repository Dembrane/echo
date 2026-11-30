import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	CloseButton,
	Group,
	Loader,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import {
	useDebouncedCallback,
	useDisclosure,
	useDocumentTitle,
} from "@mantine/hooks";
import {
	ChartBarIcon,
	MagnifyingGlassIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffOnlyNotice } from "@/components/common/StaffOnlyNotice";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useLanguage } from "@/hooks/useLanguage";
import { useV2Me } from "@/hooks/useV2Me";
import { IdeaBadge } from "../parts";
import {
	type InboxListRow,
	type Queue,
	useInbox,
	useStaffTicket,
	useSupportMetrics,
} from "./api";
import classes from "./inbox.module.css";
import {
	placeLabel,
	QUEUES,
	requesterLabel,
	shortWhen,
	staffSourceLabel,
} from "./labels";
import { MetricsView } from "./MetricsView";
import { AssigneeMark, StaffStatusBadge } from "./parts";
import { StaffNewTicketModal } from "./StaffNewTicketModal";
import { Conversation, TicketInfo, TicketState } from "./TicketPanes";

const asQueue = (v: string | null): Queue =>
	QUEUES.find((q) => q.value === v)?.value ?? "unassigned";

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
			setHeight(Math.max(420, root.clientHeight - top - bottom));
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
		});
	// The queue is the whole page until a ticket opens; closing it keeps the queue, search and org.
	const layout = metrics ? "metrics" : ticketId ? "open" : "list";
	const keep = new URLSearchParams(params);
	keep.delete("metrics");
	const closeTo = `/admin/support${keep.size ? `?${keep}` : ""}`;
	return (
		<div
			ref={ref}
			className={classes.panels}
			data-layout={layout}
			style={{ height }}
		>
			<section className={classes.panel} aria-label={t`Tickets`}>
				<Queues
					key={params.get("org") ?? ""}
					metrics={metrics}
					onMetrics={toggleMetrics}
					write={write}
					params={params}
					wide={layout === "list"}
				/>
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
								<Conversation ticket={ticket} closeTo={closeTo} />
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
								<TicketInfo key={ticket.id} ticket={ticket} onOrg={showOrg} />
							)}
						</section>
					</>
				)
			)}
		</div>
	);
}

function Queues({
	params,
	write,
	metrics,
	onMetrics,
	wide,
}: {
	params: URLSearchParams;
	write: Write;
	metrics: boolean;
	onMetrics: () => void;
	/** The queue is the whole page: rows spread into columns. */
	wide: boolean;
}) {
	const queue = asQueue(params.get("queue"));
	const q = params.get("q") ?? "";
	// The account card's link: one organisation's tickets, open and resolved.
	const org = params.get("org") ?? "";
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
	const { data, isLoading, error, refetch } = useInbox(queue, q, org);
	const { data: counts } = useSupportMetrics();
	const tickets = data?.tickets;
	const orgName = data?.org?.name;
	const [opening, open] = useDisclosure(false);
	return (
		<>
			<Stack gap="sm" className={classes.head}>
				<Group justify="space-between" gap="xs" wrap="nowrap">
					<Title order={3} fw={300}>
						<Trans>Support</Trans>
					</Title>
					<Group gap={6} wrap="nowrap">
						<Button
							variant="subtle"
							size="xs"
							leftSection={<ChartBarIcon size={16} />}
							aria-pressed={metrics}
							onClick={onMetrics}
						>
							<Trans>Metrics</Trans>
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
				</Group>
				<Group gap={6}>
					{QUEUES.map((x) => {
						const n =
							x.value === "resolved" ? undefined : counts?.open[x.value];
						return (
							<button
								key={x.value}
								type="button"
								className={classes.chip}
								aria-pressed={!everywhere && queue === x.value}
								onClick={() => pickQueue(x.value)}
								data-testid="support-queue"
							>
								{x.label()}
								{n !== undefined && <span className={classes.count}>{n}</span>}
							</button>
						);
					})}
				</Group>
				<TextInput
					maw={wide ? 420 : undefined}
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
				{tickets && tickets.length > 0 && (
					<>
						{wide && (
							<div className={classes.columns} aria-hidden="true">
								<span />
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
									<Trans>Source</Trans>
								</span>
								<span>
									<Trans>Assignee</Trans>
								</span>
								<span>
									<Trans>Updated</Trans>
								</span>
							</div>
						)}
						<ul className={classes.rows}>
							{tickets.map((row) => (
								<Row key={row.id} row={row} wide={wide} />
							))}
						</ul>
					</>
				)}
			</div>
			<StaffNewTicketModal opened={opening} onClose={open.close} />
		</>
	);
}

function Row({ row, wide }: { row: InboxListRow; wide: boolean }) {
	const { ticketId } = useParams();
	const { search } = useLocation();
	const { language } = useLanguage();
	const resolved = row.status === "resolved";
	const who = requesterLabel(row);
	const place = row.scope === "internal" ? "" : placeLabel(row);
	const last = row.last_message;
	// Picking a ticket leaves metrics; the queue, search and org stay.
	const keep = new URLSearchParams(search);
	keep.delete("metrics");
	if (keep.get("queue") === "metrics") keep.delete("queue");
	const kept = keep.toString();
	const to = `/admin/support/${row.id}${kept ? `?${kept}` : ""}`;
	const whoLine = (
		<Text
			size="sm"
			className={classes.truncate}
			data-testid="support-inbox-who"
		>
			{who}
			{place && (
				<Text span c="dimmed" inherit>
					{` · ${place}`}
				</Text>
			)}
		</Text>
	);
	const subject = (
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
	);
	const preview = last && (
		<Text
			size="xs"
			c="dimmed"
			className={classes.truncate}
			data-testid="support-inbox-preview"
		>
			{last.visibility === "internal_note" ? t`Note: ${last.body}` : last.body}
		</Text>
	);
	const when = (
		<Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
			{shortWhen(row.updated_at, language)}
		</Text>
	);
	if (wide)
		return (
			<li>
				<I18nLink
					to={to}
					className={`${classes.row} ${classes.wide}`}
					data-testid="support-inbox-row"
				>
					<PersonAvatar
						person={{ email: row.requester_email, name: who }}
						size={28}
					/>
					<Stack gap={2} miw={0}>
						{subject}
						{preview}
					</Stack>
					<div className={classes.cell}>{whoLine}</div>
					<Group gap={6} wrap="nowrap" miw={0}>
						<StaffStatusBadge row={row} />
						<IdeaBadge kind={row.kind} />
					</Group>
					<Text
						size="xs"
						c="dimmed"
						className={classes.truncate}
						data-testid="support-inbox-source"
					>
						{staffSourceLabel(row.source)}
					</Text>
					<div className={classes.cell}>
						<AssigneeMark row={row} />
					</div>
					{when}
				</I18nLink>
			</li>
		);
	return (
		<li>
			<I18nLink
				to={to}
				className={classes.row}
				aria-current={row.id === ticketId ? "page" : undefined}
				data-testid="support-inbox-row"
			>
				<PersonAvatar
					person={{ email: row.requester_email, name: who }}
					size={28}
				/>
				<Stack gap={2} miw={0} style={{ flex: 1 }}>
					<div className={classes.line}>
						{whoLine}
						{when}
					</div>
					{subject}
					{preview}
					<div className={classes.tags}>
						<StaffStatusBadge row={row} />
						<IdeaBadge kind={row.kind} />
						<div className={classes.holder}>
							<AssigneeMark row={row} />
						</div>
					</div>
				</Stack>
			</I18nLink>
		</li>
	);
}
