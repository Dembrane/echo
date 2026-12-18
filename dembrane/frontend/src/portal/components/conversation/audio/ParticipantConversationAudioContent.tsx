import { type Message, useChat } from "@ai-sdk/react";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text, Title } from "@mantine/core";
import { ArrowRightIcon, HandWavingIcon } from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
	Navigate,
	useLocation,
	useNavigate,
	useOutletContext,
	useParams,
	useSearchParams,
} from "react-router";
import { Markdown } from "@/components/common/Markdown";
import { ErrorBoundary } from "@/components/error/ErrorBoundary";
import { API_BASE_URL } from "@/config";
import { useLanguage } from "@/hooks/useLanguage";
import { useLoadNotification } from "@/hooks/useLoadNotification";
import {
	clearParticipantToken,
	isParticipantTokenRejection,
	participantTokenHeaders,
} from "@/lib/participantToken";
import { type ExploreSlot, hostCardsOf } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import {
	useConversationChunksQuery,
	useConversationQuery,
	useConversationRepliesQuery,
} from "@/portal/components/conversation/queries";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { Dock, StageScroll } from "../../frame/PortalFrame";
import { useRefineSelectionCooldown } from "../../refine/hooks/useRefineSelectionCooldown";
import { VerifiedArtefactsList } from "../../verify/VerifiedArtefactsList";
import type { ExploreDeckPosition } from "./ExploreQuestionDeck";
import type { AudioOutletContext } from "./outletContext";
import { QuestionDisclosure } from "./QuestionDisclosure";
import type { ExploreReply } from "./talkRounds";

// The deck is its own chunk, so the recording screen's first load stays small. It is
// fetched once the recording screen is up. Card 1 is drawn here, so the recording
// instructions show while it loads, and if it cannot load.
const loadExploreDeck = () => import("./ExploreQuestionDeck");
export const ExploreStage = lazy(() =>
	loadExploreDeck().then((m) => ({ default: m.ExploreQuestionDeck })),
);

/** Old Explore links and bookmarks land on Talk, with the session's query string. */
export const ExploreToTalk = () => {
	const { search } = useLocation();
	return <Navigate to={{ pathname: "..", search }} replace />;
};

/**
 * The Talk lens: Card 1 (the welcome and how to record), the host’s ordered cards and Explore steps. It holds the Explore chat, and moves on to Card 2 as
 * recording starts when there is a Card 2 to show.
 */
