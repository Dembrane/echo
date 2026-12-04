import type { Message } from "@ai-sdk/react";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Stack, Text } from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	ChatCircleTextIcon,
	SparkleIcon,
	ThumbsDownIcon,
	ThumbsUpIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import { testId } from "@/lib/testUtils";
import { AiUnavailableText } from "../../AiUnavailable";
import { Dock, StageScroll } from "../../frame/PortalFrame";
import { EchoErrorAlert } from "./EchoErrorAlert";
import classes from "./ExploreQuestionDeck.module.css";

const MAX_STARTERS = 6;
/** Sideways travel that rates the card on release. */
const SWIPE_PX = 72;
/** Sideways travel before the card shows which way it will go. */
const HINT_PX = 16;
/** Requests for one next question before the deck stops asking by itself. */
const MAX_TRIES = 3;
/** A drag that starts on these is theirs, not the card's. */
const NO_DRAG = "a, button, input, textarea";

/**
 * The host's open questions in the portal description: each sentence that ends in "?",
 * without its list marker or the sentences before it, once each, at most six.
 */
export const extractStarterQuestions = (description?: string | null) => {
	const seen = new Set<string>();
	const questions: string[] = [];
	for (const line of (description ?? "").split("\n")) {
		const text = line.replace(/^\s*(?:\d+[.)]|[-*•>#]+)\s*/, "");
		for (const match of text.match(/[^.!?]+\?/g) ?? []) {
			const question = match.trim();
			const key = question.toLowerCase();
			if (question.length < 4 || seen.has(key)) continue;
			seen.add(key);
			questions.push(question);
			if (questions.length === MAX_STARTERS) return questions;
		}
	}
	return questions;
};

type Card = { id: string; source: "starter" | "ai"; text: string };
type Rating = "good" | "bad";

/** The card shown and the cards already rated. */
export type ExploreDeckPosition = { index: number; rated: string[] };

/**
 * The Explore lens: a deck of questions to answer out loud. The host's starter questions
 * come first, then each follow-up the AI asks. Rating a card (a swipe or a button) moves
 * on to the next one, and the next follow-up is asked for while the participant is on the
 * last card, so there is always one coming. With Verify on, the Dock also leads on to the
 * receipt.
 */
export const ExploreQuestionDeck = ({
	description,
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
	onVerify,
}: {
	/** The portal description, read for the host's starter questions. */
	description?: string | null;
	messages: Message[];
	status: string;
	error: Error | undefined;
	/** No audio on the server yet, so there is nothing to ask about. */
	waiting: boolean;
	aiUnavailable: boolean;
	/** A follow-up may be asked for now: audio, AI, no request running, no cooldown. */
	canAsk: boolean;
	/** "m:ss" while the cooldown runs. */
	cooldownTime: string | null;
	/** Kept by the parent, so the deck stays where it was across Listen and Explore. */
	position: ExploreDeckPosition;
	onPosition: (position: ExploreDeckPosition) => void;
	onAsk: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
}) => {
	const starters = extractStarterQuestions(description);
	const cards: Card[] = [
		...starters.map((text, i) => ({
			id: `starter-${i}`,
			source: "starter" as const,
			text,
		})),
		...messages
			.filter((m) => m.role === "assistant")
			.map((m) => ({ id: m.id, source: "ai" as const, text: m.content })),
	];
	const pending = status === "submitted";
	const streaming = status === "streaming";
	// One place past the last card holds the next question on its way; without AI there is none.
	const last = aiUnavailable ? cards.length - 1 : cards.length;
	const current = Math.max(0, Math.min(position.index, last));
	const card = cards[current];
	const slots = cards.length + (pending || !card ? 1 : 0);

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

	const rate = (rating: Rating) => {
		if (!card) return;
		const rated = position.rated.includes(card.id);
		if (!rated) {
			posthog.capture("portal_explore_question_rated", {
				rating,
				source: card.source,
			});
		}
		onPosition({
			index: current + 1,
			rated: rated ? position.rated : [...position.rated, card.id],
		});
	};

	const [drag, setDrag] = useState<{
		id: number;
		x: number;
		y: number;
		dx: number;
	}>();
	const dx = drag?.dx ?? 0;
	const intent: Rating | undefined =
		dx > HINT_PX ? "good" : dx < -HINT_PX ? "bad" : undefined;

	return (
		<>
			{slots > 1 && (
				<Box
					px="md"
					py="xs"
					className="grid flex-none grid-cols-[auto_1fr_auto] items-center gap-x-3 border-b"
					style={{ borderColor: "var(--app-rule-color)" }}
					{...testId("portal-explore-rail")}
				>
					<ActionIcon
						variant="default"
						aria-label={t({
							id: "participant.explore.previous",
							message: "Previous question",
						})}
						disabled={current === 0}
						onClick={() => onPosition({ ...position, index: current - 1 })}
						{...testId("portal-explore-previous-button")}
					>
						<ArrowLeftIcon size={20} weight="light" />
					</ActionIcon>
					<Group gap={4} wrap="nowrap" aria-hidden>
						{Array.from({ length: slots }, (_, i) => {
							const id = cards[i]?.id;
							return (
								<Box
									key={id ?? "next"}
									className={`h-1 flex-1 ${
										i === current
											? "bg-[var(--app-action)]"
											: id
												? "bg-[var(--app-rule-color)]"
												: "animate-pulse bg-[var(--app-action-tint)]"
									}`}
								/>
							);
						})}
					</Group>
					<Text
						size="sm"
						c="dimmed"
						className="whitespace-nowrap"
						{...testId("portal-explore-count")}
					>
						<Trans id="participant.explore.count">
							Question {current + 1} of {slots}
						</Trans>
					</Text>
				</Box>
			)}
			<StageScroll>
				<Stack
					gap="md"
					py="md"
					aria-live="polite"
					{...testId("portal-explore-messages-container")}
				>
					{card ? (
						<Stack
							key={card.id}
							gap="md"
							className={classes.card}
							data-intent={intent}
							data-dragging={drag ? "" : undefined}
							style={
								dx
									? { transform: `translateX(${dx}px) rotate(${dx * 0.03}deg)` }
									: undefined
							}
							onPointerDown={(e) => {
								if (drag || e.button > 0) return;
								if ((e.target as Element).closest?.(NO_DRAG)) return;
								try {
									e.currentTarget.setPointerCapture(e.pointerId);
								} catch {}
								setDrag({ dx: 0, id: e.pointerId, x: e.clientX, y: e.clientY });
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
									Math.abs(moved) > SWIPE_PX &&
									Math.abs(moved) > Math.abs(rose)
								)
									rate(moved > 0 ? "good" : "bad");
							}}
							onPointerCancel={() => setDrag(undefined)}
							{...testId("portal-explore-card")}
						>
							<Text
								size="md"
								c="dimmed"
								className="inline-flex items-center gap-2"
								{...testId("portal-explore-kicker")}
							>
								{card.source === "starter" ? (
									<>
										<ChatCircleTextIcon
											size={20}
											weight="light"
											aria-hidden
											className="flex-none"
										/>
										<Trans id="participant.explore.kicker.starter">
											Starter question
										</Trans>
									</>
								) : (
									<>
										<SparkleIcon
											size={20}
											weight="light"
											aria-hidden
											className="flex-none"
										/>
										<Trans id="participant.explore.kicker.follow_up">
											Follow-up question
										</Trans>
									</>
								)}
							</Text>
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
								{card.source === "starter" ? (
									card.text
								) : (
									<Markdown content={card.text} />
								)}
							</Box>
							<Text size="md" c="dimmed">
								<Trans id="participant.explore.prompt">
									Talk through your answer out loud while recording.
								</Trans>
							</Text>
							<Text size="sm" c="dimmed">
								<Trans id="participant.explore.swipe_hint">
									Swipe right for a good question, left if it did not help.
								</Trans>
							</Text>
						</Stack>
					) : waiting && !aiUnavailable ? (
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
					) : aiUnavailable || error ? null : cards.length === 0 ? (
						<Text
							size="lg"
							c="dimmed"
							className="animate-pulse"
							{...testId("portal-explore-thinking")}
						>
							<Trans id="participant.explore.listening_first">
								Listening for your first question...
							</Trans>
						</Text>
					) : (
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
					)}
					{error && <EchoErrorAlert error={error} />}
				</Stack>
			</StageScroll>
			<Dock>
				<Stack gap="xs">
					{aiUnavailable && <AiUnavailableText />}
					{card && (
						<Box className={classes.decide}>
							<Button
								variant="default"
								size="md"
								className={classes.bad}
								leftSection={
									<ThumbsDownIcon size={16} weight="light" aria-hidden />
								}
								onClick={() => rate("bad")}
								{...testId("portal-explore-bad-button")}
							>
								<Trans id="participant.explore.not_helpful">Not helpful</Trans>
							</Button>
							<Button
								variant="default"
								size="md"
								className={classes.good}
								leftSection={
									<ThumbsUpIcon size={16} weight="light" aria-hidden />
								}
								onClick={() => rate("good")}
								{...testId("portal-explore-good-button")}
							>
								<Trans id="participant.explore.good_question">
									Good question
								</Trans>
							</Button>
						</Box>
					)}
					{onVerify && (
						<Button
							variant="filled"
							size="md"
							fullWidth
							rightSection={
								<ArrowRightIcon size={16} weight="light" aria-hidden />
							}
							onClick={onVerify}
							{...testId("portal-explore-check-receipt-button")}
						>
							<Trans id="participant.button.verify_prompt.check_receipt">
								Check receipt
							</Trans>
						</Button>
					)}
				</Stack>
			</Dock>
		</>
	);
};
