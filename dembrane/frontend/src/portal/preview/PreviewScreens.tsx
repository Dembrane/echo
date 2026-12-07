import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Stack, Text, Title } from "@mantine/core";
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
import type { PreviewResult } from "@/lib/portalPreview/protocol";
import { parseTalkCards } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import { TalkSource } from "../components/conversation/audio/ExploreQuestionDeck";
import type { AudioOutletContext } from "../components/conversation/audio/outletContext";
import { ParticipantEchoMessages } from "../components/conversation/audio/ParticipantEchoMessages";
import { StopRecordingConfirmationModal } from "../components/conversation/audio/StopRecordingConfirmationModal";
import { TalkDock, TalkRate } from "../components/conversation/audio/TalkDock";
import { DeckCard, type DeckExit, dealOff } from "../components/frame/DeckCard";
import { DeckRail } from "../components/frame/DeckRail";
import { type Lens, LensRail } from "../components/frame/LensRail";
import { PortalChannel } from "../components/frame/PortalChannel";
import { PortalFrame, StageScroll } from "../components/frame/PortalFrame";
import { StageTip } from "../components/frame/StageTip";
import { ParticipantSettingsModal } from "../components/settings/ParticipantSettingsModal";
import ParticipantOnboardingCards from "../components/start/ParticipantOnboardingCards";
import { useCardGestures } from "../components/verify/useCardGestures";
import { useParticipantProjectById } from "../hooks/useParticipantProjectById";
import { ParticipantPostConversation } from "../routes/ParticipantPostConversation";
import { scrollParent } from "./PreviewHighlight";

/** The Explore reply the recording screen shows: the dashboard's example or a tried result. */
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
 * shows at once. `followUp` adds a sample AI follow-up after the host's cards. With ?echo=1
 * an Explore reply follows the card. The frame is drawn here, not by the recorder, which
 * would ask for the microphone and start its liveness ping.
 */
