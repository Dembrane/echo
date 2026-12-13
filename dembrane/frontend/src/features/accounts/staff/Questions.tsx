import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Accordion,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	Paper,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { draftId, sentBefore } from "@/features/support/api";
import { Linkified } from "@/features/support/linkify";
import { SentBefore } from "@/features/support/parts";
import {
	accountKeys,
	useAccountQuestion,
	useAccountsMutation,
} from "../api/hooks";
import type { AccountCardT } from "../contract/contract.gen";
import { AskForm } from "../customer/Questions";
import { formatDateTime, ticketStatusLabel } from "../format";
import { Section } from "../ui";

type Summary = AccountCardT["tickets"][number];

/** Staff: an organisation's questions and answers with dembrane, on the account card. */
export function Questions({
	orgId,
	tickets,
}: {
	orgId: string;
	tickets: Summary[];
}) {
	const [asking, setAsking] = useState(false);
	const [expanded, setExpanded] = useState<string | null>(null);
	const grant = useStaffGrant("staff:accounts");
	if (!grant.read) return null;
	return (
		<Section
			title={<Trans>Questions</Trans>}
			testId="questions"
			action={
				grant.write &&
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
				{grant.write && asking && (
					<AskForm orgId={orgId} side="staff" onDone={() => setAsking(false)} />
				)}
				{tickets.length === 0 && !asking && (
					<Text size="sm" c="dimmed">
						<Trans>No questions yet.</Trans>
					</Text>
				)}
				{tickets.length > 0 && (
					<Accordion
						value={expanded}
						onChange={setExpanded}
						variant="separated"
						chevronPosition="right"
					>
						{tickets.map((ticket) => (
							<TicketItem
								key={ticket.id}
								ticket={ticket}
								orgId={orgId}
								expanded={expanded === ticket.id}
								viewerId={grant.viewerId}
								writable={grant.write}
							/>
						))}
					</Accordion>
				)}
			</Stack>
		</Section>
	);
}

function TicketItem({
	ticket,
	orgId,
	expanded,
	viewerId,
	writable,
}: {
	ticket: Summary;
	orgId: string;
	expanded: boolean;
	viewerId: string | undefined;
	writable: boolean;
}) {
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
				<Thread
					summary={ticket}
					orgId={orgId}
					writable={writable}
					expanded={expanded}
					viewerId={viewerId}
				/>
			</Accordion.Panel>
		</Accordion.Item>
	);
}

function Thread({
	summary,
	orgId,
	writable,
	expanded,
	viewerId,
}: {
	summary: Summary;
	orgId: string;
	writable: boolean;
	expanded: boolean;
	viewerId: string | undefined;
}) {
	const request = useAccountQuestion(
		orgId,
		summary.summary_only && expanded ? summary.id : undefined,
		viewerId,
	);
	const ticket = summary.summary_only ? request.data : summary;
	const { i18n } = useLingui();
	const qc = useQueryClient();
	const [reply, setReply] = useState("");
	// One id per reply: a retry posts it once, a new one goes after it is sent.
	const [id, setId] = useState(draftId);
	const mutation = useAccountsMutation(
		"staffReplyTicket",
		{ orgId, ticketId: summary.id },
		undefined,
		true,
	);
	// Keep the unsent draft and its id on collapse, without keeping the thread data.
	if (!expanded) return null;
	if (request.error)
		return (
			<ErrorNotice
				error={request.error}
				onRetry={() => void request.refetch()}
				inSupport
			/>
		);
	if (!ticket) return <Loader size="sm" />;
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
					mutation.reset();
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
			{writable && ticket.status !== "resolved" && (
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
									Your earlier reply was sent. Send again to add this edit as a
									new reply.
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
	);
}
