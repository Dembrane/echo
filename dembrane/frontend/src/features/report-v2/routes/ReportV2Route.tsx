import { plural, t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	Group,
	Modal,
	MultiSelect,
	NativeSelect,
	Popover,
	Stack,
	Text,
	Textarea,
	Title,
	Tooltip,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowClockwiseIcon,
	CaretDownIcon,
	CaretRightIcon,
	CheckCircleIcon,
	CircleIcon,
	CircleNotchIcon,
	DotsThreeOutlineIcon,
	InfoIcon,
	ShareNetworkIcon,
	WarningCircleIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useParams, useSearchParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { FinalTranscript } from "@/components/conversation/FinalTranscript";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { ErrorPageContent } from "@/components/error/ErrorPageContent";
import {
	useInfiniteProjects,
	useProjectById,
} from "@/components/project/hooks";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { useLanguage } from "@/hooks/useLanguage";
import { testId } from "@/lib/testUtils";
import {
	reportV2Keys,
	useCreateReportV2Mutation,
	useHostConversationTranscript,
	useReportsV2,
	useReportV2Detail,
	useReportV2Progress,
	useReportV2Readiness,
} from "../api";
import {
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
import { ReportHistory } from "./ReportHistory";
import { ReportShare } from "./ReportShare";
import classes from "./ReportV2Route.module.css";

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
						one="# conversation is still recording or not verified yet. A report made now leaves its Popcorns out. Generate another version later to include them."
						other="# conversations are still recording or not verified yet. A report made now leaves their Popcorns out. Generate another version later to include them."
					/>
				</Text>
			</div>
		</div>
	);
}

