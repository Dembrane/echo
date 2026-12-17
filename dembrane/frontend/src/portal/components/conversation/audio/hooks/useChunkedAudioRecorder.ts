import { useCallback, useEffect, useRef, useState } from "react";
import audioAlertSound from "@/assets/audio-alert.mp3";

// Minimum chunk size in bytes - chunks smaller than this are considered suspicious
const MIN_CHUNK_SIZE_BYTES = 1024; // 1KB
/** The recorder hands over audio this often, so a crash loses at most this much. */
const SLICE_MS = 1000;
/** A flush never cuts a chunk younger than this: two slivers in a row read as an interruption. */
export const MIN_FLUSH_AGE_MS = 2000;
/** RMS above which a meter sample counts towards speechMs. */
export const SPEECH_RMS = 0.02;
/** Meter cadence: matches the 55 ms LiveSpline scroll so every tick gets a fresh reading. */
const SAMPLE_MS = 50;

type ChunkInfo = {
	size: number;
	timestamp: number;
};

/** Where the recorder writes each chunk's audio as it records. */
export type ChunkSink = {
	/** Opens one chunk: one MediaRecorder, so one playable file. */
	begin: (mimeType: string) => ChunkWriter;
};

export type ChunkWriter = {
	/** Each slice, in the order recorded. */
	append: (slice: Blob) => void;
	/** The chunk is good: its slices become one chunk to send. */
	seal: (cutAt?: Date) => Promise<void>;
	/** The chunk holds no audio worth sending. */
	discard: () => Promise<void>;
};

type UseAudioRecorderOptions = {
	sink: ChunkSink;
	onRecordingInterrupted?: () => void;
	deviceId?: string;
	mimeType?: string;
	timeslice?: number;
	debug?: boolean;
};

type UseAudioRecorderResult = {
	/** Resolves true only when recording actually started. */
	startRecording: (initialTime?: number) => Promise<boolean>;
	/** Resolves once the recorder has handed over its last chunk. */
	stopRecording: () => Promise<void>;
	pauseRecording: () => void;
	resumeRecording: () => void;
	isRecording: boolean;
	/** True while startRecording is awaiting mic permission / stream setup. */
	isStarting: boolean;
	isPaused: boolean;
	recordingTime: number;
	errored:
		| boolean
		| {
				message: string;
		  };
	loading: boolean;
	permissionError: string | null;
	hadInterruption: boolean;
	getChunkHistory: () => ChunkInfo[];
	/** Current mic input level in [0, 1] (RMS). 0 when not actively recording
	 * or when the meter is unavailable. Read-only — never affects capture.
	 *
	 * Reading it resets the accumulated peak, so it belongs to the liveness
	 * beacon alone. Anything that only wants to draw the level reads
	 * `peekAudioLevel` instead. */
	getAudioLevel: () => number;
	/** The most recent sampled RMS in [0, 1], without resetting anything.
	 * Safe for any number of readers: the waveform uses this. */
	peekAudioLevel: () => number;
	/** The live spectrum of the voice band (about 80 Hz to 4 kHz), one byte per FFT bin,
	 * 0 to 255 on a decibel scale. Read into one reused buffer, so the caller must not keep
	 * it across frames. Null when not actively recording or when the meter is unavailable. */
	getFrequencyData: () => Uint8Array | null;
	/** Cuts the running chunk now, through the ordinary stop-and-restart path. True once the
	 * cut chunk was handed to the outbox; false when nothing was cut (not recording, paused,
	 * or a chunk under 1 KB). Two calls during one cut share it. */
	flushChunk: () => Promise<boolean>;
	/** Milliseconds of sound above SPEECH_RMS since the recorder started. Only goes up.
	 * Null when there is no meter. */
	speechMs: () => number | null;
};

const preferredMimeTypes = ["audio/webm", "audio/wav", "video/mp4"];

export const getSupportedMimeType = () => {
	for (const mimeType of preferredMimeTypes) {
		if (MediaRecorder.isTypeSupported(mimeType)) {
			return mimeType;
		}
	}
	return "audio/webm";
};

