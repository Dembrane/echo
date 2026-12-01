import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Loader,
	Tabs,
	Text,
	TextInput,
	Title,
	VisuallyHidden,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { AskBox } from "./AskBox";
import { type CustomerTicket, useMyTickets, useUnreadReplies } from "./api";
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

/** Ask, then find any ticket by tab; each opens as its own page and its title glides. */
export const SupportRoute = () => {
	const { ticketId } = useParams();
	const open = !!ticketId;
	// The ticket last opened: its row stays marked and in sight, and its title glides home.
	const lastOpen = useRef<string | undefined>(undefined);
	if (ticketId) lastOpen.current = ticketId;
	const here = useRef<HTMLDivElement>(null);
	const listScroll = useRef(0);
	const openRef = useRef(open);
	openRef.current = open;
	// Remember how far down the list was read, so Back returns to the same place.
	useEffect(() => {
		const root = here.current?.closest("[data-app-scroll-root]");
		if (!root) return;
		const keep = () => {
			if (!openRef.current) listScroll.current = root.scrollTop;
		};
		root.addEventListener("scroll", keep, { passive: true });
		return () => root.removeEventListener("scroll", keep);
	}, []);
	// Runs inside the page transition, before the new page is captured.
	useLayoutEffect(() => {
		const root = here.current?.closest("[data-app-scroll-root]");
		if (root) root.scrollTop = open ? 0 : listScroll.current;
	}, [open]);
	// An empty title leaves the open ticket's title in place.
	useDocumentTitle(open ? "" : t`Support | dembrane`);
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
	const [fresh, setFresh] = useState<string | null>(null);
	// Unpicked: the desk shows where a reply waits (see Desk).
	const [tab, setTab] = useState<Tab | null>(null);
	const [query, setQuery] = useState("");
	// Back on the list, the tab holding the ticket just read is shown, once per visit.
	const [placed, setPlaced] = useState<string | undefined>(undefined);
	if (open && placed) setPlaced(undefined);
	if (open && fresh) setFresh(null);
	const back = open
		? undefined
		: tickets?.find((x) => x.id === lastOpen.current);
	if (back && placed !== back.id) {
		setPlaced(back.id);
		setTab(tabOf(back));
	}
	const location = useLocation();
	const navigate = useNavigate();
	const state = location.state as SupportState;
	// Hand the ask box the draft once: clear compose so back/refresh does not refill it.
	useEffect(() => {
		const compose = state?.compose;
		if (!compose) return;
		setAsk((a) => ({ ...a, draft: compose }));
		navigate(`${location.pathname}${location.search}`, {
			replace: true,
			state: state.from ? { from: state.from } : null,
		});
	}, [state, location.pathname, location.search, navigate]);
	const sent = (ticket: CustomerTicket) => {
		const number = ticket.number;
		setAsk((a) => ({ draft: null, key: a.key + 1 }));
		setFresh(ticket.id);
		setTab("open");
		setQuery("");
		toast.success(t`Ticket #${number} sent.`);
	};
	return (
		<div ref={here}>
			{open && <SupportTicketRoute />}
			{/* Kept while a ticket is open, so a half-written ticket survives the visit. */}
			<div hidden={open}>
				<PageContainer width="lg" className={classes.page}>
					<header className={classes.pageHead}>
						<Title order={3}>
							<Trans>Support</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>
								Ask us anything. We answer here and email you when we do.
							</Trans>
						</Text>
					</header>
					<AskBox key={ask.key} draft={ask.draft} onSent={sent} />
					{!open && (
						<>
							{isLoading && <Loader size="sm" m="md" />}
							{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
							{tickets && (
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
									query={query}
									onQuery={setQuery}
									selected={lastOpen.current}
									fresh={fresh}
								/>
							)}
						</>
					)}
				</PageContainer>
			</div>
		</div>
	);
};

function Desk({
	tickets,
	more,
	tab,
	onTab,
	query,
	onQuery,
	selected,
	fresh,
}: {
	tickets: CustomerTicket[];
	/** Older tickets past the ones shown, a page at a time. */
	more: { load: () => void; loading: boolean; failed: boolean } | null;
	tab: Tab | null;
	onTab: (tab: Tab) => void;
	query: string;
	onQuery: (query: string) => void;
	selected: string | undefined;
	fresh: string | null;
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
	if (!tickets.length)
		return (
			<Text size="sm" c="dimmed" py="md" data-testid="support-first">
				<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
			</Text>
		);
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
				<>
					<TicketColumns />
					<ul className={classes.list}>
						{rows.map((ticket) => (
							<li key={ticket.id}>
								<TicketRow
									ticket={ticket}
									selected={ticket.id === selected}
									fresh={ticket.id === fresh}
								/>
							</li>
						))}
					</ul>
				</>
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
			className={classes.desk}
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
					<Tabs.Tab value="resolved" rightSection={count("resolved")}>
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
				<Tabs.Panel key={k} value={k}>
					{panel}
				</Tabs.Panel>
			))}
		</Tabs>
	);
}
