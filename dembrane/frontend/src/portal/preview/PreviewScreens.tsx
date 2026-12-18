import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Stack, Text, Title } from "@mantine/core";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Outlet, useParams, useSearchParams } from "react-router";
import { Markdown } from "@/components/common/Markdown";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import type {
	PreviewMessage,
	PreviewResult,
} from "@/lib/portalPreview/protocol";
import { hostCardsOf, talkSteps } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import type { AudioOutletContext } from "../components/conversation/audio/outletContext";
import { StopRecordingConfirmationModal } from "../components/conversation/audio/StopRecordingConfirmationModal";
import {
	TalkCardContent,
	TalkTips,
} from "../components/conversation/audio/TalkCardContent";
import { TalkDock, TalkRate } from "../components/conversation/audio/TalkDock";
import {
	hasEnded,
	useExploreTimers,
	useRoundClock,
} from "../components/conversation/audio/talkRounds";
import { DeckCard, type DeckExit, dealOff } from "../components/frame/DeckCard";
import { DeckRail } from "../components/frame/DeckRail";
import { type Lens, LensRail } from "../components/frame/LensRail";
import { PortalChannel } from "../components/frame/PortalChannel";
import { PortalFrame, StageScroll } from "../components/frame/PortalFrame";
import { useSwipeHint } from "../components/frame/useSwipeHint";
import { ParticipantSettingsModal } from "../components/settings/ParticipantSettingsModal";
import ParticipantOnboardingCards from "../components/start/ParticipantOnboardingCards";
import { useCardGestures } from "../components/verify/useCardGestures";
import { useParticipantProjectById } from "../hooks/useParticipantProjectById";
import { ParticipantPostConversation } from "../routes/ParticipantPostConversation";

/** The Explore reply the recording screen shows: the dashboard's example or a tried result. */
export const CardPreviewContext = createContext<
	Pick<PreviewMessage, "cardStep" | "cardRound" | "cardExamples">
>({});
export const ExploreReplyContext = createContext<PreviewResult | null>(null);
/** The recording screen opens on Card 1, where the title is, instead of the host's first card. */
export const OpenOnWelcomeContext = createContext(false);

const useProject = () => {
	const { projectId } = useParams();
	return {
		project: useParticipantProjectById(projectId ?? "").data,
		projectId,
	};
};

/** The start screen's cards, opened on the first card, the privacy card or the form. */
export const OnboardingScreen = ({
	card,
}: {
	card: "first" | "privacy" | "last";
}) => {
	const { project } = useProject();
	if (!project) return null;
	return (
		<div className="h-full grow">
			<ParticipantOnboardingCards
				key={card}
				project={project}
				initialSlide={card}
			/>
		</div>
	);
};

/** A fixed time on the Channel's clock. */
const PREVIEW_SECONDS = 4 * 60 + 12;
/**
 * A made-up voice for the live line, since nothing records in the preview: three waves at
 * different speeds, so the line rises and falls unevenly, as speech does.
 */
const previewLevel = () => {
	const s = Date.now() / 1000;
	const wave =
		Math.sin(s * 2.1) + 0.6 * Math.sin(s * 5.3) + 0.3 * Math.sin(s * 11.7);
	return 0.01 + 0.12 * (Math.abs(wave) / 1.9);
};

/**
 * The recording screen's frame as it stands while recording: the Channel with its time,
 * live line and Stop, and the Lens rail (Talk › Verify) on the lens shown. Nothing records:
 * the lenses switch between Talk and Verify, and Stop opens the Now paused menu, whose
 * finish goes to the thank-you page. Without Verify there is one lens, so no rail.
 */
const PreviewFrame = ({
	lens,
	paused,
	setPaused,
	children,
}: {
	lens: "talk" | "verify";
	/** The Now paused menu is open; the screen keeps it, as Back can open it too. */
	paused: boolean;
	setPaused: (paused: boolean) => void;
	children: ReactNode;
}) => {
	const { project, projectId } = useProject();
	const { conversationId } = useParams();
	const navigate = useI18nNavigate();
	const [settingsOpen, setSettingsOpen] = useState(false);
	const base = `/${projectId}/conversation/${conversationId}`;
	const lenses: Lens[] = [
		{
			id: "talk",
			label: t({ id: "participant.lens.talk", message: "Talk" }),
		},
		...(project?.is_verify_enabled
			? [
					{
						id: "verify",
						label: t({ id: "participant.lens.verify", message: "Verify" }),
					},
				]
			: []),
	];
	return (
		<PortalFrame
			channel={
				<PortalChannel
					state="live"
					seconds={PREVIEW_SECONDS}
					level={previewLevel}
					tone="healthy"
					onStop={() => setPaused(true)}
					onSettings={() => setSettingsOpen(true)}
				/>
			}
			lensRail={
				lenses.length > 1 ? (
					<LensRail
						items={lenses}
						active={lens}
						onSelect={(id) => {
							if (id !== lens)
								navigate(id === "verify" ? `${base}/verify` : base);
						}}
					/>
				) : undefined
			}
		>
			{children}
			<StopRecordingConfirmationModal
				opened={paused}
				close={() => setPaused(false)}
				isStopping={false}
				handleConfirmFinish={() => navigate(`${base}/finish`)}
				handleResume={() => {}}
				handleSwitchToText={() => setPaused(false)}
				showVerifyOnFinish={
					!!project?.is_verify_enabled && !!project?.is_verify_on_finish_enabled
				}
				handleVerify={() => {
					setPaused(false);
					if (lens !== "verify") navigate(`${base}/verify`);
				}}
			/>
			<ParticipantSettingsModal
				opened={settingsOpen}
				onClose={() => setSettingsOpen(false)}
				onShare={() => setSettingsOpen(false)}
			/>
		</PortalFrame>
	);
};

