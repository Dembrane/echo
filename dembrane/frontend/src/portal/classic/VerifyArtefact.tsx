import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	Group,
	Loader,
	Paper,
	ScrollArea,
	Stack,
	Text,
} from "@mantine/core";
import {
	PauseIcon,
	PencilSimpleIcon,
	SpeakerHighIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Logo } from "@/components/common/Logo";
import { Markdown } from "@/components/common/Markdown";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useCooldown } from "@/hooks/useCooldown";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { errorCode } from "@/lib/errors/read";
import { testId } from "@/lib/testUtils";
import {
	useUpdateVerificationArtefact,
	useVerificationArtefactById,
	useVerificationTopics,
} from "@/portal/components/verify/hooks";
import { VerifyArtefactError } from "@/portal/components/verify/VerifyArtefactError";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { VerifyArtefactLoading } from "./VerifyArtefactLoading";

// The editor (MDXEditor and Lexical, ~400 KB) only shows after "edit", so it
// stays out of the portal's first load; opening this screen starts fetching it.
const loadMarkdownWYSIWYG = () =>
	import("@/components/form/MarkdownWYSIWYG/MarkdownWYSIWYG");
const MemoizedMarkdownWYSIWYG = memo(
	lazy(() =>
		loadMarkdownWYSIWYG().then((m) => ({ default: m.MarkdownWYSIWYG })),
	),
);

