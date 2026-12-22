import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Group,
	Menu,
	NumberInput,
	Paper,
	Popover,
	Select,
	Skeleton,
	Stack,
	Text,
	TextInput,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { useDocumentTitle, useFullscreen } from "@mantine/hooks";
import {
	ArrowsClockwiseIcon,
	ArrowsInIcon,
	ArrowsOutIcon,
	ChatCircleIcon,
	DotsThreeIcon,
	PauseIcon,
	PencilSimpleIcon,
	PlayIcon,
} from "@phosphor-icons/react";
import {
	addDays,
	addHours,
	format,
	formatDistanceToNow,
	isSameDay,
} from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { CanvasFrame } from "@/components/canvas/CanvasFrame";
import { canvasCadenceLabel } from "@/components/canvas/cadenceLabel";
import {
	type CanvasGeneration,
	type CanvasLoop,
	useCanvas,
	useCanvasGenerations,
	useCanvasLifecycleMutation,
	useCanvasLoopSettingsMutation,
	useInvalidateCanvasQueries,
	useRefreshCanvasMutation,
} from "@/components/canvas/hooks";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PageContainer } from "@/components/layout/PageContainer";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import { API_BASE_URL } from "@/config";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useWorkspace } from "@/hooks/useWorkspace";
import { maySee } from "@/lib/roles";
import { testId } from "@/lib/testUtils";

const INITIAL_GENERATION_LIMIT = 10;
const GENERATION_PAGE_SIZE = 25;

function loopStatusLine(
	status?: string | null,
	expiresAt?: string | null,
): string {
	if (status === "paused") return t`Paused`;
	if (status === "expired" || status === "ended" || status === "stopped") {
		return t`Ended`;
	}
	if (!expiresAt) return t`Stays up to date`;
	const expiry = new Date(expiresAt);
	if (Number.isNaN(expiry.getTime())) return t`Stays up to date`;
	const now = new Date();
	if (isSameDay(expiry, now)) {
		return t`Stays up to date until ${format(expiry, "HH:mm")}`;
	}
	if (isSameDay(expiry, addDays(now, 1))) {
		return t`Stays up to date until tomorrow ${format(expiry, "HH:mm")}`;
	}
	return t`Stays up to date until ${format(expiry, "EEE MMM d, HH:mm")}`;
}

function relativeTime(value?: string | null): string | null {
	if (!value) return null;
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return null;
	return formatDistanceToNow(date, { addSuffix: true });
}

function freshnessLine({
	generation,
	loop,
}: {
	generation?: CanvasGeneration | null;
	loop?: CanvasLoop | null;
}): string {
	const updatedAgo = relativeTime(generation?.created_at);
	const checkedAgo = relativeTime(loop?.last_run_started_at);
	const status = loop?.status;
	if (!loop) {
		return updatedAgo
			? t`Does not update on its own. Updated ${updatedAgo}.`
			: t`Does not update on its own.`;
	}
	if (status === "paused") {
		return updatedAgo ? t`Paused. Updated ${updatedAgo}.` : t`Paused.`;
	}
	if (status === "expired" || status === "ended" || status === "stopped") {
		const expiry = loop?.expires_at ? new Date(loop.expires_at) : null;
		const stoppedAt =
			expiry && !Number.isNaN(expiry.getTime())
				? format(expiry, "EEE MMM d, HH:mm")
				: null;
		if (updatedAgo && stoppedAt) {
			return t`Stopped on ${stoppedAt}. Updated ${updatedAgo}.`;
		}
		if (stoppedAt) return t`Stopped on ${stoppedAt}.`;
		return updatedAgo ? t`Stopped. Updated ${updatedAgo}.` : t`Stopped.`;
	}
	if (!generation) {
		return checkedAgo
			? t`Checked ${checkedAgo}. A first update will appear when there is enough to show.`
			: t`Preparing the first update.`;
	}
	if (loop?.last_run_status === "no_op" && checkedAgo && updatedAgo) {
		return t`Checked ${checkedAgo}. Nothing new since your last conversation. Updated ${updatedAgo}.`;
	}
	if (updatedAgo) return t`Updated ${updatedAgo}.`;
	return t`Updated.`;
}

function toDatetimeLocalValue(date: Date): string {
	return format(date, "yyyy-MM-dd'T'HH:mm");
}

