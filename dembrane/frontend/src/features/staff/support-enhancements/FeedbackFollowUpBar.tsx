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
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { draftId } from "@/features/support/api";
import { readApiError } from "@/lib/errors/read";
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

type Draft = { subject: string; body: string };
type Submission =
	| { state: "editing" }
	| { state: "uncertain" }
	| { state: "linking" | "linked"; id: string; number: number };

export function FeedbackFollowUpBar(props: FeedbackFollowUpBarProps) {
	// Next and Previous reuse the drawer. Neither audience nor the ticket retry
	// identifier may carry over to another feedback entry.
	return <FeedbackActions key={props.feedbackId} {...props} />;
}

function FeedbackActions({
	feedbackId,
	userEmail,
	workspaceId,
	comment,
}: FeedbackFollowUpBarProps) {
	const { read, write } = useStaffPermissions();
	const statesQuery = useFeedbackTriageStates([feedbackId]);
	const patchTriage = usePatchFeedbackTriage();
	const createFollowUp = useCreateFollowUpTicket();
	const [submission, setSubmission] = useState<Submission>({
		state: "editing",
	});
	const currentState = statesQuery.data?.[feedbackId];
	const triageStatus =
		submission.state === "linked" && !currentState?.linked_ticket_id
			? "ticket_opened"
			: (currentState?.triage_status ?? "untriaged");
	const linkedTicketId =
		currentState?.linked_ticket_id ??
		(submission.state === "linked" ? submission.id : null);
	const canReview = write("staff:feedback") && statesQuery.isSuccess;
	const canCreate =
		canReview &&
		write("staff:support", "staff:support_open") &&
		!linkedTicketId;
	const [modalOpen, setModalOpen] = useState(false);
	const [staffDraft, setStaffDraft] = useState<Draft>({
		body: "",
		subject: "",
	});
	const [customerDraft, setCustomerDraft] = useState<Draft>({
		body: "",
		subject: "",
	});
	const [email, setEmail] = useState("");
	const [internal, setInternal] = useState(true);
	const [clientTicketId, setClientTicketId] = useState("");
	const [submitError, setSubmitError] = useState<string | null>(null);
	const { subject, body } = internal ? staffDraft : customerDraft;
	const change = internal ? setStaffDraft : setCustomerDraft;
	const pending = patchTriage.isPending || createFollowUp.isPending;
	const locked = pending || submission.state !== "editing";

	const openFollowUpModal = () => {
		if (!canCreate || pending) return;
		if (submission.state === "editing") {
			// The full model exchange stays behind the feedback permission.
			setStaffDraft({
				body: comment?.trim() ?? "",
				subject: t`Follow-up on response feedback`,
			});
			setCustomerDraft({ body: "", subject: "" });
			setEmail(userEmail ?? "");
			setInternal(true);
			setClientTicketId(draftId());
			setSubmitError(null);
		}
		setModalOpen(true);
	};
	const closeFollowUpModal = () => {
		if (!pending) setModalOpen(false);
	};
	const valid =
		subject.trim() &&
		body.trim() &&
		body.trim().length <= 8000 &&
		(internal || email.trim());
	const handleSubmitFollowUp = async () => {
		if (!canCreate || pending || !valid || submission.state === "linked")
			return;
		setSubmitError(null);
		let ticket: { id: string; number: number };
		try {
			ticket =
				submission.state === "linking"
					? submission
					: await createFollowUp.mutateAsync({
							body: body.trim(),
							clientTicketId,
							internal,
							requester_email: internal ? null : email.trim(),
							subject: subject.trim(),
							workspace_id: internal ? null : (workspaceId ?? null),
						});
		} catch (error) {
			const status = readApiError(error).status;
			if (!status || status >= 500 || status === 408) {
				setSubmission({ state: "uncertain" });
				setSubmitError(
					t`The server did not confirm the ticket. Retry the same request to check without creating a duplicate.`,
				);
			} else {
				setSubmission({ state: "editing" });
				setSubmitError(
					t`Could not open the ticket. Check the recipient, workspace and message.`,
				);
			}
			return;
		}
		const created = { id: ticket.id, number: ticket.number };
		setSubmission({ state: "linking", ...created });
		try {
			await patchTriage.mutateAsync({
				feedbackId,
				linked_ticket_id: ticket.id,
				triage_status: "ticket_opened",
			});
			setSubmission({ state: "linked", ...created });
			setModalOpen(false);
		} catch {
			setSubmitError(
				t`Ticket #${ticket.number} was created, but the link failed. Retry only the link.`,
			);
		}
	};
	if (statesQuery.isError)
		return <LoadFailure retry={() => void statesQuery.refetch()} />;
	if (!statesQuery.isSuccess)
		return (
			<Text size="xs" role="status">
				<Trans>Checking for a linked ticket…</Trans>
			</Text>
		);
	const createLabel =
		submission.state === "linking"
			? t`Retry link`
			: submission.state === "uncertain"
				? t`Retry the same ticket`
				: t`Create follow-up support ticket`;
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
					{canReview &&
						submission.state === "editing" &&
						triageStatus !== "reviewed" && (
							<Button
								disabled={pending}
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

					{canReview &&
						submission.state === "editing" &&
						triageStatus !== "dismissed" && (
							<Button
								disabled={pending}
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

					{linkedTicketId && read("staff:support") ? (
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
						canCreate && (
							<Button
								disabled={pending}
								size="xs"
								variant="filled"
								leftSection={
									<Ticket size={16} weight="light" aria-hidden="true" />
								}
								onClick={openFollowUpModal}
								data-testid="feedback-create-ticket-trigger"
							>
								{createLabel}
							</Button>
						)
					)}
				</Group>
			</Group>

			<Modal
				opened={modalOpen && canCreate}
				onClose={closeFollowUpModal}
				title={t`Create follow-up support ticket`}
				size="md"
			>
				<Stack gap="sm">
					<Checkbox
						size="xs"
						label={t`Internal ticket (not visible to customer)`}
						checked={internal}
						disabled={locked}
						onChange={(e) => {
							setInternal(e.currentTarget.checked);
							setSubmitError(null);
						}}
					/>
					<Text size="xs" role="status">
						{internal
							? t`Only support staff can read this ticket. Check the comment before sharing it.`
							: t`The requester can see this ticket. Write a new message for them.`}
					</Text>
					<TextInput
						size="xs"
						label={t`Subject`}
						value={subject}
						disabled={locked}
						maxLength={255}
						onChange={(e) => change({ body, subject: e.currentTarget.value })}
						data-testid="feedback-ticket-subject-input"
					/>
					{!internal && (
						<TextInput
							size="xs"
							label={t`Requester email`}
							placeholder={t`name@organisation.org`}
							disabled={locked}
							maxLength={255}
							type="email"
							autoComplete="off"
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
						disabled={locked}
						maxLength={8000}
						error={
							body.length > 8000
								? t`Shorten the message to 8,000 characters.`
								: null
						}
						onChange={(e) => change({ body: e.currentTarget.value, subject })}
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
							loading={pending}
							disabled={!valid}
							onClick={() => void handleSubmitFollowUp()}
							data-testid="feedback-ticket-submit"
						>
							{submission.state === "editing"
								? internal
									? t`Create internal ticket`
									: t`Create customer ticket`
								: createLabel}
						</Button>
						<Button
							size="xs"
							variant="subtle"
							disabled={pending}
							onClick={closeFollowUpModal}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Box>
	);
}
