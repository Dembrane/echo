import { plural, t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	CopyButton,
	Group,
	Modal,
	MultiSelect,
	NativeSelect,
	Stack,
	Switch,
	Text,
	Textarea,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowClockwiseIcon,
	ArrowSquareOutIcon,
	CaretDownIcon,
	CaretRightIcon,
	CheckCircleIcon,
	CheckIcon,
	CircleIcon,
	CircleNotchIcon,
	CopyIcon,
	InfoIcon,
	ShareNetworkIcon,
	WarningCircleIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { FinalTranscript } from "@/components/conversation/FinalTranscript";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { ErrorPageContent } from "@/components/error/ErrorPageContent";
import {
	useInfiniteProjects,
	useProjectById,
} from "@/components/project/hooks";
import { PARTICIPANT_BASE_URL } from "@/config";
import { useLanguage } from "@/hooks/useLanguage";
import { testId } from "@/lib/testUtils";
import {
	reportV2Keys,
	useAddPopcornsMutation,
	useCreateReportV2Mutation,
	useHostConversationTranscript,
	useReportsV2,
	useReportV2Detail,
	useReportV2Progress,
	useReportV2Readiness,
	useUpdateReportV2Mutation,
} from "../api";
import {
	POPCORN_MAX,
	PROJECT_MAX,
	REPORT_V2_PROGRESS,
	type ReportV2Progress,
	type ReportV2ProgressEvent,
	STORY_FROM,
	type StoryFrom,
} from "../contract/contract.gen";
import { ENABLE_REPORT_V2 } from "../flag";
import { useReportV2Catalog } from "../i18n";
import { ReportV2 } from "../ui/ReportV2";
import {
	CandidateCheckRow,
	formatProgressEvent,
	stepLabel,
} from "./progressFormat";
import classes from "./ReportV2Route.module.css";

const ADD_POPCORNS_POLL_MS = 2_000;
const ADD_POPCORNS_TIMEOUT_MS = 120_000;

function HostConversationTranscript({
	conversationId,
}: {
	conversationId: string;
}) {
	const { data, error, isLoading, refetch } =
		useHostConversationTranscript(conversationId);

	if (isLoading) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>Loading transcript</Trans>
			</Text>
		);
	}

	if (error) {
		return <ErrorNotice error={error} onRetry={() => void refetch()} />;
	}

	if (!data?.available) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>Transcript is not available yet.</Trans>
			</Text>
		);
	}

	if (data.locked) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>This transcript is locked.</Trans>
			</Text>
		);
	}

	return (
		<FinalTranscript
			text={data.text}
			sentences={data.sentences}
			audioUrl={data.audio_url}
		/>
	);
}

function StoryFromSelect({
	value,
	onChange,
}: {
	value: StoryFrom;
	onChange: (value: StoryFrom) => void;
}) {
	const labels: Record<StoryFrom, string> = {
		all: t`All Popcorns`,
		unchecked: t`What still needs checking`,
		verified: t`Verified Popcorns only`,
	};
	return (
		<NativeSelect
			label={t`Write the story from`}
			description={t`The map stays the same. With Verified Popcorns only, no transcript text goes into the story.`}
			data={STORY_FROM.map((v) => ({ label: labels[v], value: v }))}
			value={value}
			onChange={(event) => onChange(event.currentTarget.value as StoryFrom)}
			{...testId("report-v2-story-from")}
		/>
	);
}

/** Decision B: other projects of the same workspace whose Popcorns join this map. */
function OtherProjectsSelect({
	projectId,
	value,
	onChange,
}: {
	projectId: string;
	value: string[];
	onChange: (value: string[]) => void;
}) {
	const { data: project } = useProjectById({
		projectId,
		query: { fields: ["id", "workspace_id"] },
	});
	const workspaceId = project?.workspace_id ?? null;
	const { data } = useInfiniteProjects({
		options: { excludeProjectId: projectId, initialLimit: 100, workspaceId },
		query: {},
	});
	const options = useMemo(
		() =>
			(data?.pages ?? [])
				.flatMap((page) => page.projects)
				.filter((p) => p.workspace_id === workspaceId)
				.map((p) => ({ label: p.name ?? p.id, value: p.id })),
		[data, workspaceId],
	);
	if (!workspaceId || options.length === 0) return null;
	return (
		<MultiSelect
			label={t`Include other projects`}
			description={t`Their Popcorns join this map, coloured and filtered by project. A map of several projects cannot be shared yet.`}
			data={options}
			value={value}
			onChange={onChange}
			maxValues={PROJECT_MAX - 1}
			searchable
			clearable
			{...testId("report-v2-other-projects")}
		/>
	);
}

