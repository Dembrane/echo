import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Box,
	Button,
	Collapse,
	Divider,
	Group,
	Loader,
	Modal,
	Paper,
	Skeleton,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	CaretDownIcon,
	CaretRightIcon,
	PaperPlaneRightIcon,
	StopIcon,
	WarningCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDate } from "date-fns";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useLocation } from "react-router";
import {
	ChatComposerShell,
	ConversationFocusChips,
	ConversationPickerButton,
} from "@/components/chat/ChatComposer";
import {
	useChatHistory,
	useProjectChatContext,
	useUpdateChatMutation,
} from "@/components/chat/hooks";
import { consumeChatPrefill } from "@/components/chat/prefill";
import { I18nLink } from "@/components/common/i18nLink";
import { useStickToBottom } from "@/components/common/useStickToBottom";
import { ConversationLinks } from "@/components/conversation/ConversationLinks";
import {
	useClearChatContextMutation,
	useConversationsByProjectId,
} from "@/components/conversation/hooks";
import { ProjectConversationsPanel } from "@/components/conversation/ProjectConversationsPanel";
import { ErrorBoundary } from "@/components/error/ErrorBoundary";
import { useResponseFeedback } from "@/components/feedback/hooks";
import { GoalSuggestionCard } from "@/components/goal/GoalSuggestionCard";
import { useProjectById } from "@/components/project/hooks";
import { useVoiceTranscription } from "@/components/voice/useVoiceTranscription";
import { VoiceInputButton } from "@/components/voice/VoiceInputButton";
import { VoiceInputError } from "@/components/voice/VoiceInputError";
import { VoiceRecordingBar } from "@/components/voice/VoiceRecordingBar";
import { mergeTranscriptIntoDraft } from "@/components/voice/voiceInput";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import type { AiAction } from "@/components/workspace/gateWalls";
import { SampleCapWall } from "@/components/workspace/SampleCapWall";
import {
	type ChatAttachment,
	useSuggestedQuestion,
} from "@/features/ask/attachment";
import { trackProcess } from "@/features/processes/store";
import { invalidateFreeAllowance } from "@/hooks/useFreeAllowance";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { useWorkspaceUsage } from "@/hooks/useWorkspaceUsage";
import type {
	AgenticRun,
	AgenticRunEvent,
	AgenticRunEventsResponse,
	AgenticRunStatus,
} from "@/lib/api";
import {
	appendAgenticRunMessage,
	createAgentInsight,
	createAgenticRun,
	dismissAgentInsight,
	getAgentInsights,
	getAgenticRun,
	getAgenticRunEvents,
	getDismissedAgentInsightIds,
	getLatestAgenticRunForChat,
	stopAgenticRun,
	streamAgenticRun,
} from "@/lib/api";
import { isFreeTierLimitError, sampleTurnCap } from "@/lib/freeTier";
import { emitFrozenFeatureAttempt } from "@/lib/frozenFeatureAttempt";
import { testId } from "@/lib/testUtils";
import { CopyRichTextIconButton } from "../common/CopyRichTextIconButton";
import { ScrollToBottomButton } from "../common/ScrollToBottom";
import { toast } from "../common/Toaster";
import { AgenticPlanCard } from "./AgenticPlanCard";
import { citationsToPopoverLinks } from "./agenticCitations";
import { focusedConversationIdsFromPayload } from "./agenticFocus";
import { type AgenticPlan, derivePlans } from "./agenticPlan";
import {
	extractTopLevelToolActivity,
	parseCanvasSuggestion,
	parseCustomVerificationTopicSuggestion,
	parseGoalSuggestion,
	parseInsightNote,
	parseNavigationSuggestion,
	parseProjectUpdateSuggestion,
	parseTagsUpdateSuggestion,
	type ToolActivity,
} from "./agenticToolActivity";
import { CanvasSuggestionCard } from "./CanvasSuggestionCard";
import { ChatAccordionItemMenu } from "./ChatAccordion";
import { ChatHistoryMessage } from "./ChatHistoryMessage";
import { ChatTemplatesMenuConnected } from "./ChatTemplatesMenuConnected";
import { CustomVerificationTopicSuggestionCard } from "./CustomVerificationTopicSuggestionCard";
import { formatMessage } from "./chatUtils";
import { ChatTurnLimitCard, VoiceCapUpgradeModal } from "./FreeTierChatGate";
import { useChat as useProjectChat } from "./hooks";
import { InsightNoteCard } from "./InsightNoteCard";
import { NavigationSuggestionCard } from "./NavigationSuggestionCard";
import { ProjectUpdateSuggestionCard } from "./ProjectUpdateSuggestionCard";
import { ReportSuggestionCard } from "./ReportSuggestionCard";
import { TagsUpdateSuggestionCard } from "./TagsUpdateSuggestionCard";

type AgenticChatPanelProps = {
	dock?: { initialMessage?: string; attachment?: ChatAttachment };
	chatId: string;
	projectId: string;
};

type RenderMessage = {
	id: string;
	role: "user" | "assistant";
	content: string;
	timestamp: string;
	sortSeq: number;
	focusedConversationIds?: string[];
	feedbackTargetId?: string;
};

type TimelineItem =
	| (RenderMessage & {
			kind: "message";
	  })
	| (ToolActivity & {
			kind: "tool";
	  })
	| (AgenticPlan & {
			kind: "plan";
	  });

type HistoryLikeMessage = ChatHistory[number] & {
	createdAt: string;
	feedbackTargetId?: string;
};

const storageKeyForChat = (chatId: string) => `agentic-run:${chatId}`;

// Internal placeholders the agent/worker may have persisted before the
// server-side guard landed. They are never meant to be shown to a host.
const INTERNAL_ASSISTANT_PLACEHOLDERS = new Set(["(calling tools)"]);

// Past this, naming every conversation above the composer is a wall of chips
// that also implies the whole list reaches the assistant in one go. It does
// not: the prompt carries a size-bounded head and the assistant pages through
// the rest, so say that instead of listing them.
const FOCUS_CHIP_LIMIT = 12;

// Fallback polls run every 1.5 s; three misses in a row is the point where
// the answer has stopped arriving rather than a single slow request.
const POLL_FAILURES_BEFORE_BANNER = 3;

const isTerminalStatus = (status: AgenticRunStatus | null) =>
	status === "completed" || status === "failed" || status === "timeout";

const isInFlightStatus = (status: AgenticRunStatus | null) =>
	status === "queued" || status === "running";

const asObject = (value: unknown): Record<string, unknown> | null => {
	if (value && typeof value === "object")
		return value as Record<string, unknown>;
	return null;
};

const hasResponseStatus = (error: unknown, statusCode: number) => {
	const response = asObject(asObject(error)?.response);
	return response?.status === statusCode;
};

const AGENTIC_REFERENCE_PATTERN =
	/\[conversation_id:([^;\]\s]+)(?:;chunk_id:([^\]\s]+))?\]/g;

// Fallback for malformed citations the model occasionally emits despite the
// prompt: plural tags and comma-separated id lists. Whatever still parses
// becomes links; a tag with nothing usable is dropped rather than rendered
// as a raw UUID wall.
const AGENTIC_REFERENCE_LIST_PATTERN = /\[conversation_ids?:\s*([^\]]+)\]/g;

const LOOKS_LIKE_ID_PATTERN = /^[0-9a-f][0-9a-f-]{7,}$/i;

export const MAX_AGENTIC_MESSAGE_LENGTH = 32000;

// A failed run tells us a code, never prose: the server deliberately withholds
// upstream error text, which is unbounded, untranslated and can echo the prompt
// back at us. The wording is ours and lives here so it is localised.
const runFailureMessage = (errorCode: unknown): string => {
	switch (errorCode) {
		case "AGENT_CANCELLED":
			return t`You stopped this run.`;
		case "AGENT_TIMEOUT":
			return t`This request took too long, so I stopped it. Send it again and I'll retry.`;
		default:
			return t`Something went wrong on my side. Send your message again and I'll retry.`;
	}
};

const buildTranscriptLink = ({
	chunkId,
	conversationId,
	language,
	projectId,
	workspaceId,
}: {
	chunkId?: string;
	conversationId: string;
	language: string;
	projectId: string;
	workspaceId: string;
}) => {
	const encodedConversationId = encodeURIComponent(conversationId);
	const hash = chunkId ? `#chunk-${encodeURIComponent(chunkId)}` : "";
	// Dashboard routes are workspace-scoped; the conversation page handles the
	// #chunk-<id> deep link (ConversationTranscriptSection).
	return `/${language}/w/${workspaceId}/projects/${projectId}/conversations/${encodedConversationId}${hash}`;
};

const FocusedOnLine = ({
	conversations,
}: {
	conversations: { id: string; participant_name?: string }[];
}) => {
	if (conversations.length === 0) return null;

	return (
		<Group gap="xs" align="baseline" justify="flex-end" className="mb-2 italic">
			<Text size="xs" c="dimmed">
				<Trans>Focusing on:</Trans>
			</Text>
			<ConversationLinks
				conversations={conversations as unknown as Conversation[]}
			/>
		</Group>
	);
};

