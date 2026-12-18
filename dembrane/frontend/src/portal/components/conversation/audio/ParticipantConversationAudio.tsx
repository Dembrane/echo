import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group } from "@mantine/core";
import { useDisclosure, useWindowEvent } from "@mantine/hooks";
import {
	ArrowRightIcon,
	ArticleNyTimesIcon,
	CheckIcon,
	MicrophoneIcon,
} from "@phosphor-icons/react";
import Cookies from "js-cookie";
import posthog from "posthog-js";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from "react";
import { Outlet, useLocation, useParams } from "react-router";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { useDocumentHidden } from "@/hooks/useDocumentHidden";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useVideoWakeLockFallback } from "@/hooks/useVideoWakeLockFallback";
import type { RecordingRefusal } from "@/lib/freeTier";
import { testId } from "@/lib/testUtils";
import { ChannelAlert } from "../../frame/ChannelAlert";
import { type Lens, LensRail } from "../../frame/LensRail";
import { PortalChannel } from "../../frame/PortalChannel";
import { Dock, PortalFrame, StageScroll } from "../../frame/PortalFrame";
import { useMicSilence } from "../../frame/useMicSilence";
import { NotTakingRecordings } from "../../NotTakingRecordings";
import { ParticipantShareModal } from "../../ParticipantShareModal";
import { recordingClosed } from "../../recordingCap";
import { ParticipantSettingsModal } from "../../settings/ParticipantSettingsModal";
import { useConversationArtefacts, useReceipt } from "../../verify/hooks";
import { finishUnlocked } from "../../verify/receiptRules";
import { ConversationErrorView } from "../ConversationErrorView";
import { useParticipantConversation } from "../useParticipantConversation";
import useChunkedAudioRecorder from "./hooks/useChunkedAudioRecorder";
import { useMonitorBeacon } from "./hooks/useMonitorBeacon";
import { usePingConnectionHealth } from "./hooks/usePingConnectionHealth";
import { useRecordingLimit } from "./hooks/useRecordingLimit";
import {
	captureInterruptionError,
	captureRecordingInterrupted,
	useRecordingTelemetry,
} from "./hooks/useRecordingTelemetry";
import { useRecordingWakeLock } from "./hooks/useRecordingWakeLock";
import { useS3ConnectivityCheck } from "./hooks/useS3ConnectivityCheck";
import { useOutbox } from "./outbox/OutboxProvider";
import type { AudioOutletContext } from "./outletContext";
import { PermissionErrorModal } from "./PermissionErrorModal";
import { deriveParticipantState } from "./participantState";
import { RecordingInterruptedModal } from "./RecordingInterruptedModal";
import {
	displayTime,
	initialRecordingSession,
	isConfirmOpen,
	isFinishing,
	isHeld,
	pausedAt,
	recordingSessionReducer,
	type WrapUpReason,
} from "./recordingSession";
import { S3CheckModal } from "./S3CheckModal";
import { StopRecordingConfirmationModal } from "./StopRecordingConfirmationModal";
import { WrapUpModal } from "./WrapUpModal";

const CONVERSATION_DELETION_STATUS_CODES = [404, 403, 410];
// Finish waits for the audio with no time limit; past this, say so in
// telemetry. The old upload wait gave up here, so the numbers line up.
const SLOW_FINISH_MS = 30_000;

const wrapUpReasonOf = (r: RecordingRefusal): WrapUpReason =>
	r === "audio_conversation" ? "conversation" : "account";

type LensId = "listen" | "explore" | "verify";
const lensOf = (pathname: string): LensId =>
	/\/verify(\/|$)/.test(pathname)
		? "verify"
		: /\/explore\/?$/.test(pathname)
			? "explore"
			: "listen";

/** What the strip under the Channel reports, first match wins. */
type AlertKind = "mic" | "offline" | "unstable";

const silentLevel = () => 0;