function ReadinessNotice({ unfinished }: { unfinished: number }) {
	useReportV2Catalog();
	if (unfinished <= 0) return null;
	return (
		<div className={classes.notice} {...testId("report-v2-readiness-notice")}>
			<div className={classes.noticeBody}>
				<InfoIcon size={16} className={classes.noticeIcon} aria-hidden="true" />
				<Text size="sm">
					<Plural
						value={unfinished}
						one="# conversation is still recording or not verified yet. A report made now leaves its Popcorns out. You can add them afterwards."
						other="# conversations are still recording or not verified yet. A report made now leaves their Popcorns out. You can add them afterwards."
					/>
				</Text>
			</div>
		</div>
	);
}

function GeneratingView({
	projectId,
	reportId,
}: {
	projectId: string;
	reportId: number;
}) {
	useReportV2Catalog();
	const queryClient = useQueryClient();
	const { events, progress } = useReportV2Progress(projectId, reportId);

	useEffect(() => {
		if (progress?.type === "completed" || progress?.type === "failed") {
			void queryClient.invalidateQueries({
				queryKey: reportV2Keys.all(projectId),
			});
			void queryClient.invalidateQueries({
				queryKey: reportV2Keys.detail(projectId, reportId),
			});
		}
	}, [progress?.type, projectId, queryClient, reportId]);

	const latestByStep = useMemo(() => {
		const map = new Map<ReportV2Progress, ReportV2ProgressEvent>();
		for (const event of events) {
			map.set(event.type, event);
		}
		return map;
	}, [events]);

	const checkingEvents = useMemo(
		() =>
			events.filter(
				(
					event,
				): event is Extract<ReportV2ProgressEvent, { type: "checking" }> =>
					event.type === "checking",
			),
		[events],
	);

	const activeIndex = useMemo(() => {
		if (progress?.type === "completed") {
			return REPORT_V2_PROGRESS.length;
		}
		if (progress && progress.type !== "failed") {
			return REPORT_V2_PROGRESS.indexOf(progress.type);
		}
		const lastEvent = events[events.length - 1];
		return lastEvent ? REPORT_V2_PROGRESS.indexOf(lastEvent.type) : -1;
	}, [events, progress]);

	const headline = useMemo(() => {
		if (!progress) return t`Starting report generation`;
		if (progress.type === "completed") return t`Finishing report map`;
		if (progress.type === "failed") return t`Report generation failed`;
		return formatProgressEvent(progress);
	}, [progress]);

	return (
		<div className={classes.shell} {...testId("report-v2-generating")}>
			<div className={classes.card}>
				<Stack gap="md">
					<Title order={2}>
						<Trans>Building your report map</Trans>
					</Title>
					<Text size="sm" c="dimmed" aria-live="polite">
						{headline}
					</Text>
					<ul className={classes.steps}>
						{REPORT_V2_PROGRESS.map((step, index) => {
							const done = activeIndex > index;
							const active = activeIndex === index;
							const stepClass = active
								? `${classes.step} ${classes.stepActive}`
								: done
									? `${classes.step} ${classes.stepDone}`
									: classes.step;
							const latestEvent =
								step === "checking" ? undefined : latestByStep.get(step);
							const label = latestEvent
								? formatProgressEvent(latestEvent)
								: stepLabel(step);
							return (
								<li key={step} className={stepClass}>
									{done ? (
										<CheckCircleIcon size={16} aria-hidden="true" />
									) : active ? (
										<CircleNotchIcon size={16} aria-hidden="true" />
									) : (
										<CircleIcon size={16} aria-hidden="true" />
									)}
									<Text size="sm">{label}</Text>
								</li>
							);
						})}
					</ul>
					{checkingEvents.length > 0 && (
						<ul className={classes.feed} {...testId("report-v2-progress-feed")}>
							{checkingEvents.map((event, idx) => (
								<CandidateCheckRow
									key={`${event.detail.title}-${idx}`}
									item={event.detail}
								/>
							))}
						</ul>
					)}
				</Stack>
			</div>
		</div>
	);
}

