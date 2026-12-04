import { useChat } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Text } from "@mantine/core";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
	useLocation,
	useNavigate,
	useOutletContext,
	useParams,
	useSearchParams,
} from "react-router";
import { ScrollToBottomButton } from "@/components/common/ScrollToBottom";
import { ErrorBoundary } from "@/components/error/ErrorBoundary";
import { API_BASE_URL } from "@/config";
import { useElementOnScreen } from "@/hooks/useElementOnScreen";
import { useLanguage } from "@/hooks/useLanguage";
import { useLoadNotification } from "@/hooks/useLoadNotification";
import {
	clearParticipantToken,
	isParticipantTokenRejection,
	participantTokenHeaders,
} from "@/lib/participantToken";
import {
	useConversationChunksQuery,
	useConversationQuery,
	useConversationRepliesQuery,
} from "@/portal/components/conversation/queries";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { StageScroll } from "../../frame/PortalFrame";
import { useRefineSelectionCooldown } from "../../refine/hooks/useRefineSelectionCooldown";
import { VerifiedArtefactsList } from "../../verify/VerifiedArtefactsList";
import { ConversationMessages } from "../ConversationMessages";
import type { ExploreDeckPosition } from "./ExploreQuestionDeck";
import type { AudioOutletContext } from "./outletContext";

// Stable, so the observer is not rebuilt on every render.
const BOTTOM_IN_VIEW: IntersectionObserverInit = { root: null, threshold: 0.1 };

/** The Listen lens: what was said, then the approved outcomes. */
const ListenStage = ({
	projectId,
	conversationId,
	connectionHealthy,
}: {
	projectId: string;
	conversationId: string;
	connectionHealthy?: boolean;
}) => {
	const projectQuery = useParticipantProjectById(projectId);
	const conversationQuery = useConversationQuery(projectId, conversationId);
	// Observed here, so it mounts with its target when the lens opens.
	const [bottomRef, atBottom] = useElementOnScreen(BOTTOM_IN_VIEW);

	return (
		<Box className="relative flex min-h-0 flex-1 flex-col">
			<StageScroll>
				{projectQuery.data && conversationQuery.data && (
					<ConversationMessages
						interleaveMessages={false}
						projectId={projectId}
						conversationId={conversationId}
						isAnonymized={conversationQuery.data?.is_anonymized ?? false}
						connectionHealthy={connectionHealthy}
					/>
				)}

				<VerifiedArtefactsList
					conversationId={conversationId}
					projectId={projectId}
					projectLanguage={projectQuery.data?.language}
				/>
				<div ref={bottomRef} />
			</StageScroll>
			<Group
				justify="center"
				className="absolute bottom-4 left-1/2 -translate-x-1/2"
			>
				<ScrollToBottomButton
					visible={!atBottom}
					onClick={() =>
						bottomRef.current?.scrollIntoView({ behavior: "smooth" })
					}
				/>
			</Group>
		</Box>
	);
};

// The Explore lens is its own chunk, so the recording screen's first load stays small. It
// is fetched once the recording screen is up; if it cannot load, Explore says so and the
// recording carries on.
const loadExploreDeck = () => import("./ExploreQuestionDeck");
const ExploreStage = lazy(() =>
	loadExploreDeck().then((m) => ({ default: m.ExploreQuestionDeck })),
);

/**
 * The parent of the Listen and Explore lenses. It holds the Explore chat, so a reply keeps
 * streaming while the participant switches between the two.
 */