const defaultMimeType = getSupportedMimeType();
const useChunkedAudioRecorder = ({
	sink,
	onRecordingInterrupted,
	deviceId,
	mimeType = defaultMimeType,
	timeslice = 30000, // 30 sec
	debug = false,
}: UseAudioRecorderOptions): UseAudioRecorderResult => {
	const [isRecording, setIsRecording] = useState(false);
	const [isStarting, setIsStarting] = useState(false);
	const [isPaused, setIsPaused] = useState(false);
	const [userPaused, setUserPaused] = useState(false);

	const isRecordingRef = useRef(isRecording);
	// Re-entrancy latch: isRecording only flips after getUserMedia resolves, so
	// without this a second click during the mic prompt leaks a stream + interval.
	const startingRef = useRef(false);
	// bumped by stopRecording to cancel a start still awaiting the mic prompt
	const startTokenRef = useRef(0);
	const isPausedRef = useRef(isPaused);
	const userPausedRef = useRef(userPaused);

	const [recordingTime, setRecordingTime] = useState(0);
	const streamRef = useRef<MediaStream | null>(null);
	const mediaRecorderRef = useRef<MediaRecorder | null>(null);
	const intervalRef = useRef<NodeJS.Timeout | null>(null);
	const startRecordingIntervalRef = useRef<NodeJS.Timeout | null>(null);

	const audioContextRef = useRef<AudioContext | null>(null);
	const audioProcessorRef = useRef<AudioWorkletNode | null>(null);

	// Read-only VU meter: a passive AnalyserNode tap on the mic stream. It lives
	// on its own AudioContext and is never connected to output, so it cannot
	// disturb capture. Sampled by the host monitor (via the liveness beacon) to
	// prove audio is really flowing and to catch a silent/muted mic.
	const meterCtxRef = useRef<AudioContext | null>(null);
	const meterSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
	const analyserRef = useRef<AnalyserNode | null>(null);
	const meterBufferRef = useRef<Uint8Array | null>(null);
	// The analyser's spectrum, and a view on its voice band that getFrequencyData returns.
	const frequencyBufferRef = useRef<Uint8Array | null>(null);
	const voiceBandRef = useRef<Uint8Array | null>(null);
	const peakLevelRef = useRef(0);
	// The same sample, kept un-reset so drawing the meter cannot starve the
	// beacon of the peak it is about to read.
	const instantLevelRef = useRef(0);
	const speechMsRef = useRef(0);

	// WebKit can suspend the analyser independently of MediaRecorder. Never wait
	// for resume to settle: a refusal or a blocked gesture must not block capture.
	const resumeMeter = useCallback(() => {
		const ctx = meterCtxRef.current;
		if (
			!ctx ||
			document.hidden ||
			ctx.state === "running" ||
			ctx.state === "closed"
		)
			return;
		try {
			void ctx.resume().catch(() => {});
		} catch {
			/* The meter is optional. */
		}
	}, []);
	const closeMeter = useCallback(() => {
		meterSourceRef.current?.disconnect();
		meterSourceRef.current = null;
		const ctx = meterCtxRef.current;
		if (ctx && ctx.state !== "closed")
			void Promise.resolve(ctx.close()).catch(() => {});
		meterCtxRef.current = null;
		analyserRef.current = null;
		meterBufferRef.current = null;
		frequencyBufferRef.current = null;
		voiceBandRef.current = null;
		peakLevelRef.current = 0;
		instantLevelRef.current = 0;
	}, []);

	useEffect(() => {
		if (!isRecording || isPaused) return;
		const wake = () => resumeMeter();
		document.addEventListener("visibilitychange", wake);
		window.addEventListener("pageshow", wake);
		// If returning to the tab was insufficient, the next tap is a user gesture.
		document.addEventListener("pointerdown", wake, true);
		document.addEventListener("keydown", wake, true);
		return () => {
			document.removeEventListener("visibilitychange", wake);
			window.removeEventListener("pageshow", wake);
			document.removeEventListener("pointerdown", wake, true);
			document.removeEventListener("keydown", wake, true);
		};
	}, [isRecording, isPaused, resumeMeter]);

	// Flush: when the running chunk started, who waits for the next cut, and a cut put off
	// until the chunk is MIN_FLUSH_AGE_MS old.
	const chunkStartedAtRef = useRef(0);
	const flushWaitersRef = useRef<((cut: boolean) => void)[]>([]);
	const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// We create and "unlock" the Audio element during user gesture (startRecording),
	// then reuse it for playback later when interruption is detected.
	const audioAlertRef = useRef<HTMLAudioElement | null>(null);

	const [permissionError, setPermissionError] = useState<string | null>(null);

	// Suspicious chunk tracking for iOS interruption detection
	const suspiciousChunkCountRef = useRef(0);
	const hadConsecutiveSuspiciousChunksRef = useRef(false);
	const chunkHistoryRef = useRef<ChunkInfo[]>([]);
	const hasCalledInterruptionCallbackRef = useRef(false);

	const log = (...args: unknown[]) => {
		if (debug) {
			console.log(...args);
		}
	};

	useEffect(() => {
		// for syncing
		isRecordingRef.current = isRecording;
		isPausedRef.current = isPaused;
		userPausedRef.current = userPaused;
	}, [isRecording, isPaused, userPaused]);

	// Sample the mic RMS frequently and accumulate the window max; the beacon
	// reads and resets it via getAudioLevel. Gated on recording state.
	useEffect(() => {
		const id = setInterval(() => {
			const analyser = analyserRef.current;
			const buffer = meterBufferRef.current;
			if (
				!analyser ||
				meterCtxRef.current?.state !== "running" ||
				!buffer ||
				!isRecordingRef.current ||
				isPausedRef.current
			) {
				peakLevelRef.current = 0;
				instantLevelRef.current = 0;
				return;
			}
			try {
				analyser.getByteTimeDomainData(buffer);
				let sumSquares = 0;
				for (let i = 0; i < buffer.length; i++) {
					const v = (buffer[i] - 128) / 128;
					sumSquares += v * v;
				}
				const instant = Math.sqrt(sumSquares / buffer.length);
				peakLevelRef.current = Math.max(instant, peakLevelRef.current);
				instantLevelRef.current = instant;
				if (instant > SPEECH_RMS) speechMsRef.current += SAMPLE_MS;
			} catch {
				peakLevelRef.current = 0;
				instantLevelRef.current = 0;
			}
		}, SAMPLE_MS);
		return () => clearInterval(id);
	}, []);

	useEffect(() => {
		return () => {
			startTokenRef.current += 1;
			if (streamRef.current) {
				streamRef.current.getTracks().forEach((track) => {
					track.stop();
				});
			}
			if (audioContextRef.current) {
				audioContextRef.current.close();
				audioContextRef.current = null;
			}
			closeMeter();
			// Clean up audio alert element
			if (audioAlertRef.current) {
				audioAlertRef.current.pause();
				audioAlertRef.current = null;
			}
		};
	}, [closeMeter]);

	const updateRecordingTime = useCallback(() => {
		setRecordingTime((prev) => prev + 1);
	}, []);

	const chunkBufferRef = useRef<Blob[]>([]);
	// The recorder hands over its last chunk in onstop, a moment after stop().
	const handedOverRef = useRef<Promise<void>>(Promise.resolve());

	/** Settles every flush waiting on this cut. Any cut serves them, a timer's too. */
	const settleFlush = (cut: boolean) => {
		if (flushTimerRef.current) {
			clearTimeout(flushTimerRef.current);
			flushTimerRef.current = null;
		}
		const waiters = flushWaitersRef.current;
		flushWaitersRef.current = [];
		for (const resolve of waiters) resolve(cut);
	};

	// The timer that ends a chunk every `timeslice`. The recorder's onstop starts the next
	// one. A flush restarts it, so the timer does not cut a sliver right after.
	const startChunkInterval = () => {
		if (startRecordingIntervalRef.current)
			clearInterval(startRecordingIntervalRef.current);
		startRecordingIntervalRef.current = setInterval(() => {
			log("Checking if MediaRecorder should be stopped");
			if (mediaRecorderRef.current?.state === "recording") {
				log("attempting to Stop recording chunk");
				mediaRecorderRef.current.stop();
			}
		}, timeslice);
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies: needs to be looked at
	const startRecordingChunk = useCallback(() => {
		log("startRecordingChunk", {
			isRecording,
			mediaRecorderRefState: mediaRecorderRef.current?.state,
		});
		if (!streamRef.current) {
			log("startRecordingChunk: no stream found");
			return;
		}

		// Ensure that any previous MediaRecorder instance is stopped before creating a new one
		// A restart runs from onstop, where that recorder is already inactive, and
		// stop() on an inactive recorder throws in some browsers.
		if (mediaRecorderRef.current) {
			log("startRecordingChunk: stopping previous MediaRecorder instance");
			if (mediaRecorderRef.current.state !== "inactive") {
				mediaRecorderRef.current.stop();
			}
			mediaRecorderRef.current = null;
		}

		log("startRecordingChunk: creating new MediaRecorder instance");
		const recorder = new MediaRecorder(streamRef.current, {
			mimeType: MediaRecorder.isTypeSupported(mimeType)
				? mimeType
				: "audio/webm",
		});
		mediaRecorderRef.current = recorder;
		// Each chunk is still one recorder's file, written a slice at a time.
		recorder.start(SLICE_MS);
		chunkStartedAtRef.current = Date.now();
		const writer = sink.begin(mimeType);

		recorder.ondataavailable = (event) => {
			log("ondataavailable", event.data.size, "bytes");
			if (event.data.size > 0) {
				chunkBufferRef.current.push(event.data);
				writer.append(event.data);
			}
		};

		const reportInterruption = () => {
			hadConsecutiveSuspiciousChunksRef.current = true;
			hasCalledInterruptionCallbackRef.current = true;

			// Play notification sound for interruption using pre-unlocked audio
			if (audioAlertRef.current) {
				audioAlertRef.current.muted = false;
				audioAlertRef.current.currentTime = 0;
				audioAlertRef.current.play().catch((error) => {
					console.error("Failed to play notification sound:", error);
				});
			}

			chunkBufferRef.current = [];
			settleFlush(false);
			onRecordingInterrupted?.();
		};

		// The mic track can end between chunks (a phone call, or another app
		// takes the device), and then start() throws. Nothing catches a throw
		// inside onstop: capture stops, but the UI still shows recording. End the
		// session as an interruption, so the participant gets the alert.
		const restartChunk = () => {
			try {
				startRecordingChunk();
			} catch (error) {
				console.error("Failed to restart recording chunk", error);
				mediaRecorderRef.current = null;
				if (!hasCalledInterruptionCallbackRef.current) {
					reportInterruption();
				}
			}
		};

		const onStop = () => {
			log("MediaRecorder stopped");
			const chunkSize = chunkBufferRef.current.reduce(
				(bytes, slice) => bytes + slice.size,
				0,
			);

			// Track chunk history for interruption reporting
			chunkHistoryRef.current.push({
				size: chunkSize,
				timestamp: Date.now(),
			});

			// Check if this is a suspicious chunk (< 1KB)
			if (chunkSize < MIN_CHUNK_SIZE_BYTES) {
				suspiciousChunkCountRef.current++;
				void writer.discard();

				// If 2 consecutive suspicious chunks, recording has failed
				if (
					suspiciousChunkCountRef.current >= 2 &&
					!hasCalledInterruptionCallbackRef.current
				) {
					// Don't upload suspicious chunk, don't restart recording
					reportInterruption();
					return;
				}

				// First suspicious chunk - don't upload it, but continue recording
				chunkBufferRef.current = [];
				settleFlush(false);
				restartChunk();
				return;
			}

			// Good chunk - reset suspicious counter and upload
			suspiciousChunkCountRef.current = 0;
			void writer.seal();
			settleFlush(true);

			// flush the buffer and restart
			chunkBufferRef.current = [];
			restartChunk();
		};
		// A flush or timer may already have stopped this recorder. Finish must still
		// wait for its asynchronous final slice to reach the outbox.
		handedOverRef.current = new Promise((resolve) => {
			recorder.onstop = () => {
				try {
					onStop();
				} finally {
					resolve();
				}
			};
		});
	}, [isRecording]);

	const startRecording = async (initialTime = 0): Promise<boolean> => {
		if (startingRef.current || isRecordingRef.current) {
			log("startRecording: already starting or recording, ignoring");
			return false;
		}
		startingRef.current = true;
		const startToken = ++startTokenRef.current;
		setIsStarting(true);
		let acquiredStream: MediaStream | null = null;

		try {
			log("Requesting access to the microphone...");

			// We create the Audio element, load it, and play+pause silently to unlock it.
			// This allows programmatic playback later when interruption is detected.
			if (!audioAlertRef.current) {
				const audio = new Audio(audioAlertSound);
				audio.load();
				// Mute before playing to unlock silently on iOS
				audio.muted = true;
				audio
					.play()
					.then(() => {
						audio.pause();
						audio.currentTime = 0;
					})
					.catch(() => {
						// Ignore errors - audio will still work on desktop
					});
				audioAlertRef.current = audio;
			}

			// Create and unlock Web Audio in the original tap, before the async
			// permission prompt consumes the browser's user activation.
			try {
				const AudioCtx =
					window.AudioContext ||
					(window as unknown as { webkitAudioContext?: typeof AudioContext })
						.webkitAudioContext;
				if (AudioCtx) {
					meterCtxRef.current = new AudioCtx();
					resumeMeter();
				}
			} catch (error) {
				log("VU meter unavailable", error);
			}

			const audioConstraint = deviceId
				? { deviceId: { exact: deviceId } }
				: true;
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: audioConstraint,
			});
			acquiredStream = stream;

			if (startToken !== startTokenRef.current) {
				log("startRecording: stopped while awaiting mic access, bailing");
				stream.getTracks().forEach((track) => {
					track.stop();
				});
				return false;
			}

			if (!navigator.mediaDevices?.enumerateDevices) {
				log("enumerateDevices() not supported.");
			} else if (debug) {
				// List cameras and microphones (debug only - device labels are
				// semi-identifying and must never log unconditionally in production).
				navigator.mediaDevices
					.enumerateDevices()
					.then((devices) => {
						devices.forEach((device) => {
							log(`${device.kind}: ${device.label} id = ${device.deviceId}`);
						});
					})
					.catch((err) => {
						console.error(`${err.name}: ${err.message}`);
					});
			}

			streamRef.current = stream;
			log("Access to microphone granted.", { stream });

			// The analyser only observes the stream and has no path to the speakers.
			try {
				const meterCtx = meterCtxRef.current;
				if (meterCtx) {
					resumeMeter();
					const source = meterCtx.createMediaStreamSource(stream);
					const analyser = meterCtx.createAnalyser();
					analyser.fftSize = 256;
					source.connect(analyser);
					meterSourceRef.current = source;
					analyserRef.current = analyser;
					meterBufferRef.current = new Uint8Array(analyser.frequencyBinCount);
					const spectrum = new Uint8Array(analyser.frequencyBinCount);
					const binHz = meterCtx.sampleRate / analyser.fftSize;
					frequencyBufferRef.current = spectrum;
					voiceBandRef.current = spectrum.subarray(
						Math.max(1, Math.floor(80 / binHz)),
						Math.min(spectrum.length, Math.ceil(4000 / binHz) + 1),
					);
				}
			} catch (error) {
				closeMeter();
				log("VU meter setup failed (non-fatal)", error);
			}

			log("Creating MediaRecorder instance");

			// Reset suspicious chunk tracking for new recording session
			suspiciousChunkCountRef.current = 0;
			hadConsecutiveSuspiciousChunksRef.current = false;
			chunkHistoryRef.current = [];
			hasCalledInterruptionCallbackRef.current = false;

			// synchronous so the re-entrancy guard closes before startingRef clears
			isRecordingRef.current = true;
			setIsRecording(true);
			setIsPaused(false);
			setUserPaused(false);
			setRecordingTime(initialTime);
			startRecordingChunk();

			startChunkInterval();

			if (intervalRef.current) {
				clearInterval(intervalRef.current);
			}
			intervalRef.current = setInterval(updateRecordingTime, 1000);
			return true;
		} catch (error) {
			console.error("Error accessing audio stream", error);
			setPermissionError("Error accessing audio stream");
			// the ref must be reset too: React batches true -> false into a no-op,
			// so the sync effect never fires and the guard would swallow every retry
			isRecordingRef.current = false;
			setIsRecording(false);
			// release the mic; a failed start must not leave tracks live
			const stream = streamRef.current ?? acquiredStream;
			stream?.getTracks().forEach((track) => {
				track.stop();
			});
			streamRef.current = null;
			// drop a half-started recorder: the next attempt calls stop() on it,
			// which throws InvalidStateError while inactive and fails every retry
			if (mediaRecorderRef.current) {
				try {
					mediaRecorderRef.current.stop();
				} catch {
					// already inactive
				}
				mediaRecorderRef.current = null;
			}
			closeMeter();
			return false;
		} finally {
			startingRef.current = false;
			setIsStarting(false);
		}
	};

	const stopRecording = () => {
		startTokenRef.current += 1;
		isRecordingRef.current = false;
		const recorder = mediaRecorderRef.current;
		if (recorder && recorder.state !== "inactive") recorder.stop();
		setIsRecording(false);
		setIsPaused(false);
		setUserPaused(false);
		if (intervalRef.current) {
			clearInterval(intervalRef.current);
		}
		setRecordingTime(0);
		if (startRecordingIntervalRef.current)
			clearInterval(startRecordingIntervalRef.current);
		// remove the worker
		audioProcessorRef.current?.disconnect();
		audioProcessorRef.current = null;
		// close the audio context
		audioContextRef.current?.close();
		audioContextRef.current = null;
		closeMeter();
		streamRef.current?.getTracks().forEach((track) => {
			track.stop();
		});
		streamRef.current = null;
		// A second stop while the first is still handing over waits on the same chunk.
		return handedOverRef.current;
	};

	const pauseRecording = () => {
		if (
			mediaRecorderRef.current &&
			mediaRecorderRef.current.state === "recording"
		) {
			mediaRecorderRef.current.pause();
			setIsPaused(true);
			if (intervalRef.current) {
				clearInterval(intervalRef.current);
			}
		}
	};

	const userPauseRecording = () => {
		pauseRecording();
		setUserPaused(true);
	};

	const resumeRecording = () => {
		if (
			mediaRecorderRef.current &&
			mediaRecorderRef.current.state === "paused"
		) {
			resumeMeter();
			mediaRecorderRef.current.resume();
			if (intervalRef.current) {
				clearInterval(intervalRef.current);
			}
			intervalRef.current = setInterval(updateRecordingTime, 1000);
			setIsPaused(false);
			setUserPaused(false);
		}
	};

	const userResumeRecording = () => {
		resumeRecording();
		setUserPaused(false);
	};

	// Current mic input level in [0, 1], the RMS of the time-domain waveform.
	// Returns 0 when not actively recording or when the meter is unavailable.
	// Returns the loudest RMS since the last read, then resets, so each beacon
	// reflects the peak over its own window (not one instant that may be a gap).
	const getAudioLevel = useCallback((): number => {
		if (!isRecordingRef.current || isPausedRef.current) return 0;
		const peak = peakLevelRef.current;
		peakLevelRef.current = 0;
		return peak;
	}, []);

	const peekAudioLevel = useCallback((): number => {
		if (!isRecordingRef.current || isPausedRef.current) return 0;
		return instantLevelRef.current;
	}, []);

	const getFrequencyData = useCallback((): Uint8Array | null => {
		const analyser = analyserRef.current;
		const spectrum = frequencyBufferRef.current;
		if (
			!analyser ||
			meterCtxRef.current?.state !== "running" ||
			!spectrum ||
			!isRecordingRef.current ||
			isPausedRef.current
		)
			return null;
		try {
			analyser.getByteFrequencyData(spectrum);
		} catch {
			return null;
		}
		return voiceBandRef.current;
	}, []);

	const speechMs = useCallback(
		(): number | null =>
			analyserRef.current && meterCtxRef.current?.state === "running"
				? speechMsRef.current
				: null,
		[],
	);

	// The cut a flush asked for: the timer's own path, stop() then onstop hands the chunk
	// over and starts the next one.
	const cutForFlush = () => {
		flushTimerRef.current = null;
		const recorder = mediaRecorderRef.current;
		// A cut already under way (a timer's, or stopRecording's) settles the waiters.
		if (recorder?.state === "inactive" && isRecordingRef.current) return;
		if (!isRecordingRef.current || recorder?.state !== "recording") {
			settleFlush(false);
			return;
		}
		startChunkInterval();
		recorder.stop();
	};

	const flushChunk = (): Promise<boolean> => {
		const recorder = mediaRecorderRef.current;
		if (
			!isRecordingRef.current ||
			isPausedRef.current ||
			!recorder ||
			recorder.state === "paused"
		) {
			return Promise.resolve(false);
		}
		return new Promise<boolean>((resolve) => {
			const joining =
				flushWaitersRef.current.length > 0 || recorder.state === "inactive";
			flushWaitersRef.current.push(resolve);
			if (joining) return;
			const age = Date.now() - chunkStartedAtRef.current;
			if (age >= MIN_FLUSH_AGE_MS) cutForFlush();
			else
				flushTimerRef.current = setTimeout(cutForFlush, MIN_FLUSH_AGE_MS - age);
		});
	};

	return {
		errored: false,
		flushChunk,
		getAudioLevel,
		getChunkHistory: () => chunkHistoryRef.current,
		getFrequencyData,
		hadInterruption: hadConsecutiveSuspiciousChunksRef.current,
		isPaused,
		isRecording,
		isStarting,
		loading: false,
		pauseRecording: userPauseRecording,
		peekAudioLevel,
		permissionError,
		recordingTime,
		resumeRecording: userResumeRecording,
		speechMs,
		startRecording,
		stopRecording,
	};
};

export default useChunkedAudioRecorder;
