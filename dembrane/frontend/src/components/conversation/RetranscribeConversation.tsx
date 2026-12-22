import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Button,
	Modal,
	Stack,
	Switch,
	Text,
	TextInput,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import posthog from "posthog-js";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import { TRANSCRIPT_TROUBLESHOOTING_DOCS_URL } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useWorkspace } from "@/hooks/useWorkspace";
import { getVerificationArtefacts } from "@/lib/api";
import { isReadOnlyRole } from "@/lib/roles";
import { testId } from "@/lib/testUtils";
import { ExponentialProgress } from "../common/ExponentialProgress";
import { useProjectById } from "../project/hooks";
import { useRetranscribeConversationMutation } from "./hooks";

type RetranscribeBlock = NonNullable<Conversation["retranscribe_blocked"]>;

/** Why this conversation cannot be retranscribed, in one line, or null when it can. */
export const retranscribeUnavailableReason = ({
	blocked,
	isAnonymized,
	readOnly,
}: {
	blocked?: RetranscribeBlock | null;
	isAnonymized: boolean;
	readOnly: boolean;
}): string | null => {
	if (readOnly) return t`Observers can't retranscribe conversations`;
	if (isAnonymized)
		return t`Retranscription not available for anonymized conversations`;
	switch (blocked) {
		case "typed":
			return t`This conversation is text only, so there is no audio to transcribe`;
		case "over_free_limit":
			return t`This conversation's audio went over the free plan's recording limit`;
		case "no_audio":
			return t`This conversation has no audio to transcribe`;
		default:
			return null;
	}
};

export const RetranscribeConversationModalActionIcon = ({
	conversationId,
	conversationName,
	isAnonymized = false,
	blocked,
}: {
	conversationId: string;
	conversationName: string;
	isAnonymized?: boolean;
	blocked?: RetranscribeBlock | null;
}) => {
	const [opened, { open, close }] = useDisclosure(false);
	const { projectId, workspaceId } = useParams();
	const aiWall = useAiBudgetWall();
	const { workspace } = useWorkspace();
	const unavailable = retranscribeUnavailableReason({
		blocked,
		isAnonymized,
		readOnly: isReadOnlyRole(workspace?.role),
	});

	return (
		<>
			{/* data-disabled, not disabled: a disabled button gets no hover or tap, so its
			    reason would never show. */}
			<Tooltip
				label={unavailable ?? t`Retranscribe conversation`}
				events={{ focus: true, hover: true, touch: true }}
			>
				<ActionIcon
					onClick={unavailable ? undefined : open}
					variant="subtle"
					color="gray"
					data-disabled={unavailable ? true : undefined}
					aria-disabled={unavailable ? true : undefined}
					aria-label={t`Retranscribe conversation`}
					{...testId("transcript-retranscribe-button")}
				>
					<ArrowClockwiseIcon size={20} />
				</ActionIcon>
			</Tooltip>

			<RetranscribeConversationModal
				conversationId={conversationId}
				conversationName={conversationName}
				opened={opened}
				onClose={close}
				onRefused={aiWall.openFor}
			/>
			{workspaceId && (
				<AiBudgetWall
					{...aiWall.props}
					action="retranscribe"
					workspaceId={workspaceId}
					projectId={projectId}
				/>
			)}
		</>
	);
};

