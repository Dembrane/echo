import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Loader, Title } from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { PlusIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useMyTickets } from "./api";
import { NewTicketModal } from "./NewTicketModal";
import type { Compose, SupportState } from "./origin";
import { TicketList } from "./parts";
import classes from "./support.module.css";

/** The list is one page and each ticket another; the ticket's title glides between them. */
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
	const { data: tickets, isLoading, error, refetch } = useMyTickets();
	const [raising, raise] = useDisclosure(false);
	const [draft, setDraft] = useState<Compose | null>(null);
	const location = useLocation();
	const navigate = useNavigate();
	const state = location.state as SupportState;
	// Open once: clear compose so back/refresh does not reopen.
	useEffect(() => {
		if (!state?.compose) return;
		setDraft(state.compose);
		raise.open();
		navigate(`${location.pathname}${location.search}`, {
			replace: true,
			state: state.from ? { from: state.from } : null,
		});
	}, [state, location.pathname, location.search, navigate, raise.open]);
	// Fetch the ticket view early so opening one does not wait on its code.
	useEffect(() => {
		void import("./SupportTicketRoute");
	}, []);
	const head = (
		<>
			<Title order={3}>
				<Trans>Support</Trans>
			</Title>
			<Button
				variant="filled"
				leftSection={<PlusIcon size={16} />}
				onClick={() => {
					setDraft(null);
					raise.open();
				}}
				data-testid="support-new-ticket"
			>
				<Trans>New ticket</Trans>
			</Button>
		</>
	);
	const list = (
		<>
			{isLoading && <Loader size="sm" m="md" />}
			{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
			{tickets && (
				<TicketList
					tickets={tickets}
					selected={lastOpen.current}
					empty={
						<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
					}
				/>
			)}
		</>
	);
	return (
		<div ref={here}>
			{open ? (
				<Outlet />
			) : (
				<PageContainer width="md">
					<div className={classes.listHead}>{head}</div>
					{list}
				</PageContainer>
			)}
			<NewTicketModal
				opened={raising}
				draft={draft}
				onClose={() => {
					raise.close();
					setDraft(null);
				}}
			/>
		</div>
	);
};