/**
 * The recording screen while recording: the Talk lens, a deck of cards. Card 1 says how to
 * record; the host's own cards follow it (`default_conversation_description`, split on
 * `---`). While recording the deck opens on the host's first card, so an edit to the cards
 * shows at once. `followUp` adds a sample generated follow-up after the host's cards; with
 * ?echo=1 the Explore reply is that card, and the deck opens on it. The frame is drawn here, not by the recorder, which
 * would ask for the microphone and start its liveness ping.
 */
export const RecordingScreen = ({ followUp }: { followUp?: string }) => {
	const { project, projectId } = useProject();
	const { conversationId } = useParams();
	const [searchParams] = useSearchParams();
	const navigate = useI18nNavigate();
	// With ?echo=1 (the Explore page) the dashboard's example or tried reply is the
	// generated card after the host's, and the deck opens on it.
	const explore = searchParams.get("echo") === "1";
	const example = useContext(ExploreReplyContext);
	const reply = example?.text;
	const { cardStep, cardRound, cardExamples } = useContext(CardPreviewContext);
	// Follow the selected generated card until the host steps through the phone.
	const [pickedRound, setRound] = useState<number | null>(null);
	const round = pickedRound ?? cardRound ?? 1;
	const plan = project?.portal_card_plan;
	const { cards: timed, open } = useExploreTimers(plan?.explore, true);
	const cards = talkSteps(
		hostCardsOf(project?.default_conversation_description, plan),
		!!project?.is_get_reply_enabled || !!followUp,
		project?.explore_card_positions,
	).map((step, i) => {
		if (step.type === "host")
			return {
				body: step.card.body,
				image: step.card.image,
				question: step.card.isQuestion,
				source: "starter" as const,
			};
		const config = timed?.[step.index];
		const examples = cardExamples?.[step.index];
		const target =
			cardStep === undefined ? step.index === 0 : cardStep === i + 1;
		return {
			body:
				(target && round === (cardRound ?? 1)
					? (followUp ?? reply)
					: examples?.length
						? examples[(round - 1) % examples.length]
						: undefined) || t`What would make that easier?`,
			config,
			image: config?.image,
			question: true,
			source: "ai" as const,
		};
	});
	const firstExplore = cards.findIndex((c) => c.source === "ai");
	const onWelcome = useContext(OpenOnWelcomeContext);
	const [index, setIndex] = useState<number | null>(null);
	const [rated, setRated] = useState<Record<string, "good" | "bad">>({});
	const [paused, setPaused] = useState(false);
	const cardRef = useRef<HTMLDivElement>(null);
	// Back sets the last card back down; every other move lifts the next one off the stack.
	const [enter, setEnter] = useState<"next" | "left" | "right" | "up">("next");
	const slots = cards.length + 1;
	// Card 1 is index 0; the host's cards follow.
	const current = Math.min(
		index ??
			(onWelcome ? 0 : cardStep) ??
			(explore && firstExplore >= 0
				? firstExplore + 1
				: cards.length > 0 && !onWelcome
					? 1
					: 0),
		slots - 1,
	);
	const card = current > 0 ? cards[current - 1] : undefined;
	const config = card?.config;
	useEffect(() => {
		if (config?.duration?.from === "open" && !config.endsAt) open(config.id);
	}, [config?.duration?.from, config?.id, config?.endsAt, open]);
	const now = useRoundClock(timed, (at) => {
		if (!config || hasEnded(config, now) || !hasEnded(config, at)) return;
		if (current < slots - 1) {
			setIndex(current + 1);
			setRound(1);
		} else if (project?.is_verify_enabled)
			navigate(`/${projectId}/conversation/${conversationId}/verify`);
		else setPaused(true);
	});
	const ended = hasEnded(config, now);
	const more =
		!!config &&
		(config.endsAt || config.duration ? !ended : round < config.rounds);
	const toNext = (exit: DeckExit = "up", rating?: "good" | "bad") => {
		if (rating)
			setRated((prev) => ({ ...prev, [`${current}/${round}`]: rating }));
		if (!more && current >= slots - 1) return;
		dealOff(cardRef.current, exit);
		setEnter("next");
		if (more) setRound(round + 1);
		else {
			setIndex(current + 1);
			setRound(1);
		}
	};
	const swipeHint = useSwipeHint(
		"talk",
		conversationId,
		card?.question ? `${current}/${round}` : null,
	);
	useCardGestures(cardRef, {
		card: `${current}/${round}`,
		enabled: Boolean(
			project && projectId && (card?.question || current < slots - 1),
		),
		onLeft: () => toNext("left", card?.question ? "bad" : undefined),
		onRight: () => toNext("right", card?.question ? "good" : undefined),
	});
	if (!project || !projectId) return null;
	const anonymized = project.anonymize_transcripts ?? false;
	const nextCard = cards[current];
	return (
		<PreviewFrame lens="talk" paused={paused} setPaused={setPaused}>
			{slots > 1 && (
				<DeckRail
					pips={Array.from({ length: slots }, (_, i) => ({
						id: String(i),
						state:
							i === current
								? "current"
								: rated[`${i}/1`] === "good"
									? "approved"
									: rated[`${i}/1`] === "bad"
										? "skipped"
										: "pending",
					}))}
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
						count: "portal-talk-count",
						rail: "portal-talk-rail",
					}}
				/>
			)}
			<StageScroll>
				<Stack gap="sm">
					<DeckCard
						key={`${current}/${round}`}
						hint={swipeHint}
						ref={cardRef}
						hasNext={more || current < slots - 1}
						enter={enter}
						footer={
							card?.question && (
								<TalkRate
									name="portal-talk"
									selected={rated[`${current}/${round}`]}
									onRate={(rating) =>
										toNext(rating === "good" ? "right" : "left", rating)
									}
								/>
							)
						}
						data-source={card?.source}
						data-plain={card?.question ? undefined : ""}
						{...testId("portal-conversation-description")}
					>
						{card ? (
							<TalkCardContent
								name="portal-talk"
								fallback={example?.source === "example" && card.body === reply}
								source={card.source}
								text={card.body}
								image={card.image}
							/>
						) : (
							<Stack gap="md" {...testId("portal-talk-instructions")}>
								<Title order={2} {...testId("portal-conversation-title")}>
									{project.default_conversation_title?.trim() || (
										<Trans>Welcome</Trans>
									)}
								</Title>
								<Text component="div" className="prose text-sm">
									<Markdown
										content={
											anonymized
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
							</Stack>
						)}
					</DeckCard>
					{card && <TalkTips swipe={swipeHint} />}
				</Stack>
			</StageScroll>
			<TalkDock
				name="portal-talk"
				onBack={
					current > 0
						? () => {
								const prev = rated[`${current - 1}/1`];
								dealOff(cardRef.current, "under");
								setEnter(
									prev === "good" ? "right" : prev === "bad" ? "left" : "up",
								);
								if (round > 1) setRound(round - 1);
								else {
									setIndex(current - 1);
									const previous = cards[current - 2]?.config;
									setRound(previous?.endsAt ? 1 : (previous?.rounds ?? 1));
								}
							}
						: () => setPaused(true)
				}
				next={
					more
						? "round"
						: nextCard
							? nextCard.question
								? "question"
								: "card"
							: null
				}
				onNext={() => toNext()}
				onFinish={() =>
					navigate(`/${projectId}/conversation/${conversationId}/finish`)
				}
				onVerify={
					project.is_verify_enabled
						? () =>
								navigate(`/${projectId}/conversation/${conversationId}/verify`)
						: undefined
				}
			/>
		</PreviewFrame>
	);
};