export const ParticipantConversationAudioContent = () => {
	const { iso639_1 } = useLanguage();
	const { projectId, conversationId } = useParams();
	const navigate = useNavigate();
	const { search } = useLocation();
	const [searchParams, setSearchParams] = useSearchParams();
	const {
		chunksLanded,
		connectionHealthy,
		finishRecording,
		flushAudio,
		isRecording,
		pause,
		speechMs,
	} = useOutletContext<AudioOutletContext>();
	const projectQuery = useParticipantProjectById(projectId ?? "");
	const conversationQuery = useConversationQuery(projectId, conversationId);
	const chunksQuery = useConversationChunksQuery(projectId, conversationId);
	const repliesQuery = useConversationRepliesQuery(projectId, conversationId);
	const cooldown = useRefineSelectionCooldown(conversationId);
	const [deckPosition, setDeckPosition] = useState<ExploreDeckPosition>({
		index: 0,
	});

	const project = projectQuery.data;
	const aiUnavailable = project?.is_ai_available === false;
	const getReplyOn = !!project?.is_get_reply_enabled;
	const exploreOn = getReplyOn && !aiUnavailable;
	const verifyOn = !!project?.is_verify_enabled && !aiUnavailable;
	const plan = project?.portal_card_plan;
	const hostCards = hostCardsOf(
		project?.default_conversation_description,
		plan,
	);
	const hasMore = hostCards.length > 0 || exploreOn;
	const hasAudio =
		(chunksLanded ?? 0) > 0 || (chunksQuery.data?.length ?? 0) > 0;

	const beforeRequest = useRef<Message[] | null>(null);
	const pendingSlot = useRef<ExploreSlot | undefined>(undefined);
	const [completed, setCompleted] = useState<ExploreReply[]>([]);
	const {
		setMessages,
		messages: echoMessages,
		isLoading: echoIsLoading,
		status: echoStatus,
		stop: stopStreaming,
		error: echoError,
		handleSubmit,
		data: echoData,
	} = useChat({
		api: `${API_BASE_URL}/conversations/${conversationId}/get-reply`,
		body: { language: iso639_1 },
		experimental_prepareRequestBody() {
			const slot = pendingSlot.current;
			return {
				language: iso639_1,
				...(slot && { explore_card_id: slot.id, explore_round: slot.round }),
			};
		},
		headers: participantTokenHeaders(conversationId),
		initialMessages:
			repliesQuery.data?.map((msg) => ({
				annotations: msg.fallback ? ["explore_fallback"] : [],
				content: msg.content_text ?? "",
				id: String(msg.id),
				role: msg.type === "assistant_reply" ? "assistant" : "user",
			})) ?? [],
		keepLastMessageOnError: false,
		onError: (error) => {
			pendingSlot.current = undefined;
			// Only display complete follow-ups from earlier requests.
			if (beforeRequest.current) {
				setMessages(beforeRequest.current);
				beforeRequest.current = null;
			}
			if (isParticipantTokenRejection(error)) {
				clearParticipantToken(conversationId);
			}
		},
		onFinish: (message) => {
			const slot = pendingSlot.current;
			if (slot && message.content.trim())
				setCompleted((prev) => [...prev, { ...message, slot }]);
			pendingSlot.current = undefined;
			beforeRequest.current = null;
		},
	});

	// A paused trip through Verify or a refresh can land before history has fetched.
	// Use server slot IDs, not the ordinal of a reply: a timed card can be skipped entirely.
	const replies: ExploreReply[] = plan?.explore.length
		? [
				...(repliesQuery.data ?? []).flatMap((m) =>
					m.explore_card_id && m.explore_round && m.type === "assistant_reply"
						? [
								{
									annotations: m.fallback ? ["explore_fallback"] : [],
									content: m.content_text ?? "",
									id: m.id,
									role: "assistant" as const,
									slot: { id: m.explore_card_id, round: m.explore_round },
								},
							]
						: [],
				),
				...completed,
			]
		: echoMessages;
	const lastMessage = echoMessages.at(-1);
	if (
		plan?.explore.length &&
		pendingSlot.current &&
		echoStatus === "streaming" &&
		lastMessage?.role === "assistant" &&
		echoMessages.length > (beforeRequest.current?.length ?? 0)
	) {
		replies.push({ ...lastMessage, slot: pendingSlot.current });
	}

	// Handle load status notifications (shows toast when backend reports high load)
	const hasEchoContent =
		echoMessages.length > 0 &&
		echoMessages[echoMessages.length - 1]?.content?.length > 0;
	useLoadNotification({
		data: echoData,
		hasContent: hasEchoContent,
		isLoading: echoIsLoading,
	});

	useEffect(() => {
		if (!conversationId) return;
		// Cancel a live stream when leaving Talk. A paused microphone alone
		// should not discard a question the participant is still reading.
		return () => {
			stopStreaming?.();
		};
	}, [conversationId, stopStreaming]);

	const busy = echoStatus === "submitted" || echoStatus === "streaming";
	const [flushing, setFlushing] = useState(false);

	const [audioError, setAudioError] = useState<Error>();
	const request = useRef<AbortController | null>(null);
	// A late delivery from Talk must never start a model call in Verify or another recording.
	useEffect(() => {
		if (!conversationId || !isRecording || !exploreOn) setFlushing(false);
		return () => {
			request.current?.abort();
			request.current = null;
		};
	}, [conversationId, isRecording, exploreOn]);
	const cancelAsk = () => {
		request.current?.abort();
		request.current = null;
		pendingSlot.current = undefined;
		stopStreaming?.();
		setFlushing(false);
		setAudioError(undefined);
		if (beforeRequest.current) {
			setMessages(beforeRequest.current);
			beforeRequest.current = null;
		}
	};
	const preparation = useRef<AbortController | null>(null);
	useEffect(() => {
		if (
			!conversationId ||
			!verifyOn ||
			!isRecording ||
			connectionHealthy === false
		)
			return;
		const active = new AbortController();
		preparation.current = active;
		return () => {
			active.abort();
			preparation.current = null;
		};
	}, [conversationId, verifyOn, isRecording, connectionHealthy]);
	const prepare = (block: string, landed?: Promise<void>) => {
		const signal = preparation.current?.signal;
		if (!signal || !conversationId) return;
		void Promise.resolve(landed)
			.then(async () => {
				if (signal.aborted) return;
				const { prepareReview } = await import("./prepareReview");
				await prepareReview(conversationId, block, signal);
			})
			.catch(() => {
				/* The deck will retry with the final audio. */
			});
	};
	const boundary = async (block?: string) => {
		// Record the cut before changing the displayed question. A stalled
		// MediaRecorder must not trap someone on the current question.
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const cut = await Promise.race([
				flushAudio?.(),
				new Promise<null>((resolve) => {
					timer = setTimeout(() => resolve(null), 3000);
				}),
			]);
			// Give React a chance to queue the visit's closing time.
			if (block && cut) setTimeout(() => prepare(block, cut.landed), 0);
		} finally {
			clearTimeout(timer);
		}
	};
	const ask = (slot?: ExploreSlot) => {
		if (request.current || busy || flushing || !isRecording || !exploreOn)
			return;
		const active = new AbortController();
		request.current = active;
		setFlushing(true);
		setAudioError(undefined);
		void (async () => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				// Keep the latest response in the input. If it is still queued, let the
				// participant retry instead of quietly buying a question about older audio.
				await Promise.race([
					(async () => {
						const cut = await flushAudio?.();
						await cut?.landed;
					})(),
					new Promise<never>((_, reject) => {
						timer = setTimeout(() => reject(new Error("audio pending")), 8000);
					}),
				]);
				if (active.signal.aborted) return;
				pendingSlot.current = slot;
				beforeRequest.current = echoMessages;
				cooldown.startEchoCooldown();
				handleSubmit(undefined, { allowEmptySubmit: true });
			} catch {
				if (!active.signal.aborted) setAudioError(new Error("audio pending"));
			} finally {
				clearTimeout(timer);
				if (request.current === active) {
					request.current = null;
					setFlushing(false);
				}
			}
		})();
	};

	// Old links: `?echo=1` asked for a reply on the recording screen. Talk asks by itself.
	useEffect(() => {
		if (searchParams.get("echo") !== "1") return;
		const rest = new URLSearchParams(searchParams);
		rest.delete("echo");
		setSearchParams(rest, { replace: true });
	}, [searchParams, setSearchParams]);

	useEffect(() => {
		loadExploreDeck().catch(() => {});
	}, []);

	// Recording starts (or this screen opens mid-recording, back from Verify): leave the
	// instructions for the first card to talk about. Previous still goes back to them.
	useEffect(() => {
		if (isRecording && hasMore)
			setDeckPosition((p) => (p.index === 0 ? { ...p, index: 1 } : p));
	}, [isRecording, hasMore]);

	// Ask only while recording with audio on the server, once the project (with its
	// cards) and the stored replies have loaded fresh: coming back from Verify, the cache
	// can still say none while a reply from before is already saved.
	const historyFailed = repliesQuery.isError && !repliesQuery.data;
	const readyToAsk =
		exploreOn &&
		isRecording &&
		!busy &&
		!flushing &&
		!cooldown.echo.isActive &&
		(!!repliesQuery.data || historyFailed) &&
		!repliesQuery.isFetching;

	const isAnonymized = conversationQuery.data?.is_anonymized ?? false;
	const welcome = (
		<Stack gap="md" {...testId("portal-talk-welcome")}>
			<Title
				order={2}
				className="inline-flex items-center gap-2"
				{...testId("portal-conversation-title")}
			>
				<HandWavingIcon
					size={20}
					weight="light"
					aria-hidden
					className="flex-none"
				/>
				{project?.default_conversation_title?.trim() || <Trans>Welcome</Trans>}
			</Title>
			<Text component="div" className="prose text-sm">
				<Markdown
					content={
						isAnonymized
							? t`Please record your response by clicking the "Record" button below. You may also choose to respond in text by clicking the text icon.
**Please keep this screen lit up**
(locked screen = not recording).
Incognito mode replaces detected personal details in the transcript. No one can listen back to the recording in dembrane.`
							: t`Please record your response by clicking the "Record" button below. You may also choose to respond in text by clicking the text icon.
**Please keep this screen lit up**
(locked screen = not recording)`
					}
				/>
			</Text>
			{(hasMore || verifyOn) && <QuestionDisclosure />}
			{project && (
				<VerifiedArtefactsList
					conversationId={conversationId ?? ""}
					projectId={projectId ?? ""}
					projectLanguage={project.language}
				/>
			)}
		</Stack>
	);

	const onVerify = verifyOn
		? () => navigate({ pathname: "verify", search }, { state: { fresh: true } })
		: undefined;
	// While the deck loads, or if it fails to, the Dock still leads to the receipt.
	const fallbackDock = isRecording && onVerify && (
		<Dock>
			<Button
				variant="filled"
				size="md"
				radius="xl"
				fullWidth
				rightSection={<ArrowRightIcon size={16} weight="light" aria-hidden />}
				onClick={onVerify}
				{...testId("portal-explore-check-receipt-button")}
			>
				<Trans id="participant.talk.did_we_hear_right">
					Did we hear you right?
				</Trans>
			</Button>
		</Dock>
	);

	return (
		<ErrorBoundary
			fallback={
				<>
					<StageScroll>
						<Stack gap="md" py="md">
							{welcome}
							<Text size="md" c="dimmed">
								<Trans id="participant.explore.load_failed">
									Questions could not load. Your recording carries on.
								</Trans>
							</Text>
						</Stack>
					</StageScroll>
					{fallbackDock}
				</>
			}
		>
			<Suspense
				fallback={
					<>
						<StageScroll>
							<Stack py="md">{welcome}</Stack>
						</StageScroll>
						{fallbackDock}
					</>
				}
			>
				<ExploreStage
					conversationId={conversationId}
					welcome={welcome}
					hostCards={hostCards}
					projectId={projectId}
					exploreCards={plan?.explore}
					recordingStartedAt={conversationQuery.data?.recording_started_at}
					savedReplies={repliesQuery.data}
					onCancelAsk={cancelAsk}
					onBoundary={isRecording ? boundary : undefined}
					speechMs={speechMs}
					canPrepare={verifyOn && !!(plan?.journey || plan?.hosts?.length)}
					onPrepare={prepare}
					explorePositions={project?.explore_card_positions}
					exploreOn={exploreOn}
					isRecording={isRecording}
					messages={replies}
					status={flushing ? "submitted" : echoStatus}
					error={
						historyFailed ? new Error("history") : (audioError ?? echoError)
					}
					waiting={!hasAudio}
					aiUnavailable={getReplyOn && aiUnavailable}
					canAsk={readyToAsk && hasAudio}
					canPrefetch={readyToAsk && connectionHealthy !== false}
					cooldownTime={
						cooldown.echo.isActive ? cooldown.echo.formattedTime : null
					}
					position={deckPosition}
					onPosition={setDeckPosition}
					onAsk={
						historyFailed
							? () => {
									void repliesQuery.refetch();
								}
							: ask
					}
					onPause={pause}
					onVerify={onVerify}
					onFinish={finishRecording}
				/>
			</Suspense>
		</ErrorBoundary>
	);
};