export const ParticipantConversationAudio = () => {
	const { projectId, conversationId } = useParams();
	const location = useLocation();
	const conversationUrl = `/${projectId}/conversation/${conversationId}`;
	const textModeUrl = `${conversationUrl}/text`;
	const finishUrl = `${conversationUrl}/finish${location.search}`;

	const lens = lensOf(location.pathname);
	const isOnVerifyRoute = lens === "verify";

	// Get device ID from cookies for audio recording
	const savedDeviceId = Cookies.get("micDeviceId");
	const deviceId = savedDeviceId || "";

	const {
		chunksQuery: chunks,
		conversationQuery,
		finish,
		loadState,
		newConversationLink,
		projectQuery,
	} = useParticipantConversation(projectId, conversationId);
	// Set after the recorder exists; upload notices reach it through this ref.
	const wrapUpRef = useRef<((reason: WrapUpReason) => void) | null>(null);
	// Whether this page kept any chunk; a budget refusal before one means nothing was saved.
	const keptChunkRef = useRef(false);
	const [refusedUnsaved, setRefusedUnsaved] = useState(false);
	// Verify and Explore wait on this for their first audio.
	const [chunksLanded, setChunksLanded] = useState(0);
	// Chunks on their way to the server, by the ISO timestamp the confirm call carries.
	// A flush hands Verify the last one, to wait until the server has it.
	const landingsRef = useRef(
		new Map<string, { resolve: () => void; reject: (error: Error) => void }>(),
	);
	const lastChunkRef = useRef<{ until: string; landed: Promise<void> } | null>(
		null,
	);
	const settleLanding = useCallback((until: string, kept: boolean) => {
		const landing = landingsRef.current.get(until);
		if (!landing) return;
		landingsRef.current.delete(until);
		if (kept) landing.resolve();
		else landing.reject(new Error("The chunk did not reach the server"));
	}, []);
	const receiptQuery = useReceipt(
		conversationId,
		!!projectQuery.data?.is_verify_enabled,
	);
	const artefactsQuery = useConversationArtefacts(conversationId);
	const outbox = useOutbox();
	const { queuedCount } = outbox;
	const pendingUploadCount = useCallback(
		() => queuedCount(conversationId ?? ""),
		[queuedCount, conversationId],
	);
	const uploadProgress = outbox.progress(conversationId ?? "");
	const { onRecordingNotice, openChunkSink } = outbox;

	// A recording limit answers through the audio: a kept chunk can carry a
	// stop, and a refused one is the stop. Audio from before this screen
	// loaded (sent after a reload) may have been kept by that earlier page, so
	// its refusal can't say that nothing was saved.
	const mountedAtRef = useRef(new Date().toISOString());
	useEffect(
		() =>
			onRecordingNotice(
				conversationId ?? "",
				({ accepted, recordedAt, stop }) => {
					settleLanding(recordedAt, accepted);
					if (accepted) {
						keptChunkRef.current = true;
						setChunksLanded((n) => n + 1);
					}
					if (!stop) return;
					const recordedHere = recordedAt >= mountedAtRef.current;
					if (
						!accepted &&
						stop === "ai_budget" &&
						recordedHere &&
						!keptChunkRef.current
					)
						setRefusedUnsaved(true);
					wrapUpRef.current?.(wrapUpReasonOf(stop));
				},
			),
		[onRecordingNotice, conversationId, settleLanding],
	);

	// The outbox keeps the audio on the device until the server has it.
	const durableSink = useMemo(
		() =>
			openChunkSink({
				conversationId: conversationId ?? "",
				source: "PORTAL_AUDIO",
			}),
		[openChunkSink, conversationId],
	);

	const sink = useMemo(
		() => ({
			begin: (mimeType: string) => {
				const writer = durableSink.begin(mimeType);
				return {
					...writer,
					seal: () => {
						const until = writer.recordedAt ?? new Date().toISOString();
						const landed = new Promise<void>((resolve, reject) => {
							landingsRef.current.set(until, { reject, resolve });
						});
						landed.catch(() => {});
						lastChunkRef.current = { landed, until };
						return writer.seal().catch(() => settleLanding(until, false));
					},
				};
			},
		}),
		[durableSink, settleLanding],
	);

	// The finish in progress, so Resume can call it off while it still waits
	// on the audio.
	const finishAttemptRef = useRef<{
		pendingAtStart: number;
		startedAt: number;
	} | null>(null);

	const [session, dispatch] = useReducer(
		recordingSessionReducer,
		initialRecordingSession,
	);
	const isStopping = isFinishing(session);
	const stoppedRecordingTime = pausedAt(session);
	const conversationDeletedDuringRecording = session.phase === "deleted";

	// Connection state comes from the liveness ping below, not a stream of its
	// own. The Channel reads it here, and the body reads it through the outlet
	// context.
	const isOnline = useOnlineStatus();
	const { connectionHealthy, reportPing } = usePingConnectionHealth();

	const [settingsOpened, { close: closeSettings, open: openSettings }] =
		useDisclosure(false);
	const [shareOpened, { close: closeShare, open: openShare }] =
		useDisclosure(false);

	const interruptedAt = session.phase === "interrupted" ? session.at : null;

	const { s3Status, retry: handleS3Reconnect } = useS3ConnectivityCheck(
		conversationId,
		{ queriesLoading: loadState === "loading" },
	);

	// Navigation and language
	const navigate = useI18nNavigate();
	const wakeLock = useRecordingWakeLock();

	// Ref to store callback that will be set after audioRecorder is created
	const onRecordingInterruptedRef = useRef<(() => void) | null>(null);

	const audioRecorder = useChunkedAudioRecorder({
		deviceId,
		onRecordingInterrupted: () => onRecordingInterruptedRef.current?.(),
		sink,
	});

	// Set up the interruption callback after audioRecorder is available
	onRecordingInterruptedRef.current = () => {
		// Capture the recording time before stopping.
		const at = audioRecorder.recordingTime;

		captureRecordingInterrupted({
			chunkHistory: audioRecorder.getChunkHistory(),
			conversationId,
			projectId,
			recordingTime: at,
		});

		// Stop recording and release wake lock.
		audioRecorder.stopRecording();
		wakeLock.release();

		// Show the interruption modal.
		dispatch({ at, type: "interrupted" });
	};

	const {
		startRecording,
		stopRecording,
		isRecording,
		isStarting,
		recordingTime,
		errored,
		permissionError,
	} = audioRecorder;

	// Sticky: a stop resets recordingTime, and a limit stop may leave no chunk.
	const [startedHere, setStartedHere] = useState(false);
	useEffect(() => {
		if (isRecording || isStarting) setStartedHere(true);
	}, [isRecording, isStarting]);
	// A failed refetch keeps the last good conversation. Once recording has
	// started, that must not swap the recorder for an error page: audio waits in
	// the outbox, so the recorder stays and the server banner says to keep going.
	// Deletion codes still end the session through the effect below.
	const refetchFailedWhileRecording =
		conversationQuery.isError &&
		!!conversationQuery.data &&
		!CONVERSATION_DELETION_STATUS_CODES.includes(
			conversationQuery.error?.response?.status ?? 0,
		) &&
		(isRecording || isStarting || isHeld(session));
	const serverReachable = connectionHealthy && !refetchFailedWhileRecording;

	// A pause resets the count and is never silence.
	const micSilent = useMicSilence(audioRecorder.peekAudioLevel, !isRecording);

	// What colour the live line runs in. A run that was interrupted, or a dead
	// microphone, is the recording itself failing, so it outranks a connection
	// that has merely gone quiet.
	const tone =
		audioRecorder.hadInterruption || micSilent
			? "danger"
			: !isOnline || !serverReachable
				? "warning"
				: "healthy";

	// The strip under the Channel, only while recording. A dismissed row stays
	// hidden until its own condition clears and comes back, whatever shows meanwhile.
	const alertKind: AlertKind | null = !isRecording
		? null
		: micSilent
			? "mic"
			: !isOnline
				? "offline"
				: !serverReachable
					? "unstable"
					: null;
	const [dismissed, setDismissed] = useState<ReadonlySet<AlertKind>>(
		() => new Set(),
	);
	useEffect(() => {
		const cleared = [
			...(isOnline ? (["offline"] as const) : []),
			...(serverReachable ? (["unstable"] as const) : []),
		];
		setDismissed((prev) => {
			if (!cleared.some((kind) => prev.has(kind))) return prev;
			const next = new Set(prev);
			for (const kind of cleared) next.delete(kind);
			return next;
		});
	}, [isOnline, serverReachable]);

	// iOS low battery mode fallback: play silent 1-pixel video only when wakelock fails
	useVideoWakeLockFallback({
		isRecording,
		isWakeLockSupported: wakeLock.isSupported,
	});

	const handleMicrophoneDeviceChanged = async () => {
		try {
			stopRecording();
		} catch (error) {
			toast.error(
				t`Failed to stop recording on device change. Please try again.`,
			);
			console.error("Failed to stop recording on device change:", error);
		}
	};

	useWindowEvent("microphoneDeviceChanged", handleMicrophoneDeviceChanged);

	const documentHidden = useDocumentHidden();

	const participantState = deriveParticipantState({
		documentHidden,
		isOnExploreRoute: lens === "explore",
		isOnVerifyRoute,
		isPaused: stoppedRecordingTime !== null,
		isRecording,
		isStopping,
	});

	useMonitorBeacon({
		conversationId,
		getAudioLevel: audioRecorder.getAudioLevel,
		isRecording,
		participantState,
		projectId,
		recordingTime,
		reportPing,
		stoppedRecordingTime,
	});

	useRecordingTelemetry({
		conversationId,
		documentHidden,
		isRecording,
		participantState,
		pendingUploadCount,
		projectId,
		recordingTime,
	});

	// Monitor conversation status during recording - handle deletion mid-recording
	useEffect(() => {
		if (!isRecording) return;

		if (
			conversationQuery.isError &&
			!conversationQuery.isFetching &&
			!conversationQuery.isLoading
		) {
			const error = conversationQuery.error;
			const httpStatus = error?.response?.status;

			if (
				httpStatus &&
				CONVERSATION_DELETION_STATUS_CODES.includes(httpStatus)
			) {
				console.warn(
					"Conversation was deleted or is no longer accessible during recording",
					{ message: error?.message, status: httpStatus },
				);
				stopRecording();
				posthog.capture("portal_conversation_deleted_during_recording", {
					conversation_id: conversationId,
					project_id: projectId,
				});
				dispatch({ type: "conversationDeleted" });
			} else {
				console.warn(
					"Error fetching conversation during recording - continuing",
					{ message: error?.message, status: httpStatus },
				);
			}
		}
	}, [
		isRecording,
		conversationQuery.isError,
		conversationQuery.isLoading,
		conversationQuery.isFetching,
		conversationQuery.error,
		stopRecording,
		conversationId,
		projectId,
	]);

	const verified =
		(artefactsQuery.data ?? []).some((a) => a.key !== "receipt") ||
		finishUnlocked(receiptQuery.data);
	const shouldVerifyOnFinish =
		!!projectQuery.data?.is_verify_on_finish_enabled &&
		!!projectQuery.data?.is_verify_enabled &&
		// Verify needs AI; at a used-up budget it would open on "Not available right now".
		projectQuery.data?.is_ai_available !== false &&
		!verified;

	// Handlers
	const handleStopRecording = () => {
		if (isRecording) {
			dispatch({ at: recordingTime, type: "stop" }); // Capture time before stopping
			stopRecording(); // Actually stop to trigger final chunk upload immediately
			// Release wakelock and disable auto-reacquire when stopping
			wakeLock.release();
		}
	};

	// A limit stopped the recording: keep what was recorded, offer only Finish.
	const wrappedUpRef = useRef(false);
	const wrapUp = (reason: WrapUpReason) => {
		if (wrappedUpRef.current || isStopping) return;
		wrappedUpRef.current = true;
		const at = isRecording
			? recordingTime
			: (stoppedRecordingTime ?? recordingTime);
		if (isRecording) stopRecording();
		wakeLock.release();
		dispatch({ at, reason, type: "wrapUp" });
		posthog.capture("portal_recording_wrapped_up", {
			conversation_id: conversationId,
			project_id: projectId,
			reason,
			recording_time_seconds: at,
		});
	};
	wrapUpRef.current = wrapUp;

	useRecordingLimit({
		isRecording,
		limitSeconds: projectQuery.data?.conversation_limit_seconds ?? null,
		onLimit: () => wrapUp("conversation"),
		recordingTime,
	});

	// Waits for every chunk to reach the server, however long that takes,
	// then finishes. If the tab closes first, the queued audio still sends
	// later and the backend's idle sweep finishes the conversation.
	const handleConfirmFinish = async () => {
		dispatch({ type: "finishStarted" });
		const attempt = {
			pendingAtStart: pendingUploadCount(),
			startedAt: Date.now(),
		};
		finishAttemptRef.current = attempt;
		const slow = setTimeout(() => {
			posthog.capture("portal_finish_slow", {
				conversation_id: conversationId,
				online: navigator.onLine,
				pending_uploads: pendingUploadCount(),
				pending_uploads_at_start: attempt.pendingAtStart,
				project_id: projectId,
			});
		}, SLOW_FINISH_MS);
		try {
			wakeLock.release();
			// The last chunk reaches the outbox as the recorder stops.
			await stopRecording();
			await outbox.settled(conversationId ?? "");
			// Resumed while waiting.
			if (finishAttemptRef.current !== attempt) return;
			await finish({
				finish_wait_ms: Date.now() - attempt.startedAt,
				pending_uploads_at_start: attempt.pendingAtStart,
			});
			// Resumed while it was sending: stay. New audio reopens the
			// conversation on the server.
			if (finishAttemptRef.current !== attempt) return;
			dispatch({ type: "finishSucceeded" });
			navigate(finishUrl);
		} catch (error) {
			console.error("Error finishing conversation:", error);
			toast.error(t`Failed to finish conversation. Please try again.`);
			dispatch({ type: "finishFailed" });
		} finally {
			clearTimeout(slow);
			if (finishAttemptRef.current === attempt) finishAttemptRef.current = null;
		}
	};

	// Stop then Finish, for Verify's Finish. Idle (after a reload) it opens the confirm
	// first, so the session still reaches its finishing state; a second tap does nothing.
	const finishRequestedRef = useRef(false);
	const finishRecording = async () => {
		if (finishRequestedRef.current || isStopping) return;
		finishRequestedRef.current = true;
		if (isRecording) handleStopRecording();
		else dispatch({ type: "confirmFinish" });
		try {
			await handleConfirmFinish();
		} finally {
			finishRequestedRef.current = false;
		}
	};

	const flushAudio = async () =>
		(await audioRecorder.flushChunk()) ? lastChunkRef.current : null;

	const handleSwitchToText = () => {
		dispatch({ type: "switchToText" });
		navigate(textModeUrl);
	};

	const handleResumeRecording = async () => {
		const attempt = finishAttemptRef.current;
		if (attempt) {
			finishAttemptRef.current = null;
			posthog.capture("portal_finish_cancelled", {
				conversation_id: conversationId,
				online: navigator.onLine,
				pending_uploads: pendingUploadCount(),
				pending_uploads_at_start: attempt.pendingAtStart,
				project_id: projectId,
				waited_ms: Date.now() - attempt.startedAt,
			});
		}
		// The pause holds until the recorder has started, so the timer doesn't
		// flash back to zero in between.
		if (session.phase === "wrappedUp") return;
		const started = await startRecording(stoppedRecordingTime ?? 0);
		if (!started) return;
		dispatch({ type: "recordingStarted" });
		// Obtain wakelock on user interaction
		wakeLock.hold();
	};

	const handleVerify = () => {
		dispatch({ type: "resume" });
		handleResumeRecording();
		navigate(`${conversationUrl}/verify${location.search}`, {
			state: { fresh: true },
		});
	};

	// Reports the interruption, then reloads. Queued audio is safe on the
	// device and sends after the reload.
	const handleReconnect = () => {
		dispatch({ type: "reconnectStarted" });
		if (audioRecorder.hadInterruption) {
			captureInterruptionError({
				chunkHistory: audioRecorder.getChunkHistory(),
				conversationId,
				projectId,
				recordingTime: interruptedAt ?? 0,
			});
		}
		window.location.reload();
	};

	const handleStartRecording = async () => {
		if (s3Status !== "passed" || session.phase === "wrappedUp") {
			return;
		}

		const started = await startRecording();
		if (!started) return;

		posthog.capture("recording_started", {
			conversation_id: conversationId,
			project_id: projectId,
		});
		wakeLock.hold();
	};

	const project = projectQuery.data;
	const hasAudio = (chunks.data?.length ?? 0) > 0 || chunksLanded > 0;

	// Nothing here touches the recorder: it lives on this screen, which stays
	// mounted across all three lenses.
	const selectLens = (id: string) => {
		if (id === lens) return;
		// The query string carries the session's own parameters; keep it on every lens.
		const path = id === "listen" ? conversationUrl : `${conversationUrl}/${id}`;
		if (id === "verify")
			navigate(`${path}${location.search}`, { state: { fresh: true } });
		else navigate(`${path}${location.search}`);
	};

	// Settings and the session QR, for the frame's gear.
	const settingsModals = (
		<>
			<ParticipantSettingsModal
				opened={settingsOpened}
				onClose={closeSettings}
				onShare={() => {
					closeSettings();
					openShare();
				}}
			/>
			<ParticipantShareModal
				opened={shareOpened}
				onClose={closeShare}
				project={project}
			/>
		</>
	);

	// The error and "not taking recordings" views keep the logo and the gear.
	const bareFrame = (body: ReactNode) => (
		<>
			{settingsModals}
			<PortalFrame
				channel={
					<PortalChannel
						state="idle"
						seconds={0}
						level={silentLevel}
						tone="healthy"
						onSettings={openSettings}
					/>
				}
			>
				<StageScroll>{body}</StageScroll>
			</PortalFrame>
		</>
	);

	const takingRecordings = project?.is_taking_recordings;
	if (
		loadState === "loading" ||
		(takingRecordings === false && chunks.isLoading)
	) {
		return <BeautifulLoading quiet className="min-h-dvh" />;
	}

	// Check if conversation is not present or failed to load
	if (
		(loadState === "failed" && !refetchFailedWhileRecording) ||
		conversationDeletedDuringRecording
	) {
		return bareFrame(
			<ConversationErrorView
				conversationDeletedDuringRecording={conversationDeletedDuringRecording}
				newConversationLink={newConversationLink}
			/>,
		);
	}

	if (
		recordingClosed({
			chunkCount: chunks.data?.length,
			recordingStarted:
				startedHere || isRecording || isStarting || recordingTime > 0,
			takingRecordings,
		})
	) {
		return bareFrame(<NotTakingRecordings />);
	}

	// The wrap-up's "everything you recorded is saved" would be false here.
	if (refusedUnsaved) return bareFrame(<NotTakingRecordings />);

	// Recording, or paused partway: behind the stop or interruption modal, or
	// resuming. The Channel shows the time and the line for all of it.
	const inRecording = isRecording || isHeld(session);
	const recordLoading =
		isStarting || s3Status === "checking" || s3Status === "pending";

	const lenses: Lens[] = [
		{
			id: "listen",
			label: t({ id: "participant.lens.listen", message: "Listen" }),
		},
	];
	if (project?.is_get_reply_enabled)
		lenses.push({
			id: "explore",
			label: t({ id: "participant.lens.explore", message: "Explore" }),
		});
	if (project?.is_verify_enabled)
		lenses.push({
			chip:
				lens !== "verify" &&
				hasAudio &&
				project.is_ai_available !== false &&
				!finishUnlocked(receiptQuery.data)
					? t({ id: "participant.lens.ready", message: "Ready" })
					: undefined,
			id: "verify",
			label: t({ id: "participant.lens.verify", message: "Verify" }),
		});

	// While recording, Listen's Dock points at the next lens in order: Explore, else
	// Verify. Both need AI, so neither is offered when it is down.
	const nextLens: LensId | null =
		project?.is_ai_available === false
			? null
			: project?.is_get_reply_enabled
				? "explore"
				: project?.is_verify_enabled
					? "verify"
					: null;

	const alert =
		alertKind === "mic" ? (
			<ChannelAlert
				tone="danger"
				message={t({
					id: "participant.channel.alert.mic_silent",
					message: "No microphone sound detected.",
				})}
				actionLabel={t({
					id: "participant.channel.alert.check_mic",
					message: "Check mic",
				})}
				onAction={openSettings}
			/>
		) : alertKind && !dismissed.has(alertKind) ? (
			<ChannelAlert
				tone="warning"
				message={
					alertKind === "offline"
						? t({
								id: "participant.channel.alert.offline",
								message:
									"You are offline. We keep recording and send it when you are back.",
							})
						: t({
								id: "participant.channel.alert.unstable",
								message: "Connection unstable. We keep recording.",
							})
				}
				actionLabel={t({
					id: "participant.channel.alert.dismiss",
					message: "Dismiss",
				})}
				onAction={() => setDismissed((prev) => new Set(prev).add(alertKind))}
			/>
		) : undefined;

	return (
		<>
			<PermissionErrorModal permissionError={permissionError} />

			<S3CheckModal status={s3Status} onReconnect={handleS3Reconnect} />

			{settingsModals}

			<StopRecordingConfirmationModal
				opened={isConfirmOpen(session)}
				close={() => dispatch({ type: "resume" })}
				isStopping={isStopping}
				isOnline={isOnline}
				uploadProgress={uploadProgress}
				handleConfirmFinish={handleConfirmFinish}
				handleResume={handleResumeRecording}
				handleSwitchToText={handleSwitchToText}
				showVerifyOnFinish={shouldVerifyOnFinish}
				handleSkipVerification={handleConfirmFinish}
				handleVerify={handleVerify}
			/>

			<WrapUpModal
				opened={session.phase === "wrappedUp"}
				reason={session.phase === "wrappedUp" ? session.reason : "account"}
				onFinish={handleConfirmFinish}
				isFinishing={isStopping}
			/>

			<RecordingInterruptedModal
				opened={session.phase === "interrupted"}
				isReconnecting={session.phase === "interrupted" && session.reconnecting}
				onReconnect={handleReconnect}
			/>

			<PortalFrame
				channel={
					<PortalChannel
						state={isRecording ? "live" : inRecording ? "held" : "idle"}
						seconds={displayTime(session, recordingTime)}
						level={audioRecorder.peekAudioLevel}
						frequencyData={audioRecorder.getFrequencyData}
						tone={tone}
						onStop={handleStopRecording}
						stopDisabled={!isRecording}
						stopLoading={isStopping}
						// Explore and Verify have no Record row of their own.
						onRecord={
							lens !== "listen" && !errored ? handleStartRecording : undefined
						}
						recordLoading={recordLoading}
						onSettings={openSettings}
					/>
				}
				alert={alert}
				lensRail={
					lenses.length > 1 && (inRecording || hasAudio) ? (
						<LensRail items={lenses} active={lens} onSelect={selectLens} />
					) : undefined
				}
			>
				<Outlet
					context={
						{
							chunksLanded,
							connectionHealthy: serverReachable,
							finishRecording,
							flushAudio,
							isFinishing: isStopping,
							isRecording,
							recordingTime,
							speechMs: audioRecorder.speechMs,
						} satisfies AudioOutletContext
					}
				/>

				{lens === "listen" && !inRecording && !errored && (
					<Dock>
						<Group className="w-full" wrap="nowrap">
							<Button
								size="lg"
								variant="filled"
								leftSection={<MicrophoneIcon size={20} />}
								onClick={handleStartRecording}
								loading={recordLoading}
								disabled={s3Status !== "passed"}
								className="flex-grow"
								{...testId("portal-audio-record-button")}
							>
								<Trans id="participant.button.record">Record</Trans>
							</Button>

							<I18nLink to={textModeUrl}>
								<Button
									size="lg"
									px="lg"
									aria-label={t`Switch to text`}
									{...testId("portal-audio-switch-to-text-button")}
								>
									<ArticleNyTimesIcon size={20} />
								</Button>
							</I18nLink>

							{!isStopping && chunks?.data && chunks.data.length > 0 && (
								<Button
									size="lg"
									onClick={() => dispatch({ type: "confirmFinish" })}
									leftSection={
										<CheckIcon size={20} className="hidden sm:block" />
									}
									className="w-auto"
									{...testId("portal-audio-finish-button")}
								>
									<Trans id="participant.button.finish">Finish</Trans>
								</Button>
							)}
						</Group>
					</Dock>
				)}

				{lens === "listen" && inRecording && !errored && nextLens && (
					<Dock>
						<Button
							size="lg"
							variant="filled"
							radius="xl"
							rightSection={<ArrowRightIcon size={20} />}
							onClick={() => selectLens(nextLens)}
							className="w-full"
							{...testId("portal-listen-next-lens-button")}
						>
							{nextLens === "verify" ? (
								<Trans id="participant.button.verify_prompt.check_receipt">
									Check receipt
								</Trans>
							) : (
								<Trans id="participant.lens.explore">Explore</Trans>
							)}
						</Button>
					</Dock>
				)}
			</PortalFrame>
		</>
	);
};
