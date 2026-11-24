import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	Modal,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { StopIcon } from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useState } from "react";
import { roles } from "@/colors";
import { CharsRemainingIndicator } from "@/components/common/CharsRemainingIndicator";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { toast } from "@/components/common/Toaster";
import { useVoiceTranscription } from "@/components/voice/useVoiceTranscription";
import { VoiceInputButton } from "@/components/voice/VoiceInputButton";
import { VoiceInputError } from "@/components/voice/VoiceInputError";
import { VoiceRecordingBar } from "@/components/voice/VoiceRecordingBar";
import { mergeTranscriptIntoDraft } from "@/components/voice/voiceInput";
import { IssueReportError, useSubmitIssueReportMutation } from "./hooks";

const MAX_MESSAGE_CHARS = 5000;
// Past this the field scrolls instead of the modal.
const MAX_MESSAGE_ROWS = 20;

const getReplayUrl = (): string | undefined => {
	try {
		return posthog.get_session_replay_url({ withTimestamp: true });
	} catch {
		return undefined;
	}
};

export const ReportIssueModal = ({
	opened,
	onClose,
	locale,
	workspaceId,
	projectId,
}: {
	opened: boolean;
	onClose: () => void;
	locale?: string;
	workspaceId?: string;
	projectId?: string;
}) => {
	const [message, setMessage] = useState("");
	const images = useImageDrafts();
	const mutation = useSubmitIssueReportMutation();
	// Dictation lands in the textarea to be read over, never sent on its own.
	const voice = useVoiceTranscription({
		language: locale?.split("-")[0],
		onTranscript: (transcript) =>
			setMessage((current) =>
				mergeTranscriptIntoDraft(current, transcript).slice(
					0,
					MAX_MESSAGE_CHARS,
				),
			),
		// The workspace pays, never the project: a viewer lacks project:update, and issue
		// reports are never budget-checked.
		purpose: "issue_report",
		workspaceId,
	});
	const isVoiceActive = voice.status !== "idle";
	const atMessageLimit = message.length >= MAX_MESSAGE_CHARS;

	const handleClose = () => {
		voice.cancel();
		onClose();
	};

	// Reset only after the close animation, so the content does not blank mid-fade.
	const resetForm = () => {
		setMessage("");
		images.clear();
	};

	const handleSubmit = () => {
		mutation.mutate(
			{
				attachments: images.files,
				locale,
				message: message.trim(),
				pageUrl: window.location.href,
				projectId,
				sessionReplayUrl: getReplayUrl(),
				userAgent: navigator.userAgent,
				workspaceId,
			},
			{
				onError: (error) => {
					const status = error instanceof IssueReportError ? error.status : 0;
					if (status === 429) {
						toast.error(
							t`Too much feedback at once. Wait a few minutes and try again`,
						);
					} else if (status === 400) {
						toast.error(t`Check the text and images, then try again`);
					} else {
						toast.error(t`Could not send your feedback. Try again`);
					}
				},
				onSuccess: (result) => {
					const attachmentCount = images.files.length;
					toast.success(t`Feedback sent. Thank you`);
					handleClose();
					try {
						posthog.capture("issue_report_submitted", {
							attachment_count: attachmentCount,
							report_id: result.report_id,
							support_request_id: result.support_request_id,
						});
					} catch {
						// analytics must never block the confirmation
					}
				},
			},
		);
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			onExitTransitionEnd={resetForm}
			title={<Trans>Give feedback</Trans>}
			size="lg"
			data-testid="report-issue-modal"
		>
			<Stack>
				{voice.errorKind && (
					<VoiceInputError
						kind={voice.errorKind}
						onDismiss={voice.dismissError}
					/>
				)}
				{/* One input frame: the text scrolls, the footer with mic controls does
				    not. A field, so rules at the sides, blue while focused. */}
				<Box
					className="border-x border-y-0 border-solid border-[color:var(--app-control-rule)] focus-within:border-[var(--app-action)]"
					px="sm"
					pt="xs"
					pb="xs"
					style={{ backgroundColor: roles.surface }}
				>
					<Textarea
						value={message}
						onChange={(event) => setMessage(event.currentTarget.value)}
						onPaste={images.onPaste}
						readOnly={isVoiceActive}
						aria-label={t`Your feedback`}
						placeholder={t`What should we know? Paste a screenshot here to attach it`}
						maxLength={MAX_MESSAGE_CHARS}
						minRows={6}
						maxRows={MAX_MESSAGE_ROWS}
						autosize
						resize="none"
						variant="unstyled"
						styles={{ input: { backgroundColor: "transparent", padding: 0 } }}
						data-testid="report-issue-message"
					/>
					<Group
						justify="flex-end"
						align="center"
						gap="sm"
						wrap="nowrap"
						mt="xs"
					>
						{isVoiceActive && (
							<Box className="flex-1">
								<VoiceRecordingBar
									elapsedMs={voice.elapsedMs}
									isTranscribing={voice.status === "transcribing"}
									levels={voice.levels}
								/>
							</Box>
						)}
						{voice.status === "recording" ? (
							<Button
								aria-label={t`Stop recording and turn it into text`}
								onClick={voice.stop}
								leftSection={<StopIcon size={20} />}
								color="red"
								size="compact-sm"
								type="button"
								data-testid="report-issue-voice-stop"
							>
								<Trans>Stop</Trans>
							</Button>
						) : voice.status === "transcribing" ? null : (
							<VoiceInputButton
								ariaLabel={t`Record a voice message`}
								disabled={voice.isStarting || atMessageLimit}
								onClick={voice.start}
								testId="report-issue-voice-record"
								tooltip={
									atMessageLimit
										? t`Up to ${MAX_MESSAGE_CHARS} characters`
										: undefined
								}
							/>
						)}
					</Group>
				</Box>
				<CharsRemainingIndicator value={message} max={MAX_MESSAGE_CHARS} />
				<ImageDraftList drafts={images} />
				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						onClick={handleSubmit}
						loading={mutation.isPending}
						disabled={message.trim().length === 0 || isVoiceActive}
						data-testid="report-issue-submit"
					>
						<Trans>Send feedback</Trans>
					</Button>
					<AddImagesButton drafts={images} />
				</Group>
				<Text size="sm">
					<Trans>
						Your name, email and current page are included so we can follow up.
					</Trans>
				</Text>
			</Stack>
		</Modal>
	);
};
