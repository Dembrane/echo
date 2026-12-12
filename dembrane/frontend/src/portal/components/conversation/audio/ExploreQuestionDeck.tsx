import type { Message } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Stack, Text } from "@mantine/core";
import {
	ChatCircleDotsIcon,
	SparkleIcon,
	UserIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { type ReactNode, useEffect, useRef } from "react";
import { Markdown } from "@/components/common/Markdown";
import type { TalkCard } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { useCardVisit } from "@/portal/hooks/useCardVisit";
import { AiUnavailableText, isAiUnavailableError } from "../../AiUnavailable";
import { DeckCard, type DeckExit, dealOff } from "../../frame/DeckCard";
import { DeckRail } from "../../frame/DeckRail";
import { StageScroll } from "../../frame/PortalFrame";
import { StageTip } from "../../frame/StageTip";
import { useCardGestures } from "../../verify/useCardGestures";
import { EchoErrorAlert } from "./EchoErrorAlert";
import classes from "./ExploreQuestionDeck.module.css";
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

/**
 * Who a Talk card comes from, above its text: the host, or a generated follow-up, with a
 * quiet Generated mark in the corner. The live deck and the host's preview both show it.
 */
export const TalkSource = ({
	source,
	name,
}: {
	source: "starter" | "ai";
	name: string;
}) =>
	source === "ai" ? (
		<Group
			justify="space-between"
			align="flex-start"
			wrap="nowrap"
			data-source="ai"
			{...testId(`${name}-kicker`)}
		>
			<Text size="md" className={classes.suggested}>
				<ChatCircleDotsIcon
					size={20}
					weight="light"
					aria-hidden
					className="mt-0.5 flex-none"
				/>
				<Trans id="participant.talk.suggested">Suggested</Trans>
			</Text>
			<Text size="sm" className={classes.generated}>
				<SparkleIcon
					size={16}
					weight="light"
					aria-hidden
					className="flex-none"
				/>
				<Trans id="participant.talk.source.generated">Generated</Trans>
			</Text>
		</Group>
	) : (
		<Text
			size="md"
			className={classes.host}
			data-source="starter"
			{...testId(`${name}-kicker`)}
		>
			<UserIcon
				size={20}
				weight="light"
				aria-hidden
				className="mt-0.5 flex-none"
			/>
			<Trans id="participant.talk.source.host">From your host</Trans>
		</Text>
	);

/**
 * The Talk lens: a deck of cards to answer out loud. Card 1 is the welcome and the
 * recording instructions, then the host's cards in their order, then each follow-up the AI
 * asks when Explore is on: the host's cards always come first. A question card is rated (a
 * swipe or a button) and a prompt card moves on; either way the next card shows. With
 * Explore on, the first follow-up is prepared on the last host card. Later ones wait for
 * the participant to move on. While recording, the
 * stage holds the ratings and the Dock Back and Next question (Check receipt past the end).
 */
export const ExploreQuestionDeck = ({
	conversationId,
	welcome,
	hostCards,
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
}: {
	conversationId?: string;
	/** Card 1: the welcome and the recording instructions. */
	welcome: ReactNode;
	/** The host's own cards, from the portal description. */
	hostCards: TalkCard[];
	/** AI follow-ups may come after the host's cards. */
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
}) => {
	const cards: Card[] = [
		{ id: "welcome", question: false, source: "welcome", text: "" },
		...hostCards.map((c) => ({
			id: c.id,
			question: c.isQuestion,
			source: "starter" as const,
			text: c.body,
		})),
		...(exploreOn ? messages : [])
			.filter((m) => m.role === "assistant" && m.content.trim())
			.map((m) => ({
				id: m.id,
				question: true,
				source: "ai" as const,
				text: m.content,
			})),
	];
	const pending = status === "submitted";
	const streaming = status === "streaming";
	// With Explore on, one place past the last card holds the next question on its way.
	const last = exploreOn ? cards.length : cards.length - 1;
	const current = Math.max(0, Math.min(position.index, last));
	const card = cards[current];
	const incomplete =
		!!card &&
		card.source === "ai" &&
		current === cards.length - 1 &&
		(streaming || !card.text.trim());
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
	const slots = cards.length + (exploreOn && (pending || !card) ? 1 : 0);

	// On the last host card, pre-fetch the first generated follow-up. Once on a generated
	// card, wait until the participant finishes talking and moves past it (`current >= cards.length`)
	// so everything spoken during that question is flushed and used for the next one.
	const lastIsGenerated = cards[cards.length - 1]?.source === "ai";
	const triggerIndex = lastIsGenerated ? cards.length : cards.length - 1;
	// Request each next card once. A failed or empty result needs an explicit
	// retry. A cooldown, reconnect or focus change never submits it a second time.
	const asked = useRef<string | null>(null);
	const slot = `${conversationId}/${cards.length}/${cards.at(-1)?.id}`;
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
			current < triggerIndex ||
			asked.current === slot
		)
			return;
		asked.current = slot;
		onAsk();
	}, [canAsk, busy, failed, isRecording, current, triggerIndex, slot, onAsk]);
	const empty =
		!card && !busy && !cooldownTime && canAsk && asked.current === slot;
	const showError = !card && !busy && !aiUnavailable && (failed || empty);

	const cardRef = useRef<HTMLDivElement>(null);

	const next = (exit: DeckExit = "up") => {
		if (current >= last || incomplete) return;
		dealOff(cardRef.current, exit);
		onPosition({ ...position, index: current + 1 });
	};

	const rate = (rating: Rating) => {
		if (!card || incomplete) return;
		// On the last card with Explore off the deck stays where it is.
		if (current < last)
			dealOff(cardRef.current, rating === "good" ? "right" : "left");
		const rated = card.id in position.rated;
		if (!rated) {
			visit(rating);
			posthog.capture("portal_explore_question_rated", {
				rating,
				source: card.source,
			});
		}
		onPosition({
			index: current + 1,
			rated: rated ? position.rated : { ...position.rated, [card.id]: rating },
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
							id: id ?? "next",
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
					gap="md"
					py="md"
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
									isRecording &&
									card.question &&
									!incomplete && (
										<TalkRate name="portal-explore" onRate={rate} />
									)
								}
								data-source={card.source}
								data-plain={card.question ? undefined : ""}
								{...testId("portal-explore-card")}
							>
								<Stack gap="md">
									{card.source === "welcome" ? (
										welcome
									) : (
										<>
											<TalkSource source={card.source} name="portal-explore" />
											<Box
												fz="lg"
												lh={1.3}
												className={
													streaming && current === cards.length - 1
														? "animate-pulse"
														: undefined
												}
												{...testId("portal-explore-question")}
											>
												<Markdown content={card.text} />
											</Box>
											{card.question && !incomplete && (
												<Text size="sm" c="dimmed">
													<Trans id="participant.explore.swipe_hint">
														Swipe right for a good question, left if it did not
														help.
													</Trans>
												</Text>
											)}
										</>
									)}
								</Stack>
							</DeckCard>
							{card.source !== "welcome" && (
								<StageTip storageKey="dembrane:tip:talk-answer">
									<Trans id="participant.explore.prompt">
										Talk through your answer out loud while recording.
									</Trans>
								</StageTip>
							)}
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
					{isRecording && aiUnavailable && <AiUnavailableText />}
				</Stack>
			</StageScroll>
			{isRecording && (
				<TalkDock
					name="portal-explore"
					onBack={current > 0 ? back : onPause}
					next={
						!card || incomplete
							? "waiting"
							: current >= last
								? null
								: cards[current + 1]?.question === false
									? "card"
									: "question"
					}
					onNext={() => next()}
					onVerify={onVerify}
				/>
			)}
		</>
	);
};