export const enrichAgenticContent = ({
	content,
	conversationNames,
	language,
	projectId,
	workspaceId,
}: {
	content: string;
	conversationNames?: Map<string, string>;
	language: string;
	projectId: string;
	workspaceId: string;
}) => {
	const linkFor = (conversationId: string, chunkId?: string) => {
		const name = conversationNames?.get(conversationId);
		const label = name
			? chunkId
				? t`${name}'s transcript excerpt`
				: t`${name}'s conversation`
			: chunkId
				? t`transcript excerpt`
				: t`transcript`;
		return `[${label}](${buildTranscriptLink({
			chunkId,
			conversationId,
			language,
			projectId,
			workspaceId,
		})})`;
	};

	const withCitationPopovers = citationsToPopoverLinks(
		content,
		(conversationId, chunkId) => ({
			href: buildTranscriptLink({
				chunkId,
				conversationId,
				language,
				projectId,
				workspaceId,
			}),
			name: conversationNames?.get(conversationId) ?? null,
		}),
	);

	return withCitationPopovers
		.replace(
			AGENTIC_REFERENCE_PATTERN,
			(_match, conversationIdRaw: string, chunkIdRaw?: string) =>
				linkFor(conversationIdRaw.trim(), chunkIdRaw?.trim()),
		)
		.replace(AGENTIC_REFERENCE_LIST_PATTERN, (_match, body: string) => {
			const links = body
				.split(",")
				.map((token) => token.split(";")[0]?.trim() ?? "")
				.filter((token) => LOOKS_LIKE_ID_PATTERN.test(token))
				.map((conversationId) => linkFor(conversationId));
			return links.join(", ");
		});
};

const toMessage = ({
	conversationNames,
	event,
	language,
	projectId,
	workspaceId,
}: {
	conversationNames?: Map<string, string>;
	event: AgenticRunEvent;
	language: string;
	projectId: string;
	workspaceId: string;
}): RenderMessage | null => {
	const payload = asObject(event.payload);

	const content =
		typeof payload?.content === "string"
			? payload.content
			: typeof payload?.message === "string"
				? payload.message
				: null;

	if (event.event_type === "agent.nudge") {
		return null;
	}

	if (event.event_type === "user.message" && content) {
		return {
			content: enrichAgenticContent({
				content,
				conversationNames,
				language,
				projectId,
				workspaceId,
			}),
			focusedConversationIds: focusedConversationIdsFromPayload(payload),
			id: `u-${event.seq}`,
			role: "user",
			sortSeq: event.seq,
			timestamp: event.timestamp,
		};
	}

	if (event.event_type === "assistant.message" && content) {
		// Existing chats may hold the internal "(calling tools)" placeholder
		// (a Gemini crutch that leaked into persistence before the server-side
		// guard). Never render it — it only fragments the thread.
		if (INTERNAL_ASSISTANT_PLACEHOLDERS.has(content.trim())) {
			return null;
		}
		return {
			content: enrichAgenticContent({
				content,
				conversationNames,
				language,
				projectId,
				workspaceId,
			}),
			feedbackTargetId:
				typeof payload?.persisted_message_id === "string"
					? payload.persisted_message_id
					: undefined,
			id: `a-${event.seq}`,
			role: "assistant",
			sortSeq: event.seq,
			timestamp: event.timestamp,
		};
	}

	if (event.event_type === "run.failed" || event.event_type === "run.timeout") {
		return {
			content: runFailureMessage(payload?.error_code),
			id: `a-${event.seq}`,
			role: "assistant",
			sortSeq: event.seq,
			timestamp: event.timestamp,
		};
	}

	if (event.event_type === "on_copilotkit_error") {
		const data =
			payload?.data && typeof payload.data === "object"
				? (payload.data as Record<string, unknown>)
				: null;
		const nestedError =
			data?.error && typeof data.error === "object"
				? (data.error as Record<string, unknown>)
				: null;
		const errorMessage =
			typeof nestedError?.message === "string"
				? nestedError.message
				: typeof data?.message === "string"
					? data.message
					: t`Agent run failed`;
		return {
			content: errorMessage,
			id: `e-${event.seq}`,
			role: "assistant",
			sortSeq: event.seq,
			timestamp: event.timestamp,
		};
	}

	return null;
};

const TOOL_STATUS_META: Record<
	ToolActivity["status"],
	{ dotColor: string; label: string; textColor: string }
> = {
	completed: {
		dotColor: "var(--agentic-tool-status-completed-dot)",
		label: t`Done`,
		textColor: "var(--agentic-tool-status-completed-text)",
	},
	error: {
		dotColor: "var(--agentic-tool-status-error-dot)",
		label: t`Error`,
		textColor: "var(--agentic-tool-status-error-text)",
	},
	running: {
		dotColor: "var(--agentic-tool-status-running-dot)",
		label: t`Running`,
		textColor: "var(--agentic-tool-status-running-text)",
	},
};

const AGENTIC_TOOL_STATUS_VARS = {
	"--agentic-tool-status-completed-dot": "var(--app-success)",
	"--agentic-tool-status-completed-text": "var(--app-success)",
	"--agentic-tool-status-error-dot": "var(--app-danger)",
	"--agentic-tool-status-error-text": "var(--app-danger)",
	"--agentic-tool-status-running-dot": "var(--app-warning)",
	"--agentic-tool-status-running-text": "var(--app-warning)",
} as CSSProperties;

const toHistoryMessage = (message: RenderMessage): HistoryLikeMessage =>
	({
		_original: {
			added_conversations: [],
			chat_message_metadata: [],
			date_created: message.timestamp,
			date_updated: message.timestamp,
			id: message.id,
			message_from: message.role === "user" ? "User" : "assistant",
			project_chat_id: null,
			template_key: null,
			text: message.content,
			tokens_count: null,
			used_conversations: [],
		} as ProjectChatMessage,
		content: message.content,
		createdAt: message.timestamp,
		feedbackTargetId: message.feedbackTargetId,
		id: message.id,
		metadata: [],
		role: message.role,
	}) as HistoryLikeMessage;

const normalizeHistoryRole = (role: unknown): RenderMessage["role"] | null => {
	const normalized = String(role ?? "")
		.trim()
		.toLowerCase();
	if (normalized === "user") return "user";
	if (normalized === "assistant") return "assistant";
	return null;
};

const historyToRenderMessage = ({
	conversationNames,
	language,
	message,
	projectId,
	sortSeq,
	workspaceId,
}: {
	conversationNames?: Map<string, string>;
	language: string;
	message: ChatHistory[number];
	projectId: string;
	sortSeq: number;
	workspaceId: string;
}): RenderMessage | null => {
	const role = normalizeHistoryRole(message.role);
	const content = String(message.content ?? "").trim();
	if (!role || !content) return null;
	if (role === "assistant" && INTERNAL_ASSISTANT_PLACEHOLDERS.has(content)) {
		return null;
	}
	return {
		content: enrichAgenticContent({
			content,
			conversationNames,
			language,
			projectId,
			workspaceId,
		}),
		feedbackTargetId: role === "assistant" ? message.id : undefined,
		id: message.id,
		role,
		sortSeq,
		timestamp: message._original.date_created ?? new Date().toISOString(),
	};
};

const tryParseTimelineSuggestion = (
	item: Extract<TimelineItem, { kind: "tool" }>,
) => {
	try {
		return {
			canvas: parseCanvasSuggestion(item),
			customVerificationTopic: parseCustomVerificationTopicSuggestion(item),
			goal: parseGoalSuggestion(item),
			insight: parseInsightNote(item),
			navigation: parseNavigationSuggestion(item),
			projectUpdate: parseProjectUpdateSuggestion(item),
			tagsUpdate: parseTagsUpdateSuggestion(item),
		};
	} catch (error) {
		console.warn("Failed to parse agentic timeline suggestion", error);
		return {
			canvas: null,
			customVerificationTopic: null,
			goal: null,
			insight: null,
			navigation: null,
			projectUpdate: null,
			tagsUpdate: null,
		};
	}
};

type ToolActivityItem = Extract<TimelineItem, { kind: "tool" }>;

const StepHeadline = ({ item }: { item: ToolActivityItem }) =>
	item.link ? (
		<Anchor component={I18nLink} to={item.link} inherit>
			{item.headline}
		</Anchor>
	) : (
		item.headline
	);

/** A single humane tool-activity line: status dot, plain-language headline,
 * and a timestamp. Raw tool input/output is intentionally NOT shown here — it
 * is internal machinery and lives on the /debug page, not in the host chat. */
