import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Loader, Title } from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { PlusIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useMyTickets } from "./api";
import { NewTicketModal } from "./NewTicketModal";
import type { Compose, SupportState } from "./origin";
import { TicketList } from "./parts";
import classes from "./support.module.css";

/** One layout: the list on the left; opening a ticket narrows it to a column and slides the ticket in beside it. */
export const SupportRoute = () => {
	const { ticketId } = useParams();
	const open = !!ticketId;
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
				variant={open ? "default" : "filled"}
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
					selected={ticketId}
					empty={
						<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
					}
				/>
			)}
		</>
	);
	return (
		<>
			<div className={classes.panels} data-open={open || undefined}>
				<div className={classes.listPanel} data-testid="support-list-panel">
					<div className={classes.listInner}>
						<div className={classes.listHead}>{head}</div>
						{list}
					</div>
				</div>
				<Outlet />
			</div>
			<NewTicketModal
				opened={raising}
				draft={draft}
				onClose={() => {
					raise.close();
					setDraft(null);
				}}
			/>
		</>
	);
};