function fromDatetimeLocalValue(value: string): Date | null {
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

function generationLabel(generation: CanvasGeneration): string {
	const createdAt = new Date(generation.created_at);
	if (Number.isNaN(createdAt.getTime())) return t`Version`;
	return format(createdAt, "MMM d, HH:mm");
}

function CanvasLoopSettings({
	canvasId,
	disabled,
	loop,
	onSaved,
}: {
	canvasId: string;
	disabled?: boolean;
	loop?: CanvasLoop | null;
	onSaved?: () => void;
}) {
	const [duration, setDuration] = useState("24h");
	const [customHours, setCustomHours] = useState(24);
	const [customExpiry, setCustomExpiry] = useState(
		toDatetimeLocalValue(addHours(new Date(), 24)),
	);
	const [cadence, setCadence] = useState(String(loop?.cadence_minutes ?? 5));
	const mutation = useCanvasLoopSettingsMutation(canvasId);

	useEffect(() => {
		setCadence(String(loop?.cadence_minutes ?? 5));
		if (!loop?.expires_at) return;
		const expiry = new Date(loop.expires_at);
		if (!Number.isNaN(expiry.getTime())) {
			setCustomExpiry(toDatetimeLocalValue(expiry));
		}
	}, [loop?.cadence_minutes, loop?.expires_at]);

	const cadenceText = loop ? canvasCadenceLabel(loop) : null;
	const canEdit =
		!!loop &&
		!disabled &&
		!["expired", "ended", "stopped"].includes(loop.status);

	const nextExpiry = () => {
		const now = new Date();
		if (duration === "8h") return addHours(now, 8);
		if (duration === "24h") return addHours(now, 24);
		if (duration === "3d") return addDays(now, 3);
		return fromDatetimeLocalValue(customExpiry) ?? addHours(now, customHours);
	};

	const save = () => {
		mutation.mutate(
			{
				cadence_minutes: Number(cadence),
				expires_at: nextExpiry().toISOString(),
			},
			{ onSuccess: onSaved },
		);
	};

	return (
		<Stack gap="sm" w={300} p="xs">
			<Stack gap={2}>
				<Text size="sm">
					<Trans>Keep this canvas fresh</Trans>
				</Text>
				{cadenceText ? (
					<Text size="xs" c="dimmed">
						{cadenceText}
					</Text>
				) : null}
			</Stack>
			<Select
				label={t`Stay live for`}
				value={duration}
				disabled={!canEdit}
				onChange={(value) => setDuration(value ?? "24h")}
				data={[
					{ label: t`8 hours`, value: "8h" },
					{ label: t`24 hours`, value: "24h" },
					{ label: t`3 days`, value: "3d" },
					{ label: t`Custom`, value: "custom" },
				]}
			/>
			{duration === "custom" ? (
				<>
					<NumberInput
						label={t`Hours from now`}
						min={1}
						max={168}
						value={customHours}
						disabled={!canEdit}
						onChange={(value) => setCustomHours(Number(value) || 24)}
					/>
					<TextInput
						label={t`Or choose a time`}
						type="datetime-local"
						value={customExpiry}
						disabled={!canEdit}
						onChange={(event) => setCustomExpiry(event.currentTarget.value)}
					/>
				</>
			) : null}
			<Select
				label={t`Update rhythm`}
				value={cadence}
				disabled={!canEdit}
				onChange={(value) => setCadence(value ?? "5")}
				data={[
					{ label: t`Every 5 minutes`, value: "5" },
					{ label: t`Every 15 minutes`, value: "15" },
					{ label: t`Every 60 minutes`, value: "60" },
				]}
			/>
			<Button
				variant="filled"
				onClick={save}
				loading={mutation.isPending}
				disabled={!canEdit}
				{...testId("canvas-freshness-save-button")}
			>
				<Trans>Save</Trans>
			</Button>
		</Stack>
	);
}

function VersionStrip({
	generations,
	selectedGenerationId,
	onSelect,
	onBackToLive,
	onShowMore,
	canShowMore,
	isShowingMore,
}: {
	generations: CanvasGeneration[];
	selectedGenerationId: string | null;
	onSelect: (id: string) => void;
	onBackToLive: () => void;
	onShowMore: () => void;
	canShowMore: boolean;
	isShowingMore: boolean;
}) {
	if (generations.length === 0) return null;
	const selected = generations.find(
		(generation) => generation.id === selectedGenerationId,
	);
	return (
		<Paper withBorder p="sm" {...testId("canvas-version-strip")}>
			<Stack gap="xs">
				<Group gap="xs" align="center" justify="flex-start">
					<Text size="sm">
						<Trans>Versions</Trans>
					</Text>
					{selected ? (
						<Badge size="sm">
							<Trans>Viewing {generationLabel(selected)}</Trans>
						</Badge>
					) : (
						<Badge size="sm">
							<Trans>Live</Trans>
						</Badge>
					)}
					{selected ? (
						<Button
							data-testid="version-strip-back-to-live-button"
							size="xs"
							variant="subtle"
							color="gray"
							onClick={onBackToLive}
						>
							<Trans>Back to live</Trans>
						</Button>
					) : null}
				</Group>
				<Group gap="xs" wrap="wrap">
					{generations.map((generation) => (
						<UnstyledButton
							key={generation.id}
							className="app-do"
							data-selected={
								selectedGenerationId === generation.id || undefined
							}
							px="sm"
							py="xs"
							onClick={() => onSelect(generation.id)}
							{...testId(`canvas-version-${generation.id}`)}
						>
							<Group gap="xs" wrap="nowrap">
								<Text size="xs">{generationLabel(generation)}</Text>
								{generation.status === "no_op" ? (
									<Badge size="xs" color="gray">
										<Trans>No change</Trans>
									</Badge>
								) : null}
								{generation.status === "error" ? (
									<Badge size="xs" color="red">
										<Trans>Error</Trans>
									</Badge>
								) : null}
							</Group>
						</UnstyledButton>
					))}
				</Group>
				{canShowMore ? (
					<Group justify="flex-start">
						<Button
							variant="subtle"
							size="xs"
							onClick={onShowMore}
							loading={isShowingMore}
							{...testId("canvas-versions-show-more")}
						>
							<Trans>Show more versions</Trans>
						</Button>
					</Group>
				) : null}
			</Stack>
		</Paper>
	);
}

function CanvasLoadingState() {
	return (
		<PageContainer width="full" density="tight">
			<Stack gap="md" maw={1440}>
				<Stack gap="md">
					<Stack gap="xs">
						<Skeleton height={32} width={280} />
						<Skeleton height={16} width={220} />
					</Stack>
					<Group gap="xs" justify="flex-start">
						<Skeleton height={36} width={128} />
						<Skeleton height={36} width={36} />
						<Skeleton height={36} width={36} />
					</Group>
				</Stack>
				<Skeleton height={520} />
			</Stack>
		</PageContainer>
	);
}

export const CanvasRoute = () => {
	const { canvasId, workspaceId } = useParams<{
		canvasId: string;
		workspaceId: string;
	}>();
	const navigate = useI18nNavigate();
	const { workspace } = useWorkspace();
	const canEdit = maySee(workspace, "project:update");
	const canChat = maySee(workspace, "chat:use");
	const canvasQuery = useCanvas(canvasId ?? "");
	const [generationLimit, setGenerationLimit] = useState(
		INITIAL_GENERATION_LIMIT,
	);
	const generationsQuery = useCanvasGenerations(
		canvasId ?? "",
		generationLimit,
	);
	const invalidateCanvasQueries = useInvalidateCanvasQueries(canvasId ?? "");
	const refreshMutation = useRefreshCanvasMutation(canvasId ?? "");
	const aiWall = useAiBudgetWall();
	const lifecycleMutation = useCanvasLifecycleMutation(canvasId ?? "");
	const [selectedGenerationId, setSelectedGenerationId] = useState<
		string | null
	>(null);
	const {
		ref: fullscreenRef,
		toggle: toggleFullscreen,
		fullscreen,
	} = useFullscreen();

	const canvas = canvasQuery.data;
	useDocumentTitle(canvas?.name ? `${canvas.name} | dembrane` : t`Canvas`);

	const generations = useMemo(
		() =>
			[...(generationsQuery.data ?? [])].sort(
				(a, b) =>
					new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
			),
		[generationsQuery.data],
	);
	const selectedGeneration = useMemo(
		() =>
			selectedGenerationId
				? generations.find(
						(generation) => generation.id === selectedGenerationId,
					)
				: null,
		[generations, selectedGenerationId],
	);
	const displayedGeneration =
		selectedGeneration ?? canvas?.latest_generation ?? generations[0] ?? null;
	const [menuOpened, setMenuOpened] = useState(false);
	const refreshDisabled =
		refreshMutation.isPending || canvas?.isDevFixture || !canvasId;
	const loopStatus = canvas?.loop?.status;
	const isLoopActive = loopStatus === "active";
	const lifecycleDisabled =
		lifecycleMutation.isPending || canvas?.isDevFixture || !canvasId;
	const projectId = canvas?.project_id;
	const chatBasePath =
		workspaceId && projectId
			? `/w/${workspaceId}/projects/${projectId}/chats`
			: null;
	const openChatPath =
		chatBasePath && canvas?.created_from_chat_id
			? `${chatBasePath}/${canvas.created_from_chat_id}`
			: null;
	const newChatMessage = canvas?.name
		? t`Let's talk about the canvas "${canvas.name}".`
		: t`Let's talk about this canvas.`;
	const primaryChatPath =
		openChatPath ?? (chatBasePath ? `${chatBasePath}/new` : null);
	const openPrimaryChat = () => {
		if (!primaryChatPath) return;
		if (openChatPath) {
			navigate(openChatPath);
			return;
		}
		navigate(
			`${primaryChatPath}?prefill=${encodeURIComponent(newChatMessage)}`,
		);
	};
	const [settingsOpened, setSettingsOpened] = useState(false);
	const freshnessText =
		generationsQuery.isLoading && !displayedGeneration
			? null
			: freshnessLine({
					generation: displayedGeneration,
					loop: canvas?.loop,
				});

	useEffect(() => {
		if (!canvasId || canvas?.isDevFixture) return;
		let source: EventSource | null = null;
		let reconnectTimer: number | null = null;
		let retryMs = 1000;
		let closed = false;
		let everConnected = false;

		const connect = () => {
			if (closed) return;
			const url = `${API_BASE_URL}/v2/bff/canvases/${encodeURIComponent(
				canvasId,
			)}/events`;
			source = new EventSource(url, { withCredentials: true });
			source.addEventListener("connected", () => {
				retryMs = 1000;
				// The server ends every stream after a while; a nudge sent in the gap
				// before this reconnect is only caught by rereading.
				if (everConnected) invalidateCanvasQueries();
				everConnected = true;
			});
			source.addEventListener("generation", () => {
				retryMs = 1000;
				invalidateCanvasQueries();
			});
			source.onerror = () => {
				source?.close();
				source = null;
				if (closed) return;
				reconnectTimer = window.setTimeout(connect, retryMs);
				retryMs = Math.min(retryMs * 2, 30000);
			};
		};

		connect();
		return () => {
			closed = true;
			source?.close();
			if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
		};
	}, [canvas?.isDevFixture, canvasId, invalidateCanvasQueries]);

	if (canvasQuery.isLoading) {
		return <CanvasLoadingState />;
	}

	if (canvasQuery.isError) {
		return (
			<PageContainer width="full" density="tight">
				<Stack gap="md" maw={1440}>
					<Title order={2}>{t`Canvas`}</Title>
					<ErrorNotice
						title={t`Could not load the canvas.`}
						error={canvasQuery.error}
						onRetry={() => canvasQuery.refetch()}
					/>
				</Stack>
			</PageContainer>
		);
	}

	return (
		<PageContainer width="full" density="tight">
			<Stack gap="md" maw={1440}>
				<Stack gap="md">
					<Stack gap="xs" className="min-w-0">
						<Title order={2}>{canvas?.name ?? t`Canvas`}</Title>
						<Group gap="xs" wrap="wrap" {...testId("canvas-freshness-cluster")}>
							{canvas?.loop ? (
								<Badge size="sm" color="gray">
									{loopStatusLine(canvas.loop.status, canvas.loop.expires_at)}
								</Badge>
							) : null}
							{freshnessText ? (
								<Text size="sm" c="dimmed">
									{freshnessText}
								</Text>
							) : null}
							{canEdit && canvasId && canvas?.loop ? (
								<Popover
									opened={settingsOpened}
									onChange={setSettingsOpened}
									position="bottom-start"
									shadow="md"
									width={340}
									withinPortal
								>
									<Popover.Target>
										<Tooltip label={t`Edit freshness settings`} withArrow>
											<ActionIcon
												variant="subtle"
												aria-label={t`Edit freshness settings`}
												disabled={canvas?.isDevFixture}
												onClick={() => setSettingsOpened((opened) => !opened)}
												{...testId("canvas-freshness-settings-button")}
											>
												<PencilSimpleIcon size={20} />
											</ActionIcon>
										</Tooltip>
									</Popover.Target>
									<Popover.Dropdown>
										<CanvasLoopSettings
											canvasId={canvasId}
											disabled={canvas?.isDevFixture}
											loop={canvas.loop}
											onSaved={() => setSettingsOpened(false)}
										/>
									</Popover.Dropdown>
								</Popover>
							) : null}
							{canvas?.isDevFixture ? (
								<Text size="sm" c="dimmed">
									<Trans>Using fixture data.</Trans>
								</Text>
							) : null}
						</Group>
					</Stack>
					<Group gap="xs" justify="flex-start">
						{canChat && primaryChatPath ? (
							<Button
								variant="filled"
								leftSection={<ChatCircleIcon size={20} />}
								onClick={openPrimaryChat}
								{...testId(
									openChatPath
										? "canvas-open-chat-button"
										: "canvas-new-chat-button",
								)}
							>
								{openChatPath ? (
									<Trans>Open the chat</Trans>
								) : (
									<Trans>New chat about this canvas</Trans>
								)}
							</Button>
						) : null}
						<Tooltip
							label={fullscreen ? t`Exit fullscreen` : t`Full screen`}
							withArrow
						>
							<ActionIcon
								variant="subtle"
								aria-label={fullscreen ? t`Exit fullscreen` : t`Full screen`}
								onClick={toggleFullscreen}
								{...testId("canvas-fullscreen-button")}
							>
								{fullscreen ? (
									<ArrowsInIcon size={20} />
								) : (
									<ArrowsOutIcon size={20} />
								)}
							</ActionIcon>
						</Tooltip>
						{(canEdit || (canChat && !!openChatPath)) && (
							<Menu
								opened={menuOpened}
								onChange={setMenuOpened}
								position="bottom-end"
								shadow="md"
								width={260}
							>
								<Menu.Target>
									<ActionIcon
										variant="subtle"
										aria-label={t`Canvas settings`}
										{...testId("canvas-actions-menu-button")}
									>
										<DotsThreeIcon size={20} />
									</ActionIcon>
								</Menu.Target>
								<Menu.Dropdown>
									{canChat && openChatPath && chatBasePath ? (
										<Menu.Item
											data-testid="canvas-new-chat-about-this-canvas-menu-item"
											leftSection={<ChatCircleIcon size={16} />}
											onClick={() => {
												setMenuOpened(false);
												navigate(
													`${chatBasePath}/new?prefill=${encodeURIComponent(
														newChatMessage,
													)}`,
												);
											}}
										>
											<Trans>New chat about this canvas</Trans>
										</Menu.Item>
									) : null}
									{canEdit && canvas?.loop ? (
										<Menu.Item
											leftSection={
												isLoopActive ? (
													<PauseIcon size={16} />
												) : (
													<PlayIcon size={16} />
												)
											}
											disabled={lifecycleDisabled}
											onClick={() => {
												lifecycleMutation.mutate(
													isLoopActive ? "pause" : "resume",
												);
												setMenuOpened(false);
											}}
											{...testId("canvas-lifecycle-button")}
										>
											{isLoopActive ? (
												<Trans>Pause updates</Trans>
											) : (
												<Trans>Resume updates</Trans>
											)}
										</Menu.Item>
									) : null}
									{canEdit && (
										<Menu.Item
											leftSection={<ArrowsClockwiseIcon size={16} />}
											disabled={refreshDisabled}
											onClick={() => {
												refreshMutation.mutate(undefined, {
													onError: (error) => aiWall.openFor(error),
												});
												setMenuOpened(false);
											}}
											{...testId("canvas-refresh-button")}
										>
											<Trans>Regenerate</Trans>
										</Menu.Item>
									)}
								</Menu.Dropdown>
							</Menu>
						)}
					</Group>
				</Stack>

				<Box
					ref={fullscreenRef}
					style={{
						// Fullscreen drops the page behind the frame; keep the page
						// surface so the frame does not sit on the black backdrop.
						backgroundColor: fullscreen
							? "var(--mantine-color-body)"
							: undefined,
						height: fullscreen ? "100dvh" : undefined,
						minHeight: fullscreen ? "100dvh" : undefined,
						overflow: fullscreen ? "hidden" : undefined,
						padding: fullscreen ? 0 : undefined,
						width: fullscreen ? "100dvw" : undefined,
					}}
					{...testId("canvas-frame-container")}
				>
					<CanvasFrame
						generation={displayedGeneration}
						projectId={projectId}
						fullscreen={fullscreen}
					/>
				</Box>

				<VersionStrip
					generations={generations}
					selectedGenerationId={selectedGenerationId}
					onSelect={setSelectedGenerationId}
					onBackToLive={() => setSelectedGenerationId(null)}
					onShowMore={() =>
						setGenerationLimit((limit) => limit + GENERATION_PAGE_SIZE)
					}
					canShowMore={generations.length >= generationLimit}
					isShowingMore={generationsQuery.isFetching}
				/>
			</Stack>
			{workspaceId && (
				<AiBudgetWall
					{...aiWall.props}
					action="canvas"
					workspaceId={workspaceId}
					projectId={projectId ?? undefined}
				/>
			)}
		</PageContainer>
	);
};
