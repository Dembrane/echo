import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Stack, Title } from "@mantine/core";
import { useDisclosure, useDocumentTitle } from "@mantine/hooks";
import { PlusIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import { useMyTickets } from "./api";
import { NewTicketModal } from "./NewTicketModal";
import type { Compose, SupportState } from "./origin";
import { TicketList } from "./parts";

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
				{tickets && (
					<TicketList
						tickets={tickets}
						empty={
							<Trans>No tickets yet. Ask us anything, we answer here.</Trans>
						}
					/>
				)}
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