export const RetranscribeConversationModal = ({
	conversationId,
	conversationName,
	opened,
	onClose,
	onRefused,
}: {
	conversationId: string;
	conversationName: string;
	opened: boolean;
	onClose: () => void;
	// True when the caller answered the refusal (a used-up AI budget opens its wall).
	onRefused?: (error: unknown) => boolean;
}) => {
	// this should rly be a prop im lazy
	const { projectId, workspaceId } = useParams();

	const projectQuery = useProjectById({ projectId: projectId ?? "" });
	const projectAnonymize = projectQuery.data?.anonymize_transcripts ?? false;

	const retranscribeMutation = useRetranscribeConversationMutation();

	const [newConversationName, setNewConversationName] = useState(
		conversationName ?? "",
	);
	const [usePiiRedaction, setUsePiiRedaction] = useState(false);
	const [attachVerifiedArtifacts, setAttachVerifiedArtifacts] = useState(true);

	const { data: artefacts } = useQuery({
		enabled: opened && !!conversationId,
		queryFn: () => getVerificationArtefacts(conversationId),
		queryKey: ["verify", "conversation_artifacts", conversationId],
	});

	const hasVerifiedArtifacts =
		artefacts?.some((art) => !!art.approved_at) ?? false;

	useEffect(() => {
		setUsePiiRedaction(projectAnonymize);
	}, [projectAnonymize]);

	const navigate = useI18nNavigate();

	const handleRetranscribe = async () => {
		if (!conversationId || !newConversationName.trim()) return;

		posthog.capture("conversation_retranscribed");

		let new_conversation_id: string | undefined;
		try {
			({ new_conversation_id } = await retranscribeMutation.mutateAsync({
				attachVerifiedArtifacts: hasVerifiedArtifacts
					? attachVerifiedArtifacts
					: false,
				conversationId,
				newConversationName: newConversationName.trim(),
				usePiiRedaction,
			}));
		} catch (error) {
			// The mutation toasts any other failure.
			if (onRefused?.(error)) onClose();
			return;
		}
		if (new_conversation_id) {
			onClose();
			toast.success(
				t`Retranscription started. New conversation will be available soon.`,
				{
					action: {
						actionButtonStyle: {
							color: "blue",
						},
						label: t`Go to new conversation`,
						onClick: () => {
							navigate(
								`/w/${workspaceId}/projects/${projectId}/conversations/${new_conversation_id}`,
							);
						},
					},
				},
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Retranscribe conversation`}
			{...testId("transcript-retranscribe-modal")}
		>
			{retranscribeMutation.isPending ? (
				<Stack>
					<Alert title={t`Processing your retranscription request...`}>
						<Trans>
							Please wait while we process your retranscription request. You
							will be redirected to the new conversation when ready.
						</Trans>
					</Alert>
					<ExponentialProgress expectedDuration={30} isLoading={true} />
				</Stack>
			) : (
				<Stack>
					<Alert>
						<Stack gap="xs">
							<Text size="sm">
								<Trans>
									This will create a new conversation with the same audio but a
									fresh transcription. The original conversation will remain
									unchanged.
								</Trans>
							</Text>
							<Anchor
								data-testid="retranscribe-conversation-modal-read-the-troubleshooting-guide-for-link"
								size="sm"
								target="_blank"
								href={TRANSCRIPT_TROUBLESHOOTING_DOCS_URL}
							>
								<Trans>
									Read the troubleshooting guide for transcripts and summaries
								</Trans>
							</Anchor>
						</Stack>
					</Alert>
					<TextInput
						label={t`New conversation name`}
						placeholder={t`Enter a name for the new conversation`}
						value={newConversationName}
						onChange={(e) => setNewConversationName(e.currentTarget.value)}
						required
						{...testId("transcript-retranscribe-name-input")}
					/>
					<Switch
						label={t`Anonymize transcript`}
						description={
							projectAnonymize
								? t`Project default: enabled. Personal information will be replaced with placeholders. Audio playback, download, and retranscription will be disabled for the new conversation.`
								: t`Personal information will be replaced with placeholders. Audio playback, download, and retranscription will be disabled for the new conversation.`
						}
						checked={usePiiRedaction}
						onChange={(e) => setUsePiiRedaction(e.currentTarget.checked)}
						{...testId("transcript-retranscribe-pii-toggle")}
					/>
					{hasVerifiedArtifacts && (
						<Switch
							label={t`Attach verified artifacts`}
							description={t`Copy approved outcomes to the new conversation so they aren't lost when the original is deleted.`}
							checked={attachVerifiedArtifacts}
							onChange={(e) =>
								setAttachVerifiedArtifacts(e.currentTarget.checked)
							}
							{...testId("transcript-retranscribe-attach-artifacts-toggle")}
						/>
					)}
					<Button
						variant="filled"
						onClick={handleRetranscribe}
						leftSection={<ArrowClockwiseIcon size={20} />}
						disabled={!newConversationName.trim()}
						{...testId("transcript-retranscribe-confirm-button")}
					>
						<Trans>Retranscribe</Trans>
					</Button>
				</Stack>
			)}
		</Modal>
	);
};
