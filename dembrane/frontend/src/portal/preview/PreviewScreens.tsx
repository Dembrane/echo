import { t } from "@lingui/core/macro";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
} from "react";
import { Outlet, useParams, useSearchParams } from "react-router";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import type { PreviewResult } from "@/lib/portalPreview/protocol";
import type { AudioOutletContext } from "../components/conversation/audio/outletContext";
import { ParticipantEchoMessages } from "../components/conversation/audio/ParticipantEchoMessages";
import { ConversationMessages } from "../components/conversation/ConversationMessages";
import { type Lens, LensRail } from "../components/frame/LensRail";
import { PortalChannel } from "../components/frame/PortalChannel";
import { PortalFrame, StageScroll } from "../components/frame/PortalFrame";
import ParticipantOnboardingCards from "../components/start/ParticipantOnboardingCards";
import { useParticipantProjectById } from "../hooks/useParticipantProjectById";
import { ParticipantPostConversation } from "../routes/ParticipantPostConversation";
import { PREVIEW_CONVERSATION_ID } from "./fixtures";
import { scrollParent } from "./PreviewHighlight";

/** The Explore reply the recording screen shows: the dashboard's example or a tried result. */
export const ExploreReplyContext = createContext<PreviewResult | null>(null);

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
 * live line and Stop, and the Lens rail on the lens shown. Nothing records: the lenses do
 * nothing, and Stop goes to the thank-you page, as finishing does.
 */
const PreviewFrame = ({
	lens,
	children,
}: {
	lens: "listen" | "explore" | "verify";
	children: ReactNode;
}) => {
	const { project, projectId } = useProject();
	const { conversationId } = useParams();
	const navigate = useI18nNavigate();
	const lenses: Lens[] = [
		{
			id: "listen",
			label: t({ id: "participant.lens.listen", message: "Listen" }),
		},
		...(project?.is_get_reply_enabled
			? [
					{
						id: "explore",
						label: t({ id: "participant.lens.explore", message: "Explore" }),
					},
				]
			: []),
		...(project?.is_verify_enabled
			? [
					{
						chip:
							lens === "verify"
								? undefined
								: t({ id: "participant.lens.ready", message: "Ready" }),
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
					onStop={() =>
						navigate(`/${projectId}/conversation/${conversationId}/finish`)
					}
					onSettings={() => {}}
				/>
			}
			lensRail={
				lenses.length > 1 ? (
					<LensRail items={lenses} active={lens} onSelect={() => {}} />
				) : undefined
			}
		>
			{children}
		</PortalFrame>
	);
};

/**
 * The recording screen while recording: its real conversation column in the frame, on the
 * Listen lens. With ?echo=1 it is on the Explore lens and shows an Explore reply, as the
 * live one does. The frame is drawn here, not by the recorder, which would ask for the
 * microphone and start its liveness ping.
 */
export const RecordingScreen = () => {
	const { project, projectId } = useProject();
	const [searchParams] = useSearchParams();
	if (!project || !projectId) return null;
	const explore = searchParams.get("echo") === "1";
	return (
		<PreviewFrame lens={explore ? "explore" : "listen"}>
			<StageScroll>
				<ConversationMessages
					interleaveMessages={false}
					projectId={projectId}
					conversationId={PREVIEW_CONVERSATION_ID}
					isAnonymized={project.anonymize_transcripts ?? false}
				/>
				{explore && <ExploreReply />}
			</StageScroll>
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
	const context = useMemo<AudioOutletContext>(
		() => ({
			chunksLanded: 1,
			connectionHealthy: true,
			finishRecording: async () =>
				navigate(`/${projectId}/conversation/${conversationId}/finish`),
			flushAudio: async () => null,
			isFinishing: false,
			isRecording: false,
			recordingTime: 0,
			skipInstructions: deck.open,
			speechMs: () => null,
		}),
		[navigate, projectId, conversationId, deck.open],
	);
	return (
		<PreviewFrame lens="verify">
			<Outlet key={deck.key} context={context} />
		</PreviewFrame>
	);
};

export const FinishScreen = () => <ParticipantPostConversation />;
