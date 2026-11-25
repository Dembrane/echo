import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Stack, Title } from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { PlusIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useMyTickets } from "./api";
import { NewTicketModal } from "./NewTicketModal";
import type { Compose, SupportState } from "./origin";
import { TicketList } from "./parts";
import classes from "./support.module.css";

/** The list; with a ticket open, the list narrows to a column and the ticket opens beside it. */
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
			{isLoading && <Loader size="sm" m={open ? "md" : 0} />}
			{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
			{tickets && (
				<TicketList
					tickets={tickets}
					selected={ticketId}
					page={!open}
					empty={
						<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
					}
				/>
			)}
		</>
	);
	return (
		<>
			{open ? (
				<div className={classes.panels}>
					<div className={classes.listPanel} data-testid="support-list-panel">
						<div className={classes.listHead}>{head}</div>
						{list}
					</div>
					<Outlet />
				</div>
			) : (
				<PageContainer width="md" className="mx-auto">
					<Stack gap="lg">
						<Group justify="space-between">{head}</Group>
						{list}
					</Stack>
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
		</>
	);
};
