import type { Message } from "@ai-sdk/react";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Box, Button, Group, Stack, Text } from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	ChatCircleTextIcon,
	FastForwardIcon,
	SparkleIcon,
	ThumbsUpIcon,
} from "@phosphor-icons/react";
import posthog from "posthog-js";
import { useEffect } from "react";
import { Markdown } from "@/components/common/Markdown";
import { testId } from "@/lib/testUtils";
import { AiUnavailableText } from "../../AiUnavailable";
import { Dock, StageScroll } from "../../frame/PortalFrame";
import { EchoErrorAlert } from "./EchoErrorAlert";
import classes from "./ExploreQuestionDeck.module.css";

const MAX_STARTERS = 6;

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

export type ExploreDeckPosition = { index: number; rated: string[] };

/**
 * The Explore lens: a deck of questions to answer out loud. The host's starter questions
 * come first, then each follow-up the AI asks. With Verify on, the Dock also leads on to
 * the receipt.
 */
export const ExploreQuestionDeck = ({
	description,
	messages,
	status,
	error,
	waiting,
	aiUnavailable,
	askBlocked,
	cooldownTime,
	autoAsk,
	position,
	onPosition,
	onAsk,
	onAutoAsk,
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
	askBlocked: boolean;
	/** "m:ss" while the cooldown runs. */
	cooldownTime: string | null;
	/** The first follow-up may be asked by itself; used only without starter questions. */
	autoAsk: boolean;
	/** Kept by the parent, so the deck stays where it was across Listen and Explore. */
	position: ExploreDeckPosition;
	onPosition: (position: ExploreDeckPosition) => void;
	onAsk: () => void;
	onAutoAsk: () => void;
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
	// While a follow-up is asked for but not yet streaming, the deck holds a slot for it.
	const pending = status === "submitted";
	const streaming = status === "streaming";
	const slots = cards.length + (pending ? 1 : 0);
	const current = Math.max(0, Math.min(position.index, slots - 1));
	const card = cards[current];
	const good = !!card && position.rated.includes(card.id);

	const noStarters = starters.length === 0;
	// biome-ignore lint/correctness/useExhaustiveDependencies: fires on the condition only
	useEffect(() => {
		if (autoAsk && noStarters) onAutoAsk();
	}, [autoAsk, noStarters]);

	const go = (index: number) => onPosition({ ...position, index });
	const skip = () => go(current + 1 < cards.length ? current + 1 : 0);
	const goDeeper = () => {
		go(cards.length);
		onAsk();
	};
	const rate = () => {
		if (!card) return;
		if (!good) {
			posthog.capture("portal_explore_question_rated", {
				rating: "good",
				source: card.source,
			});
		}
		onPosition({
			...position,
			rated: good
				? position.rated.filter((id) => id !== card.id)
				: [...position.rated, card.id],
		});
	};

	const deeperLabel = cooldownTime ?? (
		<Trans id="participant.explore.go_deeper">Go deeper</Trans>
	);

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
						onClick={() => go(current - 1)}
						{...testId("portal-explore-previous-button")}
					>
						<ArrowLeftIcon size={20} weight="light" />
					</ActionIcon>
					<Group gap={4} wrap="nowrap" aria-hidden>
						{Array.from({ length: slots }, (_, i) => {
							const id = cards[i]?.id;
							return (
								<Box
									key={id ?? "pending"}
									className={`h-1 flex-1 ${
										i === current
											? "bg-[var(--app-action)]"
											: id && position.rated.includes(id)
												? "bg-[var(--app-success)]"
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
						<>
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
						</>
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
					) : (pending || streaming) && cards.length === 0 ? (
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
					) : pending ? (
						<Text
							size="lg"
							c="dimmed"
							className="animate-pulse"
							{...testId("portal-explore-thinking")}
						>
							<Trans id="participant.explore.finding_follow_up">
								Finding a follow-up question...
							</Trans>
						</Text>
					) : null}
					{error && <EchoErrorAlert error={error} />}
				</Stack>
			</StageScroll>
			<Dock>
				{aiUnavailable ? (
					<AiUnavailableText />
				) : (
					<Group data-steps wrap="wrap" gap="xs" className={classes.row}>
						<Button.Group>
							<Button
								variant="default"
								size="md"
								disabled={cards.length < 2}
								aria-label={t({
									id: "participant.explore.skip",
									message: "Skip",
								})}
								onClick={skip}
								{...testId("portal-explore-skip-button")}
							>
								<Box component="span" className={classes.direction}>
									<FastForwardIcon size={16} weight="light" aria-hidden />
									<span className="max-sm:sr-only">
										<Trans id="participant.explore.skip">Skip</Trans>
									</span>
								</Box>
							</Button>
							<Button
								variant={good ? "light" : "default"}
								color={good ? "green" : undefined}
								size="md"
								disabled={!card}
								aria-pressed={good}
								aria-label={t({
									id: "participant.explore.good_question",
									message: "Good question",
								})}
								onClick={rate}
								{...testId("portal-explore-good-button")}
							>
								<Box component="span" className={classes.direction}>
									<ThumbsUpIcon size={16} weight="light" aria-hidden />
									<span className="max-sm:sr-only">
										<Trans id="participant.explore.good_question">
											Good question
										</Trans>
									</span>
								</Box>
							</Button>
							{onVerify && (
								<Button
									variant="default"
									size="md"
									disabled={askBlocked}
									onClick={goDeeper}
									{...testId("portal-explore-ask-button")}
								>
									<Box component="span" className={classes.direction}>
										<SparkleIcon size={16} weight="light" aria-hidden />
										<span>{deeperLabel}</span>
									</Box>
								</Button>
							)}
						</Button.Group>
						{onVerify ? (
							<Button
								variant="filled"
								size="md"
								rightSection={<ArrowRightIcon size={16} weight="light" />}
								onClick={onVerify}
								{...testId("portal-explore-verify-button")}
							>
								<Trans id="participant.button.verify_prompt.check_receipt">
									Check receipt
								</Trans>
							</Button>
						) : (
							<Button
								variant="filled"
								size="md"
								disabled={askBlocked}
								leftSection={<SparkleIcon size={16} weight="light" />}
								onClick={goDeeper}
								{...testId("portal-explore-ask-button")}
							>
								{deeperLabel}
							</Button>
						)}
					</Group>
				)}
			</Dock>
		</>
	);
};