function ReportV2Dashboard() {
	const queryClient = useQueryClient();
	const { projectId } = useParams<{ projectId: string }>();
	const [searchParams] = useSearchParams();
	const { language } = useLanguage();
	const [instructions, setInstructions] = useState("");
	const [storyFrom, setStoryFrom] = useState<StoryFrom>("all");
	const [otherProjectIds, setOtherProjectIds] = useState<string[]>([]);
	const [viewsTestedOpen, setViewsTestedOpen] = useState(false);
	const [addingReportId, setAddingReportId] = useState<number | null>(null);
	const [shareOpened, { close: closeShare, open: openShare }] =
		useDisclosure(false);
	const [regenerateOpened, { close: closeRegenerate, open: openRegenerate }] =
		useDisclosure(false);

	const initialViewId =
		searchParams.get("view") ?? searchParams.get("layout") ?? undefined;

	const {
		data: reports,
		error: listError,
		isLoading: listLoading,
		refetch: refetchList,
	} = useReportsV2(projectId);

	const latest = reports?.[0] ?? null;
	const readySummary =
		latest && (latest.status === "archived" || latest.status === "published")
			? latest
			: null;

	const {
		data: detail,
		error: detailError,
		isLoading: detailLoading,
		refetch: refetchDetail,
	} = useReportV2Detail(projectId, readySummary?.id, {
		enabled: Boolean(readySummary),
	});

	const needsReadiness =
		Boolean(projectId) &&
		((reports !== undefined && !latest) || regenerateOpened);
	const { data: readiness } = useReportV2Readiness(projectId, {
		enabled: needsReadiness,
	});
	const unfinishedCount = readiness?.conversations.unfinished ?? 0;

	const createMutation = useCreateReportV2Mutation();
	const updateMutation = useUpdateReportV2Mutation();
	const addPopcornsMutation = useAddPopcornsMutation();

	const detailId = detail?.id ?? null;
	const isPollingAdd = addingReportId !== null && addingReportId === detailId;
	const isAddingPopcorns = addPopcornsMutation.isPending || isPollingAdd;

	useEffect(() => {
		if (!isPollingAdd || !detail || !projectId) return;
		if (detail.new_popcorns === 0 || !detail.can_add) {
			setAddingReportId(null);
			void queryClient.invalidateQueries({
				queryKey: reportV2Keys.readiness(projectId),
			});
		}
	}, [
		detail,
		detail?.can_add,
		detail?.new_popcorns,
		isPollingAdd,
		projectId,
		queryClient,
	]);

	useEffect(() => {
		if (!isPollingAdd) return;
		const intervalId = window.setInterval(() => {
			void refetchDetail();
		}, ADD_POPCORNS_POLL_MS);
		const timeoutId = window.setTimeout(() => {
			setAddingReportId(null);
		}, ADD_POPCORNS_TIMEOUT_MS);
		return () => {
			window.clearInterval(intervalId);
			window.clearTimeout(timeoutId);
		};
	}, [isPollingAdd, refetchDetail]);

	const handleGenerate = useCallback(() => {
		if (!projectId) return;
		createMutation.mutate(
			{
				language,
				otherProjectIds,
				projectId,
				storyFrom,
				userInstructions: instructions,
			},
			{
				onSuccess: () => {
					closeRegenerate();
				},
			},
		);
	}, [
		closeRegenerate,
		createMutation,
		instructions,
		language,
		otherProjectIds,
		projectId,
		storyFrom,
	]);

	const handleAddPopcorns = useCallback(() => {
		if (!projectId || detailId === null) return;
		addPopcornsMutation.reset();
		addPopcornsMutation.mutate(
			{ projectId, reportId: detailId },
			{
				onSuccess: () => {
					setAddingReportId(detailId);
				},
			},
		);
	}, [addPopcornsMutation, detailId, projectId]);

	const handleShare = useCallback(() => {
		if (!projectId || !detail) return;
		openShare();
		if (detail.status !== "published") {
			updateMutation.mutate({
				payload: { status: "published" },
				projectId,
				reportId: detail.id,
			});
		}
	}, [detail, openShare, projectId, updateMutation]);

	const handleUnpublish = useCallback(() => {
		if (!projectId || !detail) return;
		updateMutation.mutate({
			payload: { status: "archived" },
			projectId,
			reportId: detail.id,
		});
	}, [detail, projectId, updateMutation]);

	const handleTogglePortalLink = useCallback(
		(enabled: boolean) => {
			if (!projectId || !detail) return;
			updateMutation.mutate({
				payload: { show_portal_link: enabled },
				projectId,
				reportId: detail.id,
			});
		},
		[detail, projectId, updateMutation],
	);

	const renderTranscript = useCallback(
		(conversationDbId: string) => (
			<HostConversationTranscript conversationId={conversationDbId} />
		),
		[],
	);

	const failedReportError = useMemo(() => {
		if (latest?.status !== "error") return null;
		return {
			action: "none" as const,
			code: latest.error_code,
		};
	}, [latest?.error_code, latest?.status]);

	if (!projectId || listLoading) {
		return <BeautifulLoading quiet className="min-h-dvh" />;
	}

	if (listError) {
		return (
			<div className={classes.shell} {...testId("report-v2-error")}>
				<div className={classes.card}>
					<Stack gap="md">
						<Title order={2}>
							<Trans>Report map</Trans>
						</Title>
						<ErrorNotice error={listError} />
						<Group>
							<Button variant="filled" onClick={() => void refetchList()}>
								<Trans>Try again</Trans>
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	if (!latest) {
		return (
			<div className={classes.shell} {...testId("report-v2-empty")}>
				<div className={classes.card}>
					<Stack gap="md">
						<Title order={2}>
							<Trans>Report map</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>
								Turn this project's verified Popcorns and conversations into an
								interactive map with a guided story you can share.
							</Trans>
						</Text>
						<Textarea
							label={t`Instructions (optional)`}
							placeholder={t`Focus on specific themes, tensions, or questions to highlight.`}
							value={instructions}
							onChange={(event) => setInstructions(event.currentTarget.value)}
							autosize
							minRows={3}
						/>
						<StoryFromSelect value={storyFrom} onChange={setStoryFrom} />
						{projectId ? (
							<OtherProjectsSelect
								projectId={projectId}
								value={otherProjectIds}
								onChange={setOtherProjectIds}
							/>
						) : null}
						<ReadinessNotice unfinished={unfinishedCount} />
						{createMutation.error && (
							<ErrorNotice error={createMutation.error} />
						)}
						<Group>
							<Button
								variant="filled"
								loading={createMutation.isPending}
								onClick={handleGenerate}
							>
								<Trans>Generate report</Trans>
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	if (latest.status === "draft") {
		return <GeneratingView projectId={projectId} reportId={latest.id} />;
	}

	if (latest.status === "error") {
		return (
			<div className={classes.shell} {...testId("report-v2-error")}>
				<div className={classes.card}>
					<Stack gap="md">
						<Title order={2}>
							<Trans>Report map</Trans>
						</Title>
						<ErrorNotice error={failedReportError} />
						{createMutation.error && (
							<ErrorNotice error={createMutation.error} />
						)}
						<Group>
							<Button
								variant="filled"
								loading={createMutation.isPending}
								onClick={handleGenerate}
							>
								<Trans>Try again</Trans>
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	if (detailLoading) {
		return <BeautifulLoading quiet className="min-h-dvh" />;
	}

	if (detailError || !detail?.artifact) {
		return (
			<div className={classes.shell} {...testId("report-v2-error")}>
				<div className={classes.card}>
					<Stack gap="md">
						<Title order={2}>
							<Trans>Report map</Trans>
						</Title>
						<ErrorNotice
							error={detailError ?? { action: "none", code: null }}
						/>
						<Group>
							<Button
								variant="filled"
								onClick={() =>
									detailError ? void refetchDetail() : handleGenerate()
								}
							>
								<Trans>Try again</Trans>
							</Button>
						</Group>
					</Stack>
				</div>
			</div>
		);
	}

	const publicLink = `${PARTICIPANT_BASE_URL}/${language}/${projectId}/report`;
	const isPublished = detail.status === "published";
	const hasRevoked = detail.revoked > 0;
	const hasProseDropped = detail.prose_dropped > 0;
	const showWithdrawnNotice = hasRevoked || hasProseDropped;
	const isLexical = detail.artifact.meta.vectorSource === "lexical";
	const showCappedNotice =
		!detail.can_add && (detail.artifact.meta.capped || detail.new_popcorns > 0);
	const showNewPopcornsNotice = detail.new_popcorns > 0 && detail.can_add;
	const exploreCandidates = detail.artifact.host?.explore.candidates ?? [];
	const hasViewsTested = exploreCandidates.length > 0;

	const newPopcornsMessage = (() => {
		if (!showNewPopcornsNotice) return null;
		const popcornsLabel = plural(detail.new_popcorns, {
			one: "# new Popcorn",
			other: "# new Popcorns",
		});
		if (detail.new_conversations > 0) {
			const conversationsLabel = plural(detail.new_conversations, {
				one: "# conversation",
				other: "# conversations",
			});
			return t`${popcornsLabel} from ${conversationsLabel} since this report.`;
		}
		return t`${popcornsLabel} since this report.`;
	})();

	const hasAnyNotice =
		showCappedNotice ||
		showNewPopcornsNotice ||
		Boolean(addPopcornsMutation.error) ||
		showWithdrawnNotice ||
		isLexical ||
		hasViewsTested;

	const notice = hasAnyNotice ? (
		<div className={classes.notices} {...testId("report-v2-notices")}>
			{(showCappedNotice || showNewPopcornsNotice) && (
				<div
					className={classes.notice}
					{...testId("report-v2-new-popcorns-notice")}
				>
					<div className={classes.noticeBody}>
						<InfoIcon
							size={16}
							className={classes.noticeIcon}
							aria-hidden="true"
						/>
						<Text size="sm">
							{showCappedNotice ? (
								<Trans>
									This report shows {POPCORN_MAX} Popcorns, the most a report
									can hold.
								</Trans>
							) : (
								newPopcornsMessage
							)}
						</Text>
					</div>
					{showNewPopcornsNotice && (
						<Button
							variant="default"
							size="xs"
							disabled={isAddingPopcorns}
							onClick={handleAddPopcorns}
						>
							{isAddingPopcorns ? (
								<Trans>Adding</Trans>
							) : (
								<Trans>Add new Popcorns</Trans>
							)}
						</Button>
					)}
				</div>
			)}
			{addPopcornsMutation.error && (
				<ErrorNotice error={addPopcornsMutation.error} />
			)}
			{showWithdrawnNotice && (
				<div className={classes.notice} {...testId("report-v2-revoked-notice")}>
					<div className={classes.noticeBody}>
						<WarningCircleIcon
							size={16}
							className={classes.noticeIcon}
							aria-hidden="true"
						/>
						<Text size="sm">
							{hasRevoked && (
								<Plural
									value={detail.revoked}
									one="# Popcorn was withdrawn since this report was made."
									other="# Popcorns were withdrawn since this report was made."
								/>
							)}
							{hasRevoked && hasProseDropped ? " " : null}
							{hasProseDropped && (
								<Plural
									value={detail.prose_dropped}
									one="# chapter went back to standard text. Generate again to rewrite it."
									other="# chapters went back to standard text. Generate again to rewrite them."
								/>
							)}
						</Text>
					</div>
				</div>
			)}
			{isLexical && (
				<div className={classes.notice} {...testId("report-v2-lexical-notice")}>
					<div className={classes.noticeBody}>
						<InfoIcon
							size={16}
							className={classes.noticeIcon}
							aria-hidden="true"
						/>
						<Text size="sm">
							<Trans>
								Built without AI. Positions follow shared words. Generate again
								later for a map by meaning.
							</Trans>
						</Text>
					</div>
				</div>
			)}
			{hasViewsTested && (
				<div
					className={classes.disclosure}
					{...testId("report-v2-views-tested")}
				>
					<button
						type="button"
						aria-expanded={viewsTestedOpen}
						className={classes.disclosureToggle}
						onClick={() => setViewsTestedOpen((open) => !open)}
					>
						{viewsTestedOpen ? (
							<CaretDownIcon size={16} aria-hidden="true" />
						) : (
							<CaretRightIcon size={16} aria-hidden="true" />
						)}
						<Text size="sm">
							<Trans>Views tested</Trans>
						</Text>
					</button>
					{viewsTestedOpen && (
						<ul className={classes.feed}>
							{exploreCandidates.map((candidate, idx) => (
								<CandidateCheckRow
									key={`${candidate.title}-${idx}`}
									item={{
										holds: candidate.signal.holds,
										kind: candidate.type,
										metric: candidate.signal.metric,
										title: candidate.title,
										value: candidate.signal.value,
									}}
								/>
							))}
						</ul>
					)}
				</div>
			)}
		</div>
	) : undefined;

	// Decision B: who may read a map of several projects in public is not decided yet.
	const coversSeveralProjects = (detail?.artifact?.projects?.length ?? 0) > 1;
	const shareButton = (
		<Button
			variant="filled"
			leftSection={<ShareNetworkIcon size={16} />}
			loading={updateMutation.isPending && !isPublished}
			onClick={handleShare}
			disabled={coversSeveralProjects}
			{...testId("report-v2-share")}
		>
			<Trans>Share</Trans>
		</Button>
	);
	const topBarActions = (
		<Group gap="xs">
			{coversSeveralProjects ? (
				<Tooltip label={t`A map of several projects cannot be shared yet.`}>
					<span>{shareButton}</span>
				</Tooltip>
			) : (
				shareButton
			)}
			{isPublished && (
				<Button
					variant="default"
					loading={updateMutation.isPending}
					onClick={handleUnpublish}
				>
					<Trans>Unpublish</Trans>
				</Button>
			)}
			<Button
				variant="default"
				leftSection={<ArrowClockwiseIcon size={16} />}
				loading={createMutation.isPending}
				onClick={openRegenerate}
			>
				<Trans>Generate again</Trans>
			</Button>
		</Group>
	);

	return (
		<>
			<ReportV2
				artifact={detail.artifact}
				initialViewId={initialViewId}
				renderTranscript={renderTranscript}
				reportKey={String(detail.id)}
				topBarActions={topBarActions}
				notice={notice}
			/>

			<Modal
				opened={shareOpened}
				onClose={closeShare}
				title={t`Share report map`}
				centered
			>
				<Stack gap="md">
					<Text size="sm" c="dimmed">
						<Trans>
							Anyone with this link can explore the published report map.
							Quotes, demographics, and transcripts stay private.
						</Trans>
					</Text>
					{updateMutation.error && <ErrorNotice error={updateMutation.error} />}
					<div className={classes.shareLinkBox}>
						<Text size="sm" className={classes.shareUrl}>
							{publicLink}
						</Text>
						<Group gap="xs" wrap="nowrap">
							<CopyButton value={publicLink}>
								{({ copied, copy }) => (
									<Button
										variant="default"
										size="xs"
										leftSection={
											copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />
										}
										onClick={copy}
									>
										{copied ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
									</Button>
								)}
							</CopyButton>
							<Button
								variant="default"
								size="xs"
								component="a"
								href={publicLink}
								target="_blank"
								rel="noopener noreferrer"
								leftSection={<ArrowSquareOutIcon size={16} />}
							>
								<Trans>Open</Trans>
							</Button>
						</Group>
					</div>
					<Switch
						label={t`Include portal link`}
						description={t`Show an Add your voice link on the published report.`}
						checked={detail.show_portal_link}
						disabled={updateMutation.isPending}
						onChange={(event) =>
							handleTogglePortalLink(event.currentTarget.checked)
						}
					/>
					{isPublished && (
						<Group>
							<Button
								variant="default"
								loading={updateMutation.isPending}
								onClick={() => {
									handleUnpublish();
									closeShare();
								}}
							>
								<Trans>Unpublish</Trans>
							</Button>
						</Group>
					)}
				</Stack>
			</Modal>

			<Modal
				opened={regenerateOpened}
				onClose={closeRegenerate}
				title={t`Generate again`}
				centered
			>
				<Stack gap="md">
					<Textarea
						label={t`Instructions (optional)`}
						placeholder={t`Focus on specific themes, tensions, or questions to highlight.`}
						value={instructions}
						onChange={(event) => setInstructions(event.currentTarget.value)}
						autosize
						minRows={3}
					/>
					<StoryFromSelect value={storyFrom} onChange={setStoryFrom} />
					{projectId ? (
						<OtherProjectsSelect
							projectId={projectId}
							value={otherProjectIds}
							onChange={setOtherProjectIds}
						/>
					) : null}
					<ReadinessNotice unfinished={unfinishedCount} />
					{createMutation.error && <ErrorNotice error={createMutation.error} />}
					<Group gap="xs">
						<Button
							variant="default"
							loading={createMutation.isPending}
							onClick={handleGenerate}
						>
							<Trans>Generate report</Trans>
						</Button>
						<Button variant="subtle" onClick={closeRegenerate}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</>
	);
}

export function ReportV2Route() {
	const ready = useReportV2Catalog();
	if (!ENABLE_REPORT_V2) {
		return <ErrorPageContent />;
	}
	if (!ready) return <BeautifulLoading quiet className="min-h-dvh" />;
	return <ReportV2Dashboard />;
}
