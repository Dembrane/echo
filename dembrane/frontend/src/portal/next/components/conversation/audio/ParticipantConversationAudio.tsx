import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Stack, Text } from "@mantine/core";
import { useDisclosure, useLocalStorage, useWindowEvent } from "@mantine/hooks";
import {
	ArticleNyTimesIcon,
	CheckIcon,
	MicrophoneIcon,
	PauseIcon,
	StopIcon,
} from "@phosphor-icons/react";
import clsx from "clsx";
import Cookies from "js-cookie";
import posthog from "posthog-js";
import {
	type CSSProperties,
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
import { ScrollToBottomButton } from "@/components/common/ScrollToBottom";
import { toast } from "@/components/common/Toaster";
import { useDocumentHidden } from "@/hooks/useDocumentHidden";
import { useElementOnScreen } from "@/hooks/useElementOnScreen";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useVideoWakeLockFallback } from "@/hooks/useVideoWakeLockFallback";
import type { RecordingRefusal } from "@/lib/freeTier";
import { testId } from "@/lib/testUtils";
import { useMonitorBeacon } from "@/portal/components/conversation/audio/hooks/useMonitorBeacon";
import { usePingConnectionHealth } from "@/portal/components/conversation/audio/hooks/usePingConnectionHealth";
import { useRecordingLimit } from "@/portal/components/conversation/audio/hooks/useRecordingLimit";
import {
	captureInterruptionError,
	captureRecordingInterrupted,
	useRecordingTelemetry,
} from "@/portal/components/conversation/audio/hooks/useRecordingTelemetry";
import { useRecordingWakeLock } from "@/portal/components/conversation/audio/hooks/useRecordingWakeLock";
import { useS3ConnectivityCheck } from "@/portal/components/conversation/audio/hooks/useS3ConnectivityCheck";
import { useOutbox } from "@/portal/components/conversation/audio/outbox/OutboxProvider";
import type { RecordingMeterStatus } from "@/portal/components/conversation/audio/ParticipantRecordingWaveform";
import { ParticipantRecordingWaveform } from "@/portal/components/conversation/audio/ParticipantRecordingWaveform";
import { PermissionErrorModal } from "@/portal/components/conversation/audio/PermissionErrorModal";
import { deriveParticipantState } from "@/portal/components/conversation/audio/participantState";
import { RecordingInterruptedModal } from "@/portal/components/conversation/audio/RecordingInterruptedModal";
import { RefineInfoModal } from "@/portal/components/conversation/audio/RefineInfoModal";
import {
	displayTime,
	initialRecordingSession,
	isConfirmOpen,
	isFinishing,
	isHeld,
	pausedAt,
	recordingSessionReducer,
	type WrapUpReason,
} from "@/portal/components/conversation/audio/recordingSession";
import { S3CheckModal } from "@/portal/components/conversation/audio/S3CheckModal";
import { StopRecordingConfirmationModal } from "@/portal/components/conversation/audio/StopRecordingConfirmationModal";
import { WrapUpModal } from "@/portal/components/conversation/audio/WrapUpModal";
import { ConversationErrorView } from "@/portal/components/conversation/ConversationErrorView";
import { useParticipantConversation } from "@/portal/components/conversation/useParticipantConversation";
import { NotTakingRecordings } from "@/portal/components/NotTakingRecordings";
import { recordingClosed } from "@/portal/components/recordingCap";
import { RefineButtonLabel } from "@/portal/components/refine/RefineButtonLabel";
import { refineMode } from "@/portal/components/refine/refineMode";
import { useRefineActions } from "@/portal/components/refine/useRefineActions";
import { ParticipantSettingsModal } from "@/portal/components/settings/ParticipantSettingsModal";
import { useConversationArtefacts } from "@/portal/components/verify/hooks";
import useChunkedAudioRecorder from "./hooks/useChunkedAudioRecorder";

const CONVERSATION_DELETION_STATUS_CODES = [404, 403, 410];
const REFINE_BUTTON_THRESHOLD_SECONDS = 60;
// Finish waits for the audio with no time limit; past this, say so in
// telemetry. The old upload wait gave up here, so the numbers line up.
const SLOW_FINISH_MS = 30_000;

const wrapUpReasonOf = (r: RecordingRefusal): WrapUpReason =>
	r === "audio_conversation" ? "conversation" : "account";

