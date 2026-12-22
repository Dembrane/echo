import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Paper,
	Stack,
	Textarea,
	TextInput,
} from "@mantine/core";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { sentBefore, useRefreshMyTickets } from "@/features/support/api";
import { useDraft } from "@/features/support/draft";
import { DraftFields, SentBefore } from "@/features/support/parts";
import { useAccountsMutation } from "../api/hooks";
import type { TicketT } from "../contract/contract.gen";

export function AskForm({
	orgId,
	side,
	onDone,
	bare = false,
	prefill,
	aiProvider,
}: {
	orgId: string;
	side: "customer" | "staff";
	/** Called with the new ticket once sent, with nothing on Cancel. */
	onDone: (sent?: TicketT) => void;
	/** Without its own frame, inside a dialog. */
	bare?: boolean;
	/** Words the form starts with, for a question asked from somewhere in particular. */
	prefill?: { subject: string; body: string } | undefined;
	/** Asked from the AI models page about this provider; its draft is kept apart. */
	aiProvider?: "scaleway" | "google";
}) {
	// Kept for this tab until sent; the id goes with a customer's send so a retry lands once.
	const draft = useDraft(
		[`question:${side}:${orgId}`, aiProvider].filter(Boolean).join(":"),
		{ body: prefill?.body ?? "", subject: prefill?.subject ?? "" },
	);
	const { body, subject } = draft.fields;
	const refresh = useRefreshMyTickets();
	const mutation = useAccountsMutation(
		side === "customer" ? "openTicket" : "staffOpenTicket",
		{ orgId },
		draft.clear,
		true,
	);
	const send = () =>
		mutation.mutate(
			{
				body: {
					body,
					subject,
					...(side === "customer" ? { id: draft.id } : {}),
					...(aiProvider && { ai_provider: aiProvider }),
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
			<DraftFields ready={draft.ready}>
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
			</DraftFields>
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
			<Group gap="xs" mt="xs">
				<Button
					variant="filled"
					disabled={!subject.trim() || !body.trim()}
					loading={mutation.isPending}
					onClick={send}
					data-testid="question-send"
				>
					<Trans>Send</Trans>
				</Button>
				<Button
					data-testid="ask-form-cancel-button"
					variant="subtle"
					color="gray"
					onClick={() => onDone()}
				>
					<Trans>Cancel</Trans>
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
