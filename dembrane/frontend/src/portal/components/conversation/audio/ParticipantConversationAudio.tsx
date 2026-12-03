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
	useEffect,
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
import { useUploadConversationChunk } from "@/portal/components/conversation/audio/hooks/useUploadConversationChunk";
import { NotTakingRecordings } from "../../NotTakingRecordings";
import { recordingClosed } from "../../recordingCap";
import { RefineButtonLabel } from "../../refine/RefineButtonLabel";
import { refineMode } from "../../refine/refineMode";
import { useRefineActions } from "../../refine/useRefineActions";
import { ParticipantSettingsModal } from "../../settings/ParticipantSettingsModal";
import { useConversationArtefacts, useReceipt } from "../../verify/hooks";
import { finishUnlocked } from "../../verify/receiptRules";
import { ConversationErrorView } from "../ConversationErrorView";
import { useParticipantConversation } from "../useParticipantConversation";
import useChunkedAudioRecorder from "./hooks/useChunkedAudioRecorder";
import { useMonitorBeacon } from "./hooks/useMonitorBeacon";
import { usePendingUploads } from "./hooks/usePendingUploads";
import { usePingConnectionHealth } from "./hooks/usePingConnectionHealth";
import { useRecordingLimit } from "./hooks/useRecordingLimit";
import {
	captureInterruptionError,
	captureRecordingInterrupted,
	useRecordingTelemetry,
} from "./hooks/useRecordingTelemetry";
import { useRecordingWakeLock } from "./hooks/useRecordingWakeLock";
import { useS3ConnectivityCheck } from "./hooks/useS3ConnectivityCheck";
import type { AudioOutletContext } from "./outletContext";
import type { RecordingMeterStatus } from "./ParticipantRecordingWaveform";
import { ParticipantRecordingWaveform } from "./ParticipantRecordingWaveform";
import { PermissionErrorModal } from "./PermissionErrorModal";
import { deriveParticipantState } from "./participantState";
import { RecordingInterruptedModal } from "./RecordingInterruptedModal";
import { RefineInfoModal } from "./RefineInfoModal";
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
const REFINE_BUTTON_THRESHOLD_SECONDS = 60;

const wrapUpReasonOf = (r: RecordingRefusal): WrapUpReason =>
	r === "audio_conversation" ? "conversation" : "account";

