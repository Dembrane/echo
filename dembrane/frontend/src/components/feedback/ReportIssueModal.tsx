import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Button,
	Group,
	Modal,
	Radio,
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
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { useVoiceTranscription } from "@/components/voice/useVoiceTranscription";
import { VoiceInputButton } from "@/components/voice/VoiceInputButton";
import { VoiceInputError } from "@/components/voice/VoiceInputError";
import { VoiceRecordingBar } from "@/components/voice/VoiceRecordingBar";
import { mergeTranscriptIntoDraft } from "@/components/voice/voiceInput";
import { type FeedbackReport, useReportFeedback } from "@/features/support/api";
import { clientContext } from "@/features/support/client";
import { categoryLabel } from "@/features/support/labels";
import { SentAlong } from "@/features/support/SentAlong";
import { useTrail } from "@/features/support/trail";
import { ApiRequestError } from "@/lib/errors/read";
import { recentError } from "@/lib/errors/recent";

type Category = FeedbackReport["suggested_category"];
const CATEGORIES: Category[] = ["problem", "idea"];
const MAX_MESSAGE_CHARS = 5000;
// Past this the field scrolls instead of the modal.
const MAX_MESSAGE_ROWS = 20;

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
	const [category, setCategory] = useState<Category>("problem");
	const [message, setMessage] = useState("");
	const images = useImageDrafts();
	const mutation = useReportFeedback();
	const trail = useTrail();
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
		setCategory("problem");
		setMessage("");
		images.clear();
	};

	const handleSubmit = () => {
		mutation.mutate(
			{
				client: clientContext(locale ?? i18n.locale),
				files: images.files,
				message: message.trim(),
				page_url: `${window.location.origin}${window.location.pathname}`,
				project_id: projectId ?? null,
				suggested_category: category,
				trail,
				workspace_id: workspaceId ?? null,
			},
			{
				onError: (error) => {
					const status = error instanceof ApiRequestError ? error.status : 0;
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
					// A function, not an element: Sonner shows an element without its icon and title.
					toast.success(() => (
						<Trans>
							Thanks, we got it. Follow it on{" "}
							<Anchor
								component={I18nLink}
								to={`/support/${result.ticket_id}`}
								inherit
							>
								Support
							</Anchor>
							.
						</Trans>
					));
					handleClose();
					try {
						posthog.capture("issue_report_submitted", {
							attachment_count: attachmentCount,
							category,
							ticket_id: result.ticket_id,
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
				<Radio.Group
					label={<Trans>What is it about?</Trans>}
					value={category}
					onChange={(v) => setCategory(v as Category)}
				>
					<Group mt="xs">
						{CATEGORIES.map((k) => (
							<Radio key={k} value={k} label={categoryLabel(k)} />
						))}
					</Group>
				</Radio.Group>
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
					{workspaceId ? (
						<Trans>You, your admins and dembrane can see this.</Trans>
					) : (
						<Trans>You and dembrane can see this.</Trans>
					)}
				</Text>
				<SentAlong
					about={null}
					pages={!!trail?.pages.length}
					lastError={!!recentError()}
				/>
			</Stack>
		</Modal>
	);
};