export const ParticipantConversationAudioContent = () => {
	const { iso639_1 } = useLanguage();
	const { projectId, conversationId } = useParams();
	const { pathname, search } = useLocation();
	const navigate = useNavigate();
	const [searchParams] = useSearchParams();
	const { connectionHealthy, chunksLanded } =
		useOutletContext<AudioOutletContext>();
	const projectQuery = useParticipantProjectById(projectId ?? "");
	const chunksQuery = useConversationChunksQuery(projectId, conversationId);
	const repliesQuery = useConversationRepliesQuery(projectId, conversationId);
	const cooldown = useRefineSelectionCooldown(conversationId);
	const [deckPosition, setDeckPosition] = useState<ExploreDeckPosition>({
		index: 0,
		rated: [],
	});

	const isExplore = /\/explore\/?$/.test(pathname);
	const aiUnavailable = projectQuery.data?.is_ai_available === false;
	const verifyOn = !!projectQuery.data?.is_verify_enabled;
	const hasAudio =
		(chunksLanded ?? 0) > 0 || (chunksQuery.data?.length ?? 0) > 0;

	const {
		messages: echoMessages,
		isLoading: echoIsLoading,
		status: echoStatus,
		error: echoError,
		handleSubmit,
		data: echoData,
	} = useChat({
		api: `${API_BASE_URL}/conversations/${conversationId}/get-reply`,
		body: { language: iso639_1 },
		experimental_prepareRequestBody() {
			return {
				language: iso639_1,
			};
		},
		headers: participantTokenHeaders(conversationId),
		initialMessages:
			repliesQuery.data?.map((msg) => ({
				content: msg.content_text ?? "",
				id: String(msg.id),
				role: msg.type === "assistant_reply" ? "assistant" : "user",
			})) ?? [],
		onError: (error) => {
			if (isParticipantTokenRejection(error)) {
				clearParticipantToken(conversationId);
			}
			console.error("onError", error);
		},
	});

	// Handle load status notifications (shows toast when backend reports high load)
	const hasEchoContent =
		echoMessages.length > 0 &&
		echoMessages[echoMessages.length - 1]?.content?.length > 0;
	useLoadNotification({
		data: echoData,
		hasContent: hasEchoContent,
		isLoading: echoIsLoading,
	});

	const busy = echoStatus === "submitted" || echoStatus === "streaming";
	const askBlocked = busy || cooldown.echo.isActive || !hasAudio;

	const ask = () => {
		cooldown.startEchoCooldown();
		handleSubmit(undefined, { allowEmptySubmit: true });
	};

	// Old links: `?echo=1` asked for a reply on the recording screen. It now opens Explore,
	// which asks by itself.
	useEffect(() => {
		if (searchParams.get("echo") !== "1") return;
		const rest = new URLSearchParams(searchParams);
		rest.delete("echo");
		const search = rest.toString();
		navigate(
			{ pathname: "explore", search: search ? `?${search}` : "" },
			{ replace: true },
		);
	}, [searchParams, navigate]);

	// Opening Explore with no reply yet asks for the first one, once there is audio to ask
	// about; the deck does so only when the host wrote no starter questions. The cooldown's
	// state trails its start by up to a second, so a ref keeps this to one request. The
	// stored replies must be fresh: coming back from Verify, the cache can still say none
	// while a reply from before is already saved.
	const askedRef = useRef(false);
	useEffect(() => {
		loadExploreDeck().catch(() => {});
	}, []);
	const autoAsk =
		isExplore &&
		!!projectQuery.data &&
		hasAudio &&
		!aiUnavailable &&
		!busy &&
		!cooldown.echo.isActive &&
		repliesQuery.data?.length === 0 &&
		!repliesQuery.isFetching &&
		echoMessages.length === 0;
	const autoAskOnce = () => {
		if (askedRef.current) return;
		askedRef.current = true;
		ask();
	};

	if (!isExplore) {
		return (
			<ListenStage
				projectId={projectId ?? ""}
				conversationId={conversationId ?? ""}
				connectionHealthy={connectionHealthy}
			/>
		);
	}

	return (
		<ErrorBoundary
			fallback={
				<StageScroll>
					<Text size="md" c="dimmed">
						<Trans id="participant.explore.load_failed">
							Questions could not load. Your recording carries on.
						</Trans>
					</Text>
				</StageScroll>
			}
		>
			<Suspense fallback={null}>
				<ExploreStage
					description={projectQuery.data?.default_conversation_description}
					messages={echoMessages}
					status={echoStatus}
					error={echoError}
					waiting={!hasAudio}
					aiUnavailable={aiUnavailable}
					askBlocked={askBlocked}
					cooldownTime={
						cooldown.echo.isActive ? cooldown.echo.formattedTime : null
					}
					autoAsk={autoAsk}
					position={deckPosition}
					onPosition={setDeckPosition}
					onAsk={ask}
					onAutoAsk={autoAskOnce}
					onVerify={
						verifyOn
							? () =>
									navigate(
										{ pathname: "verify", search },
										{ state: { fresh: true } },
									)
							: undefined
					}
				/>
			</Suspense>
		</ErrorBoundary>
	);
};
