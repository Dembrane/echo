import { type Message, useChat } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Text } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { type RefObject, useEffect, useRef } from "react";
import {
	useLocation,
	useNavigate,
	useOutletContext,
	useParams,
	useSearchParams,
} from "react-router";
import { ScrollToBottomButton } from "@/components/common/ScrollToBottom";
import { API_BASE_URL } from "@/config";
import { useElementOnScreen } from "@/hooks/useElementOnScreen";
import { useLanguage } from "@/hooks/useLanguage";
import { useLoadNotification } from "@/hooks/useLoadNotification";
import {
	clearParticipantToken,
	isParticipantTokenRejection,
	participantTokenHeaders,
} from "@/lib/participantToken";
import { testId } from "@/lib/testUtils";
import {
	useConversationChunksQuery,
	useConversationQuery,
	useConversationRepliesQuery,
} from "@/portal/components/conversation/queries";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { AiUnavailableText } from "../../AiUnavailable";
import { Dock, StageScroll } from "../../frame/PortalFrame";
import { useRefineSelectionCooldown } from "../../refine/hooks/useRefineSelectionCooldown";
import { VerifiedArtefactsList } from "../../verify/VerifiedArtefactsList";
import { ConversationMessages } from "../ConversationMessages";
import type { AudioOutletContext } from "./outletContext";
import { ParticipantEchoMessages } from "./ParticipantEchoMessages";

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

/**
 * The Explore lens: the replies, and a Dock that asks for the next one. With Verify on,
 * the Dock also leads on to the receipt. The body and its Dock are one component, so a
 * later build can swap this alone.
 */
const ExploreStage = ({
	messages,
	isLoading,
	status,
	error,
	waiting,
	aiUnavailable,
	askBlocked,
	cooldownTime,
	onAsk,
	onVerify,
	bottomRef,
}: {
	messages: Message[];
	isLoading: boolean;
	status: string;
	error: Error | undefined;
	/** No audio on the server yet, so there is nothing to ask about. */
	waiting: boolean;
	aiUnavailable: boolean;
	askBlocked: boolean;
	/** "m:ss" while the cooldown runs. */
	cooldownTime: string | null;
	onAsk: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
	bottomRef: RefObject<HTMLDivElement | null>;
}) => {
	const hasReply = messages.some((m) => m.role === "assistant");
	return (
		<>
			<StageScroll>
				{waiting && !hasReply && !aiUnavailable && (
					<Text size="md" c="dimmed" {...testId("portal-explore-needs-audio")}>
						<Trans id="participant.explore.needs_audio">
							Keep talking a little longer. Your first question will appear
							automatically.
						</Trans>
					</Text>
				)}
				<ParticipantEchoMessages
					echoMessages={messages}
					isLoading={isLoading}
					status={status}
					error={error}
				/>
				<div ref={bottomRef} />
			</StageScroll>
			<Dock>
				{aiUnavailable ? (
					<AiUnavailableText />
				) : onVerify ? (
					<Group data-steps wrap="nowrap" gap="sm">
						<Button
							variant="subtle"
							color="gray"
							size="md"
							className="app-flush"
							disabled={askBlocked}
							onClick={onAsk}
							{...testId("portal-explore-ask-button")}
						>
							{cooldownTime ? (
								<Trans id="participant.explore.next_angle_in">
									Next angle in {cooldownTime}
								</Trans>
							) : hasReply ? (
								<Trans id="participant.explore.next_angle">Next angle</Trans>
							) : (
								<Trans id="participant.explore.get_question">
									Get a question
								</Trans>
							)}
						</Button>
						<Button
							variant="filled"
							size="md"
							rightSection={<ArrowRightIcon size={16} />}
							onClick={onVerify}
							{...testId("portal-explore-verify-button")}
						>
							<Trans id="participant.button.verify_prompt.check_receipt">
								Check receipt
							</Trans>
						</Button>
					</Group>
				) : (
					<Group gap="sm" wrap="nowrap" align="center">
						<Button
							size="md"
							disabled={askBlocked}
							onClick={onAsk}
							{...testId("portal-explore-ask-button")}
						>
							{hasReply ? (
								<Trans id="participant.explore.ask_another">
									Ask for another angle
								</Trans>
							) : (
								<Trans id="participant.explore.ask_first">
									Get a question to go deeper
								</Trans>
							)}
						</Button>
						{cooldownTime && (
							<Text size="sm" c="dimmed">
								<Trans id="participant.explore.available_in">
									Available in {cooldownTime}
								</Trans>
							</Text>
						)}
					</Group>
				)}
			</Dock>
		</>
	);
};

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
	const exploreBottomRef = useRef<HTMLDivElement>(null);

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
		setTimeout(() => {
			exploreBottomRef.current?.scrollIntoView({ behavior: "smooth" });
		}, 0);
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
	// about. The cooldown's state trails its start by up to a second, so a ref keeps this to
	// one request. The stored replies must be fresh: coming back from Verify, the cache can
	// still say none while a reply from before is already saved.
	const askedRef = useRef(false);
	const autoAsk =
		isExplore &&
		hasAudio &&
		!aiUnavailable &&
		!busy &&
		!cooldown.echo.isActive &&
		repliesQuery.data?.length === 0 &&
		!repliesQuery.isFetching &&
		echoMessages.length === 0;
	// biome-ignore lint/correctness/useExhaustiveDependencies: fires on the condition only
	useEffect(() => {
		if (!autoAsk || askedRef.current) return;
		askedRef.current = true;
		ask();
	}, [autoAsk]);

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
		<ExploreStage
			messages={echoMessages}
			isLoading={echoIsLoading}
			status={echoStatus}
			error={echoError}
			waiting={!hasAudio}
			aiUnavailable={aiUnavailable}
			askBlocked={askBlocked}
			cooldownTime={cooldown.echo.isActive ? cooldown.echo.formattedTime : null}
			onAsk={ask}
			onVerify={
				verifyOn
					? () =>
							navigate(
								{ pathname: "verify", search },
								{ state: { fresh: true } },
							)
					: undefined
			}
			bottomRef={exploreBottomRef}
		/>
	);
};
