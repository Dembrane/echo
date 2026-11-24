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
} from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { PlusIcon } from "@phosphor-icons/react";
import { useLocation } from "react-router";
import { useFormatDate } from "@/components/announcement/utils/dateUtils";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { type CustomerTicket, useMyTickets } from "./api";
import { ticketWorkspace } from "./labels";
import { NewTicketModal } from "./NewTicketModal";
import { StatusBadge } from "./parts";

export const SupportRoute = () => {
	useDocumentTitle(t`Support | dembrane`);
	const { data: tickets, isLoading, error, refetch } = useMyTickets();
	const [raising, raise] = useDisclosure(false);
	return (
		<PageContainer width="md">
			<Stack gap="lg">
				<Group justify="space-between">
					<Title order={3}>
						<Trans>Support</Trans>
					</Title>
					<Button
						leftSection={<PlusIcon size={16} />}
						onClick={raise.open}
						data-testid="support-new-ticket"
					>
						<Trans>New ticket</Trans>
					</Button>
				</Group>
				{isLoading && <Loader size="sm" />}
				{error && <ErrorNotice error={error} onRetry={() => refetch()} />}
				{tickets?.length === 0 && (
					<Text size="sm" c="dimmed">
						<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
					</Text>
				)}
				{tickets && tickets.length > 0 && (
					<Stack gap="xs">
						{tickets.map((ticket) => (
							<TicketRow key={ticket.id} ticket={ticket} />
						))}
					</Stack>
				)}
			</Stack>
			<NewTicketModal opened={raising} onClose={raise.close} />
		</PageContainer>
	);
};

function TicketRow({ ticket }: { ticket: CustomerTicket }) {
	const { state } = useLocation();
	const formatDate = useFormatDate();
	const place = ticketWorkspace(ticket);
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
						<Text size="sm" fw={500} truncate>
							<Text span c="dimmed" inherit>
								#{ticket.number}
							</Text>{" "}
							{ticket.subject}
						</Text>
						<Text size="xs" c="dimmed" truncate>
							{place && `${place} · `}
							{formatDate(ticket.updated_at)}
						</Text>
					</Stack>
					<StatusBadge ticket={ticket} />
				</Group>
			</Paper>
		</I18nLink>
	);
}