/** Reset the deck when the host changes the focused outcome or the plan. */
export const VerifyDeckContext = createContext<{ key: string }>({ key: "" });

/**
 * Verify: the real deck (ReceiptDeck, the route's child) in the recording screen's frame,
 * on the Verify lens, checking the made-up receipt seeded in the preview's fixtures. The
 * receipt's first audio has landed; nothing records, so there is no audio to send and
 * Revise stays off. Finish goes to the thank-you page.
 */
export const VerifyDeckScreen = () => {
	const { projectId, conversationId } = useParams();
	const navigate = useI18nNavigate();
	const deck = useContext(VerifyDeckContext);
	const [paused, setPaused] = useState(false);
	const context = useMemo<AudioOutletContext>(
		() => ({
			chunksLanded: 1,
			connectionHealthy: true,
			finishRecording: async () =>
				navigate(`/${projectId}/conversation/${conversationId}/finish`),
			flushAudio: async () => null,
			isFinishing: false,
			isRecording: false,
			pause: () => setPaused(true),
			recordingTime: 0,
			speechMs: () => null,
			toTalk: () => navigate(`/${projectId}/conversation/${conversationId}`),
		}),
		[navigate, projectId, conversationId],
	);
	return (
		<PreviewFrame lens="verify" paused={paused} setPaused={setPaused}>
			<Outlet key={deck.key} context={context} />
		</PreviewFrame>
	);
};

export const FinishScreen = () => <ParticipantPostConversation />;
