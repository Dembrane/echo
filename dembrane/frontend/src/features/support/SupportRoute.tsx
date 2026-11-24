import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Loader,
	Paper,
	Stack,
	Text,
	Title,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { CaretDownIcon, PlusIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { type CustomerTicket, useMyTickets } from "./api";
import { ticketFacts } from "./labels";
import { NewTicketModal } from "./NewTicketModal";
import type { Compose, SupportState } from "./origin";
import { StatusBadge } from "./parts";

export const SupportRoute = () => {
	useDocumentTitle(t`Support | dembrane`);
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
	return (
		<PageContainer width="md">
			<Stack gap="lg">
				<Group justify="space-between">
					<Title order={3}>
						<Trans>Support</Trans>
					</Title>
					<Button
						leftSection={<PlusIcon size={16} />}
						onClick={() => {
							setDraft(null);
							raise.open();
						}}
						data-testid="support-new-ticket"
					>
						<Trans>New ticket</Trans>
					</Button>
				</Group>
				{isLoading && <Loader size="sm" />}
				{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
				{tickets && <TicketList tickets={tickets} />}
			</Stack>
			<NewTicketModal
				opened={raising}
				draft={draft}
				onClose={() => {
					raise.close();
					setDraft(null);
				}}
			/>
		</PageContainer>
	);
};

function TicketList({ tickets }: { tickets: CustomerTicket[] }) {
	const [showResolved, resolvedFold] = useDisclosure(false);
	if (!tickets.length)
		return (
			<Text size="sm" c="dimmed">
				<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
			</Text>
		);
	const open = tickets.filter((x) => x.status !== "resolved");
	const resolved = tickets.filter((x) => x.status === "resolved");
	const count = resolved.length;
	return (
		<Stack gap="lg">
			{open.length ? (
				<Stack gap="xs">
					{open.map((ticket) => (
						<TicketRow key={ticket.id} ticket={ticket} />
					))}
				</Stack>
			) : (
				<Text size="sm" c="dimmed">
					<Trans>No open tickets. Ask us anything, we answer here.</Trans>
				</Text>
			)}
			{count > 0 && (
				<Stack gap="xs">
					<UnstyledButton
						onClick={resolvedFold.toggle}
						aria-expanded={showResolved}
						className="inline-flex items-center gap-2 self-start"
					>
						<CaretDownIcon
							size={14}
							style={{
								transform: showResolved ? "rotate(0deg)" : "rotate(-90deg)",
								transition: "transform 0.15s ease",
							}}
						/>
						<Text size="sm" fw={500} c="dimmed">
							<Trans>Resolved ({count})</Trans>
						</Text>
					</UnstyledButton>
					{showResolved &&
						resolved.map((ticket) => (
							<TicketRow key={ticket.id} ticket={ticket} />
						))}
				</Stack>
			)}
		</Stack>
	);
}

function TicketRow({ ticket }: { ticket: CustomerTicket }) {
	const { state } = useLocation();
	const formatDate = useFormatDate();
	const resolved = ticket.status === "resolved";
	return (
		<I18nLink
			to={`/support/${ticket.id}`}
			state={state}
			className="block no-underline"
			style={{ color: "inherit" }}
		>
			<Paper p="md" className="app-do">
				<Group justify="space-between" wrap="nowrap" gap="sm">
					<Stack gap={2} miw={0}>
						<Text
							size="sm"
							fw={500}
							c={resolved ? "dimmed" : undefined}
							truncate
						>
							<Text span c="dimmed" inherit>
								#{ticket.number}
							</Text>{" "}
							{ticket.subject}
						</Text>
						<Text size="xs" c="dimmed" truncate>
							{[...ticketFacts(ticket), formatDate(ticket.updated_at)].join(
								" · ",
							)}
						</Text>
					</Stack>
					<StatusBadge ticket={ticket} />
				</Group>
			</Paper>
		</I18nLink>
	);
}