export const ParticipantConversationAudio = () => {
	const { projectId, conversationId } = useParams();
	const location = useLocation();
	const [isRefineDisabled] = useLocalStorage({
		defaultValue: false,
		key: `refine_disabled_${conversationId}`,
	});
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
	// Set after the recorder exists; upload callbacks reach it through this ref.
	const wrapUpRef = useRef<((reason: WrapUpReason) => void) | null>(null);
	// Whether this page kept any chunk; a budget refusal before one means nothing was saved.
	const keptChunkRef = useRef(false);
	const [refusedUnsaved, setRefusedUnsaved] = useState(false);
	// Chunks on their way to the server, by the ISO timestamp the confirm call carries.
	// A flush hands Verify the last one, to wait until the server has it.
	const landingsRef = useRef(
		new Map<string, { resolve: () => void; reject: (error: Error) => void }>(),
	);
	const lastChunkRef = useRef<{ until: string; landed: Promise<void> } | null>(
		null,
	);
	const settleLanding = (until: string, kept: boolean) => {
		const landing = landingsRef.current.get(until);
		if (!landing) return;
		landingsRef.current.delete(until);
		if (kept) landing.resolve();
		else landing.reject(new Error("The chunk did not reach the server"));
	};
	const uploadChunkMutation = useUploadConversationChunk({
		onChunkAccepted: ({ timestamp }) => {
			keptChunkRef.current = true;
			settleLanding(timestamp, true);
		},
		onChunkFailed: ({ timestamp }) => settleLanding(timestamp, false),
		onRecordingStop: (r, accepted) => {
			if (accepted) keptChunkRef.current = true;
			else if (r === "ai_budget" && !keptChunkRef.current)
				setRefusedUnsaved(true);
			wrapUpRef.current?.(wrapUpReasonOf(r));
		},
	});
	const artefactsQuery = useConversationArtefacts(conversationId);
	const receiptQuery = useReceipt(
		conversationId,
		!!projectQuery.data?.is_verify_enabled,
	);
	const pendingUploads = usePendingUploads();

	const onChunk = (chunk: Blob) => {
		const timestamp = new Date();
		const until = timestamp.toISOString();
		const landed = new Promise<void>((resolve, reject) => {
			landingsRef.current.set(until, { reject, resolve });
		});
		// Most chunks are never waited on; a refused one must not surface as unhandled.
		landed.catch(() => {});
		lastChunkRef.current = { landed, until };
		const upload = uploadChunkMutation.mutateAsync({
			chunk,
			conversationId: conversationId ?? "",
			runFinishHook: false,
			source: "PORTAL_AUDIO",
			timestamp,
		});
		upload.catch(() => settleLanding(until, false));
		pendingUploads.track(upload);
	};

	// Before leaving the screen. Gives up after 30s rather than strand the
	// participant, and records that some audio may not have landed.
	const waitForPendingUploads = async (context: "finish" | "reconnect") => {
		if ((await pendingUploads.waitForAll()) === "done") return;
		console.warn("Upload wait timeout reached, proceeding anyway");
		posthog.capture("portal_uploads_incomplete_on_finish", {
			context,
			conversation_id: conversationId,
			pending_uploads: pendingUploads.count(),
			project_id: projectId,
		});
	};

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
		onChunk,
		onRecordingInterrupted: () => onRecordingInterruptedRef.current?.(),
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

	// What colour the meter runs in. A run that was interrupted is the recording
	// itself failing, so it outranks a connection that has merely gone quiet.
	// The meter escalates to `problem` on its own when no sound arrives at all.
	const meterStatus: RecordingMeterStatus = audioRecorder.hadInterruption
		? "problem"
		: !isOnline || !connectionHealthy
			? "unhealthy"
			: "healthy";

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
		pendingUploadCount: pendingUploads.count,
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

	const verified =
		(artefactsQuery.data ?? []).some((a) => a.key !== "receipt") ||
		finishUnlocked(receiptQuery.data);
	const effectiveRecordingTime = stoppedRecordingTime ?? recordingTime;
	const shouldVerifyOnFinish =
		!!projectQuery.data?.is_verify_on_finish_enabled &&
		!!projectQuery.data?.is_verify_enabled &&
		// Verify needs AI; at a used-up budget it would open on "Not available right now".
		projectQuery.data?.is_ai_available !== false &&
		!verified &&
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

	const handleConfirmFinish = async () => {
		dispatch({ type: "finishStarted" });
		try {
			stopRecording();
			// Release wakelock when finishing
			wakeLock.release();

			await waitForPendingUploads("finish");

			await finish();
			dispatch({ type: "finishSucceeded" });
			navigate(finishUrl);
		} catch (error) {
			console.error("Error finishing conversation:", error);
			toast.error(t`Failed to finish conversation. Please try again.`);
			dispatch({ type: "finishFailed" });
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
		navigate(`/${projectId}/conversation/${conversationId}/verify`, {
			state: { fresh: true },
		});
	};

	// Handler for reconnect button - waits for uploads, reports error, then reloads
	const handleReconnect = async () => {
		dispatch({ type: "reconnectStarted" });
		try {
			await waitForPendingUploads("reconnect");

			if (audioRecorder.hadInterruption) {
				captureInterruptionError({
					chunkHistory: audioRecorder.getChunkHistory(),
					conversationId,
					projectId,
					recordingTime: interruptedAt ?? 0,
				});
			}

			window.location.reload();
		} catch (_error) {
			toast.error(t`Failed to reconnect. Please try reloading the page.`);
			dispatch({ type: "reconnectFailed" });
		}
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
	if (loadState === "failed" || conversationDeletedDuringRecording) {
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
				isUploading={uploadChunkMutation.isPending}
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
				isUploading={uploadChunkMutation.isPending}
				isReconnecting={session.phase === "interrupted" && session.reconnecting}
				onReconnect={handleReconnect}
			/>

			<Box className={clsx("relative flex-grow p-4 transition-all")}>
				<Outlet
					context={
						{
							connectionHealthy,
							finishRecording,
							flushAudio,
							isFinishing: isStopping,
							isRecording,
							recordingTime,
							speechMs: audioRecorder.speechMs,
						} satisfies AudioOutletContext
					}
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
