import type { Message } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import posthog from "posthog-js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type TalkCard, talkSteps } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { useCardVisit } from "@/portal/hooks/useCardVisit";
import { AiUnavailableText, isAiUnavailableError } from "../../AiUnavailable";
import { DeckCard, type DeckExit, dealOff } from "../../frame/DeckCard";
import { DeckRail } from "../../frame/DeckRail";
import { StageScroll } from "../../frame/PortalFrame";
import { useCardGestures } from "../../verify/useCardGestures";
import { EchoErrorAlert } from "./EchoErrorAlert";
import { TalkCardContent, TalkTips } from "./TalkCardContent";
import { TalkDock, TalkRate } from "./TalkDock";

type Card = {
	id: string;
	source: "welcome" | "starter" | "ai";
	text: string;
	/** Rated Good question / Not helpful; other cards just move on. */
	question: boolean;
};
type Rating = "good" | "bad";

/** The card shown and the cards already rated, with their rating. */
export type ExploreDeckPosition = {
	index: number;
	rated: Record<string, Rating>;
};

/** One slot per configured step, whether a follow-up is pending, saved or still to come. */
export const ExploreQuestionDeck = ({
	conversationId,
	welcome,
	hostCards,
	explorePositions,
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
	exploreOn: boolean;
	/** The Dock is the deck's only while recording; idle, it holds Record. */
	isRecording: boolean;
	messages: Message[];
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
	onAsk: () => void;
	/** Back on Card 1: starting to record was the last step, so it opens the Now paused menu. */
	onPause?: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
	onFinish: () => void;
}) => {
	const [skipRemaining, setSkipRemaining] = useState(false);
	const replies = messages.filter(
		(m) => m.role === "assistant" && m.content.trim(),
	);
	const steps = talkSteps(hostCards, exploreOn, explorePositions);
	const cards: (Card | undefined)[] = [
		{ id: "welcome", question: false, source: "welcome", text: "" },
	];
	for (const step of steps) {
		if (step.type === "host") {
			const c = step.card;
			cards.push({
				id: c.id,
				question: c.isQuestion,
				source: "starter",
				text: c.body,
			});
		} else {
			const m = replies[step.index];
			if (m)
				cards.push({ id: m.id, question: true, source: "ai", text: m.content });
			else if (!skipRemaining) cards.push(undefined);
		}
	}
	const pending = status === "submitted";
	const streaming = status === "streaming";
	const last = cards.length - 1;
	const current = Math.max(0, Math.min(position.index, last));
	const card = cards[current];
	const incomplete =
		!!card &&
		card.source === "ai" &&
		card.id === replies.at(-1)?.id &&
		streaming;
	const canRate = isRecording && !!card?.question && !incomplete;
	const visit = useCardVisit(
		conversationId,
		card?.id ?? null,
		card && card.source !== "welcome" && !incomplete
			? {
					source: card.source === "starter" ? "host" : "ai",
					text: card.text,
					type: "explore",
				}
			: null,
	);
	const slots = cards.length;
	// Never buy a question before the group has finished the preceding card.
	// Back and forward reuse the stored answer even in consecutive Explore slots.
	const triggerIndex = cards.indexOf(undefined);
	const asked = useRef<string | null>(null);
	const slot = `${conversationId}/${triggerIndex}`;
	const failed = !!error || status === "error";
	const busy = pending || streaming;
	const blocked =
		isAiUnavailableError(error) ||
		error?.message?.includes("CONTENT_POLICY_VIOLATION");
	const tryAgain = () => {
		if (!canAsk || busy || blocked) return;
		asked.current = error?.message === "history" ? null : slot;
		onAsk();
	};
	useEffect(() => {
		if (
			!canAsk ||
			busy ||
			failed ||
			!isRecording ||
			current !== triggerIndex ||
			asked.current === slot
		)
			return;
		asked.current = slot;
		onAsk();
	}, [canAsk, busy, failed, isRecording, current, triggerIndex, slot, onAsk]);
	const empty =
		!card && !busy && !cooldownTime && canAsk && asked.current === slot;
	const showError = !card && !busy && !aiUnavailable && (failed || empty);

	const canSkip = !card && !busy && (showError || waiting || !!cooldownTime);
	const moreHosts = cards
		.slice(current + 1)
		.some((c) => c?.source === "starter");
	const cardRef = useRef<HTMLDivElement>(null);

	const next = (exit: DeckExit = "up") => {
		if (current >= last || incomplete) return;
		dealOff(cardRef.current, exit);
		onPosition({ ...position, index: current + 1 });
	};

	const rate = (rating: Rating) => {
		if (!card || incomplete) return;
		// On the last card the deck stays where it is.
		if (current < last)
			dealOff(cardRef.current, rating === "good" ? "right" : "left");
		const previous = position.rated[card.id];
		visit(rating);
		if (!previous) {
			posthog.capture("portal_explore_question_rated", {
				rating,
				source: card.source,
			});
		}
		onPosition({
			index: Math.min(last, current + 1),
			rated:
				previous === rating
					? position.rated
					: { ...position.rated, [card.id]: rating },
		});
	};

	const back = () => {
		dealOff(cardRef.current, "under");
		onPosition({ ...position, index: current - 1 });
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
						<Trans id="participant.talk.count">
							Card {current + 1} of {slots}
						</Trans>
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
								ref={cardRef}
								hasNext={current < slots - 1}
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
										source={card.source}
										text={card.text}
										streaming={incomplete}
									/>
								)}
							</DeckCard>
							{card.source !== "welcome" && <TalkTips canRate={canRate} />}
						</>
					) : showError ? (
						<Stack gap="sm" role="status">
							<EchoErrorAlert error={error} />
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
								: current >= last
									? null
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
