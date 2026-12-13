import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Badge,
	Button,
	Center,
	Divider,
	Group,
	LoadingOverlay,
	Stack,
	Text,
	ThemeIcon,
	Title,
	Tooltip,
} from "@mantine/core";
import { useClipboard, useDisclosure } from "@mantine/hooks";
import {
	ArrowClockwiseIcon,
	DetectiveIcon,
	LockIcon,
	SealCheckIcon,
} from "@phosphor-icons/react";
import {
	useMutation,
	useMutationState,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { CopyIconButton } from "@/components/common/CopyIconButton";
import { Markdown } from "@/components/common/Markdown";
import { toast } from "@/components/common/Toaster";
import { AbridgedTranscriptPanel } from "@/components/conversation/AbridgedTranscriptPanel";
import { ConversationActivity } from "@/components/conversation/ConversationActivity";
import { ConversationDangerZone } from "@/components/conversation/ConversationDangerZone";
import styles from "@/components/conversation/ConversationFlow.module.css";
import { ConversationLink } from "@/components/conversation/ConversationLink";
import { ConversationTranscriptSection } from "@/components/conversation/ConversationTranscriptSection";
import { useConversationFlow } from "@/components/conversation/flow";
import {
	useConversationById,
	useConversationChunks,
	useConversationHasTranscript,
} from "@/components/conversation/hooks";
import { LockedTranscriptOverlay } from "@/components/conversation/LockedTranscriptOverlay";
import { getConversationStartTime } from "@/components/conversation/utils";
import { VerifiedArtefactsSection } from "@/components/conversation/VerifiedArtefactsSection";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useProjectById } from "@/components/project/hooks";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import type { AiAction } from "@/components/workspace/gateWalls";
import { TRANSCRIPT_TROUBLESHOOTING_DOCS_URL } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { track } from "@/lib/analytics/events";
import { generateConversationSummary } from "@/lib/api";
import { readApiError } from "@/lib/errors/read";
import { aiBudgetDetails } from "@/lib/freeTier";
import { isReadOnlyRole } from "@/lib/roles";
import { testId } from "@/lib/testUtils";

const getTagText = (tag: ConversationProjectTag) => {
	const projectTag = tag.project_tag_id as ProjectTag | string | null;
	return typeof projectTag === "object" && projectTag ? projectTag.text : null;
};

const hasVerifiedArtifacts = (conversation: Conversation) =>
	conversation.conversation_artifacts?.some(
		(artifact) => (artifact as ConversationArtifact).approved_at,
	) ?? false;

