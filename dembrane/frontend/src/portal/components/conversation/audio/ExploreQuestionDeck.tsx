import type { Message } from "@ai-sdk/react";
import { Trans } from "@lingui/react/macro";
import { Box, Stack, Text } from "@mantine/core";
import { SparkleIcon, UserIcon } from "@phosphor-icons/react";
import clsx from "clsx";
import posthog from "posthog-js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import type { TalkCard } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { AiUnavailableText } from "../../AiUnavailable";
import { DeckCard } from "../../frame/DeckCard";
import { DeckRail } from "../../frame/DeckRail";
import { StageScroll } from "../../frame/PortalFrame";
import { StageTip } from "../../frame/StageTip";
import { EchoErrorAlert } from "./EchoErrorAlert";
import classes from "./ExploreQuestionDeck.module.css";
import { TalkDock, TalkRate } from "./TalkDock";

/** Sideways travel that rates the card on release. */
const SWIPE_PX = 72;
/** Sideways travel before the card shows which way it will go. */
const HINT_PX = 16;
/** Requests for one next question before the deck stops asking by itself. */
const MAX_TRIES = 3;
/** A drag that starts on these is theirs, not the card's. */
const NO_DRAG = "a, button, input, textarea";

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

/** The Talk card's top stripe: set with `data-source` on the card, it marks an AI follow-up. */
export const talkSourceClass = classes.source;

/**
 * Who a Talk card comes from, above its text: the host, or an AI follow-up in an action
 * tag with a caption. The live deck and the host's preview both show it.
 */
export const TalkSource = ({
	source,
	name,
}: {
	source: "starter" | "ai";
	name: string;
}) =>
	source === "ai" ? (
		<Stack gap={4} data-source="ai" {...testId(`${name}-kicker`)}>
			<span className={classes.aiTag}>
				<SparkleIcon
					size={20}
					weight="light"
					aria-hidden
					className="flex-none"
				/>
				<Trans id="participant.talk.source.ai">AI follow-up</Trans>
			</span>
			<Text size="sm" c="dimmed">
				<Trans id="participant.talk.ai_caption">
					Suggested from what you said
				</Trans>
			</Text>
		</Stack>
	) : (
		<Text
			size="md"
			className={classes.host}
			data-source="starter"
			{...testId(`${name}-kicker`)}
		>
			<UserIcon size={20} weight="light" aria-hidden className="flex-none" />
			<Trans id="participant.talk.source.host">From your host</Trans>
		</Text>
	);

/**
 * The Talk lens: a deck of cards to answer out loud. Card 1 is the welcome and the
 * recording instructions, then the host's cards in their order, then each follow-up the AI
 * asks when Explore is on: the host's cards always come first. A question card is rated (a
 * swipe or a button) and a prompt card moves on; either way the next card shows. With
 * Explore on, the next follow-up is asked for while the participant is on the last card, so
 * never before the last host card, and there is always one coming. While recording, the
 * stage holds the ratings and the Dock Back and Next question (Check receipt past the end).
 */
export const ExploreQuestionDeck = ({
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
			.filter((m) => m.role === "assistant")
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
	const slots = cards.length + (exploreOn && (pending || !card) ? 1 : 0);

	// On the last card, ask for the next one. A request that brings no card (an error) is
	// asked again once the cooldown is over, up to MAX_TRIES times. `live` holds until the
	// request has started, so a remount does not ask twice.
	const asked = useRef({ at: -1, live: false, tries: 0 });
	// biome-ignore lint/correctness/useExhaustiveDependencies: fires on the condition only
	useEffect(() => {
		const a = asked.current;
		if (!canAsk) {
			a.live = false;
			return;
		}
		if (a.live || current < cards.length - 1) return;
		if (a.at !== cards.length) Object.assign(a, { at: cards.length, tries: 0 });
		if (a.tries >= MAX_TRIES) return;
		a.tries += 1;
		a.live = true;
		onAsk();
	}, [canAsk, current, cards.length]);

	const next = () => {
		if (current < last) onPosition({ ...position, index: current + 1 });
	};

	const rate = (rating: Rating) => {
		if (!card) return;
		const rated = card.id in position.rated;
		if (!rated) {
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

	// The card shown last: a lower index came back with Back.
	const shown = useRef(current);
	useEffect(() => {
		shown.current = current;
	}, [current]);

	const [drag, setDrag] = useState<{
		id: number;
		x: number;
		y: number;
		dx: number;
	}>();
	const dx = drag?.dx ?? 0;
	const intent: Rating | undefined = !card?.question
		? undefined
		: dx > HINT_PX
			? "good"
			: dx < -HINT_PX
				? "bad"
				: undefined;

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
								hasNext={current < slots - 1}
								enter={current < shown.current ? "prev" : "next"}
								footer={
									isRecording &&
									card.question && (
										<TalkRate name="portal-explore" onRate={rate} />
									)
								}
								className={clsx(classes.card, talkSourceClass)}
								data-source={card.source}
								data-intent={intent}
								data-dragging={drag ? "" : undefined}
								style={
									dx
										? {
												transform: `translateX(${dx}px) rotate(${dx * 0.03}deg)`,
											}
										: undefined
								}
								onPointerDown={(e) => {
									if (drag || e.button > 0) return;
									if ((e.target as Element).closest?.(NO_DRAG)) return;
									try {
										e.currentTarget.setPointerCapture(e.pointerId);
									} catch {}
									setDrag({
										dx: 0,
										id: e.pointerId,
										x: e.clientX,
										y: e.clientY,
									});
								}}
								onPointerMove={(e) => {
									if (drag?.id === e.pointerId)
										setDrag({ ...drag, dx: e.clientX - drag.x });
								}}
								onPointerUp={(e) => {
									if (drag?.id !== e.pointerId) return;
									const moved = e.clientX - drag.x;
									const rose = e.clientY - drag.y;
									setDrag(undefined);
									if (
										Math.abs(moved) <= SWIPE_PX ||
										Math.abs(moved) <= Math.abs(rose)
									)
										return;
									if (card.question) rate(moved > 0 ? "good" : "bad");
									else next();
								}}
								onPointerCancel={() => setDrag(undefined)}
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
											{card.question && (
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
					) : aiUnavailable || error ? null : (
						<DeckCard>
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
					{error && <EchoErrorAlert error={error} />}
					{isRecording && aiUnavailable && <AiUnavailableText />}
				</Stack>
			</StageScroll>
			{isRecording && (
				<TalkDock
					name="portal-explore"
					onBack={
						current > 0
							? () => onPosition({ ...position, index: current - 1 })
							: onPause
					}
					next={
						!card
							? "waiting"
							: current >= last
								? null
								: cards[current + 1]?.question === false
									? "card"
									: "question"
					}
					onNext={next}
					onVerify={onVerify}
				/>
			)}
		</>
	);
};