const ToolActivityRow = ({ item }: { item: ToolActivityItem }) => {
	const statusMeta = TOOL_STATUS_META[item.status];
	return (
		<Group
			justify="space-between"
			gap="xs"
			wrap="nowrap"
			{...testId(`agentic-tool-row-${item.id}`)}
		>
			<Group gap="sm" wrap="nowrap" className="min-w-0 flex-1">
				<Box
					aria-hidden="true"
					className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.status === "running" ? "animate-pulse" : ""}`}
					style={{ backgroundColor: statusMeta.dotColor }}
				/>
				<Text size="xs" className="min-w-0 flex-1 truncate">
					<StepHeadline item={item} />
				</Text>
			</Group>
		</Group>
	);
};

/** Folds consecutive tool activity into one calm block. A single step renders
 * as one line (no redundant expand); several steps collapse behind a summary
 * that expands to the plain-language list. No raw tool I/O either way. */
const ToolActivityGroup = ({
	items,
	expanded,
	onToggle,
}: {
	items: ToolActivityItem[];
	expanded: boolean;
	onToggle: () => void;
}) => {
	// A group speaks only for its own steps. It has no idea whether a run is in
	// flight, and it must not: twice now a group was handed run state and twice
	// a finished turn reverted to the present tense when a later turn started.
	// The live part of the thread is LiveRunIndicator, which renders once, at
	// the end, and disappears when the run ends. See #938 and #945.
	const runningItem = items.find((i) => i.status === "running");
	const running = runningItem !== undefined;
	const errored = items.some((i) => i.status === "error");
	const isSingle = items.length === 1;
	const linked = items.filter((item) => item.link);
	// Steps whose start/end ranges overlap ran at the same time; say so
	// instead of pretending they were sequential.
	const ranAllAtOnce =
		items.length > 1 &&
		items.every((item) =>
			items.every(
				(other) =>
					item === other ||
					(item.startSeq < other.endSeq && other.startSeq < item.endSeq),
			),
		);
	const summary = runningItem ? (
		runningItem.headline
	) : isSingle ? (
		<StepHeadline item={items[0]} />
	) : ranAllAtOnce ? (
		t`Ran ${items.length} steps at once`
	) : (
		t`Worked through ${items.length} steps`
	);
	const dotColor = errored
		? "var(--agentic-tool-status-error-dot)"
		: running
			? "var(--agentic-tool-status-running-dot)"
			: "var(--agentic-tool-status-completed-dot)";
	const lastTimestamp = items[items.length - 1]?.timestamp;

	return (
		<Box className="flex justify-start">
			<Paper
				// The theme defaults Paper to withBorder; tool activity is ambient,
				// not a card, so it stays borderless. No w-full either: the row
				// ends where its text ends, and max-w is only a ceiling.
				withBorder={false}
				className="max-w-full px-2.5 py-1.5 md:max-w-[80%]"
				{...testId("agentic-tool-group")}
			>
				{/* The whole summary row is the toggle (keyboard included); the
				    chevron is decoration. Time shows once here, not per row. A
				    lone step is no toggle: a div, so its link takes clicks. */}
				<UnstyledButton
					component={isSingle ? "div" : "button"}
					className="w-full"
					aria-expanded={isSingle ? undefined : expanded}
					aria-label={
						isSingle ? undefined : expanded ? t`Hide steps` : t`Show steps`
					}
					onClick={isSingle ? undefined : onToggle}
				>
					<Group justify="flex-start" gap="lg" wrap="nowrap">
						<Group gap="sm" wrap="nowrap" className="min-w-0">
							<Box
								aria-hidden="true"
								className={`h-1.5 w-1.5 shrink-0 rounded-full ${running ? "animate-pulse" : ""}`}
								style={{ backgroundColor: dotColor }}
							/>
							<Text size="xs" fs="italic" className="min-w-0 truncate">
								{summary}
							</Text>
						</Group>
						<Group gap="xs" wrap="nowrap" className="shrink-0">
							{lastTimestamp && (
								<Text size="xs" c="dimmed">
									{formatDate(new Date(lastTimestamp), "h:mm a")}
								</Text>
							)}
							{!isSingle &&
								(expanded ? (
									<CaretDownIcon size={16} aria-hidden="true" />
								) : (
									<CaretRightIcon size={16} aria-hidden="true" />
								))}
						</Group>
					</Group>
				</UnstyledButton>
				{!isSingle && !expanded && linked.length > 0 && (
					<Stack gap="sm" className="mt-2 pl-3.5">
						{linked.map((item) => (
							<ToolActivityRow key={item.id} item={item} />
						))}
					</Stack>
				)}
				{!isSingle && (
					<Collapse in={expanded}>
						{/* pl-3.5 = dot width (6px) + gap (8px): sub-step dots line up
						    under the summary text, a clean one-level indent. */}
						<Stack gap="sm" className="mt-2 pl-3.5">
							{items.map((item) => (
								<ToolActivityRow key={item.id} item={item} />
							))}
						</Stack>
					</Collapse>
				)}
			</Paper>
		</Box>
	);
};

/** The one live thing in the thread. It is appended at the end of the timeline
 * while a run is in flight, after the newest user message, so the wait sits in
 * chronological position instead of floating by the composer. It says what the
 * current step is when a tool is running, and stays honestly present tense in
 * the gaps between steps and while the model writes. When the run reaches a
 * terminal state it disappears, and the completed tool group renders in its
 * place, which is why it borrows the group's shape: the swap is a settling, not
 * a jump. Cancel lives here because this is the only place still working. */
const LiveRunIndicator = ({
	headline,
	isStopping,
	onArmStop,
	onStop,
}: {
	headline: string;
	isStopping: boolean;
	onArmStop: () => void;
	onStop: () => void;
}) => (
	<Box className="flex justify-start" {...testId("agentic-run-indicator")}>
		<Paper
			withBorder={false}
			className="max-w-full px-2.5 py-1.5 md:max-w-[80%]"
		>
			{/* Cancel sits next to the headline it cancels, not flung to a far
			    column edge: the row hugs its content, so there is no gap to
			    space-between across. */}
			<Group justify="flex-start" gap="md" wrap="nowrap">
				<Group gap="sm" wrap="nowrap" className="min-w-0">
					<Box
						aria-hidden="true"
						className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
						style={{
							backgroundColor: "var(--agentic-tool-status-running-dot)",
						}}
					/>
					<Text
						size="xs"
						fs="italic"
						className="min-w-0 truncate"
						aria-live="polite"
					>
						{headline}
					</Text>
				</Group>
				<Button
					type="button"
					size="compact-xs"
					variant="subtle"
					color="gray"
					className="shrink-0"
					aria-label={t`Cancel current run`}
					onPointerDown={onArmStop}
					onKeyDown={(event) => {
						if (event.key === "Enter" || event.key === " ") {
							onArmStop();
						}
					}}
					onClick={onStop}
					disabled={isStopping}
					leftSection={isStopping ? <Loader size="xs" /> : undefined}
					{...testId("chat-stop-button")}
				>
					<Trans>Cancel</Trans>
				</Button>
			</Group>
		</Paper>
	</Box>
);

export const AgenticChatPanel = ({
	dock,
	chatId,
	projectId,
}: AgenticChatPanelProps) => {
	const { iso639_1, language } = useLanguage();
	const { workspace, workspaceId } = useWorkspace();
	const location = useLocation();
	// Seed question from the Ask home page (router state), consumed exactly once.
	const initialMessageRef = useRef<string | null>(
		dock
			? (dock.initialMessage ?? null)
			: typeof (location.state as { initialMessage?: unknown } | null)
						?.initialMessage === "string"
				? (location.state as { initialMessage: string }).initialMessage
				: null,
	);
	const queryClient = useQueryClient();
	const chatQuery = useProjectChat(chatId);
	const persistedHistoryQuery = useChatHistory(chatId);
	const chatContextQuery = useProjectChatContext(chatId);
	const focusedContextConversations = useMemo(
		() =>
			(chatContextQuery.data?.conversations ?? []).map((item) => ({
				id: item.conversation_id,
				participant_name: item.conversation_participant_name,
			})),
		[chatContextQuery.data?.conversations],
	);
	const clearChatContextMutation = useClearChatContextMutation();
	// Insight cards replay from run events, which carry no current status, so
	// the dismissed ids come from the project.
	const dismissedInsightsQuery = useQuery({
		queryFn: () => getDismissedAgentInsightIds(projectId),
		queryKey: ["agentic", "dismissed-insights", projectId],
	});
	const dismissInsightMutation = useMutation({
		mutationFn: (insightId: string) => dismissAgentInsight(insightId),
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: ["agentic", "dismissed-insights", projectId],
			}),
	});
	const dismissedInsightIds = useMemo(
		() => new Set(dismissedInsightsQuery.data ?? []),
		[dismissedInsightsQuery.data],
	);
	// The assistant only drafts an insight; the host sends it. A replayed draft
	// card cannot know whether it was already sent, so it checks the live list.
	const sentInsightsQuery = useQuery({
		queryFn: () => getAgentInsights(projectId),
		queryKey: ["agentic", "insights", projectId],
	});
	const sendInsightMutation = useMutation({
		// chat_id and message_id are what let the team see which conversation
		// produced a piece of feedback. The old auto-write carried them from the
		// tool's closure; sending from the card has to pass them explicitly or
		// the row lands unlinked.
		mutationFn: (body: {
			kind: string;
			content: string;
			suggested_capability?: string | null;
			chat_id?: string | null;
			message_id?: string | null;
		}) => createAgentInsight(projectId, body),
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: ["agentic", "insights", projectId],
			}),
	});
	const [runId, setRunId] = useState<string | null>(null);
	const [runStatus, setRunStatus] = useState<AgenticRunStatus | null>(null);
	const [afterSeq, setAfterSeq] = useState(0);
	const [events, setEvents] = useState<AgenticRunEvent[]>([]);
	const [input, setInput] = useState("");
	const queryPrefillStartedRef = useRef(false);
	// Optimistic echo of the host's message so it appears the instant they
	// hit send, before the run persists and streams it back.
	const [pendingUserMessage, setPendingUserMessage] = useState<{
		content: string;
		focusedConversations: { id: string; participant_name?: string }[];
		timestamp: string;
	} | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isStopping, setIsStopping] = useState(false);
	const [isStreaming, setIsStreaming] = useState(false);
	const [isHydratingStoredRun, setIsHydratingStoredRun] = useState(false);
	const [streamFailureCount, setStreamFailureCount] = useState(0);
	const [pollFailureCount, setPollFailureCount] = useState(0);
	// Snapshot of the message being written; the durable assistant.message
	// with the same message_id replaces it in place.
	const [liveDraft, setLiveDraft] = useState<{
		messageId: string;
		text: string;
		timestamp: string;
	} | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [expandedGroupIds, setExpandedGroupIds] = useState<
		Record<string, boolean>
	>({});
	const [conversationPickerOpened, conversationPickerHandlers] =
		useDisclosure(false);
	// Proper nouns for the transcription pass. This is the same field the
	// recording pipeline splits into hotwords (transcribe._build_hotwords), so a
	// project that already teaches the model its names teaches it here too.
	// Narrow fields on purpose: the panel needs one string, not the whole row.
	const projectTranscriptHintsQuery = useProjectById({
		projectId,
		query: {
			fields: ["id", "default_conversation_transcript_prompt"],
		},
	});
	// A sample project's refused turn (402 chat_turns); it learns its cap this way.
	const [atTurnLimit, setAtTurnLimit] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset on chat switch
	useEffect(() => setAtTurnLimit(false), [chatId]);
	const voiceHotwords =
		(
			projectTranscriptHintsQuery.data as
				| { default_conversation_transcript_prompt?: string | null }
				| undefined
		)?.default_conversation_transcript_prompt ?? undefined;
	const composerRef = useRef<HTMLTextAreaElement>(null);
	useSuggestedQuestion(
		dock?.attachment,
		setInput,
		composerRef,
		!!dock?.initialMessage,
	);
	const voice = useVoiceTranscription({
		hotwords: voiceHotwords,
		language: iso639_1 ?? "en",
		onDurationLimit: () =>
			toast.info(
				t`Recording stopped at the five minute limit. Turning what you recorded into text.`,
			),
		// The transcript lands in the composer rather than being sent. A
		// mishearing that goes out on its own is worse than one the host can fix
		// in two seconds, and the composer is already where a message gets read
		// back before sending.
		onTranscript: (transcript) => {
			setInput((current) => mergeTranscriptIntoDraft(current, transcript));
			// Hand the caret back to the text the host now has to read over.
			window.requestAnimationFrame(() => composerRef.current?.focus());
		},
		projectId,
	});
	const isVoiceActive = voice.status !== "idle";
	// The control the host just pressed is unmounted by the swap, which drops
	// keyboard focus to the body. Hand it to whatever replaced it.
	const voiceStopButtonRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (voice.status === "recording") voiceStopButtonRef.current?.focus();
	}, [voice.status]);
	const returnFocusToComposer = useCallback(() => {
		window.requestAnimationFrame(() => composerRef.current?.focus());
	}, []);
	const streamAbortRef = useRef<AbortController | null>(null);
	const streamRunIdRef = useRef<string | null>(null);
	const stopArmedRunIdRef = useRef<string | null>(null);
	const requestedStreamKeyRef = useRef<string | null>(null);
	const currentRunIdRef = useRef<string | null>(null);
	const threadScrollRef = useRef<HTMLDivElement>(null);
	const { isAtBottomRef, scrollToBottom, showScrollButton } =
		useStickToBottom(threadScrollRef);
	// Declared here rather than next to the render because the stick-to-bottom
	// effect below depends on it: the live indicator is a timeline node, so its
	// arrival and departure change the thread's height.
	const isRunInFlight = isInFlightStatus(runStatus);

	useEffect(() => {
		currentRunIdRef.current = runId;
	}, [runId]);

	useEffect(() => {
		if (!isRunInFlight) setLiveDraft(null);
	}, [isRunInFlight]);

	useEffect(() => {
		if (dock || queryPrefillStartedRef.current) return;
		const { prefill, search } = consumeChatPrefill(location.search);
		if (!prefill && search === location.search) return;
		queryPrefillStartedRef.current = true;
		window.history.replaceState(
			window.history.state,
			"",
			`${location.pathname}${search}${location.hash}`,
		);
		if (prefill) setInput(prefill);
	}, [dock, location.hash, location.pathname, location.search]);

	// Citation links carry the participant's name when it resolves; generic
	// "transcript" is the fallback, never a raw id.
	const conversationsQuery = useConversationsByProjectId(projectId);
	const conversationNames = useMemo(() => {
		const names = new Map<string, string>();
		for (const conversation of conversationsQuery.data ?? []) {
			const name = (conversation.participant_name ?? "").trim();
			if (conversation.id && name) {
				names.set(conversation.id, name);
			}
		}
		return names;
	}, [conversationsQuery.data]);

	// Renders only until its durable copy is in the event log.
	const liveDraftMessage = useMemo(() => {
		if (!liveDraft) return null;
		const durable = events.some(
			(event) =>
				event.event_type === "assistant.message" &&
				asObject(event.payload)?.message_id === liveDraft.messageId,
		);
		if (durable) return null;
		return {
			content: enrichAgenticContent({
				content: liveDraft.text,
				conversationNames,
				language,
				projectId,
				workspaceId: workspaceId ?? "",
			}),
			id: "live-draft",
			role: "assistant" as const,
			sortSeq: Number.MAX_SAFE_INTEGER,
			timestamp: liveDraft.timestamp,
		};
	}, [liveDraft, events, conversationNames, language, projectId, workspaceId]);

	const timeline = useMemo(() => {
		const sorted = [...events].sort((a, b) => a.seq - b.seq);
		const items: TimelineItem[] = [];

		for (const event of sorted) {
			const topLevelMessage = toMessage({
				conversationNames,
				event,
				language,
				projectId,
				workspaceId: workspaceId ?? "",
			});
			if (topLevelMessage) {
				items.push({
					...topLevelMessage,
					kind: "message",
				});
			}
		}

		if (!items.some((item) => item.kind === "message")) {
			for (const [index, message] of (
				persistedHistoryQuery.data ?? []
			).entries()) {
				const rendered = historyToRenderMessage({
					conversationNames,
					language,
					message,
					projectId,
					sortSeq: index + 1,
					workspaceId: workspaceId ?? "",
				});
				if (rendered) {
					items.push({
						...rendered,
						kind: "message",
					});
				}
			}
		}

		for (const activity of extractTopLevelToolActivity(sorted)) {
			items.push({
				...activity,
				kind: "tool",
			});
		}

		for (const plan of derivePlans(sorted, runStatus)) {
			items.push({ ...plan, kind: "plan" });
		}

		return items.sort((left, right) => left.sortSeq - right.sortSeq);
	}, [
		events,
		runStatus,
		language,
		projectId,
		workspaceId,
		conversationNames,
		persistedHistoryQuery.data,
	]);

	// Fold consecutive tool activities into one collapsible "working" group so
	// the thread reads as a conversation, not a debug log. Messages and
	// settings-suggestion cards break a group.
	const timelineNodes = useMemo(() => {
		type Node =
			| {
					kind: "message";
					id: string;
					item: Extract<TimelineItem, { kind: "message" }>;
			  }
			| {
					kind: "suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "tags_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "verification_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "report_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "canvas_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "goal_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "navigation_suggestion";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "insight_note";
					id: string;
					item: Extract<TimelineItem, { kind: "tool" }>;
			  }
			| {
					kind: "plan";
					id: string;
					item: Extract<TimelineItem, { kind: "plan" }>;
			  }
			| {
					kind: "tool_group";
					id: string;
					items: Extract<TimelineItem, { kind: "tool" }>[];
			  };
		const nodes: Node[] = [];
		for (const item of timeline) {
			if (item.kind === "message") {
				nodes.push({ id: item.id, item, kind: "message" });
				continue;
			}
			if (item.kind === "plan") {
				nodes.push({ id: item.id, item, kind: "plan" });
				continue;
			}
			if (item.report) {
				nodes.push({ id: item.id, item, kind: "report_suggestion" });
				continue;
			}
			const suggestions = tryParseTimelineSuggestion(item);
			if (suggestions.projectUpdate) {
				nodes.push({ id: item.id, item, kind: "suggestion" });
				continue;
			}
			if (suggestions.tagsUpdate) {
				nodes.push({ id: item.id, item, kind: "tags_suggestion" });
				continue;
			}
			if (suggestions.customVerificationTopic) {
				nodes.push({ id: item.id, item, kind: "verification_suggestion" });
				continue;
			}
			if (suggestions.canvas) {
				nodes.push({ id: item.id, item, kind: "canvas_suggestion" });
				continue;
			}
			if (suggestions.goal) {
				nodes.push({ id: item.id, item, kind: "goal_suggestion" });
				continue;
			}
			if (suggestions.navigation) {
				nodes.push({ id: item.id, item, kind: "navigation_suggestion" });
				continue;
			}
			if (suggestions.insight) {
				nodes.push({ id: item.id, item, kind: "insight_note" });
				continue;
			}
			const last = nodes[nodes.length - 1];
			if (last && last.kind === "tool_group") {
				last.items.push(item);
			} else {
				nodes.push({
					id: `group-${item.id}`,
					items: [item],
					kind: "tool_group",
				});
			}
		}
		return nodes;
	}, [timeline]);

	// Drop the optimistic echo once the persisted user message arrives.
	useEffect(() => {
		if (!pendingUserMessage) return;
		const landed = timeline.some(
			(item) =>
				item.kind === "message" &&
				item.role === "user" &&
				item.content === pendingUserMessage.content,
		);
		if (landed) setPendingUserMessage(null);
	}, [timeline, pendingUserMessage]);

	const { usageGates } = useWorkspaceUsage(workspace?.id);
	const aiWall = useAiBudgetWall();
	// What the host was doing when the AI budget refused them.
	const [aiAction, setAiAction] = useState<AiAction>("assistant");
	// The sample cap has its own wall: nothing about the AI budget is used up.
	const [sampleWallOpened, sampleWall] = useDisclosure(false);
	const openSampleWall = sampleWall.open;
	const [sampleQuestions, setSampleQuestions] = useState<number | null>(null);
	// The gate that locks uploads locks the mic.
	const voiceCapReached = Boolean(usageGates?.uploads_locked);
	const [voiceCapOpened, voiceCapHandlers] = useDisclosure(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: react to a refusal only
	useEffect(() => {
		if (voice.errorKind !== "free_limit") return;
		setAiAction("voice");
		if (!aiWall.openFor(voice.errorCause)) aiWall.open();
		voice.dismissError();
		void invalidateFreeAllowance(queryClient);
	}, [voice.errorKind]);

	const historyMessages = useMemo(
		() =>
			timeline
				.filter(
					(item): item is Extract<TimelineItem, { kind: "message" }> =>
						item.kind === "message",
				)
				.map(toHistoryMessage),
		[timeline],
	);

	const feedbackTargetIds = useMemo(
		() =>
			timeline.flatMap((item) =>
				item.kind === "message" &&
				item.role === "assistant" &&
				item.feedbackTargetId
					? [item.feedbackTargetId]
					: [],
			),
		[timeline],
	);
	const feedbackQuery = useResponseFeedback("chat_message", feedbackTargetIds);

	const computedChatForCopy = useMemo(() => {
		const messagesList = historyMessages.map((message) =>
			formatMessage(message, "User", "dembrane"),
		);
		return messagesList.join("\n\n\n\n");
	}, [historyMessages]);

	const mergeEvents = useCallback((incoming: AgenticRunEvent[]) => {
		if (incoming.length === 0) return;
		setEvents((previous) => {
			const bySeq = new Map<number, AgenticRunEvent>();
			for (const event of previous) bySeq.set(event.seq, event);
			for (const event of incoming) bySeq.set(event.seq, event);
			return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
		});
	}, []);

	const refreshEvents = useCallback(
		async (
			targetRunId: string,
			fromSeq: number,
		): Promise<AgenticRunEventsResponse> => {
			const payload = await getAgenticRunEvents(targetRunId, fromSeq);
			mergeEvents(payload.events);
			setAfterSeq(payload.next_seq);
			setRunStatus(payload.status);
			return payload;
		},
		[mergeEvents],
	);

	const loadAllEvents = useCallback(
		async (
			targetRunId: string,
			fromSeq: number,
		): Promise<AgenticRunEventsResponse> => {
			const collected: AgenticRunEvent[] = [];
			let cursor = fromSeq;
			let latestPayload: AgenticRunEventsResponse | null = null;

			for (let page = 0; page < 100; page += 1) {
				const payload = await getAgenticRunEvents(targetRunId, cursor);
				latestPayload = payload;

				if (payload.events.length === 0) {
					break;
				}

				collected.push(...payload.events);

				const lastEventSeq =
					payload.events[payload.events.length - 1]?.seq ?? cursor;
				const nextCursor = Math.max(cursor, payload.next_seq, lastEventSeq);
				if (nextCursor <= cursor) {
					break;
				}
				cursor = nextCursor;
			}

			if (!latestPayload) {
				const payload = await getAgenticRunEvents(targetRunId, fromSeq);
				mergeEvents(payload.events);
				setAfterSeq(payload.next_seq);
				setRunStatus(payload.status);
				return payload;
			}

			mergeEvents(collected);
			setAfterSeq(cursor);
			setRunStatus(latestPayload.status);
			return {
				...latestPayload,
				events: collected,
				next_seq: cursor,
			};
		},
		[mergeEvents],
	);

	const stopStream = useCallback(() => {
		if (streamAbortRef.current) {
			streamAbortRef.current.abort();
			streamAbortRef.current = null;
		}
		streamRunIdRef.current = null;
		requestedStreamKeyRef.current = null;
		setIsStreaming(false);
	}, []);

	const startStream = useCallback(
		async (targetRunId: string, fromSeq: number) => {
			const streamKey = `${targetRunId}:${fromSeq}`;
			if (
				requestedStreamKeyRef.current === streamKey &&
				streamAbortRef.current &&
				!streamAbortRef.current.signal.aborted
			) {
				return;
			}

			stopStream();

			const abortController = new AbortController();
			streamAbortRef.current = abortController;
			streamRunIdRef.current = targetRunId;
			requestedStreamKeyRef.current = streamKey;
			setIsStreaming(true);

			try {
				await streamAgenticRun(targetRunId, {
					afterSeq: fromSeq,
					onDraft: (draft) => {
						if (currentRunIdRef.current !== targetRunId) return;
						setLiveDraft((previous) => ({
							messageId: draft.message_id,
							text: draft.text,
							timestamp:
								previous?.messageId === draft.message_id
									? previous.timestamp
									: new Date().toISOString(),
						}));
					},
					onEvent: (event) => {
						if (currentRunIdRef.current !== targetRunId) return;
						mergeEvents([event]);
						setAfterSeq((previous) => Math.max(previous, event.seq));
						setStreamFailureCount(0);
						setPollFailureCount(0);
						if (event.event_type === "assistant.message") {
							// Same React batch as the merge: draft and durable swap in one paint.
							const payload = asObject(event.payload);
							const durableMessageId =
								typeof payload?.message_id === "string"
									? payload.message_id
									: null;
							setLiveDraft((previous) =>
								previous && previous.messageId === durableMessageId
									? null
									: previous,
							);
						}
						if (event.event_type === "run.failed") {
							setRunStatus("failed");
						}
						if (event.event_type === "run.timeout") {
							setRunStatus("timeout");
						}
					},
					signal: abortController.signal,
				});
			} catch (streamError) {
				if (abortController.signal.aborted) {
					return;
				}

				// Two dropped streams hand over to polling. That is a normal path and
				// the answer keeps arriving, so it shows nothing. The banner is for
				// polling failing too (see connectionLost).
				setStreamFailureCount((count) => count + 1);

				if (streamError instanceof Error) {
					console.warn("Agentic stream failed", streamError);
				}
			} finally {
				if (streamAbortRef.current === abortController) {
					streamAbortRef.current = null;
					streamRunIdRef.current = null;
					requestedStreamKeyRef.current = null;
					setIsStreaming(false);
				}
				try {
					const run = await getAgenticRun(targetRunId);
					if (currentRunIdRef.current === targetRunId) {
						setRunStatus(run.status);
					}
				} catch {
					// Ignore status refresh failures; polling fallback will retry.
				}
			}
		},
		[mergeEvents, stopStream],
	);

	useEffect(() => {
		const nextChatStorageKey = storageKeyForChat(chatId);
		void nextChatStorageKey;
		stopStream();
		setRunId(null);
		setRunStatus(null);
		setAfterSeq(0);
		setEvents([]);
		setError(null);
		setIsStopping(false);
		setIsSubmitting(false);
		setIsHydratingStoredRun(false);
		setStreamFailureCount(0);
		setPollFailureCount(0);
		setLiveDraft(null);
	}, [chatId, stopStream]);

	useEffect(() => {
		if (!chatId) return;
		const key = storageKeyForChat(chatId);
		const storedRunId = window.localStorage.getItem(key);

		let active = true;
		setIsHydratingStoredRun(true);
		(async () => {
			try {
				let hydratedRunId = storedRunId;
				let run: AgenticRun | null = null;

				if (hydratedRunId) {
					try {
						run = await getAgenticRun(hydratedRunId);
					} catch (hydrateError) {
						if (hasResponseStatus(hydrateError, 404)) {
							window.localStorage.removeItem(key);
							hydratedRunId = null;
						} else {
							throw hydrateError;
						}
					}
				}

				if (!run) {
					try {
						run = await getLatestAgenticRunForChat(chatId);
						hydratedRunId = run.id;
						window.localStorage.setItem(key, run.id);
					} catch (hydrateError) {
						if (hasResponseStatus(hydrateError, 404)) {
							return;
						}
						throw hydrateError;
					}
				}

				if (!hydratedRunId) return;
				if (!active) return;
				setRunId(hydratedRunId);
				setRunStatus(run.status);
				const payload = await loadAllEvents(hydratedRunId, 0);
				if (!active) return;
				if (!isTerminalStatus(payload.status)) {
					void startStream(hydratedRunId, payload.next_seq);
				}
			} catch (hydrateError) {
				if (hydrateError instanceof Error) {
					console.warn("Failed to hydrate agentic run", hydrateError);
				}
			} finally {
				if (active) {
					setIsHydratingStoredRun(false);
				}
			}
		})();

		return () => {
			active = false;
		};
	}, [chatId, loadAllEvents, startStream]);

	// Polling misses in a row after the stream is gone: the answer has really
	// stopped arriving, so tell the host instead of leaving a silent spinner.
	const connectionLost =
		streamFailureCount >= 2 &&
		pollFailureCount >= POLL_FAILURES_BEFORE_BANNER &&
		!isTerminalStatus(runStatus);

	useEffect(() => {
		if (!runId || !runStatus || isTerminalStatus(runStatus)) return;
		if (isStreaming || streamFailureCount < 2) return;

		let active = true;
		const interval = window.setInterval(async () => {
			if (!active) return;
			try {
				const payload = await refreshEvents(runId, afterSeq);
				if (!active) return;
				setPollFailureCount(0);
				// Only the stream call starts a queued turn, so polling alone would wait forever.
				if (payload.status === "queued") {
					void startStream(runId, payload.next_seq);
				}
			} catch {
				// Keep retrying lightly; only a run of misses is worth telling the host.
				if (active) setPollFailureCount((count) => count + 1);
			}
		}, 1500);

		return () => {
			active = false;
			window.clearInterval(interval);
		};
	}, [
		runId,
		runStatus,
		afterSeq,
		isStreaming,
		streamFailureCount,
		refreshEvents,
		startStream,
	]);

	useEffect(() => {
		if (!runId || !isInFlightStatus(runStatus)) return;
		if (isStreaming || streamFailureCount >= 2) return;
		void startStream(runId, afterSeq);
	}, [
		runId,
		runStatus,
		afterSeq,
		isStreaming,
		streamFailureCount,
		startStream,
	]);

	useEffect(() => {
		if (runStatus && isTerminalStatus(runStatus)) {
			stopStream();
		}
	}, [runStatus, stopStream]);

	// The rail's Ask dial follows this run, here and after you leave the chat.
	// Keyed on the run so a chat switch never hands one chat's run to another.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the chat is the one the run started in
	useEffect(() => {
		if (!runId || !runStatus || !workspaceId) return;
		trackProcess(
			`ask:${runId}`,
			{
				href: `/w/${workspaceId}/projects/${projectId}/chats/${chatId}`,
				projectId,
				tool: "ask",
			},
			isInFlightStatus(runStatus) ? {} : null,
			runStatus === "completed" ? undefined : "",
		);
	}, [runId, runStatus]);

	// Stick to the bottom only when the reader is already there (or just sent a
	// message). Someone scrolled up to read must never be yanked back down by a
	// streaming event; the scroll-to-bottom button is their way back. Bottomness
	// is read through a ref so this effect fires ONLY when new items land —
	// re-firing on visibility transitions made manual scrolling feel like it
	// bounced against the stream.
	const hasScrolledInitiallyRef = useRef(false);
	const forceNextScrollRef = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: chatId is the trigger, not a read — switching chats re-arms the initial jump
	useEffect(() => {
		hasScrolledInitiallyRef.current = false;
	}, [chatId]);
	// Streaming grows the LAST item without changing timeline.length, so keying
	// the effect on length alone left the view pinned while the answer wrote
	// itself off the bottom of the screen.
	//
	// The key identifies the tail AND how far along it is, rather than a bare
	// size. A size alone collapses two different states into 0 (the tail is a
	// tool activity, and the tail is a message that has not written a character
	// yet), so neither one fires, and it cannot tell one message from the next
	// that happens to be the same length. Including the id makes each of those
	// a distinct key. A tool's own progress is its status, not a length.
	//
	// The reader protection above is unchanged: this still only scrolls when
	// isAtBottomRef says they are already at the bottom.
	//
	// isRunInFlight is a trigger too, because the live indicator is a node at the
	// end of the thread: it appears when a run starts and is removed when the run
	// ends, and both change the thread's height without changing the timeline.
	const tail = timeline.at(-1);
	const tailKey =
		tail === undefined
			? ""
			: tail.kind === "message"
				? `m:${tail.id}:${tail.content.length}`
				: tail.kind === "plan"
					? `p:${tail.id}:${tail.steps.map((step) => step.status).join(",")}`
					: `t:${tail.id}:${tail.status}`;
	// The draft renders outside the timeline, so it needs its own growth key.
	const draftKey = liveDraftMessage
		? `d:${liveDraftMessage.timestamp}:${liveDraftMessage.content.length}`
		: "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: tailKey, draftKey and isRunInFlight are triggers, not reads. They exist so a growing tail (timeline or draft) and the live indicator re-fire this effect.
	useEffect(() => {
		if (timeline.length === 0) return;
		if (!hasScrolledInitiallyRef.current) {
			hasScrolledInitiallyRef.current = true;
			scrollToBottom("auto");
			return;
		}
		if (forceNextScrollRef.current || isAtBottomRef.current) {
			forceNextScrollRef.current = false;
			// "auto" mid-stream: a smooth animation per token queues up and
			// stutters, which reads worse on camera than not scrolling. Once the
			// run finishes, a single smooth scroll is the nicer motion.
			scrollToBottom(isStreaming ? "auto" : "smooth");
		}
	}, [
		timeline.length,
		tailKey,
		draftKey,
		isRunInFlight,
		isStreaming,
		scrollToBottom,
	]);

	useEffect(() => {
		return () => {
			stopStream();
		};
	}, [stopStream]);

	const invalidateChatQueries = useCallback(() => {
		void queryClient.invalidateQueries({
			queryKey: ["chats", chatId],
		});
		void queryClient.invalidateQueries({
			queryKey: ["projects", projectId, "chats"],
		});
		void invalidateFreeAllowance(queryClient);
	}, [chatId, projectId, queryClient]);

	const handleSubmit = async (
		overrideMessage?: string,
		withSelection = overrideMessage === undefined,
	) => {
		const message = (overrideMessage ?? input).trim();
		if (!message || !projectId || !chatId || isSubmitting) return;

		if (message.length > MAX_AGENTIC_MESSAGE_LENGTH) {
			return;
		}

		if (atTurnLimit) {
			openSampleWall();
			return;
		}

		setError(null);
		setIsSubmitting(true);
		setInput("");
		setLiveDraft(null);
		setPendingUserMessage({
			content: message,
			focusedConversations: focusedContextConversations,
			timestamp: new Date().toISOString(),
		});
		// Sending is the one moment the host always wants the bottom.
		forceNextScrollRef.current = true;
		scrollToBottom("smooth");

		try {
			if (withSelection && dock?.attachment)
				await dock.attachment.attach(chatId);
			let targetRunId = runId;
			const nextLanguage = iso639_1 ?? "en";

			if (!targetRunId) {
				const created = await createAgenticRun({
					language: nextLanguage,
					message,
					project_chat_id: chatId,
					project_id: projectId,
				});
				targetRunId = created.id;
				setRunId(targetRunId);
				setRunStatus(created.status);
				window.localStorage.setItem(storageKeyForChat(chatId), targetRunId);
				invalidateChatQueries();
				const payload = await refreshEvents(targetRunId, 0);
				if (!isTerminalStatus(payload.status)) {
					void startStream(targetRunId, payload.next_seq);
				}
			} else {
				const updated = await appendAgenticRunMessage(targetRunId, {
					language: nextLanguage,
					message,
				});
				setRunStatus(updated.status);
				invalidateChatQueries();
				const payload = await refreshEvents(targetRunId, afterSeq);
				if (!isTerminalStatus(payload.status)) {
					void startStream(targetRunId, payload.next_seq);
				}
			}
		} catch (submitError) {
			setPendingUserMessage(null);
			// Don't strand the host's message when the send fails: restore it to
			// the composer so it isn't lost (unless they've already typed a new one).
			setInput((current) => (current.length === 0 ? message : current));
			// Backend safety net: the sample cap or a used-up AI budget returns 402.
			if (isFreeTierLimitError(submitError) === "chat_turns") {
				setSampleQuestions(sampleTurnCap(submitError));
				setAtTurnLimit(true);
				openSampleWall();
			} else if (aiWall.openFor(submitError)) {
				setAiAction("assistant");
				void invalidateFreeAllowance(queryClient);
			} else {
				const nextError =
					submitError instanceof Error
						? submitError.message
						: t`Failed to submit agentic message`;
				setError(nextError);
			}
		} finally {
			setIsSubmitting(false);
		}
	};

	// A question typed on the Ask home page arrives as router state; send it as
	// the first message once, then clear the state so a refresh can't resend.
	// biome-ignore lint/correctness/useExhaustiveDependencies: handleSubmit is recreated per render; the ref guards a single run
	useEffect(() => {
		if (!initialMessageRef.current) return;
		if (runId || isHydratingStoredRun || isSubmitting) return;
		if (timeline.length > 0 || pendingUserMessage) return;
		const seed = initialMessageRef.current;
		initialMessageRef.current = null;
		if (!dock) window.history.replaceState({}, "");
		void handleSubmit(seed, true);
	}, [
		runId,
		isHydratingStoredRun,
		isSubmitting,
		timeline.length,
		pendingUserMessage,
	]);

	const handleTemplateSelect = ({ content }: { content: string }) => {
		const previousInput = input;
		if (previousInput === content) return;
		setInput(content);
		toast(t`Template applied`, {
			action: {
				label: t`Undo`,
				onClick: () => setInput(previousInput),
			},
			duration: 5000,
		});
	};

	const armStopControl = () => {
		stopArmedRunIdRef.current = runId;
	};

	const handleStop = async () => {
		if (!runId || !isInFlightStatus(runStatus)) return;
		if (stopArmedRunIdRef.current !== runId) return;
		stopArmedRunIdRef.current = null;
		setIsStopping(true);
		setError(null);
		try {
			await stopAgenticRun(runId);
		} catch (stopError) {
			const nextError =
				stopError instanceof Error ? stopError.message : t`Failed to stop run`;
			setError(nextError);
		} finally {
			setIsStopping(false);
		}
	};

	const chatTitle = chatQuery.data?.name ?? t`Chat`;
	const updateChatMutation = useUpdateChatMutation();
	const [isEditingTitle, setIsEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const commitTitle = () => {
		const next = titleDraft.trim();
		setIsEditingTitle(false);
		if (!chatId || !projectId || !next || next === chatTitle) return;
		updateChatMutation.mutate({
			chatId,
			payload: { name: next },
			projectId,
		});
	};
	const liveToolActivity = useMemo(
		() =>
			[...timeline]
				.reverse()
				.find(
					(item): item is Extract<TimelineItem, { kind: "tool" }> =>
						item.kind === "tool" && item.status === "running",
				),
		[timeline],
	);
	const liveRunStatusText =
		liveToolActivity?.headline ?? t`Working on your answer...`;
	const showExistingChatLoading = isHydratingStoredRun && timeline.length === 0;
	const toggleGroupDetails = useCallback((groupId: string) => {
		setExpandedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
	}, []);

	return (
		// The panel owns its scrolling: fixed header, scrollable thread, fixed
		// composer. Riding the app-level scroll container made the header
		// collide with the breadcrumbs and the sticky composer misbehave.
		<Stack
			className={
				dock
					? "relative flex h-full min-h-0 flex-col overflow-hidden"
					: "relative flex h-full min-h-0 flex-col overflow-hidden px-2 pr-4"
			}
			style={AGENTIC_TOOL_STATUS_VARS}
			{...testId("chat-interface")}
		>
			<Stack className="w-full shrink-0 pt-4">
				<Group justify="space-between">
					<Group gap="xs" className="min-w-0 flex-1">
						{isEditingTitle ? (
							<TextInput
								autoFocus
								variant="unstyled"
								size="xl"
								className="min-w-0 flex-1"
								value={titleDraft}
								onChange={(event) => setTitleDraft(event.currentTarget.value)}
								onBlur={commitTitle}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										commitTitle();
									} else if (event.key === "Escape") {
										setIsEditingTitle(false);
									}
								}}
								{...testId("chat-title-input")}
							/>
						) : (
							<Tooltip label={t`Rename chat`} openDelay={400}>
								<Title
									order={dock ? 4 : 2}
									className="cursor-text truncate"
									onClick={() => {
										setTitleDraft(chatTitle);
										setIsEditingTitle(true);
									}}
									{...testId("chat-title")}
								>
									{chatTitle}
								</Title>
							</Tooltip>
						)}
					</Group>
					<Group>
						<CopyRichTextIconButton
							size="md"
							markdown={`# ${chatTitle}\n\n${computedChatForCopy}`}
						/>
						<ErrorBoundary>
							{chatQuery.data && (
								<ChatAccordionItemMenu
									chat={chatQuery.data as ProjectChat}
									size="sm"
								/>
							)}
						</ErrorBoundary>
					</Group>
				</Group>
				<Divider />
			</Stack>

			<Box className="min-h-0 flex-1 overflow-y-auto" ref={threadScrollRef}>
				<Stack className="relative min-h-full w-full pt-3 pb-6">
					{(error || connectionLost) && (
						<Alert
							color="red"
							icon={<WarningCircleIcon size={20} />}
							title={<Trans>Error</Trans>}
						>
							{error ?? t`Connection lost. Reload for the answer.`}
						</Alert>
					)}

					{showExistingChatLoading && (
						<Stack gap="md" {...testId("agentic-chat-loading")}>
							<Group gap="xs">
								<Loader size="xs" />
								<Text size="sm">
									<Trans>Loading this chat...</Trans>
								</Text>
							</Group>
							<Box className="flex justify-start">
								<Paper className="w-full px-4 py-4 md:max-w-[72%]">
									<Stack gap="sm">
										<Skeleton height={12} width="52%" />
										<Skeleton height={12} width="84%" />
										<Skeleton height={12} width="68%" />
										<Skeleton height={10} width="24%" />
									</Stack>
								</Paper>
							</Box>
							<Box className="flex justify-end">
								<Paper className="w-full px-4 py-4 md:max-w-[60%]">
									<Stack gap="sm">
										<Skeleton height={12} width="62%" />
										<Skeleton height={12} width="90%" />
										<Skeleton height={10} width="28%" />
									</Stack>
								</Paper>
							</Box>
						</Stack>
					)}

					{!showExistingChatLoading &&
						timeline.length === 0 &&
						!pendingUserMessage && (
							<Stack
								align="flex-start"
								gap="md"
								className="grow px-6 py-12"
								{...testId("agentic-empty-state")}
							>
								<Title order={3} className="max-w-md">
									<Trans>Where would you like to start?</Trans>
								</Title>
								<Text size="sm" maw={420}>
									<Trans>
										Ask a question about the conversations in this project, or
										get help setting it up. Any change is proposed for review
										first, and nothing is saved until it's approved.
									</Trans>
								</Text>
								<Group gap="xs" className="max-w-lg flex-wrap pt-1">
									{[
										{
											key: "list",
											label: t`List my conversations`,
											prompt: t`List the conversations in this project.`,
										},
										{
											key: "themes",
											label: t`What themes came up?`,
											prompt: t`What themes came up across the conversations in this project?`,
										},
										{
											key: "settings",
											label: t`Improve my setup`,
											prompt: t`Review my project settings and suggest improvements.`,
										},
									].map((starter) => (
										<Button
											key={starter.key}
											size="xs"
											onClick={() => void handleSubmit(starter.prompt)}
										>
											{starter.label}
										</Button>
									))}
								</Group>
							</Stack>
						)}

					{timelineNodes.map((node) => {
						if (node.kind === "message") {
							const focusedConversations = (
								node.item.role === "user"
									? (node.item.focusedConversationIds ?? [])
									: []
							)
								.filter((id) => conversationNames.has(id))
								.map((id) => ({
									id,
									participant_name: conversationNames.get(id) ?? "",
								}));
							return (
								<div key={node.id}>
									<FocusedOnLine conversations={focusedConversations} />
									<ChatHistoryMessage
										message={toHistoryMessage(node.item)}
										chatMode="agentic"
										feedbackTargetId={node.item.feedbackTargetId}
										feedback={
											node.item.feedbackTargetId
												? feedbackQuery.data?.[node.item.feedbackTargetId]
												: undefined
										}
										feedbackTargetIds={feedbackTargetIds}
									/>
								</div>
							);
						}

						if (node.kind === "plan") {
							return (
								<div key={node.id}>
									<AgenticPlanCard plan={node.item} />
								</div>
							);
						}

						if (node.kind === "suggestion") {
							const suggestion = parseProjectUpdateSuggestion(node.item);
							return suggestion ? (
								<div key={node.id}>
									<ProjectUpdateSuggestionCard
										suggestion={suggestion}
										onSendNote={(message) => handleSubmit(message)}
									/>
								</div>
							) : null;
						}

						if (node.kind === "tags_suggestion") {
							const suggestion = parseTagsUpdateSuggestion(node.item);
							return suggestion ? (
								<div key={node.id}>
									<TagsUpdateSuggestionCard
										suggestion={{
											...suggestion,
											projectId: suggestion.projectId || projectId,
										}}
									/>
								</div>
							) : null;
						}

						if (node.kind === "verification_suggestion") {
							const suggestion = parseCustomVerificationTopicSuggestion(
								node.item,
							);
							return suggestion ? (
								<div key={node.id}>
									<CustomVerificationTopicSuggestionCard
										suggestion={suggestion}
									/>
								</div>
							) : null;
						}

						if (node.kind === "report_suggestion") {
							return node.item.report ? (
								<ReportSuggestionCard
									key={node.id}
									projectId={projectId}
									proposal={node.item.report}
								/>
							) : null;
						}
						if (node.kind === "canvas_suggestion") {
							const suggestion = parseCanvasSuggestion(node.item);
							return suggestion ? (
								<div key={node.id}>
									<CanvasSuggestionCard
										suggestion={{
											...suggestion,
											projectId: suggestion.projectId || projectId,
										}}
										chatId={chatId}
										onApplied={() => handleSubmit(t`I applied the canvas.`)}
									/>
								</div>
							) : null;
						}

						if (node.kind === "goal_suggestion") {
							const suggestion = parseGoalSuggestion(node.item);
							return suggestion ? (
								<div key={node.id}>
									<GoalSuggestionCard
										suggestion={{
											...suggestion,
											projectId: suggestion.projectId || projectId,
										}}
										chatId={chatId}
										onApplied={() => handleSubmit(t`I applied the goal.`)}
									/>
								</div>
							) : null;
						}

						if (node.kind === "navigation_suggestion") {
							const suggestion = parseNavigationSuggestion(node.item);
							return suggestion ? (
								<div key={node.id}>
									<NavigationSuggestionCard
										suggestion={{
											...suggestion,
											projectId: suggestion.projectId || projectId,
										}}
									/>
								</div>
							) : null;
						}

						if (node.kind === "insight_note") {
							const note = parseInsightNote(node.item);
							return note ? (
								<div key={node.id}>
									<InsightNoteCard
										note={note}
										sentInsights={sentInsightsQuery.data ?? []}
										isSending={sendInsightMutation.isPending}
										onSend={(content, suggestedCapability) =>
											sendInsightMutation.mutate({
												chat_id: chatId ?? null,
												content,
												kind: note.kind,
												message_id: node.id ?? null,
												suggested_capability: suggestedCapability,
											})
										}
										dismissed={
											note.insightId
												? dismissedInsightIds.has(note.insightId)
												: false
										}
										isDismissing={
											dismissInsightMutation.isPending &&
											dismissInsightMutation.variables === note.insightId
										}
										onDismiss={
											note.insightId
												? () => dismissInsightMutation.mutate(note.insightId!)
												: undefined
										}
									/>
								</div>
							) : null;
						}

						return (
							<ToolActivityGroup
								key={node.id}
								items={node.items}
								expanded={Boolean(expandedGroupIds[node.id])}
								onToggle={() => toggleGroupDetails(node.id)}
							/>
						);
					})}

					{pendingUserMessage &&
						!timeline.some(
							(item) =>
								item.kind === "message" &&
								item.role === "user" &&
								item.content === pendingUserMessage.content,
						) && (
							<div key="pending-user-message">
								<FocusedOnLine
									conversations={pendingUserMessage.focusedConversations}
								/>
								<ChatHistoryMessage
									message={toHistoryMessage({
										content: pendingUserMessage.content,
										id: "pending-user-message",
										role: "user",
										sortSeq: Number.MAX_SAFE_INTEGER,
										timestamp: pendingUserMessage.timestamp,
									})}
									chatMode="agentic"
								/>
							</div>
						)}

					{liveDraftMessage && isRunInFlight && (
						<div key="live-draft">
							<ChatHistoryMessage
								message={toHistoryMessage(liveDraftMessage)}
								chatMode="agentic"
							/>
						</div>
					)}

					{/* Last node in the thread, below the draft bubble when one is
					    streaming; hosts the stop control. Not while the chat is still
					    loading, so the skeleton and the live line never claim the
					    same space. */}
					{!showExistingChatLoading && isRunInFlight && (
						<LiveRunIndicator
							headline={liveRunStatusText}
							isStopping={isStopping}
							onArmStop={armStopControl}
							onStop={() => void handleStop()}
						/>
					)}
				</Stack>
			</Box>

			<Box
				className="relative w-full shrink-0 pb-2 pt-2"
				style={{ backgroundColor: "var(--app-background)" }}
			>
				<Stack className="pb-2" gap="xs">
					<Group
						justify="center"
						className="absolute bottom-[105%] right-4 z-50 hidden md:flex"
					>
						<ScrollToBottomButton
							visible={showScrollButton}
							onClick={() => scrollToBottom("smooth")}
						/>
					</Group>

					<ChatTemplatesMenuConnected
						chatId={chatId}
						chatMode="agentic"
						projectId={projectId}
						onTemplateSelect={handleTemplateSelect}
					/>

					{atTurnLimit && (
						<ChatTurnLimitCard
							onUpgrade={openSampleWall}
							questions={sampleQuestions}
						/>
					)}
					{voice.errorKind && (
						<VoiceInputError
							kind={voice.errorKind}
							onDismiss={voice.dismissError}
						/>
					)}
					{dock?.attachment?.preview}
					<form
						onSubmit={(event) => {
							event.preventDefault();
							void handleSubmit();
						}}
					>
						<ChatComposerShell
							chips={
								focusedContextConversations.length > 0 ? (
									<ConversationFocusChips
										conversations={focusedContextConversations}
										isClearing={clearChatContextMutation.isPending}
										label={
											<Plural
												value={focusedContextConversations.length}
												one="Focusing on # conversation:"
												other="Focusing on # conversations:"
											/>
										}
										onClearAll={() =>
											clearChatContextMutation.mutate({
												chatId,
												conversationIds: focusedContextConversations.map(
													(conversation) => conversation.id,
												),
											})
										}
										overflowNotice={
											focusedContextConversations.length > FOCUS_CHIP_LIMIT ? (
												<Trans>
													Too many to list here. The assistant reads through
													them in batches.
												</Trans>
											) : undefined
										}
									/>
								) : undefined
							}
							footerLeft={
								isVoiceActive ? (
									<Button
										className="tap-target"
										onClick={() => {
											voice.cancel();
											returnFocusToComposer();
										}}
										size="compact-sm"
										type="button"
										variant="subtle"
										{...testId("chat-voice-cancel-button")}
									>
										<Trans>Cancel</Trans>
									</Button>
								) : (
									<ConversationPickerButton
										ariaLabel={t`Focus on conversations`}
										label={<Trans>Focus on conversations</Trans>}
										onClick={conversationPickerHandlers.open}
										testId="agentic-select-conversations-button"
									/>
								)
							}
							footerRight={
								voice.status === "recording" ? (
									<Button
										aria-label={t`Stop recording and turn it into text`}
										className="tap-target"
										onClick={voice.stop}
										ref={voiceStopButtonRef}
										leftSection={<StopIcon size={20} />}
										size="md"
										type="button"
										{...testId("chat-voice-stop-button")}
									>
										<Trans>Stop</Trans>
									</Button>
								) : voice.status === "transcribing" ? null : (
									<>
										<VoiceInputButton
											ariaLabel={t`Record a voice message`}
											disabled={atTurnLimit || voice.isStarting}
											locked={voiceCapReached && !atTurnLimit}
											onClick={
												voiceCapReached && !atTurnLimit
													? () => {
															emitFrozenFeatureAttempt();
															voiceCapHandlers.open();
														}
													: voice.start
											}
											testId="chat-voice-record-button"
											tooltip={
												atTurnLimit
													? undefined
													: voiceCapReached
														? t`This workspace has used its recording hours. Upgrade to keep using voice.`
														: undefined
											}
										/>
										<Button
											variant="filled"
											type="submit"
											size="md"
											rightSection={
												isSubmitting ? (
													<Loader size={20} />
												) : (
													<PaperPlaneRightIcon size={20} />
												)
											}
											disabled={
												isSubmitting ||
												input.trim().length === 0 ||
												input.length > MAX_AGENTIC_MESSAGE_LENGTH ||
												atTurnLimit
											}
											{...testId("chat-send-button")}
										>
											<Trans>Send</Trans>
										</Button>
									</>
								)
							}
						>
							{isVoiceActive ? (
								// The input is closed while the mic is open, not merely
								// disabled: one composer, one way in at a time.
								<VoiceRecordingBar
									elapsedMs={voice.elapsedMs}
									isTranscribing={voice.status === "transcribing"}
									levels={voice.levels}
								/>
							) : (
								<Textarea
									variant="unstyled"
									styles={{
										input: { backgroundColor: "transparent", resize: "none" },
									}}
									autosize
									minRows={2}
									maxRows={10}
									ref={composerRef}
									value={input}
									onChange={(event) => setInput(event.currentTarget.value)}
									placeholder={t`Ask about your conversations...`}
									disabled={atTurnLimit}
									onKeyDown={(event) => {
										if (event.key === "Enter" && !event.shiftKey) {
											event.preventDefault();
											void handleSubmit();
										}
									}}
									{...testId("chat-input-textarea")}
								/>
							)}
						</ChatComposerShell>
						{input.length > 25000 && (
							<Text
								size="xs"
								c={input.length > MAX_AGENTIC_MESSAGE_LENGTH ? "red" : "orange"}
								className="mt-1"
							>
								{input.length > MAX_AGENTIC_MESSAGE_LENGTH ? (
									<Trans>
										Message is too long (maximum 32,000 characters). Please
										attach conversations or shorten your message.
									</Trans>
								) : (
									<Trans>
										Approaching limit: {input.length.toLocaleString()} / 32,000
										characters
									</Trans>
								)}
							</Text>
						)}
						<Group
							justify="space-between"
							gap="sm"
							wrap="wrap"
							className="mt-1"
						>
							{!isVoiceActive && (
								<Text size="xs" className="hidden italic md:block">
									<Trans>Use Shift + Enter to add a new line</Trans>
								</Text>
							)}
							<Text size="xs" className="italic">
								<Trans>
									dembrane uses AI and can make mistakes. Please double-check
									responses with participants.
								</Trans>
							</Text>
						</Group>
					</form>
				</Stack>
				<Modal
					opened={conversationPickerOpened}
					onClose={conversationPickerHandlers.close}
					title={t`Focus on conversations`}
					size="xl"
					padding="lg"
				>
					<ProjectConversationsPanel
						projectId={projectId}
						workspaceId={workspaceId}
						selectionChatId={chatId}
						selectionMode
					/>
				</Modal>
			</Box>
			<AiBudgetWall
				{...aiWall.props}
				action={aiAction}
				workspaceId={workspace?.id ?? ""}
				projectId={projectId}
			/>
			<SampleCapWall
				cap="chat"
				questions={sampleQuestions}
				opened={sampleWallOpened}
				onClose={sampleWall.close}
				workspaceId={workspace?.id ?? ""}
				projectId={projectId}
			/>
			<VoiceCapUpgradeModal
				opened={voiceCapOpened}
				onClose={voiceCapHandlers.close}
				upgradeTier={usageGates?.upgrade_cta_tier ?? null}
			/>
		</Stack>
	);
};
