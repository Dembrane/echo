import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import posthog from "posthog-js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { readApiError } from "@/lib/errors/read";
import { isParticipantTokenRejection } from "@/lib/participantToken";
import {
	type CardImage,
	type ExploreSlot,
	type ExploreStep,
	type TalkCard,
	talkSteps,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { useCardVisit } from "@/portal/hooks/useCardVisit";
import { AiUnavailableText, isAiUnavailableError } from "../../AiUnavailable";
import { DeckCard, type DeckExit, dealOff } from "../../frame/DeckCard";
import { DeckRail } from "../../frame/DeckRail";
import { StageScroll } from "../../frame/PortalFrame";
import { useSwipeHint } from "../../frame/useSwipeHint";
import { useCardGestures } from "../../verify/useCardGestures";
import { EchoErrorAlert } from "./EchoErrorAlert";
import { TalkCardContent, TalkTips } from "./TalkCardContent";
import { TalkDock, TalkRate } from "./TalkDock";
import {
	type ExploreReply,
	hasEnded,
	roundReplies,
	useExploreTimers,
	useRoundClock,
} from "./talkRounds";

type Card = {
	fallback?: boolean;
	image?: CardImage;
	id: string;
	source: "welcome" | "starter" | "ai";
	text: string;
	/** Rated Good question / Not helpful; other cards just move on. */
	question: boolean;
};
type Rating = "good" | "bad";

/** The card shown and the cards already rated, with their rating. */
export type ExploreDeckPosition = {
	round?: number;
	index: number;
	rated: Record<string, Rating>;
};

/** One slot per configured step, whether a follow-up is pending, saved or still to come. */
export const ExploreQuestionDeck = ({
	conversationId,
	welcome,
	hostCards,
	explorePositions,
	exploreCards: configuredCards,
	recordingStartedAt,
	savedReplies,
	projectId,
	onCancelAsk,
	exploreOn,
	isRecording,
	messages,
	status,
	error,
	waiting,
	aiUnavailable,
	canAsk,
	cooldownTime,
	position,
	onPosition,
	onAsk,
	onPause,
	onVerify,
	onFinish,
}: {
	conversationId?: string;
	/** Card 1: the welcome and the recording instructions. */
	welcome: ReactNode;
	/** The host's own cards, from the portal description. */
	hostCards: TalkCard[];
	explorePositions?: number[] | null;
	exploreCards?: ExploreStep[];
	recordingStartedAt?: string | null;
	savedReplies?: Parameters<typeof useExploreTimers>[4];
	projectId?: string;
	onCancelAsk?: () => void;
	exploreOn: boolean;
	/** The Dock is the deck's only while recording; idle, it holds Record. */
	isRecording: boolean;
	messages: ExploreReply[];
	status: string;
	error: Error | undefined;
	/** No audio on the server yet, so there is nothing to ask about. */
	waiting: boolean;
	/** Explore is on but AI is not available. */
	aiUnavailable: boolean;
	/** A follow-up may be asked for now: audio, AI, no request running, no cooldown. */
	canAsk: boolean;
	/** "m:ss" while the cooldown runs. */
	cooldownTime: string | null;
	/** Kept by the parent, so it can move on to Card 2 as recording starts. */
	position: ExploreDeckPosition;
	onPosition: (position: ExploreDeckPosition) => void;
	onAsk: (slot?: ExploreSlot) => void;
	/** Back on Card 1: starting to record was the last step, so it opens the Now paused menu. */
	onPause?: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
	onFinish: () => void;
}) => {
	const [skipRemaining, setSkipRemaining] = useState(false);
	const replies = roundReplies(messages);
	const { cards: exploreCards, open } = useExploreTimers(
		configuredCards,
		isRecording,
		conversationId,
		recordingStartedAt,
		savedReplies,
	);
	const now = useRoundClock(
		exploreOn ? exploreCards : undefined,
		advanceAtDeadline,
	);
	const steps = talkSteps(hostCards, exploreOn, explorePositions);
	const groups: {
		card?: Card;
		config?: ExploreStep;
		answered: number;
		round: number;
	}[] = [
		{
			answered: 0,
			card: { id: "welcome", question: false, source: "welcome", text: "" },
			round: 1,
		},
	];
	for (const step of steps) {
		if (step.type === "host") {
			const c = step.card;
			groups.push({
				answered: 0,
				card: {
					id: c.id,
					image: c.image,
					question: c.isQuestion,
					source: "starter",
					text: c.body,
				},
				round: 1,
			});
			continue;
		}
		const config = exploreCards?.[step.index];
		const saved = config ? replies.byCard.get(config.id) : undefined;
		const answered = saved?.size ?? 0;
		const expired = hasEnded(config, now);
		if (expired && !answered) continue;
		const requested =
			groups.length === position.index
				? (position.round ?? 1)
				: Math.max(1, answered);
		const round = Math.min(
			requested,
			config?.endsAt || config?.duration
				? answered + (expired ? 0 : 1)
				: (config?.rounds ?? 1),
		);
		const m = config ? saved?.get(round) : replies.legacy[step.index];
		if (!m && skipRemaining) continue;
		const card: Card | undefined = m
			? {
					fallback: m.annotations?.includes("explore_fallback"),
					id: m.id,
					image: config?.image,
					question: true,
					source: "ai",
					text: m.content,
				}
			: undefined;
		groups.push({ answered, card, config, round });
	}
	const cards = groups.map((g) => g.card);
	const pending = status === "submitted";
	const streaming = status === "streaming";
	const last = cards.length - 1;
	const current = Math.max(0, Math.min(position.index, last));
	const { card, config, round, answered } = groups[current];
	useEffect(() => {
		if (isRecording && config?.duration?.from === "open" && !config.endsAt)
			open(config.id);
	}, [config?.duration?.from, config?.id, config?.endsAt, isRecording, open]);
	const expired = hasEnded(config, now);
	const moreRounds =
		!!config &&
		(config.endsAt || config.duration
			? !expired || round < answered
			: round < config.rounds);
	const hasNext = current < last || moreRounds;
	const incomplete =
		!!card &&
		card.source === "ai" &&
		card.id === messages.at(-1)?.id &&
		streaming;
	const canRate = isRecording && !!card?.question && !incomplete;
	const swipeHint = useSwipeHint(
		"talk",
		conversationId,
		canRate && card ? card.id : null,
	);

	function advanceAtDeadline(at: number) {
		if (!config || expired || !hasEnded(config, at)) return;
		onCancelAsk?.();
		// Expired unanswered steps disappear, while previous answers stay readable with Back.
		const kept = groups.filter((g) => g.answered || !hasEnded(g.config, at));
		const following = groups.slice(current + 1).find((g) => kept.includes(g));
		if (following) {
			onPosition({ ...position, index: kept.indexOf(following), round: 1 });
		} else if (isRecording) {
			if (onVerify && !waiting) onVerify();
			else onPause?.();
		}
	}
	const visit = useCardVisit(
		conversationId,
		card?.id ?? null,
		card && card.source !== "welcome" && !incomplete
			? {
					source: card.source === "starter" ? "host" : "ai",
					text: card.text || card.image?.alt.trim() || "Image",
					type: "explore",
				}
			: null,
	);
	const slots = cards.length;
	// Never buy a question before the group has finished the preceding card.
	// Back and forward reuse the stored answer even in consecutive Explore slots.
	const triggerIndex = cards.indexOf(undefined);
	const asked = useRef<string | null>(null);
	const slot = `${conversationId}/${config?.id ?? triggerIndex}/${round}`;
	const failed = !!error || status === "error";
	const busy = pending || streaming;
	const blocked =
		isAiUnavailableError(error) ||
		error?.message?.includes("CONTENT_POLICY_VIOLATION");
	const tryAgain = () => {
		if (!canAsk || busy || blocked || hasEnded(config, Date.now())) return;
		asked.current = error?.message === "history" ? null : slot;
		onAsk(config ? { id: config.id, round } : undefined);
	};
	useEffect(() => {
		if (
			!canAsk ||
			busy ||
			failed ||
			!isRecording ||
			current !== triggerIndex ||
			hasEnded(config, Date.now()) ||
			asked.current === slot
		)
			return;
		asked.current = slot;
		onAsk(config ? { id: config.id, round } : undefined);
	}, [
		canAsk,
		busy,
		failed,
		isRecording,
		current,
		triggerIndex,
		slot,
		onAsk,
		config,
		round,
	]);
	const empty =
		!card && !busy && !cooldownTime && canAsk && asked.current === slot;
	const showError = !card && !busy && !aiUnavailable && (failed || empty);
	// A temporary prompt while the service itself is unreachable. It has no
	// saved round, so keep retry and skip available and don't offer ratings.
	const requestError = readApiError(error);
	const canPrompt =
		!blocked &&
		!isParticipantTokenRejection(error) &&
		(!error ||
			error instanceof TypeError ||
			requestError.network ||
			(requestError.status ?? 0) >= 500);

	const canSkip = !card && !busy && (showError || waiting || !!cooldownTime);
	const moreHosts = cards
		.slice(current + 1)
		.some((c) => c?.source === "starter");
	const cardRef = useRef<HTMLDivElement>(null);

	const next = (exit: DeckExit = "up") => {
		if (!hasNext || incomplete) return;
		dealOff(cardRef.current, exit);
		onPosition({
			...position,
			index: moreRounds ? current : current + 1,
			round: moreRounds ? round + 1 : 1,
		});
	};

	const rate = (rating: Rating) => {
		if (!card || incomplete) return;
		// On the last card the deck stays where it is.
		if (hasNext) dealOff(cardRef.current, rating === "good" ? "right" : "left");
		const previous = position.rated[card.id];
		visit(rating);
		if (!previous) {
			posthog.capture("portal_explore_question_rated", {
				rating,
				source: card.source,
			});
		}
		onPosition({
			index: moreRounds ? current : Math.min(last, current + 1),
			rated:
				previous === rating
					? position.rated
					: { ...position.rated, [card.id]: rating },
			round: moreRounds ? round + 1 : hasNext ? 1 : round,
		});
	};

	const back = () => {
		dealOff(cardRef.current, "under");
		onPosition({
			...position,
			index: round > 1 ? current : current - 1,
			round:
				round > 1 ? round - 1 : Math.max(1, groups[current - 1]?.answered ?? 0),
		});
	};

	// A question is rated by its swipe; any other card moves on the way it was sent.
	useCardGestures(cardRef, {
		card: card?.id,
		enabled: !!card && !incomplete && isRecording,
		onLeft: () => (card?.question ? rate("bad") : next("left")),
		onRight: () => (card?.question ? rate("good") : next("right")),
	});

	// Recording starts on the welcome card and the parent moves the deck on: the card is
	// lifted off. Set directly: dealOff forgets by the next frame, and the move can come later.
	const recorded = useRef(isRecording);
	// biome-ignore lint/correctness/useExhaustiveDependencies: fires when recording starts only
	useEffect(() => {
		if (isRecording && !recorded.current && card?.source === "welcome")
			cardRef.current?.setAttribute("data-exit", "up");
		recorded.current = isRecording;
	}, [isRecording]);

	// The card shown last: a lower index came back with Back.
	const shown = useRef(current);
	useEffect(() => {
		shown.current = current;
	}, [current]);
	// A card that comes back returns from where it went: the right if it was a good
	// question, the left if it was not helpful, set back down if it was passed with Next.
	const was = card ? position.rated[card.id] : undefined;
	const enter =
		current >= shown.current
			? "next"
			: was === "good"
				? "right"
				: was === "bad"
					? "left"
					: "up";

	return (
		<>
			{slots > 1 && (
				<DeckRail
					pips={Array.from({ length: slots }, (_, i) => {
						const id = cards[i]?.id;
						return {
							id: id ?? `next-${i}`,
							state:
								i === current
									? "current"
									: !id
										? "waiting"
										: position.rated[id] === "good"
											? "approved"
											: position.rated[id] === "bad"
												? "dropped"
												: "pending",
						};
					})}
					count={
						current === 0 ? (
							<Trans>Title</Trans>
						) : card?.source === "starter" ? (
							<Trans>Host question</Trans>
						) : (
							<Trans>Explore</Trans>
						)
					}
					name={{
						count: "portal-explore-count",
						rail: "portal-explore-rail",
					}}
				/>
			)}
			<StageScroll>
				<Stack
					gap="sm"
					aria-live="polite"
					{...testId("portal-explore-messages-container")}
				>
					{card ? (
						<>
							<DeckCard
								key={card.id}
								hint={swipeHint}
								ref={cardRef}
								hasNext={hasNext}
								enter={enter}
								footer={
									canRate && (
										<TalkRate
											name="portal-explore"
											onRate={rate}
											selected={was}
										/>
									)
								}
								data-source={card.source}
								data-plain={card.question ? undefined : ""}
								{...testId("portal-explore-card")}
							>
								{card.source === "welcome" ? (
									welcome
								) : (
									<TalkCardContent
										name="portal-explore"
										fallback={card.fallback}
										source={card.source}
										text={card.text}
										image={card.image}
										projectId={projectId}
										streaming={incomplete}
									/>
								)}
							</DeckCard>
							{card.source !== "welcome" && <TalkTips swipe={swipeHint} />}
						</>
					) : showError ? (
						<Stack gap="sm" role="status">
							{canPrompt ? (
								<DeckCard enter="next" {...testId("portal-explore-offline")}>
									<Text size="xl">
										<Trans id="participant.review.reflect">
											What should people remember from this conversation?
										</Trans>
									</Text>
								</DeckCard>
							) : (
								<EchoErrorAlert error={error} />
							)}
							{isRecording && !blocked && (
								<Button
									disabled={!canAsk}
									onClick={tryAgain}
									{...testId("portal-explore-retry")}
								>
									{cooldownTime ? (
										<Trans>Try again in {cooldownTime}</Trans>
									) : (
										<Trans>Try again</Trans>
									)}
								</Button>
							)}
						</Stack>
					) : waiting ? (
						<Text
							size="md"
							c="dimmed"
							{...testId("portal-explore-needs-audio")}
						>
							<Trans id="participant.explore.needs_audio">
								Keep talking a little longer. Your first question will appear
								automatically.
							</Trans>
						</Text>
					) : aiUnavailable ? null : (
						<DeckCard enter="next" data-exit="under">
							<Stack gap="xs">
								<Text
									size="lg"
									c="dimmed"
									className="animate-pulse"
									{...testId("portal-explore-thinking")}
								>
									<Trans id="participant.explore.finding_next">
										Finding the next question...
									</Trans>
								</Text>
								{cooldownTime && !pending && !streaming && (
									<Text
										size="sm"
										c="dimmed"
										{...testId("portal-explore-cooldown")}
									>
										<Trans id="participant.explore.next_in">
											Next question in {cooldownTime}
										</Trans>
									</Text>
								)}
							</Stack>
						</DeckCard>
					)}
					{canSkip && isRecording && moreHosts && (
						<Button
							variant="light"
							onClick={() => setSkipRemaining(true)}
							{...testId("portal-explore-skip")}
						>
							<Trans>Continue with the host’s cards</Trans>
						</Button>
					)}
					{isRecording && aiUnavailable && <AiUnavailableText />}
				</Stack>
			</StageScroll>
			{isRecording && (
				<TalkDock
					name="portal-explore"
					onBack={current > 0 ? back : onPause}
					next={
						canSkip && !moreHosts
							? null
							: !card || incomplete
								? "waiting"
								: !hasNext
									? null
									: moreRounds
										? "round"
										: cards[current + 1]?.question === false
											? "card"
											: "question"
					}
					onNext={() => next()}
					onVerify={onVerify}
					onFinish={onFinish}
				/>
			)}
		</>
	);
};
