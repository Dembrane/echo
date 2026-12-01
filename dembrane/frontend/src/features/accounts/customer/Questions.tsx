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
	TextInput,
} from "@mantine/core";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { sentBefore, useRefreshMyTickets } from "@/features/support/api";
import { useDraft } from "@/features/support/draft";
import { SentBefore } from "@/features/support/parts";
import { useAccountsMutation } from "../api/hooks";
import type { TicketT } from "../contract/contract.gen";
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
						variant="light"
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
					<Accordion variant="separated" radius="md" chevronPosition="right">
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
	const [reply, setReply] = useState("");
	const mutation = useAccountsMutation("staffReplyTicket", {
		orgId,
		ticketId: ticket.id,
	});
	const send = (close = false) =>
		mutation.mutate(
			{ body: { body: reply, close } },
			{ onSuccess: () => setReply("") },
		);
	return (
		<Accordion.Item value={ticket.id} data-testid="ticket">
			<Accordion.Control>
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
									radius="md"
									bg={ours ? "var(--app-action-tint)" : "var(--app-quiet)"}
								>
									<Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
										{m.body}
									</Text>
								</Paper>
								<Text size="xs" c="dimmed" ta={ours ? "right" : "left"} mt={2}>
									{ours ? "dembrane" : (m.author_name ?? t`Customer`)} ·{" "}
									{formatDateTime(m.created_at, i18n.locale)}
								</Text>
							</Box>
						);
					})}
					{ticket.status !== "resolved" && (
						<Stack gap={6}>
							<Textarea
								aria-label={t`Reply`}
								placeholder={t`Write a reply`}
								autosize
								minRows={2}
								value={reply}
								onChange={(e) => setReply(e.currentTarget.value)}
							/>
							<Group justify="flex-end" gap="xs">
								<Button
									variant="default"
									size="xs"
									disabled={!reply.trim()}
									onClick={() => send(true)}
								>
									<Trans>Reply and resolve</Trans>
								</Button>
								<Button
									size="xs"
									disabled={!reply.trim()}
									loading={mutation.isPending}
									onClick={() => send()}
									data-testid="ticket-reply"
								>
									<Trans>Reply</Trans>
								</Button>
							</Group>
						</Stack>
					)}
				</Stack>
			</Accordion.Panel>
		</Accordion.Item>
	);
}

export function AskForm({
	orgId,
	side,
	onDone,
	bare = false,
}: {
	orgId: string;
	side: "customer" | "staff";
	/** Called with the new ticket once sent, with nothing on Cancel. */
	onDone: (sent?: TicketT) => void;
	/** Without its own frame, inside a dialog. */
	bare?: boolean;
}) {
	// Kept for this tab until sent; the id goes with a customer's send so a retry lands once.
	const draft = useDraft(`question:${side}:${orgId}`, {
		body: "",
		subject: "",
	});
	const { body, subject } = draft.fields;
	const refresh = useRefreshMyTickets();
	const mutation = useAccountsMutation(
		side === "customer" ? "openTicket" : "staffOpenTicket",
		{ orgId },
		draft.clear,
	);
	const send = () =>
		mutation.mutate(
			{
				body: {
					body,
					subject,
					...(side === "customer" ? { id: draft.id } : {}),
				},
			},
			{
				onError: (e) => {
					if (!sentBefore(e)) return;
					draft.renew();
					refresh();
				},
				onSuccess: (sent) => onDone(sent),
			},
		);
	const fields = (
		<Stack gap="xs">
			<TextInput
				label={t`Subject`}
				value={subject}
				onChange={(e) => draft.set({ subject: e.currentTarget.value })}
				maxLength={255}
				data-autofocus
				data-testid="question-subject"
			/>
			<Textarea
				label={side === "customer" ? t`Your question` : t`Message`}
				autosize
				minRows={3}
				value={body}
				onChange={(e) => draft.set({ body: e.currentTarget.value })}
				maxLength={8000}
				data-testid="question-body"
			/>
			{mutation.error &&
				(sentBefore(mutation.error) ? (
					<SentBefore>
						<Trans>
							We got your earlier version of this question. Send again to send
							this version as a new question.
						</Trans>
					</SentBefore>
				) : (
					<ErrorNotice error={mutation.error} onRetry={send} inSupport />
				))}
			<Group justify="flex-end" gap="xs">
				<Button variant="default" onClick={() => onDone()}>
					<Trans>Cancel</Trans>
				</Button>
				<Button
					disabled={!subject.trim() || !body.trim()}
					loading={mutation.isPending}
					onClick={send}
					data-testid="question-send"
				>
					<Trans>Send</Trans>
				</Button>
			</Group>
		</Stack>
	);
	return bare ? (
		fields
	) : (
		<Paper withBorder p="sm" radius="md">
			{fields}
		</Paper>
	);
}
