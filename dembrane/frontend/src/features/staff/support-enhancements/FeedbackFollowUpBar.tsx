import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Modal,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { ArrowSquareOut, Check, Ticket, X } from "@phosphor-icons/react";
import { useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { draftId } from "@/features/support/api";
import {
	type FeedbackTriageStatus,
	useCreateFollowUpTicket,
	useFeedbackTriageStates,
	usePatchFeedbackTriage,
} from "./api";

export interface FeedbackFollowUpBarProps {
	feedbackId: string;
	userEmail?: string | null;
	workspaceId?: string | null;
	prompt?: string | null;
	responseSnapshot?: string | null;
	comment?: string | null;
}

const STATUS_META: Record<
	FeedbackTriageStatus,
	{ label: () => string; color: string }
> = {
	dismissed: { color: "gray", label: () => t`Dismissed` },
	reviewed: { color: "green", label: () => t`Reviewed` },
	ticket_opened: { color: "primary", label: () => t`Ticket opened` },
	untriaged: { color: "gray", label: () => t`Untriaged` },
};

function buildDefaultSubject(
	comment?: string | null,
	prompt?: string | null,
): string {
	const raw = (comment?.trim() || prompt?.trim() || "").replace(/\s+/g, " ");
	if (!raw) return t`Follow-up on response feedback`;
	const clipped = raw.length > 72 ? `${raw.slice(0, 69)}...` : raw;
	return t`Follow-up: ${clipped}`;
}

function buildDefaultBody({
	comment,
	prompt,
	responseSnapshot,
}: Pick<
	FeedbackFollowUpBarProps,
	"comment" | "prompt" | "responseSnapshot"
>): string {
	const parts: string[] = [];
	const nl = String.fromCharCode(10);
	if (comment?.trim()) {
		parts.push(`${t`Feedback comment:`}${nl}${comment.trim()}`);
	}
	if (prompt?.trim()) {
		parts.push(`${t`Question:`}${nl}${prompt.trim()}`);
	}
	if (responseSnapshot?.trim()) {
		const excerpt =
			responseSnapshot.trim().length > 600
				? `${responseSnapshot.trim().slice(0, 597)}...`
				: responseSnapshot.trim();
		parts.push(`${t`Response excerpt:`}${nl}${excerpt}`);
	}
	return parts.join(`${nl}${nl}`);
}

export function FeedbackFollowUpBar({
	feedbackId,
	userEmail,
	workspaceId,
	prompt,
	responseSnapshot,
	comment,
}: FeedbackFollowUpBarProps) {
	const statesQuery = useFeedbackTriageStates([feedbackId]);
	const patchTriage = usePatchFeedbackTriage();
	const createFollowUp = useCreateFollowUpTicket();

	const currentState = statesQuery.data?.[feedbackId];
	const triageStatus: FeedbackTriageStatus =
		currentState?.triage_status ?? "untriaged";
	const linkedTicketId = currentState?.linked_ticket_id ?? null;

	const [modalOpen, setModalOpen] = useState(false);
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [email, setEmail] = useState("");
	const [internal, setInternal] = useState(false);
	const [clientTicketId, setClientTicketId] = useState("");
	const [submitError, setSubmitError] = useState<string | null>(null);

	const openFollowUpModal = () => {
		setSubject(buildDefaultSubject(comment, prompt));
		setBody(buildDefaultBody({ comment, prompt, responseSnapshot }));
		setEmail(userEmail ?? "");
		setInternal(!userEmail);
		setClientTicketId(draftId());
		setSubmitError(null);
		setModalOpen(true);
	};

	const closeFollowUpModal = () => {
		setModalOpen(false);
		setSubmitError(null);
	};

	const handleSubmitFollowUp = async () => {
		const cleanSubject = subject.trim();
		const cleanBody = body.trim();
		if (!cleanSubject || !cleanBody) return;
		setSubmitError(null);
		try {
			await createFollowUp.mutateAsync({
				body: cleanBody,
				clientTicketId: clientTicketId || undefined,
				feedbackId,
				internal,
				requester_email: internal ? null : email.trim() || null,
				subject: cleanSubject,
				workspace_id: workspaceId ?? null,
			});
			closeFollowUpModal();
		} catch (error) {
			setSubmitError(
				error instanceof Error && error.message
					? error.message
					: t`Could not create follow-up ticket. Try again.`,
			);
		}
	};

	const statusMeta = STATUS_META[triageStatus];

	return (
		<Box
			py="sm"
			data-testid="feedback-follow-up-bar"
			style={{
				borderBottom: "1px solid var(--border-subtle)",
				borderTop: "1px solid var(--border-subtle)",
			}}
		>
			<Group gap="sm" align="center" wrap="wrap">
				<Badge
					size="sm"
					variant="outline"
					color={statusMeta.color}
					data-testid="feedback-triage-status"
				>
					{statusMeta.label()}
				</Badge>

				<Group gap="xs" align="center" justify="flex-start" wrap="wrap">
					{triageStatus !== "reviewed" && (
						<Button
							size="xs"
							variant="default"
							leftSection={
								<Check size={16} weight="light" aria-hidden="true" />
							}
							loading={
								patchTriage.isPending &&
								patchTriage.variables?.triage_status === "reviewed"
							}
							onClick={() =>
								patchTriage.mutate({
									feedbackId,
									triage_status: "reviewed",
								})
							}
							data-testid="feedback-mark-reviewed"
						>
							<Trans>Mark reviewed</Trans>
						</Button>
					)}

					{triageStatus !== "dismissed" && (
						<Button
							size="xs"
							variant="subtle"
							leftSection={<X size={16} weight="light" aria-hidden="true" />}
							loading={
								patchTriage.isPending &&
								patchTriage.variables?.triage_status === "dismissed"
							}
							onClick={() =>
								patchTriage.mutate({
									feedbackId,
									triage_status: "dismissed",
								})
							}
							data-testid="feedback-dismiss"
						>
							<Trans>Dismiss</Trans>
						</Button>
					)}

					{linkedTicketId ? (
						<Anchor
							component={I18nLink}
							to={`/staff/support/${linkedTicketId}`}
							size="xs"
							c="primary"
							data-testid="feedback-linked-ticket-link"
						>
							<Group gap={4} wrap="nowrap" component="span">
								<Ticket size={16} weight="light" aria-hidden="true" />
								<Text span size="xs" inherit>
									<Trans>Open linked ticket</Trans>
								</Text>
								<ArrowSquareOut size={16} weight="light" aria-hidden="true" />
							</Group>
						</Anchor>
					) : (
						<Button
							size="xs"
							variant="filled"
							leftSection={
								<Ticket size={16} weight="light" aria-hidden="true" />
							}
							onClick={openFollowUpModal}
							data-testid="feedback-create-ticket-trigger"
						>
							<Trans>Create follow-up support ticket</Trans>
						</Button>
					)}
				</Group>
			</Group>

			<Modal
				opened={modalOpen}
				onClose={closeFollowUpModal}
				title={t`Create follow-up support ticket`}
				size="md"
			>
				<Stack gap="sm">
					<TextInput
						size="xs"
						label={t`Subject`}
						value={subject}
						onChange={(e) => setSubject(e.currentTarget.value)}
						data-testid="feedback-ticket-subject-input"
					/>
					<Checkbox
						size="xs"
						label={t`Internal ticket (not visible to customer)`}
						checked={internal}
						onChange={(e) => setInternal(e.currentTarget.checked)}
					/>
					{!internal && (
						<TextInput
							size="xs"
							label={t`Requester email`}
							placeholder={t`name@organisation.org`}
							value={email}
							onChange={(e) => setEmail(e.currentTarget.value)}
							data-testid="feedback-ticket-email-input"
						/>
					)}
					<Textarea
						size="xs"
						label={t`Message`}
						minRows={5}
						value={body}
						onChange={(e) => setBody(e.currentTarget.value)}
						data-testid="feedback-ticket-body-input"
					/>
					{submitError && (
						<Text
							size="xs"
							c="red"
							role="alert"
							data-testid="feedback-ticket-error"
						>
							{submitError}
						</Text>
					)}
					<Group gap="xs" justify="flex-start">
						<Button
							size="xs"
							variant="filled"
							loading={createFollowUp.isPending}
							disabled={
								!subject.trim() || !body.trim() || (!internal && !email.trim())
							}
							onClick={() => void handleSubmitFollowUp()}
							data-testid="feedback-ticket-submit"
						>
							<Trans>Create ticket</Trans>
						</Button>
						<Button size="xs" variant="subtle" onClick={closeFollowUpModal}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Box>
	);
}
