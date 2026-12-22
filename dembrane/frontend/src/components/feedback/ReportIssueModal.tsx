import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Modal,
	Radio,
	Stack,
	Text,
} from "@mantine/core";
import posthog from "posthog-js";
import { useLayoutEffect, useRef } from "react";
import {
	AddImagesButton,
	ImageDraftList,
} from "@/components/common/ImageDrafts";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { useVoiceTranscription } from "@/components/voice/useVoiceTranscription";
import { VoiceInputError } from "@/components/voice/VoiceInputError";
import { VoiceTextField } from "@/components/voice/VoiceTextField";
import { mergeTranscriptIntoDraft } from "@/components/voice/voiceInput";
import {
	type FeedbackReport,
	sentBefore,
	useReportFeedback,
} from "@/features/support/api";
import { clientContext } from "@/features/support/client";
import { useDraft } from "@/features/support/draft";
import { categoryLabel } from "@/features/support/labels";
import { DraftFields, LostImages } from "@/features/support/parts";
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
	draftName = "feedback",
}: {
	opened: boolean;
	onClose: () => void;
	locale?: string;
	workspaceId?: string;
	projectId?: string;
	/** One per place it opens from, so two hosts never share writing. */
	draftName?: string;
}) => {
	const draft = useDraft(draftName, { category: "problem", message: "" });
	const category =
		CATEGORIES.find((k) => k === draft.fields.category) ?? "problem";
	const message = draft.fields.message;
	const images = draft.images;
	// Another place may have written the draft while this one was closed.
	// biome-ignore lint/correctness/useExhaustiveDependencies: on opening alone
	useLayoutEffect(() => {
		if (opened) draft.reload();
	}, [opened]);
	const sent = useRef(false);
	// A send can land after the dialog closed, when no close animation is left to wait for.
	const isOpen = useRef(opened);
	isOpen.current = opened;
	// False when words were typed while it went: those stay, in the open dialog.
	const done = useRef(true);
	const mutation = useReportFeedback((v) => {
		done.current = draft.sent({ message: v.message }, v.files);
	});
	const trail = useTrail();
	// Dictation lands in the textarea to be read over, never sent on its own.
	const voice = useVoiceTranscription({
		language: locale?.split("-")[0],
		onTranscript: (transcript) =>
			draft.set((f) => ({
				message: mergeTranscriptIntoDraft(f.message, transcript).slice(
					0,
					MAX_MESSAGE_CHARS,
				),
			})),
		// The workspace pays, never the project: a viewer lacks project:update, and issue
		// reports are never budget-checked.
		purpose: "issue_report",
		workspaceId,
	});
	const isVoiceActive = voice.status !== "idle";

	const handleClose = () => {
		voice.cancel();
		onClose();
	};

	// Closing without sending keeps the draft; once sent, it clears after the close
	// animation, so the content does not blank mid-fade.
	const afterClose = () => {
		if (!sent.current) return;
		sent.current = false;
		draft.clear();
	};

	const handleSubmit = () => {
		mutation.mutate(
			{
				client: clientContext(locale ?? i18n.locale),
				files: images.files,
				id: draft.id,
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
					if (sentBefore(error)) {
						draft.renew();
						toast.info(
							t`We got your earlier version of this feedback. Send again to send this version too.`,
						);
					} else if (status === 429) {
						toast.error(
							t`Too much feedback at once. Wait a few minutes and try again`,
						);
					} else if (status === 400) {
						toast.error(t`Check the text and images, then try again`);
					} else {
						toast.error(t`Could not send your feedback. Try again`);
					}
				},
				onSuccess: (result, { files }) => {
					// A function, not an element: Sonner shows an element without its icon and title.
					toast.success(() => (
						<Trans>
							Thanks, we got it. Follow it on{" "}
							<Anchor
								data-testid="report-issue-modal-support-link"
								component={I18nLink}
								to={`/support/${result.ticket_id}`}
								inherit
							>
								Support
							</Anchor>
							.
						</Trans>
					));
					try {
						posthog.capture("issue_report_submitted", {
							attachment_count: files.length,
							category,
							ticket_id: result.ticket_id,
						});
					} catch {
						// analytics must never block the confirmation
					}
					if (!done.current) return;
					sent.current = true;
					if (!isOpen.current) afterClose();
					handleClose();
				},
			},
		);
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			onExitTransitionEnd={afterClose}
			title={<Trans>Give feedback</Trans>}
			size="lg"
			data-testid="report-issue-modal"
		>
			<Stack>
				<DraftFields ready={draft.ready}>
					<Radio.Group
						label={<Trans>What is it about?</Trans>}
						value={category}
						onChange={(v) => draft.set({ category: v })}
					>
						<Group mt="xs">
							{CATEGORIES.map((k) => (
								<Radio
									data-testid="report-issue-modal-radio"
									key={k}
									value={k}
									label={categoryLabel(k)}
								/>
							))}
						</Group>
					</Radio.Group>
					{voice.errorKind && (
						<VoiceInputError
							kind={voice.errorKind}
							onDismiss={voice.dismissError}
						/>
					)}
					<VoiceTextField
						value={message}
						onChange={(v) => draft.set({ message: v })}
						onPaste={images.onPaste}
						voice={voice}
						ariaLabel={t`Your feedback`}
						placeholder={t`What should we know? Paste a screenshot here to attach it`}
						maxLength={MAX_MESSAGE_CHARS}
						maxRows={MAX_MESSAGE_ROWS}
						testIdPrefix="report-issue"
					/>
				</DraftFields>
				<ImageDraftList drafts={images} />
				<LostImages count={draft.lostImages} />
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
					page={t`the address of this page`}
					pages={!!trail?.pages.length}
					lastError={!!recentError()}
				/>
			</Stack>
		</Modal>
	);
};