function GeneratingView({
	history,
	projectId,
	reportId,
}: {
	projectId: string;
	reportId: number;
	history: ReactNode;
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
					{history}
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

function ReportOptions({
	title,
	attention,
	children,
}: {
	title: string;
	attention: boolean;
	children: ReactNode;
}) {
	const label = t`Report options`;
	return (
		<Popover
			position="bottom-end"
			width="min(30rem, calc(100vw - 24px))"
			returnFocus
			trapFocus
		>
			<Popover.Target>
				<ActionIcon
					variant="subtle"
					color="gray"
					size="lg"
					aria-label={label}
					title={label}
					{...testId("report-v2-options")}
				>
					{attention ? (
						<WarningCircleIcon size={20} aria-hidden />
					) : (
						<DotsThreeOutlineIcon size={19} aria-hidden />
					)}
				</ActionIcon>
			</Popover.Target>
			<Popover.Dropdown
				className={classes.options}
				onKeyDown={(event) => {
					if (event.key === "Escape") event.stopPropagation();
				}}
			>
				<Stack gap="sm">
					<Text>{title}</Text>
					{children}
				</Stack>
			</Popover.Dropdown>
		</Popover>
	);
}

const DashboardReader = lazy(() =>
	import("@/features/present-map/presentation/ReportReader").then((m) => ({
		default: m.DashboardReader,
	})),
);

function ReportV2Dashboard() {
	const ask = useProjectAsk();
	const { projectId } = useParams<{ projectId: string }>();
	const [searchParams, setSearchParams] = useSearchParams();
	const { language } = useLanguage();
	const [instructions, setInstructions] = useState("");
	const [storyFrom, setStoryFrom] = useState<StoryFrom>("all");
	const [otherProjectIds, setOtherProjectIds] = useState<string[]>([]);
	const [viewsTestedOpen, setViewsTestedOpen] = useState(false);

	const [sharingId, setSharingId] = useState<number | null>(null);
	const [regenerateOpened, { close: closeRegenerate, open: openRegenerate }] =
		useDisclosure(false);

	const initialViewId =
		searchParams.get("view") ?? searchParams.get("layout") ?? undefined;

	const {
		data: reportList,
		error: listError,
		isLoading: listLoading,
		refetch: refetchList,
	} = useReportsV2(projectId);
	const reports = reportList?.reports;
	const canGenerate = reportList?.permissions.generate === true;
	const canPublish = reportList?.permissions.publish === true;
	const canManage = reportList?.permissions.manage === true;

	const version = searchParams.get("version");
	const selected =
		reports?.find((row) => String(row.id) === version) ?? reports?.[0] ?? null;
	const generating = reports?.some((row) => row.status === "draft");
	const selectVersion = useCallback(
		(id: number) => {
			setSharingId(null);
			closeRegenerate();
			setViewsTestedOpen(false);
			setSearchParams((prev) => {
				const next = new URLSearchParams(prev);
				next.set("version", String(id));
				next.delete("view");
				next.delete("layout");
				return next;
			});
		},
		[closeRegenerate, setSearchParams],
	);
	const history =
		reports && selected ? (
			<ReportHistory
				language={language}
				reports={reports}
				selected={selected.id}
				onSelect={selectVersion}
			/>
		) : null;
	const readySummary =
		selected &&
		(selected.status === "archived" || selected.status === "published")
			? selected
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
		canGenerate &&
		Boolean(projectId) &&
		((reports !== undefined && !selected) || regenerateOpened);
	const { data: readiness } = useReportV2Readiness(projectId, {
		enabled: needsReadiness,
	});
	const unfinishedCount = readiness?.conversations.unfinished ?? 0;

	const createMutation = useCreateReportV2Mutation();
	const handleGenerate = useCallback(() => {
		if (!canGenerate || !projectId || generating || createMutation.isPending)
			return;
		createMutation.mutate(
			{
				language,
				otherProjectIds,
				projectId,
				storyFrom,
				userInstructions: instructions,
			},
			{
				onSuccess: ({ id }) => selectVersion(id),
			},
		);
	}, [
		selectVersion,
		canGenerate,
		generating,
		createMutation,
		instructions,
		language,
		otherProjectIds,
		projectId,
		storyFrom,
	]);

	const renderTranscript = useCallback(
		(conversationDbId: string) => (
			<HostConversationTranscript conversationId={conversationDbId} />
		),
		[],
	);

	const failedReportError = useMemo(() => {
		if (selected?.status !== "error") return null;
		return {
			action: "none" as const,
			code: selected.error_code,
		};
	}, [selected?.error_code, selected?.status]);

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

	if (version && selected && String(selected.id) !== version) {
		return (
			<div className={classes.shell}>
				<Stack className={classes.card}>
					<Text>
						<Trans>This version is unavailable.</Trans>
					</Text>
					<Button variant="filled" onClick={() => selectVersion(selected.id)}>
						<Trans>Open latest version</Trans>
					</Button>
				</Stack>
			</div>
		);
	}
	if (!selected && !canGenerate) {
		return (
			<div className={classes.shell} {...testId("report-v2-empty")}>
				<Stack className={classes.card}>
					<Title order={2}>
						<Trans>Report map</Trans>
					</Title>
					<Text>
						<Trans>This report is not yet available.</Trans>
					</Text>
				</Stack>
			</div>
		);
	}
	if (!selected) {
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
								disabled={generating}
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

	if (selected.status === "draft") {
		return (
			<GeneratingView
				projectId={projectId}
				reportId={selected.id}
				key={selected.id}
				history={history}
			/>
		);
	}

	if (selected.status === "error") {
		return (
			<div className={classes.shell} {...testId("report-v2-error")}>
				<div className={classes.card}>
					<Stack gap="md">
						<Title order={2}>
							<Trans>Report map</Trans>
						</Title>
						{history}
						<ErrorNotice error={failedReportError} />
						{createMutation.error && (
							<ErrorNotice error={createMutation.error} />
						)}
						{canGenerate && (
							<Group>
								<Button
									variant="filled"
									loading={createMutation.isPending}
									disabled={generating}
									onClick={handleGenerate}
								>
									<Trans>Try again</Trans>
								</Button>
							</Group>
						)}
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
						{history}
						<ErrorNotice
							error={detailError ?? { action: "none", code: null }}
						/>
						{(detailError != null || canGenerate) && (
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
						)}
					</Stack>
				</div>
			</div>
		);
	}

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
									This version shows the maximum number of key points.
								</Trans>
							) : (
								newPopcornsMessage
							)}
						</Text>
					</div>
					{showNewPopcornsNotice && canGenerate && (
						<Button
							variant="default"
							size="xs"
							disabled={generating}
							onClick={openRegenerate}
						>
							<Trans>New version</Trans>
						</Button>
					)}
				</div>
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
								This map groups Popcorns by shared words. Generate the report
								again later to group them by meaning.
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
	const coversSeveralProjects = !!detail.artifact.projects;
	const reportName = detail.artifact.meta.title;
	const canShare = detail.status === "published" || canPublish;
	const shareButton = (
		<Button
			variant="filled"
			leftSection={<ShareNetworkIcon size={16} />}
			onClick={() => setSharingId(detail.id)}
			disabled={coversSeveralProjects}
			{...testId("report-v2-share")}
		>
			<Trans>Share</Trans>
		</Button>
	);
	const topBarActions = (
		<Group gap="xs" className="max-w-full">
			{history}
			{canShare &&
				(coversSeveralProjects ? (
					<Tooltip label={t`A map of several projects cannot be shared yet.`}>
						<span>{shareButton}</span>
					</Tooltip>
				) : (
					shareButton
				))}
			{canGenerate && (
				<Button
					variant="default"
					leftSection={<ArrowClockwiseIcon size={16} />}
					loading={createMutation.isPending}
					disabled={generating}
					onClick={openRegenerate}
				>
					<Trans>Generate again</Trans>
				</Button>
			)}
		</Group>
	);

	return (
		<>
			<ReportV2
				key={detail.id}
				artifact={detail.artifact}
				initialViewId={initialViewId}
				renderTranscript={renderTranscript}
				reportKey={String(detail.id)}
				topBarActions={topBarActions}
				reader={
					ask.enabled && !coversSeveralProjects
						? {
								mode: "dashboard",
								render: (surface) => (
									<Suspense fallback={<BeautifulLoading quiet />}>
										<DashboardReader
											surface={surface}
											projectId={projectId}
											published={
												detail.status === "published" ? detail.id : undefined
											}
											actions={
												<>
													{newPopcornsMessage && !showWithdrawnNotice && (
														<Text size="xs" className={classes.since}>
															{newPopcornsMessage}
														</Text>
													)}
													{showWithdrawnNotice && (
														<Text
															size="xs"
															role="status"
														>{t`Contributions withdrawn`}</Text>
													)}
													<ReportOptions
														title={reportName}
														attention={showWithdrawnNotice || showCappedNotice}
													>
														{topBarActions}
														{notice}
													</ReportOptions>
												</>
											}
										/>
									</Suspense>
								),
							}
						: undefined
				}
				notice={notice}
			/>

			{canShare && sharingId === detail.id && !coversSeveralProjects && (
				<ReportShare
					canManage={canManage}
					key={detail.id}
					onClose={() => setSharingId(null)}
					detail={detail}
					language={language}
					projectId={projectId}
				/>
			)}
			<Modal
				opened={regenerateOpened && canGenerate}
				onClose={closeRegenerate}
				title={t`Generate again`}
				centered
			>
				<Stack gap="md">
					<Text size="sm">
						<Trans>
							This creates a private version and keeps the current report.
							Participant edits and withdrawals still apply to past versions.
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
					{createMutation.error && <ErrorNotice error={createMutation.error} />}
					<Group gap="xs">
						<Button
							variant="default"
							loading={createMutation.isPending}
							disabled={generating}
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
