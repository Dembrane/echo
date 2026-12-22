import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Accordion,
	Badge,
	Box,
	Button,
	Group,
	Paper,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { draftId, sentBefore } from "@/features/support/api";
import { Linkified } from "@/features/support/linkify";
import { SentBefore } from "@/features/support/parts";
import { accountKeys, useAccountsMutation } from "../api/hooks";
import type { TicketT } from "../contract/contract.gen";
import { AskForm } from "../customer/Questions";
import { formatDateTime, ticketStatusLabel } from "../format";
import { Section } from "../ui";

/** Staff: an organisation's questions and answers with dembrane, on the account card. */
export function Questions({
	orgId,
	tickets,
}: {
	orgId: string;
	tickets: TicketT[];
}) {
	const [asking, setAsking] = useState(false);
	return (
		<Section
			title={<Trans>Questions</Trans>}
			testId="questions"
			action={
				!asking && (
					<Button
						size="xs"
						onClick={() => setAsking(true)}
						data-testid="ask-question"
					>
						<Trans>New message</Trans>
					</Button>
				)
			}
		>
			<Stack gap="xs">
				{asking && (
					<AskForm orgId={orgId} side="staff" onDone={() => setAsking(false)} />
				)}
				{tickets.length === 0 && !asking && (
					<Text size="sm" c="dimmed">
						<Trans>No questions yet.</Trans>
					</Text>
				)}
				{tickets.length > 0 && (
					<Accordion variant="separated" chevronPosition="right">
						{tickets.map((ticket) => (
							<TicketItem key={ticket.id} ticket={ticket} orgId={orgId} />
						))}
					</Accordion>
				)}
			</Stack>
		</Section>
	);
}

function TicketItem({ ticket, orgId }: { ticket: TicketT; orgId: string }) {
	const { i18n } = useLingui();
	const qc = useQueryClient();
	const [reply, setReply] = useState("");
	// One id per reply: a retry posts it once, a new one goes after it is sent.
	const [id, setId] = useState(draftId);
	const mutation = useAccountsMutation(
		"staffReplyTicket",
		{ orgId, ticketId: ticket.id },
		undefined,
		true,
	);
	const send = (close = false) => {
		const body = reply;
		mutation.mutate(
			{ body: { body, close, id } },
			{
				// Sent before under this id, then edited: the card shows it, the edit goes as a new reply.
				onError: (e) => {
					if (!sentBefore(e)) return;
					setId(draftId());
					qc.invalidateQueries({ queryKey: accountKeys.all });
				},
				// Words typed while it was sending stay.
				onSuccess: () => {
					setId(draftId());
					setReply((now) => (now === body ? "" : now));
				},
			},
		);
	};
	const pending = mutation.isPending;
	const busy = (close: boolean) =>
		pending && (mutation.variables?.body?.close ?? false) === close;
	return (
		<Accordion.Item value={ticket.id} data-testid="ticket">
			<Accordion.Control data-testid="ticket-item-accordion">
				<Group justify="space-between" wrap="nowrap" gap="xs">
					<Text size="sm" lineClamp={2}>
						{ticket.subject}
					</Text>
					<Badge
						size="sm"
						variant="light"
						color={ticket.status === "waiting_on_customer" ? "blue" : "gray"}
						style={{ flexShrink: 0 }}
					>
						{ticketStatusLabel(ticket.status)}
					</Badge>
				</Group>
			</Accordion.Control>
			<Accordion.Panel>
				<Stack gap="xs">
					{ticket.messages.map((m) => {
						const ours = m.from === "dembrane";
						return (
							<Box
								key={m.id}
								style={{
									alignSelf: ours ? "flex-end" : "flex-start",
									maxWidth: "85%",
								}}
							>
								<Paper
									p="xs"
									bg={ours ? "var(--app-action-tint)" : "var(--app-quiet)"}
								>
									<Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
										<Linkified text={m.body} />
									</Text>
								</Paper>
								<Text size="xs" c="dimmed" ta={ours ? "right" : "left"} mt="xs">
									{ours ? "dembrane" : (m.author_name ?? t`Customer`)} ·{" "}
									{formatDateTime(m.created_at, i18n.locale)}
								</Text>
							</Box>
						);
					})}
					{ticket.status !== "resolved" && (
						<Stack gap="xs">
							<Textarea
								aria-label={t`Reply`}
								placeholder={t`Write a reply`}
								autosize
								minRows={2}
								maxLength={8000}
								value={reply}
								onChange={(e) => setReply(e.currentTarget.value)}
							/>
							{mutation.error &&
								(sentBefore(mutation.error) ? (
									<SentBefore>
										<Trans>
											Your earlier reply was sent. Send again to add this edit
											as a new reply.
										</Trans>
									</SentBefore>
								) : (
									<ErrorNotice
										error={mutation.error}
										onRetry={() => send(mutation.variables?.body?.close)}
										inSupport
									/>
								))}
							<Group gap="xs">
								<Button
									size="xs"
									disabled={!reply.trim() || pending}
									loading={busy(false)}
									onClick={() => send()}
									data-testid="ticket-reply"
								>
									<Trans>Reply</Trans>
								</Button>
								<Button
									data-testid="ticket-item-reply-and-resolve-button"
									variant="default"
									size="xs"
									disabled={!reply.trim() || pending}
									loading={busy(true)}
									onClick={() => send(true)}
								>
									<Trans>Reply and resolve</Trans>
								</Button>
							</Group>
						</Stack>
					)}
				</Stack>
			</Accordion.Panel>
		</Accordion.Item>
	);
}