export const VerifyArtefact = () => {
	const { projectId, conversationId } = useParams();
	const navigate = useI18nNavigate();
	const [searchParams] = useSearchParams();
	const queryClient = useQueryClient();

	const updateArtefactMutation = useUpdateVerificationArtefact();
	const projectQuery = useParticipantProjectById(projectId ?? "");
	const topicsQuery = useVerificationTopics(projectId);

	// Get artifact_id from URL to fetch the specific artifact
	const selectedArtifactId = searchParams.get("artifact_id");
	const artefactQuery = useVerificationArtefactById(
		conversationId,
		selectedArtifactId,
	);

	const [isApproving, setIsApproving] = useState(false);
	const [isRevising, setIsRevising] = useState(false);
	const [isEditing, setIsEditing] = useState(false);
	const [editedContent, setEditedContent] = useState<string>("");
	const [isPlaying, setIsPlaying] = useState(false);
	const [localArtefactContent, setLocalArtefactContent] = useState<
		string | null
	>(null);

	const audioRef = useRef<HTMLAudioElement | null>(null);

	useEffect(() => {
		// A failed prefetch is retried when the editor actually renders.
		loadMarkdownWYSIWYG().catch(() => {});
	}, []);
	const reviseCooldown = useCooldown(30 * 1000); // 30 second cooldown

	const artefactContent =
		localArtefactContent ?? artefactQuery.data?.content ?? "";
	const generatedArtifactId = artefactQuery.data?.id ?? null;
	const readAloudUrl = artefactQuery.data?.read_aloud_stream_url ?? "";
	const artefactDateUpdated = artefactQuery.data?.date_created ?? null;
	const selectedOptionKey = artefactQuery.data?.key ?? null;

	const selectedTopics = topicsQuery.data?.selected_topics ?? [];

	// biome-ignore lint/correctness/useExhaustiveDependencies: no need for navigate function in dependency
	useEffect(() => {
		// Redirect if artifact_id is missing from URL
		if (!selectedArtifactId) {
			navigate(`/${projectId}/conversation/${conversationId}`, {
				replace: true,
			});
			return;
		}

		// Wait for queries to complete before validating
		if (!artefactQuery.isSuccess || !topicsQuery.isSuccess) {
			return;
		}

		// Redirect if artifact failed to load
		if (!artefactQuery.data) {
			toast.error(t`Unable to load the generated outcome. Please try again.`);
			navigate(`/${projectId}/conversation/${conversationId}`, {
				replace: true,
			});
			return;
		}

		// Redirect if the artifact's key is not in the selected topics
		if (selectedOptionKey && !selectedTopics.includes(selectedOptionKey)) {
			navigate(`/${projectId}/conversation/${conversationId}`, {
				replace: true,
			});
		}
	}, [
		selectedArtifactId,
		selectedOptionKey,
		selectedTopics,
		topicsQuery.isSuccess,
		artefactQuery.isSuccess,
		artefactQuery.data,
		projectId,
		conversationId,
	]);

	const handleApprove = async () => {
		if (!conversationId || !artefactContent || !generatedArtifactId) {
			return;
		}

		setIsApproving(true);
		try {
			await updateArtefactMutation.mutateAsync({
				approvedAt: new Date().toISOString(),
				artifactId: generatedArtifactId,
				content: artefactContent,
				conversationId,
			});

			queryClient.invalidateQueries({
				queryKey: ["verify", "conversation_artifacts", conversationId],
			});

			const conversationUrl = `/${projectId}/conversation/${conversationId}`;
			navigate(conversationUrl);

			// Show toast after navigation so it appears in the destination route's Toaster
			setTimeout(() => {
				toast.success(t`Outcome approved successfully!`);
				setIsApproving(false);
			}, 100);
		} catch (error) {
			void notifyError(error);
			console.error("error approving artefact: ", error);
		} finally {
			setIsApproving(false);
		}
	};

	const handleRevise = async () => {
		if (!conversationId || !generatedArtifactId) {
			return;
		}
		const timestampToUse = artefactDateUpdated;
		if (!timestampToUse) {
			toast.error(t`Something went wrong. Please try again.`);
			return;
		}
		setIsRevising(true);
		try {
			const updatedArtefact = await updateArtefactMutation.mutateAsync({
				artifactId: generatedArtifactId,
				conversationId,
				useConversation: {
					conversationId,
					timestamp: timestampToUse,
				},
			});

			reviseCooldown.trigger();

			// Clear local edits since we have fresh content from backend
			setLocalArtefactContent(null);

			// Update the query cache directly with the revised artifact
			queryClient.setQueryData(
				["verify", "artifact_by_id", generatedArtifactId],
				updatedArtefact,
			);

			toast.success(t`Outcome revised successfully!`);
		} catch (error) {
			if (
				errorCode(error) === "verify.no_new_feedback" ||
				(error instanceof AxiosError &&
					error?.response?.data?.detail?.code === "NO_NEW_FEEDBACK")
			) {
				reviseCooldown.trigger();
				toast.info(
					t`No new feedback detected yet. Please continue your discussion and try again soon.`,
				);
			} else {
				void notifyError(error);
			}
			console.error("error revising artefact: ", error);
		} finally {
			setIsRevising(false);
		}
	};

	const handleEdit = () => {
		setEditedContent(artefactContent);
		setIsEditing(true);
	};

	const handleCancelEdit = () => {
		setIsEditing(false);
		setEditedContent("");
	};

	const handleSaveEdit = () => {
		if (!editedContent) {
			return;
		}

		// Update local state only - backend save happens on approve
		setLocalArtefactContent(editedContent);
		setIsEditing(false);
		setEditedContent("");
		toast.success(t`Outcome updated!`);
	};

	const handleReadAloud = () => {
		if (!readAloudUrl) return;

		if (!audioRef.current || audioRef.current.src !== readAloudUrl) {
			audioRef.current?.pause();
			audioRef.current = new Audio(readAloudUrl);
			audioRef.current.addEventListener("ended", () => {
				setIsPlaying(false);
			});
		}

		if (isPlaying) {
			audioRef.current.pause();
			setIsPlaying(false);
		} else {
			audioRef.current.play();
			setIsPlaying(true);
		}
	};

	const handleReload = async () => {
		try {
			await Promise.all([
				projectQuery.refetch(),
				topicsQuery.refetch(),
				artefactQuery.refetch(),
			]);
			toast.success(t`Outcome reloaded successfully!`);
		} catch (error) {
			toast.error(t`Failed to reload. Please try again.`);
			console.error("error reloading artefact: ", error);
		}
	};

	useEffect(() => {
		return () => {
			if (audioRef.current) {
				audioRef.current.pause();
				audioRef.current = null;
			}
		};
	}, []);

	if (projectQuery.isError || topicsQuery.isError || artefactQuery.isError) {
		const isReloading =
			projectQuery.isRefetching ||
			topicsQuery.isRefetching ||
			artefactQuery.isRefetching;

		return (
			<VerifyArtefactError
				onReload={handleReload}
				onGoBack={() =>
					navigate(`/${projectId}/conversation/${conversationId}`, {
						replace: true,
					})
				}
				isReloading={isReloading}
			/>
		);
	}

	const isLoading =
		topicsQuery.isLoading ||
		projectQuery.isLoading ||
		artefactQuery.isLoading ||
		artefactQuery.isFetching;

	if (isLoading && !artefactQuery.data) {
		return <VerifyArtefactLoading />;
	}

	return (
		<Stack
			gap="lg"
			className="h-full mt-10"
			{...testId("portal-verify-artefact-container")}
		>
			<ScrollArea className="flex-grow">
				<Paper
					p="xl"
					withBorder={false}
					{...testId("portal-verify-artefact-content")}
				>
					{isRevising ? (
						<Stack
							gap="xl"
							className="py-12"
							{...testId("portal-verify-artefact-revising")}
						>
							<div className="animate-spin self-start">
								<Logo hideTitle hideEnvBadge alwaysDembrane h="48px" />
							</div>
							<Stack gap="sm">
								<Text size="xl">
									<Trans id="participant.regenerating.outcome">
										Regenerating the outcome
									</Trans>
								</Text>
								<Text size="sm" c="dimmed">
									<Trans id="participant.concrete.regenerating.artefact.description">
										This will just take a few moments
									</Trans>
								</Text>
							</Stack>
						</Stack>
					) : (
						<Stack gap="md" className="py-4">
							{readAloudUrl && (
								<ActionIcon
									size="lg"
									variant="subtle"
									color="gray"
									ml="auto"
									onClick={handleReadAloud}
									aria-label={isPlaying ? t`Pause reading` : t`Read aloud`}
									{...testId("portal-verify-artefact-read-aloud-button")}
								>
									{isPlaying ? (
										<PauseIcon size={20} />
									) : (
										<SpeakerHighIcon size={20} />
									)}
								</ActionIcon>
							)}

							{isEditing ? (
								<div {...testId("portal-verify-artefact-editor")}>
									<Suspense fallback={<Loader size="sm" />}>
										<MemoizedMarkdownWYSIWYG
											markdown={editedContent}
											onChange={setEditedContent}
										/>
									</Suspense>
								</div>
							) : (
								<div {...testId("portal-verify-artefact-markdown")}>
									<Markdown className="prose-md" content={artefactContent} />
								</div>
							)}
						</Stack>
					)}
				</Paper>
			</ScrollArea>

			<Group
				gap="md"
				bg="var(--app-background)"
				className="w-full sticky bottom-[var(--portal-footer-height,0px)] p-4 mx-auto border-t"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				{isEditing ? (
					<>
						<Button
							size="lg"
							variant="filled"
							className="flex-1"
							onClick={handleSaveEdit}
							{...testId("portal-verify-artefact-save-edit-button")}
						>
							<Trans id="participant.concrete.action.button.save">Save</Trans>
						</Button>
						<Button
							size="lg"
							variant="subtle"
							color="gray"
							className="flex-1"
							onClick={handleCancelEdit}
							{...testId("portal-verify-artefact-cancel-edit-button")}
						>
							<Trans id="participant.concrete.action.button.cancel">
								Cancel
							</Trans>
						</Button>
					</>
				) : (
					<>
						<Button
							size="lg"
							variant="filled"
							className="flex-1"
							onClick={handleApprove}
							loading={isApproving}
							disabled={
								isApproving ||
								isRevising ||
								isLoading ||
								!generatedArtifactId ||
								!artefactContent
							}
							{...testId("portal-verify-artefact-approve-button")}
						>
							<Trans id="participant.concrete.action.button.approve">
								Approve
							</Trans>
						</Button>

						<Button.Group className="flex-1">
							<Button
								size="lg"
								className="flex-1"
								onClick={handleRevise}
								disabled={
									isLoading ||
									isRevising ||
									isApproving ||
									reviseCooldown.isOnCooldown ||
									!generatedArtifactId
								}
								{...testId("portal-verify-artefact-revise-button")}
							>
								{reviseCooldown.isOnCooldown ? (
									<>{reviseCooldown.timeRemainingSeconds}s</>
								) : (
									<Trans id="participant.concrete.action.button.revise">
										Revise
									</Trans>
								)}
							</Button>
							<Button
								size="lg"
								onClick={handleEdit}
								px="lg"
								aria-label={t`Edit`}
								disabled={
									isRevising || isApproving || isLoading || !generatedArtifactId
								}
								{...testId("portal-verify-artefact-edit-button")}
							>
								<PencilSimpleIcon size={20} />
							</Button>
						</Button.Group>
					</>
				)}
			</Group>
		</Stack>
	);
};
