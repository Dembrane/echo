import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Loader,
	Tabs,
	Text,
	TextInput,
	Title,
	VisuallyHidden,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
	CheckIcon,
	MagnifyingGlassIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { stripLanguagePrefix } from "@/lib/language";
import { AskBox } from "./AskBox";
import { type CustomerTicket, useMyTickets, useUnreadReplies } from "./api";
import { SideCard } from "./cards";
import { statusLabel } from "./labels";
import type { Compose, SupportState } from "./origin";
import { TicketColumns, TicketRow } from "./parts";
import { SupportTicketRoute } from "./SupportTicketRoute";
import classes from "./support.module.css";

type Tab = "open" | "answered" | "resolved" | "team";
// The tab a ticket is shown on when coming back to it; Answered is a part of Open.
const tabOf = (x: CustomerTicket): Tab =>
	!x.mine
		? "team"
		: x.status === "resolved"
			? "resolved"
			: x.status === "waiting_on_customer"
				? "answered"
				: "open";

// By number, subject or any message, ignoring case.
const matches = (x: CustomerTicket, query: string) => {
	const q = query.trim().toLowerCase().replace(/^#/, "");
	if (!q) return true;
	return (
		String(x.number).includes(q) ||
		x.subject.toLowerCase().includes(q) ||
		x.messages.some((m) => m.body.toLowerCase().includes(q))
	);
};

/** Support's three pages under one shell: the list, New ticket, and a ticket. */
export const SupportRoute = () => {
	const { ticketId } = useParams();
	const open = !!ticketId;
	const location = useLocation();
	// /support/new is its own page; the static segment wins over :ticketId.
	const asking =
		!open &&
		stripLanguagePrefix(location.pathname)
			.replace(/\/$/, "")
			.endsWith("/support/new");
	// Anywhere but the list: the list keeps its place while the person is away.
	const away = open || asking;
	// The ticket last opened: its row stays marked and in sight, and its title glides home.
	const lastOpen = useRef<string | undefined>(undefined);
	if (ticketId) lastOpen.current = ticketId;
	const here = useRef<HTMLDivElement>(null);
	const listScroll = useRef(0);
	const awayRef = useRef(away);
	awayRef.current = away;
	// Remember how far down the list was read, so Back returns to the same place.
	useEffect(() => {
		const root = here.current?.closest("[data-app-scroll-root]");
		if (!root) return;
		const keep = () => {
			if (!awayRef.current) listScroll.current = root.scrollTop;
		};
		root.addEventListener("scroll", keep, { passive: true });
		return () => root.removeEventListener("scroll", keep);
	}, []);
	// Runs inside the page transition, before the new page is captured.
	useLayoutEffect(() => {
		const root = here.current?.closest("[data-app-scroll-root]");
		if (root) root.scrollTop = away ? 0 : listScroll.current;
	}, [away]);
	// An empty title leaves the open ticket's title in place.
	useDocumentTitle(
		open ? "" : asking ? t`New ticket | dembrane` : t`Support | dembrane`,
	);
	const {
		data: tickets,
		isLoading,
		error,
		refetch,
		hasNextPage,
		fetchNextPage,
		isFetchingNextPage,
		isFetchNextPageError,
	} = useMyTickets();
	const [ask, setAsk] = useState<{ key: number; draft: Compose | null }>({
		draft: null,
		key: 0,
	});
	// Unpicked: the desk shows where a reply waits (see Desk).
	const [tab, setTab] = useState<Tab | null>(null);
	const [query, setQuery] = useState("");
	// The tab the list is on, picked or not, so Back returns to it.
	const shownTab = useRef<Tab | undefined>(undefined);
	// Opening a ticket settles an unpicked tab: reading the reply must not move
	// the default out from under the person on the way back.
	useEffect(() => {
		if (open && shownTab.current) setTab((x) => x ?? shownTab.current ?? null);
	}, [open]);
	const navigate = useNavigate();
	const goTo = useI18nNavigate();
	const state = location.state as SupportState;
	// The page Support was opened from, kept for the whole visit: New ticket sends it with the ticket.
	const origin = useRef<string | undefined>(undefined);
	if (state?.from) origin.current = state.from;
	// Hand the form the draft once: clear compose so back/refresh does not refill it.
	useEffect(() => {
		const compose = state?.compose;
		if (!compose) return;
		setAsk((a) => ({ ...a, draft: compose }));
		navigate(`${location.pathname}${location.search}`, {
			replace: true,
			state: state.from ? { from: state.from } : null,
		});
	}, [state, location.pathname, location.search, navigate]);
	// Sent: the ticket's own page opens on it, where the answer will arrive.
	const sent = (ticket: CustomerTicket) => {
		const number = ticket.number;
		setAsk((a) => ({ draft: null, key: a.key + 1 }));
		setTab("open");
		setQuery("");
		toast.success(t`Ticket #${number} sent.`);
		goTo(`/support/${ticket.id}`);
	};
	const form = (
		<AskBox
			key={ask.key}
			draft={ask.draft}
			cancelTo={asking ? "/support" : undefined}
			aside={asking ? <OpenTickets tickets={tickets ?? []} /> : undefined}
			onSent={sent}
		/>
	);
	return (
		<div ref={here}>
			{open && <SupportTicketRoute />}
			{asking && (
				<PageContainer width="lg" className={classes.page}>
					<nav aria-label={t`Support pages`} className={classes.crumbs}>
						<Anchor component={I18nLink} to="/support" size="sm">
							<Trans>Support</Trans>
						</Anchor>
						<span aria-hidden="true">›</span>
						<span>
							<Trans>New ticket</Trans>
						</span>
					</nav>
					<header className={classes.pageHeadText}>
						<Title
							order={2}
							fz={{ base: "h3", sm: "h2" }}
							m={0}
							className={classes.title}
						>
							<Trans>New ticket</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>We answer here and email you when we do.</Trans>
						</Text>
					</header>
					{form}
				</PageContainer>
			)}
			{!away && (
				<PageContainer width="lg" className={classes.page}>
					<header className={classes.pageHead}>
						<div className={classes.pageHeadText}>
							<Title
								order={2}
								fz={{ base: "h3", sm: "h2" }}
								m={0}
								className={classes.title}
							>
								<Trans>Support</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								<Trans>
									Ask us anything. We answer here and email you when we do.
								</Trans>
							</Text>
						</div>
						{(!!tickets?.length || !!error) && (
							<Button
								component={I18nLink}
								to="/support/new"
								state={
									origin.current
										? ({ from: origin.current } satisfies SupportState)
										: null
								}
								variant="filled"
								leftSection={<PlusIcon size={16} />}
								data-testid="support-new"
							>
								<Trans>New ticket</Trans>
							</Button>
						)}
					</header>
					{isLoading && <Loader size="sm" m="md" />}
					{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
					{tickets &&
						(tickets.length ? (
							<Desk
								tickets={tickets}
								more={
									hasNextPage
										? {
												failed: isFetchNextPageError,
												load: () => fetchNextPage(),
												loading: isFetchingNextPage,
											}
										: null
								}
								tab={tab}
								onTab={setTab}
								onShown={(k) => {
									shownTab.current = k;
								}}
								query={query}
								onQuery={setQuery}
								selected={lastOpen.current}
							/>
						) : (
							// Nothing to list yet: the form is the page.
							<div data-testid="support-first">{form}</div>
						))}
				</PageContainer>
			)}
		</div>
	);
};

/** The person's open tickets, so they can follow one up instead of asking twice. */
function OpenTickets({ tickets }: { tickets: CustomerTicket[] }) {
	const open = tickets.filter((x) => x.mine && x.status !== "resolved");
	if (!open.length) return null;
	return (
		<SideCard
			title={<Trans>Already asked? Your open tickets</Trans>}
			testId="support-open-tickets"
		>
			{open.slice(0, 5).map((x) => (
				<I18nLink
					key={x.id}
					to={`/support/${x.id}`}
					className={classes.sideTicket}
				>
					<span className={classes.truncate}>
						#{x.number} {x.subject}
					</span>
					<span
						className={classes.sideTicketState}
						style={
							x.status === "waiting_on_customer"
								? { color: "var(--app-success)" }
								: undefined
						}
					>
						{statusLabel(x.status)}
					</span>
				</I18nLink>
			))}
		</SideCard>
	);
}

function Desk({
	tickets,
	more,
	tab,
	onTab,
	onShown,
	query,
	onQuery,
	selected,
}: {
	tickets: CustomerTicket[];
	/** Older tickets past the ones shown, a page at a time. */
	more: { load: () => void; loading: boolean; failed: boolean } | null;
	tab: Tab | null;
	onTab: (tab: Tab) => void;
	/** The tab actually shown, picked or defaulted, so the shell can hold it. */
	onShown: (tab: Tab) => void;
	query: string;
	onQuery: (query: string) => void;
	selected: string | undefined;
}) {
	const { data: unreadTotal = 0 } = useUnreadReplies();
	const by = (k: Tab) => tickets.filter((x) => tabOf(x) === k);
	const lists = {
		answered: by("answered"),
		open: tickets.filter((x) => ["open", "answered"].includes(tabOf(x))),
		resolved: by("resolved"),
		team: by("team"),
	};
	const unreadIn = (k: Tab) => lists[k].some((x) => x.unread);
	// Unpicked: where a reply waits unread, else Answered when something waits on the person, else Open.
	const chosen =
		tab ??
		(["answered", "open", "resolved"] as const).find(unreadIn) ??
		(lists.answered.length ? "answered" : "open");
	const showing = lists.team.length || chosen !== "team" ? chosen : "open";
	onShown(showing);
	const rows = lists[showing].filter((x) => matches(x, query));
	// Open tickets come first, so once a resolved one is loaded every open one is; anything else may have more.
	const whole = (k: Tab) =>
		!more ||
		((k === "open" || k === "answered") &&
			tickets.at(-1)?.status === "resolved");
	// A search, an empty tab that may have more, or an unread reply not yet in the list asks for older pages.
	const hungry =
		!!more &&
		!more.loading &&
		!more.failed &&
		(query.trim() !== "" ||
			(rows.length === 0 && !whole(showing)) ||
			unreadTotal > tickets.filter((x) => x.unread).length);
	// biome-ignore lint/correctness/useExhaustiveDependencies: asks again each time a page lands
	useEffect(() => {
		if (hungry) more?.load();
	}, [hungry, tickets.length]);
	const count = (k: Tab, hot = false) => {
		const n = lists[k].length;
		return (
			<span className={classes.count} data-hot={(hot && n > 0) || undefined}>
				{whole(k) ? n : `${n}+`}
			</span>
		);
	};
	// A tab holding a reply the person has not opened is marked, so the badge's reply can be found.
	const mark = (k: Tab) =>
		unreadIn(k) ? (
			<>
				<span
					className={classes.unread}
					aria-hidden="true"
					data-testid={`support-tab-unread-${k}`}
				/>
				<VisuallyHidden>
					<Trans>New reply:</Trans>{" "}
				</VisuallyHidden>
			</>
		) : null;
	const empty = query.trim() ? (
		<Trans>No tickets match your search.</Trans>
	) : showing === "resolved" ? (
		<Trans>No resolved tickets yet.</Trans>
	) : showing === "answered" ? (
		<Trans>Nothing waits on you.</Trans>
	) : (
		<Trans>No open tickets. Ask us anything, we answer here.</Trans>
	);
	const panel = (
		<>
			{rows.length ? (
				<div className={classes.table}>
					<div className={classes.tableBody}>
						<TicketColumns />
						<ul className={classes.list}>
							{rows.map((ticket) => (
								<li key={ticket.id}>
									<TicketRow
										ticket={ticket}
										selected={ticket.id === selected}
									/>
								</li>
							))}
						</ul>
					</div>
				</div>
			) : (
				<Text size="sm" c="dimmed" py="md">
					{empty}
				</Text>
			)}
			{more && (
				<Button
					variant="subtle"
					size="xs"
					mt="sm"
					loading={more.loading}
					onClick={more.load}
				>
					<Trans>Show more</Trans>
				</Button>
			)}
		</>
	);
	const shownTabs: Tab[] = lists.team.length
		? ["open", "answered", "resolved", "team"]
		: ["open", "answered", "resolved"];
	return (
		// A panel per tab, so each tab's aria-controls names one; only the shown one has content.
		<Tabs
			value={showing}
			onChange={(v) => v && onTab(v as Tab)}
			keepMounted={false}
		>
			<div className={classes.deskBar}>
				<Tabs.List className={classes.tabs}>
					<Tabs.Tab value="open" rightSection={count("open")}>
						{mark("open")}
						<Trans>Open</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="answered" rightSection={count("answered", true)}>
						{mark("answered")}
						<Trans>Answered</Trans>
					</Tabs.Tab>
					<Tabs.Tab
						value="resolved"
						leftSection={
							<CheckIcon
								size={13}
								weight="bold"
								className={classes.resolvedCheck}
								aria-hidden="true"
							/>
						}
						rightSection={count("resolved")}
					>
						{mark("resolved")}
						<Trans>Resolved</Trans>
					</Tabs.Tab>
					{lists.team.length > 0 && (
						<Tabs.Tab value="team" rightSection={count("team")}>
							<Trans>From my team</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>
				<TextInput
					aria-label={t`Search tickets`}
					placeholder={t`Search tickets`}
					leftSection={<MagnifyingGlassIcon size={16} />}
					value={query}
					onChange={(e) => onQuery(e.currentTarget.value)}
					className={classes.search}
					type="search"
				/>
			</div>
			{shownTabs.map((k) => (
				<Tabs.Panel key={k} value={k} pt="md">
					{panel}
				</Tabs.Panel>
			))}
		</Tabs>
	);
}
