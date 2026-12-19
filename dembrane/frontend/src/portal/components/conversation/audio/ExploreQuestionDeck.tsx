import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { readApiError } from "@/lib/errors/read";
import { isParticipantTokenRejection } from "@/lib/participantToken";
import {
	type CardImage,
	type ExploreSlot,
	type ExploreStep,
	type HostSettings,
	type TalkCard,
	talkSteps,
} from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { useCardVisit } from "@/portal/hooks/useCardVisit";
import { AiUnavailableText, isAiUnavailableError } from "../../AiUnavailable";
import { DeckCard, type DeckExit, dealOff } from "../../frame/DeckCard";
import { DeckRail } from "../../frame/DeckRail";
import { StageScroll } from "../../frame/PortalFrame";
import { EchoErrorAlert } from "./EchoErrorAlert";
import { TalkCardContent, TalkTips } from "./TalkCardContent";
import { TalkDock } from "./TalkDock";
import {
	type ExploreReply,
	hasEnded,
	roundReplies,
	useExploreTimers,
	useRoundClock,
} from "./talkRounds";

type Card = {
	fallback?: boolean;
	host?: HostSettings;
	image?: CardImage;
	id: string;
	source: "welcome" | "starter" | "ai";
	text: string;
	question: boolean;
};
export type ExploreDeckPosition = {
	round?: number;
	index: number;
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
	onBoundary,
	canPrepare,
	onPrepare,
	speechMs,
	exploreOn,
	isRecording,
	messages,
	status,
	error,
	waiting,
	aiUnavailable,
	canAsk,
	canPrefetch,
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
	onBoundary?: (block?: string) => Promise<void>;
	speechMs?: () => number | null;
	canPrepare?: boolean;
	onPrepare?: (block: string) => void;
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
	/** Speech can trigger the first upload before a scheduled cut has landed. */
	canPrefetch?: boolean;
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
	const crossing = useRef(false);
	const [moving, setMoving] = useState(false);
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
					host: c.host,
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
	useCardVisit(
		conversationId,
		card?.id ?? null,
		card && card.source !== "welcome" && !incomplete
			? {
					feedback_disclosed: true,
					host_id: card.host?.id,
					source: card.source === "starter" ? "host" : "ai",
					text: card.text || card.image?.alt.trim() || "Image",
					type: "explore",
				}
			: null,
	);
	const slots = cards.length;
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
	// Prepare just the next fixed slot after the group has actually spoken.
	// Keep the clock anchored to the displayed card, including a return with Back.
	// A timer starting on open must never start on a speculative request.
	const planned = moreRounds ? config : groups[current + 1]?.config;
	const upcoming =
		planned &&
		!planned.duration &&
		!planned.endsAt &&
		!(moreRounds
			? replies.byCard.get(planned.id)?.get(round + 1)
			: groups[current + 1]?.card)
			? { id: planned.id, round: moreRounds ? round + 1 : 1 }
			: undefined;
	const prepared = useRef(new Set<string>());
	const prepareRef = useRef<(paused: boolean) => boolean>(() => false);
	prepareRef.current = (paused) => {
		if (
			!isRecording ||
			!card ||
			incomplete ||
			crossing.current ||
			document.visibilityState === "hidden"
		)
			return false;
		if (
			canPrepare &&
			onPrepare &&
			card.source !== "welcome" &&
			card.host?.kind !== "demographics"
		) {
			const block = !hasNext
				? "overview"
				: config &&
						!config.duration &&
						!config.endsAt &&
						round === config.rounds - 1 &&
						current === last
					? "popcorns"
					: null;
			const key = `${conversationId}/${block}`;
			if (block && !waiting && !prepared.current.has(key)) {
				prepared.current.add(key);
				onPrepare(block);
			}
		}
		if (!upcoming) return true;
		// Once stored, a follow-up belongs to this round. Give speakers a
		// chance to finish their thought before committing to a question.
		if (!paused || !(canPrefetch ?? canAsk) || busy || failed) return false;
		const key = `${conversationId}/${upcoming.id}/${upcoming.round}`;
		if (asked.current !== key) {
			asked.current = key;
			onAsk(upcoming);
		}
		return true;
	};
	const speech = useRef(speechMs);
	speech.current = speechMs;
	const hasAudio = useRef(!waiting);
	hasAudio.current = !waiting;
	const prepareVisible =
		isRecording &&
		!!card &&
		!incomplete &&
		card.source !== "welcome" &&
		card.host?.kind !== "demographics" &&
		(!!upcoming || !!canPrepare);
	const shownKey = `${conversationId}/${card?.id}/${round}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: restart only when a different card is visible
	useEffect(() => {
		if (!prepareVisible) return;
		const start = speech.current?.();
		let previous = start;
		let timer: ReturnType<typeof setTimeout>;
		const check = () => {
			const spoken = speech.current?.();
			if (start == null || spoken == null) {
				// Earlier audio alone says nothing about this answer. Without
				// a meter, prepare Verify only and request Explore on Next.
				if (hasAudio.current) prepareRef.current(false);
				return;
			}
			const paused = spoken === previous;
			previous = spoken;
			if (spoken - start >= 1800 && prepareRef.current(paused)) return;
			timer = setTimeout(check, 2000);
		};
		// Leave time for the very first clip to transcribe. Later rounds
		// usually have a warm speech worker and more context.
		timer = setTimeout(check, hasAudio.current ? 10000 : 7000);
		return () => clearTimeout(timer);
	}, [prepareVisible, shownKey]);
	const empty =
		!card && !busy && !cooldownTime && canAsk && asked.current === slot;
	const showError = !card && !busy && !aiUnavailable && (failed || empty);
	// A temporary prompt while the service itself is unreachable. It has no
	// saved round, so keep retry and skip available.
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

	const leave = (navigate: () => void) => {
		if (crossing.current) return;
		if (!onBoundary || !card || card.source === "welcome" || !isRecording)
			return navigate();
		crossing.current = true;
		setMoving(true);
		const linked = canPrepare && card.host?.verify ? card.host.id : undefined;
		void onBoundary(linked)
			.catch(() => {})
			.then(() => {
				crossing.current = false;
				setMoving(false);
				navigate();
			});
	};
	const next = (exit: DeckExit = "up") => {
		if (!hasNext || incomplete) return;
		dealOff(cardRef.current, exit);
		onPosition({
			...position,
			index: moreRounds ? current : current + 1,
			round: moreRounds ? round + 1 : 1,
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
	const enter = current >= shown.current ? "next" : "up";

	return (
		<>
			{slots > 1 && (
				<DeckRail
					pips={Array.from({ length: slots }, (_, i) => {
						const id = cards[i]?.id;
						return {
							id: id ?? `next-${i}`,
							state: i === current ? "current" : !id ? "waiting" : "pending",
						};
					})}
					count={
						current === 0 ? (
							<Trans>Title</Trans>
						) : card?.source === "starter" ? (
							card.host?.kind === "demographics" ? (
								<Trans>Demographics</Trans>
							) : (
								<Trans>Host question</Trans>
							)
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
								ref={cardRef}
								hasNext={hasNext}
								enter={enter}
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
							{card.source !== "welcome" && <TalkTips />}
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
							size="lg"
							data-wrap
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
					onBack={current > 0 ? () => leave(back) : onPause}
					moving={moving}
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
					onNext={() => leave(() => next())}
					onVerify={onVerify ? () => leave(onVerify) : undefined}
					onFinish={onFinish}
				/>
			)}
		</>
	);
};