export const ParticipantConversationAudio = () => {
	const { projectId, conversationId } = useParams();
	const location = useLocation();
	const [isRefineDisabled, setIsRefineDisabled] = useLocalStorage({
		defaultValue: false,
		key: `refine_disabled_${conversationId}`,
	});
	// Held while a reply is written, which ends with this screen. A reload partway
	// would otherwise leave it held for good.
	useEffect(() => setIsRefineDisabled(false), [setIsRefineDisabled]);
	const textModeUrl = `/${projectId}/conversation/${conversationId}/text`;
	const finishUrl = `/${projectId}/conversation/${conversationId}/finish${location.search}`;

	// Check if we're on the verify or refine route
	const isOnVerifyRoute = location.pathname.includes("/verify");
	const isOnRefineRoute = location.pathname.includes("/refine");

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
					if (accepted) keptChunkRef.current = true;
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
		[onRecordingNotice, conversationId],
	);

	// The outbox keeps the audio on the device until the server has it.
	const sink = useMemo(
		() =>
			openChunkSink({
				conversationId: conversationId ?? "",
				source: "PORTAL_AUDIO",
			}),
		[openChunkSink, conversationId],
	);

	// The finish in progress, so Resume can call it off while it still waits
	// on the audio.
	const finishAttemptRef = useRef<{
		pendingAtStart: number;
		startedAt: number;
	} | null>(null);
	// A finish still under way when the screen closes completes, but moves no one.
	const leftRef = useRef(false);
	useEffect(() => {
		leftRef.current = false;
		return () => {
			leftRef.current = true;
		};
	}, []);

	const [scrollTargetRef, isVisible] = useElementOnScreen({
		root: null,
		rootMargin: "-83px",
		threshold: 0.1,
	});

	const [session, dispatch] = useReducer(
		recordingSessionReducer,
		initialRecordingSession,
	);
	const isStopping = isFinishing(session);
	const stoppedRecordingTime = pausedAt(session);
	const conversationDeletedDuringRecording = session.phase === "deleted";
	const [
		refineInfoModalOpened,
		{ open: openRefineInfoModal, close: closeRefineInfoModal },
	] = useDisclosure(false);

	// Connection state comes from the liveness ping below, not a stream of its
	// own. The meter reads it here, and the body reads it through the outlet
	// context.
	const isOnline = useOnlineStatus();
	const { connectionHealthy, reportPing } = usePingConnectionHealth();

	const [
		forcedSettingsOpened,
		{ close: closeForcedSettings, open: openForcedSettings },
	] = useDisclosure(false);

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
		restartRecording,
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

	// What colour the meter runs in. A run that was interrupted is the recording
	// itself failing, so it outranks a connection that has merely gone quiet.
	// The meter escalates to `problem` on its own when no sound arrives at all.
	const meterStatus: RecordingMeterStatus = audioRecorder.hadInterruption
		? "problem"
		: !isOnline || !serverReachable
			? "unhealthy"
			: "healthy";

	// iOS low battery mode fallback: play silent 1-pixel video only when wakelock fails
	useVideoWakeLockFallback({
		isRecording,
		isWakeLockSupported: wakeLock.isSupported,
	});

	// The settings promise to save the audio so far and restart the recording. Only a
	// recording under way restarts; otherwise the next start picks the new mic up.
	const handleMicrophoneDeviceChanged = async () => {
		if (!isRecording && !isStarting) return;
		const at = stoppedRecordingTime ?? recordingTime;
		// Held at its time until the new mic is recording.
		dispatch({ at, type: "stop" });
		dispatch({ type: "resume" });
		const started = await restartRecording(at, Cookies.get("micDeviceId"));
		if (!started) return;
		dispatch({ type: "recordingStarted" });
		wakeLock.hold();
	};

	useWindowEvent("microphoneDeviceChanged", handleMicrophoneDeviceChanged);

	const documentHidden = useDocumentHidden();

	const participantState = deriveParticipantState({
		documentHidden,
		isOnRefineRoute,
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

	// Auto-close refine info modal when threshold is reached. An effect, not a
	// derived `opened`: the recorder's time drops to 0 on stop, which would
	// bring the modal back.
	useEffect(() => {
		if (
			refineInfoModalOpened &&
			recordingTime >= REFINE_BUTTON_THRESHOLD_SECONDS
		) {
			closeRefineInfoModal();
		}
	}, [refineInfoModalOpened, recordingTime, closeRefineInfoModal]);

	const hasApprovedArtefacts = (artefactsQuery.data?.length ?? 0) > 0;
	const effectiveRecordingTime = stoppedRecordingTime ?? recordingTime;
	const shouldVerifyOnFinish =
		!!projectQuery.data?.is_verify_on_finish_enabled &&
		!!projectQuery.data?.is_verify_enabled &&
		// Verify needs AI; at a used-up budget it would open on "Not available right now".
		projectQuery.data?.is_ai_available !== false &&
		!hasApprovedArtefacts &&
		effectiveRecordingTime >= REFINE_BUTTON_THRESHOLD_SECONDS;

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
		// Also calls off a start still waiting on the mic.
		stopRecording();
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
			if (finishAttemptRef.current !== attempt || leftRef.current) return;
			dispatch({ type: "finishSucceeded" });
			navigate(finishUrl);
		} catch (error) {
			console.error("Error finishing conversation:", error);
			if (finishAttemptRef.current !== attempt || leftRef.current) return;
			toast.error(t`Failed to finish conversation. Please try again.`);
			dispatch({ type: "finishFailed" });
		} finally {
			clearTimeout(slow);
			if (finishAttemptRef.current === attempt) finishAttemptRef.current = null;
		}
	};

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
		navigate(`/${projectId}/conversation/${conversationId}/verify`);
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

	const showVerify = projectQuery.data?.is_verify_enabled;
	const showEcho = projectQuery.data?.is_get_reply_enabled;
	const mode = refineMode(projectQuery.data);
	const refine = useRefineActions({
		aiUnavailable: projectQuery.data?.is_ai_available === false,
		conversationId,
		projectId,
	});

	// One feature on: straight to it. Both on, or the one on locked: the choice screen,
	// which says why a locked one cannot open yet.
	const handleRefineClick = () => {
		if (effectiveRecordingTime < REFINE_BUTTON_THRESHOLD_SECONDS) {
			openRefineInfoModal();
			return;
		}
		if (mode === "verify" && refine.goVerify()) return;
		if (mode === "explore" && refine.goExplore()) return;
		navigate(`/${projectId}/conversation/${conversationId}/refine`);
	};

	// Sticky bars in the outlet sit above the footer, which grows while recording.
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);
	const [footerHeight, setFooterHeight] = useState(0);
	useEffect(() => {
		if (!footer || typeof ResizeObserver === "undefined") {
			setFooterHeight(0);
			return;
		}
		const observer = new ResizeObserver(() =>
			setFooterHeight(footer.offsetHeight),
		);
		observer.observe(footer);
		return () => observer.disconnect();
	}, [footer]);

	const takingRecordings = projectQuery.data?.is_taking_recordings;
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
		return (
			<ConversationErrorView
				conversationDeletedDuringRecording={conversationDeletedDuringRecording}
				newConversationLink={newConversationLink}
			/>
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
		return <NotTakingRecordings />;
	}

	// The wrap-up's "everything you recorded is saved" would be false here.
	if (refusedUnsaved) return <NotTakingRecordings />;

	// Recording, or paused partway: behind the stop or interruption modal, or
	// resuming. The timer and the meter show for all of it.
	const inRecording = isRecording || isHeld(session);

	const refineProgress = Math.min(
		(effectiveRecordingTime / REFINE_BUTTON_THRESHOLD_SECONDS) * 100,
		100,
	);

	const remainingTime = Math.max(
		0,
		REFINE_BUTTON_THRESHOLD_SECONDS - Math.floor(effectiveRecordingTime),
	);

	return (
		<Box
			className="container mx-auto flex h-full max-w-2xl flex-col justify-end"
			style={{ "--portal-footer-height": `${footerHeight}px` } as CSSProperties}
		>
			{/* modal for permissions error */}
			<PermissionErrorModal permissionError={permissionError} />

			<S3CheckModal status={s3Status} onReconnect={handleS3Reconnect} />

			{/* modal for stop recording confirmation */}
			<ParticipantSettingsModal
				opened={forcedSettingsOpened}
				onClose={closeForcedSettings}
			/>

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

			<RefineInfoModal
				opened={refineInfoModalOpened}
				onClose={closeRefineInfoModal}
				showVerify={!!showVerify}
				showEcho={!!showEcho}
				remainingSeconds={remainingTime}
			/>

			<RecordingInterruptedModal
				opened={session.phase === "interrupted"}
				isReconnecting={session.phase === "interrupted" && session.reconnecting}
				onReconnect={handleReconnect}
			/>

			<Box className={clsx("relative flex-grow p-4 transition-all")}>
				<Outlet
					context={{
						connectionHealthy: serverReachable,
						recordingTime,
					}}
				/>
				<div ref={scrollTargetRef} />
			</Box>

			{!errored && (
				<Stack
					ref={setFooter}
					bg="var(--app-background)"
					gap="lg"
					className="sticky bottom-0 z-10 w-full border-t p-4"
					style={{ borderColor: "var(--app-rule-color)" }}
				>
					<Group
						justify="center"
						className={`absolute left-1/2 z-50 translate-x-[-50%] bottom-[125%] ${
							isOnVerifyRoute || isOnRefineRoute ? "hidden" : ""
						}`}
					>
						<ScrollToBottomButton
							visible={!isVisible}
							onClick={() =>
								scrollTargetRef.current?.scrollIntoView({ behavior: "smooth" })
							}
						/>
					</Group>

					{/* Paused, the meter stays where it was, still. */}
					{inRecording && (
						<ParticipantRecordingWaveform
							onSilence={openForcedSettings}
							peekAudioLevel={audioRecorder.peekAudioLevel}
							status={meterStatus}
							paused={!isRecording}
						/>
					)}

					<Group justify="space-between">
						{/* Recording time indicator - show when recording OR when stop modal is open OR when interruption modal is open OR resuming */}
						{inRecording && (
							<div {...testId("portal-audio-recording-timer")}>
								<Group justify="center" align="center" gap="xs" mih={50}>
									{/* One slot for either icon, and even digits, so the
									    time holds still as they swap and as it counts. */}
									<span className="flex h-5 w-5 items-center justify-center">
										{isHeld(session) ? (
											<PauseIcon size={20} />
										) : (
											<div
												className="h-4 w-4 animate-pulse rounded-full"
												style={{ background: "var(--app-danger)" }}
											/>
										)}
									</span>
									<Text size="lg" className="tabular-nums">
										{(() => {
											const time = displayTime(session, recordingTime);
											return (
												<>
													{Math.floor(time / 3600) > 0 && (
														<>
															{Math.floor(time / 3600)
																.toString()
																.padStart(2, "0")}
															:
														</>
													)}
													{Math.floor((time % 3600) / 60)
														.toString()
														.padStart(2, "0")}
													:{(time % 60).toString().padStart(2, "0")}
												</>
											);
										})()}
									</Text>
								</Group>
							</div>
						)}

						{!isRecording && !isHeld(session) && (
							<Group className="w-full" wrap="nowrap">
								<Button
									size="lg"
									variant="filled"
									leftSection={<MicrophoneIcon size={20} />}
									onClick={handleStartRecording}
									loading={
										isStarting ||
										s3Status === "checking" ||
										s3Status === "pending"
									}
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
						)}

						{/* ECHO and Stop stay put while paused, behind a modal, and ECHO
						    over the refine and verify screens too, so the bar doesn't
						    rearrange. Stop does nothing until recording resumes; ECHO is
						    disabled on refine and verify, where it would only lead back. */}
						{inRecording && (
							<Group gap="lg">
								{(projectQuery.data?.is_verify_enabled ||
									projectQuery.data?.is_get_reply_enabled) && (
									<Button
										size="lg"
										onClick={handleRefineClick}
										disabled={
											isStopping ||
											isRefineDisabled ||
											isOnRefineRoute ||
											isOnVerifyRoute
										}
										className="relative overflow-hidden"
										variant={
											effectiveRecordingTime < REFINE_BUTTON_THRESHOLD_SECONDS
												? undefined
												: "filled"
										}
										data-mode={mode ?? undefined}
										{...testId("portal-audio-echo-button")}
									>
										{effectiveRecordingTime <
											REFINE_BUTTON_THRESHOLD_SECONDS && (
											<div
												className="absolute bottom-0 left-0 top-0 bg-primary-600/20 transition-all duration-1000 ease-linear"
												style={{ width: `${refineProgress}%` }}
											/>
										)}
										<span className="relative z-10">
											<RefineButtonLabel mode={mode} />
										</span>
									</Button>
								)}
								<Button
									size="lg"
									color="red"
									onClick={handleStopRecording}
									disabled={isStopping}
									className={
										!chunks?.data ||
										chunks.data.length === 0 ||
										!projectQuery.data?.is_get_reply_enabled
											? "px-7 md:px-10"
											: ""
									}
									leftSection={
										<StopIcon size={20} className="hidden md:block" />
									}
									{...testId("portal-audio-stop-button")}
								>
									<Trans id="participant.button.stop">Stop</Trans>
								</Button>
							</Group>
						)}
					</Group>
				</Stack>
			)}
		</Box>
	);
};