export const RecordingScreen = ({ followUp }: { followUp?: string }) => {
	const { project, projectId } = useProject();
	const { conversationId } = useParams();
	const [searchParams] = useSearchParams();
	const navigate = useI18nNavigate();
	const cards = [
		...parseTalkCards(project?.default_conversation_description).map((c) => ({
			body: c.body,
			question: c.isQuestion,
			source: "starter" as const,
		})),
		...(followUp
			? [{ body: followUp, question: true, source: "ai" as const }]
			: []),
	];
	const onWelcome = useContext(OpenOnWelcomeContext);
	const [index, setIndex] = useState<number | null>(null);
	const [rated, setRated] = useState<Record<number, "good" | "bad">>({});
	const [paused, setPaused] = useState(false);
	const cardRef = useRef<HTMLDivElement>(null);
	// Back sets the last card back down; every other move lifts the next one off the stack.
	const [enter, setEnter] = useState<"next" | "left" | "right" | "up">("next");
	const slots = cards.length + 1;
	// Card 1 is index 0; the host's cards follow.
	const current = Math.min(
		index ?? (cards.length > 0 && !onWelcome ? 1 : 0),
		slots - 1,
	);
	const card = current > 0 ? cards[current - 1] : undefined;
	const toNext = (exit: DeckExit = "up", rating?: "good" | "bad") => {
		if (rating) setRated((prev) => ({ ...prev, [current]: rating }));
		if (current >= slots - 1) return;
		dealOff(cardRef.current, exit);
		setEnter("next");
		setIndex(current + 1);
	};
	useCardGestures(cardRef, {
		card: String(current),
		enabled: Boolean(project && projectId && current < slots - 1),
		onLeft: () => toNext("left", card?.question ? "bad" : undefined),
		onRight: () => toNext("right", card?.question ? "good" : undefined),
	});
	if (!project || !projectId) return null;
	const explore = searchParams.get("echo") === "1";
	const anonymized = project.anonymize_transcripts ?? false;
	return (
		<PreviewFrame lens="talk" paused={paused} setPaused={setPaused}>
			{slots > 1 && (
				<DeckRail
					pips={Array.from({ length: slots }, (_, i) => ({
						id: String(i),
						state:
							i === current
								? "current"
								: rated[i] === "good"
									? "approved"
									: rated[i] === "bad"
										? "skipped"
										: "pending",
					}))}
					count={
						<Trans id="participant.talk.count">
							Card {current + 1} of {slots}
						</Trans>
					}
					name={{
						count: "portal-talk-count",
						rail: "portal-talk-rail",
					}}
				/>
			)}
			<StageScroll>
				<Stack gap="md">
					<DeckCard
						key={current}
						ref={cardRef}
						hasNext={current < slots - 1}
						enter={enter}
						footer={
							card?.question && (
								<TalkRate
									name="portal-talk"
									onRate={(rating) =>
										toNext(rating === "good" ? "right" : "left", rating)
									}
								/>
							)
						}
						data-source={card?.source}
						{...testId("portal-conversation-description")}
					>
						{card ? (
							<Stack gap="md" {...testId("portal-talk-card")}>
								<TalkSource source={card.source} name="portal-talk" />
								<Box
									fz="lg"
									lh={1.3}
									className="whitespace-pre-line"
									{...testId("portal-talk-question")}
								>
									{card.body}
								</Box>
							</Stack>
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
This transcript will be anonymized and your host will not be able to listen to your recording.`
												: t`Please record your response by clicking the "Record" button below. You may also choose to respond in text by clicking the text icon.
**Please keep this screen lit up**
(locked screen = not recording)`
										}
									/>
								</Text>
							</Stack>
						)}
					</DeckCard>
					{card && (
						<StageTip storageKey="dembrane:tip:talk-answer">
							<Trans id="participant.explore.prompt">
								Talk through your answer out loud while recording.
							</Trans>
						</StageTip>
					)}
					{explore && <ExploreReply />}
				</Stack>
			</StageScroll>
			<TalkDock
				name="portal-talk"
				onBack={
					current > 0
						? () => {
								const prev = rated[current - 1];
								dealOff(cardRef.current, "under");
								setEnter(
									prev === "good" ? "right" : prev === "bad" ? "left" : "up",
								);
								setIndex(current - 1);
							}
						: () => setPaused(true)
				}
				next={
					current >= slots - 1
						? null
						: cards[current].question
							? "question"
							: "card"
				}
				onNext={() => toNext()}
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

/** An Explore reply under the conversation: the dashboard's example or a tried result. */
const ExploreReply = () => {
	const text = useContext(ExploreReplyContext)?.text ?? "";
	const end = useRef<HTMLDivElement>(null);
	// The reply comes in under the conversation; show it, as the live screen scrolls to it.
	useEffect(() => {
		const el = end.current;
		const box = el ? scrollParent(el) : null;
		if (box) box.scrollTop = box.scrollHeight;
	}, []);
	return (
		<>
			<ParticipantEchoMessages
				echoMessages={[
					{ content: "", id: "1", role: "user" },
					{ content: text, id: "2", role: "assistant" },
				]}
				isLoading={false}
				status="ready"
				error={undefined}
			/>
			<div ref={end} />
		</>
	);
};

/**
 * Opens the deck on the card the open option changes, past "Start checking"; a key that
 * changes with the cards (the option, or a card switched on or off) starts the deck again.
 */
export const VerifyDeckContext = createContext<{
	key: string;
	open: boolean;
}>({ key: "", open: false });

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
			skipInstructions: deck.open,
			speechMs: () => null,
			toTalk: () => navigate(`/${projectId}/conversation/${conversationId}`),
		}),
		[navigate, projectId, conversationId, deck.open],
	);
	return (
		<PreviewFrame lens="verify" paused={paused} setPaused={setPaused}>
			<Outlet key={deck.key} context={context} />
		</PreviewFrame>
	);
};

export const FinishScreen = () => <ParticipantPostConversation />;