export const ProjectConversationRoute = () => {
	const { conversationId, projectId, workspaceId } = useParams();
	const queryClient = useQueryClient();
	const navigate = useI18nNavigate();
	const { workspace } = useWorkspace();
	// /summarize needs project:update, which observers lack.
	const canGenerateSummary = !!workspace && !isReadOnlyRole(workspace.role);

	const conversationQuery = useConversationById({
		conversationId: conversationId ?? "",
	});
	const gone = conversationQuery.isError;
	const conversationChunksQuery = useConversationChunks(
		conversationId ?? "",
		gone ? false : 10000,
		["id"],
	);
	const projectQuery = useProjectById({
		projectId: projectId ?? "",
		query: {
			fields: ["id", "language"],
		},
	});

	// Check if conversation has any transcript text using aggregate
	const chunksWithTranscriptQuery = useConversationHasTranscript(
		conversationId ?? "",
		10000,
		!!conversationId && !gone && !conversationQuery.data?.summary,
	);
	const hasTranscript = (chunksWithTranscriptQuery.data ?? 0) > 0;

	const conversation = conversationQuery.data;
	const isAnonymized = conversation?.is_anonymized ?? false;
	const isLocked = conversation?.locked === true;
	const isFinished = conversation?.is_finished === true;
	const flow = useConversationFlow(
		conversationId ?? "",
		!!conversation && !isLocked && !gone,
		isFinished,
	);
	// A finished recording can still receive its summary and last audio chunks.
	// Refresh the source-bound selection without putting any text in a query key.
	const sourceState = useRef<{
		id: string | undefined;
		finished: boolean;
		summary: string | null | undefined;
		chunks: number | undefined;
	} | null>(null);
	const chunkCount = conversationChunksQuery.data?.length;
	const summaryText = conversation?.summary;
	const refreshFlow = flow.refetch;
	useEffect(() => {
		if (!conversation || isLocked || gone) return;
		const before = sourceState.current;
		sourceState.current = {
			chunks: chunkCount,
			finished: isFinished,
			id: conversationId,
			summary: summaryText,
		};
		if (
			before &&
			before.id === conversationId &&
			(before.finished !== isFinished ||
				before.summary !== summaryText ||
				(before.chunks !== undefined && before.chunks !== chunkCount))
		)
			void refreshFlow();
	}, [
		conversation,
		conversationId,
		chunkCount,
		isFinished,
		summaryText,
		refreshFlow,
		gone,
		isLocked,
	]);
	const history = !isLocked && !gone && conversation ? flow.data : undefined;
	const { hash } = useLocation();
	const sectionsReady = !!history;
	// On a direct link the browser looks for the section before the flow arrives.
	useEffect(() => {
		if (
			!sectionsReady ||
			!["#activity", "#overview", "#transcript"].includes(hash)
		)
			return;
		const frame = requestAnimationFrame(() => {
			document.getElementById(hash.slice(1))?.scrollIntoView();
		});
		return () => cancelAnimationFrame(frame);
	}, [hash, sectionsReady]);
	const showSummary = !!(
		conversation?.summary ||
		conversationChunksQuery.data?.length ||
		history?.has_transcript
	);
	const verified = conversation ? hasVerifiedArtifacts(conversation) : false;
	const primary =
		conversation?.title?.trim() ||
		conversation?.participant_name?.trim() ||
		t`Untitled conversation`;
	const tags =
		(conversation?.tags as ConversationProjectTag[] | undefined) ?? [];
	const { language } = useLanguage();
	const startedAt = conversation
		? getConversationStartTime(conversation)
		: null;
	const startedAtLabel = startedAt
		? new Intl.DateTimeFormat(language, {
				dateStyle: "medium",
				timeStyle: "short",
			}).format(new Date(startedAt))
		: null;

	// Viewed means shown on this page: once per conversation per visit, not while locked.
	const hasSummary = Boolean(conversation?.summary);
	const viewedRef = useRef<{
		id: string;
		transcript: boolean;
		summary: boolean;
	}>({ id: "", summary: false, transcript: false });
	useEffect(() => {
		if (!conversation || isLocked || !conversationId || !projectId) return;
		if (viewedRef.current.id !== conversationId) {
			viewedRef.current = {
				id: conversationId,
				summary: false,
				transcript: false,
			};
		}
		const ids = { conversation_id: conversationId, project_id: projectId };
		if (!viewedRef.current.transcript) {
			viewedRef.current.transcript = true;
			track("transcript_viewed", ids);
		}
		if (hasSummary && !viewedRef.current.summary) {
			viewedRef.current.summary = true;
			track("summary_viewed", ids);
		}
	}, [conversation, isLocked, conversationId, projectId, hasSummary]);

	const aiWall = useAiBudgetWall();
	const [aiAction, setAiAction] = useState<AiAction>("summary");
	const useHandleGenerateSummaryManually = useMutation({
		mutationFn: async (isRegeneration: boolean) => {
			if (isRegeneration) {
				track("conversation_summary_regenerated", {
					conversation_id: conversationId,
					project_id: projectId,
				});
			}

			const toastId = toast.loading(
				isRegeneration
					? t`Regenerating the summary. Please wait...`
					: t`Generating the summary. Please wait...`,
			);
			let response: Awaited<ReturnType<typeof generateConversationSummary>>;
			try {
				response = await generateConversationSummary(conversationId ?? "");
			} catch (error) {
				// A used-up AI budget opens its wall (onError) instead of a failure toast.
				if (aiBudgetDetails(error)) toast.dismiss(toastId);
				else
					toast.error(
						isRegeneration
							? t`Failed to regenerate the summary. Please try again later.`
							: t`Failed to generate the summary. Please try again later.`,
						{ id: toastId },
					);
				throw error;
			}
			// Show different message based on whether summary was generated or is being processed
			const done =
				response.status === "success" &&
				"summary" in response &&
				response.summary;
			toast.success(
				done
					? isRegeneration
						? t`Summary regenerated.`
						: t`Summary generated.`
					: isRegeneration
						? t`The summary is being regenerated. Please wait for it to be available.`
						: t`The summary is being generated. Please wait for it to be available.`,
				{ id: toastId },
			);
			return response;
		},
		mutationKey: ["generateSummary", conversationId],
		onError: (error, isRegeneration) => {
			setAiAction(isRegeneration ? "summary_again" : "summary");
			aiWall.openFor(error);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["conversations", conversationId],
			});
			queryClient.invalidateQueries({
				queryKey: ["projects", projectId, "conversations"],
			});
		},
	});

	// Check if there's a pending mutation for this conversation across the app
	const pendingMutations = useMutationState({
		filters: {
			mutationKey: ["generateSummary", conversationId],
			status: "pending",
		},
	});
	const isMutationPending = pendingMutations.length > 0;

	const clipboard = useClipboard();
	const [
		regenerateConfirmOpened,
		{ open: openRegenerateConfirm, close: closeRegenerateConfirm },
	] = useDisclosure(false);

	if (gone) {
		const notFound = readApiError(conversationQuery.error).status === 404;
		return (
			<Center style={{ height: "60vh" }}>
				<Stack align="center" gap="md" maw={420} px="lg">
					<Title order={4} ta="center">
						{notFound ? (
							<Trans>This conversation is no longer available</Trans>
						) : (
							<Trans>Something went wrong</Trans>
						)}
					</Title>
					{notFound ? (
						<Text size="sm" c="dimmed" ta="center" lh={1.6}>
							<Trans>It may have been deleted.</Trans>
						</Text>
					) : (
						<ErrorNotice
							error={conversationQuery.error}
							onRetry={() => conversationQuery.refetch()}
						/>
					)}
					<Button
						size="sm"
						onClick={() =>
							navigate(`/w/${workspaceId}/projects/${projectId}/conversations`)
						}
					>
						<Trans>Back to conversations</Trans>
					</Button>
				</Stack>
			</Center>
		);
	}

	return (
		<Stack gap="xl" className="relative px-2 py-4 sm:px-8">
			<LoadingOverlay visible={conversationQuery.isLoading} />

			{/* Header: name, title, when it was recorded, tags. Duration lives on the list page only. */}
			<Stack gap="xs" {...testId("conversation-detail-header")}>
				<Group gap="sm" align="center" wrap="wrap">
					<Title order={2}>{primary}</Title>
					{verified && (
						<Tooltip label={t`Has verified artifacts`}>
							<ThemeIcon
								variant="subtle"
								color="gray"
								size={22}
								aria-label={t`Verified artifacts`}
							>
								<SealCheckIcon size={20} />
							</ThemeIcon>
						</Tooltip>
					)}
					{isAnonymized && (
						<Tooltip label={t`Anonymized conversation`}>
							<ThemeIcon
								variant="subtle"
								color="gray"
								size={22}
								aria-label={t`Anonymized conversation`}
							>
								<DetectiveIcon size={20} />
							</ThemeIcon>
						</Tooltip>
					)}
					{isLocked && (
						<Tooltip
							label={t`Upgrade your workspace to view this conversation`}
						>
							<Badge
								size="sm"
								color="gray"
								leftSection={<LockIcon size={16} />}
							>
								<Trans>Locked</Trans>
							</Badge>
						</Tooltip>
					)}
				</Group>
				{conversation?.title && conversation?.participant_name && (
					<Text size="sm" c="dimmed">
						{conversation.participant_name}
					</Text>
				)}
				{startedAtLabel && (
					<Text size="sm" {...testId("conversation-detail-started-at")}>
						{startedAtLabel}
					</Text>
				)}
				{tags.length > 0 && (
					<Group gap="xs" wrap="wrap">
						{tags.map((tag) => {
							const tagText = getTagText(tag);
							if (!tagText) return null;
							return (
								<Badge key={tag.id} size="xs" color="gray">
									{tagText}
								</Badge>
							);
						})}
					</Group>
				)}
			</Stack>

			<Stack gap="xl" className={styles.page}>
				{!isLocked && history && (
					<nav className={styles.jump} aria-label={t`Conversation sections`}>
						{showSummary && (
							<a href="#overview">
								<Trans>Overview</Trans>
							</a>
						)}
						<a href="#activity">
							<Trans>Activity</Trans>
						</a>
						<a href="#transcript">
							<Trans>Transcript</Trans>
						</a>
					</nav>
				)}
				{showSummary && (
					<div id="overview" className={styles.section}>
						<div className={styles.overview}>
							<Stack gap="lg">
								<Group>
									<Title order={4}>
										<Trans>Summary</Trans>
									</Title>
									{!isLocked && (
										<Group gap="sm">
											{conversation?.summary && (
												<CopyIconButton
													size={20}
													onCopy={() => {
														clipboard.copy(conversation?.summary ?? "");
													}}
													copied={clipboard.copied}
													copyTooltip={t`Copy summary`}
													{...testId(
														"conversation-overview-copy-summary-button",
													)}
												/>
											)}
											{conversation?.summary && canGenerateSummary && (
												<Tooltip label={t`Regenerate summary`}>
													<ActionIcon
														variant="subtle"
														color="gray"
														loading={isMutationPending}
														onClick={openRegenerateConfirm}
														{...testId(
															"conversation-overview-regenerate-summary-button",
														)}
													>
														<ArrowClockwiseIcon size={20} />
													</ActionIcon>
												</Tooltip>
											)}
										</Group>
									)}
								</Group>

								{isLocked ? (
									<LockedTranscriptOverlay variant="summary" />
								) : (
									<>
										<div {...testId("conversation-overview-summary-content")}>
											<Markdown
												className="reading-text"
												content={
													conversation?.summary ??
													(useHandleGenerateSummaryManually.data &&
													"summary" in useHandleGenerateSummaryManually.data
														? useHandleGenerateSummaryManually.data.summary
														: "")
												}
											/>
										</div>

										{canGenerateSummary &&
											!conversationQuery.isFetching &&
											!conversation?.summary && (
												<div>
													<Tooltip
														position="bottom-start"
														label={
															!hasTranscript
																? t`Summary will be available once the conversation is transcribed`
																: undefined
														}
														disabled={hasTranscript}
													>
														<Button
															variant="filled"
															loading={isMutationPending}
															disabled={!hasTranscript}
															onClick={() => {
																useHandleGenerateSummaryManually.mutate(false);
															}}
															{...testId(
																"conversation-overview-generate-summary-button",
															)}
														>
															{t`Generate summary`}
														</Button>
													</Tooltip>
												</div>
											)}
									</>
								)}
							</Stack>
							{history?.has_transcript &&
								(history.abridged_transcript || canGenerateSummary) &&
								conversationId && (
									<AbridgedTranscriptPanel
										key={conversationId}
										id={conversationId}
										outcome={history.abridged_transcript}
										canGenerate={canGenerateSummary}
										onError={(error) => {
											setAiAction("summary");
											aiWall.openFor(error);
										}}
									/>
								)}
						</div>
					</div>
				)}
				{conversationId && projectId && !!history?.artifacts.length && (
					<VerifiedArtefactsSection
						artifacts={history.artifacts}
						conversationId={conversationId}
						projectId={projectId}
						projectLanguage={projectQuery.data?.language}
					/>
				)}
				{conversationId && !isLocked && (
					<div id="activity" className={styles.section}>
						{history ? (
							<>
								<Divider mb="xl" />
								<ConversationActivity
									key={conversationId}
									events={history.events}
									outcomes={history.outcomes}
								/>
							</>
						) : flow.isError ? (
							<Group gap="sm" role="alert">
								<Text size="sm">
									<Trans>
										Couldn’t load the conversation activity and outcomes.
									</Trans>
								</Text>
								<Button
									size="xs"
									variant="subtle"
									loading={flow.isFetching}
									onClick={() => void flow.refetch()}
								>
									<Trans>Try again</Trans>
								</Button>
							</Group>
						) : flow.isLoading ? (
							<Text size="sm" c="dimmed" role="status">
								<Trans>Loading conversation activity…</Trans>
							</Text>
						) : null}
					</div>
				)}
				<Divider />
				<div id="transcript" className={styles.section}>
					{conversationId && (
						<ConversationTranscriptSection
							conversationId={conversationId}
							isAnonymized={isAnonymized}
							isFinished={isFinished}
							onFinalReady={history ? refreshFlow : undefined}
							hasVerifiedArtifacts={!!history?.artifacts.length}
							isLocked={isLocked}
							participantName={conversation?.participant_name ?? ""}
							retranscribeBlocked={conversation?.retranscribe_blocked}
						/>
					)}
				</div>

				<Stack gap="xl" className="min-w-0">
					{conversation && (
						<>
							<ConversationLink
								conversation={conversation}
								projectId={projectId ?? ""}
							/>
							{conversation?.linked_conversations?.length ||
							conversation?.linking_conversations?.length ? (
								<Divider />
							) : null}

							<Stack gap="lg">
								<ConversationDangerZone
									conversation={conversation}
									disableDownloadAudio={isAnonymized}
									locked={isLocked}
								/>
							</Stack>
						</>
					)}
				</Stack>
			</Stack>

			<ConfirmModal
				opened={regenerateConfirmOpened}
				onClose={closeRegenerateConfirm}
				title={t`Regenerate summary`}
				data-testid="conversation-regenerate-summary-modal"
				message={
					<Stack gap="xs">
						<Text size="sm">
							<Trans>
								Are you sure you want to regenerate the summary? You will lose
								the current summary.
							</Trans>
						</Text>
						<Anchor
							size="sm"
							target="_blank"
							href={TRANSCRIPT_TROUBLESHOOTING_DOCS_URL}
						>
							<Trans>
								Read the troubleshooting guide for transcripts and summaries
							</Trans>
						</Anchor>
					</Stack>
				}
				confirmLabel={<Trans>Regenerate</Trans>}
				onConfirm={() => {
					useHandleGenerateSummaryManually.mutate(true);
					closeRegenerateConfirm();
				}}
			/>
			{workspaceId && (
				<AiBudgetWall
					{...aiWall.props}
					action={aiAction}
					workspaceId={workspaceId}
					projectId={projectId}
				/>
			)}
		</Stack>
	);
};
