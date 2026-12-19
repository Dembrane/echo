// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** jsdom has no MediaRecorder and no Audio playback. The hook module reads
 * MediaRecorder at import time, so both fakes have to exist before the import
 * below runs. */
const { getUserMedia, recorderFailure, recorders } = vi.hoisted(() => {
	// lets a test simulate an unsupported-mimeType constructor throw (Safari)
	// or a start() that throws after the ref was already assigned
	// chunkBytes: what each stopped recorder hands over (0: nothing, a suspicious chunk)
	const recorderFailure = {
		chunkBytes: 0,
		failNextConstruct: false,
		failNextStart: false,
	};

	const recorders: FakeMediaRecorder[] = [];

	class FakeMediaRecorder {
		static isTypeSupported = () => true;
		state: "inactive" | "recording" | "paused" = "inactive";
		timeslice: number | undefined;
		ondataavailable: ((event: { data: Blob }) => void) | null = null;
		onstop: (() => void) | null = null;
		constructor(
			public stream: MediaStream,
			public options?: MediaRecorderOptions,
		) {
			if (recorderFailure.failNextConstruct) {
				recorderFailure.failNextConstruct = false;
				throw new Error("mimeType not supported");
			}
			recorders.push(this);
		}
		start(timeslice?: number) {
			if (recorderFailure.failNextStart) {
				recorderFailure.failNextStart = false;
				throw new Error("start failed");
			}
			this.timeslice = timeslice;
			this.state = "recording";
		}
		stop() {
			// browsers throw InvalidStateError when stopping an inactive recorder
			if (this.state === "inactive") {
				throw new DOMException("recorder is inactive", "InvalidStateError");
			}
			this.state = "inactive";
			if (recorderFailure.chunkBytes > 0)
				this.ondataavailable?.({
					data: new Blob([new Uint8Array(recorderFailure.chunkBytes)]),
				});
			// browsers fire onstop asynchronously, after the caller has swapped
			// in the next recorder
			queueMicrotask(() => this.onstop?.());
		}
	}

	class FakeAudio {
		muted = false;
		currentTime = 0;
		load() {}
		pause() {}
		play() {
			return Promise.resolve();
		}
	}

	const getUserMedia = vi.fn();

	vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
	vi.stubGlobal("Audio", FakeAudio);
	Object.defineProperty(globalThis.navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia },
	});

	return { getUserMedia, recorderFailure, recorders };
});

import useChunkedAudioRecorder, {
	type ChunkSink,
} from "./useChunkedAudioRecorder";

const track = { stop: vi.fn() };
const fakeStream = { getTracks: () => [track] } as unknown as MediaStream;

/** A sink that logs what the recorder writes to it, in order. */
const loggingSink = () => {
	const log: string[] = [];
	const sink: ChunkSink = {
		begin: () => {
			log.push("begin");
			return {
				append: (slice) => {
					log.push(`append ${slice.size}`);
				},
				discard: async () => {
					log.push("discard");
				},
				seal: async () => {
					log.push("seal");
				},
			};
		},
	};
	return { log, sink };
};

const { sink } = loggingSink();

const slice = (bytes: number) => ({ data: new Blob([new Uint8Array(bytes)]) });

const makeStream = () => {
	const streamTrack = { stop: vi.fn() };
	return {
		stream: { getTracks: () => [streamTrack] } as unknown as MediaStream,
		track: streamTrack,
	};
};

beforeEach(() => {
	getUserMedia.mockReset();
	recorderFailure.failNextConstruct = false;
	recorderFailure.failNextStart = false;
	recorders.length = 0;
	recorderFailure.chunkBytes = 0;
});

afterEach(() => {
	vi.clearAllTimers();
});

it("ignores a second startRecording while the mic prompt is pending", async () => {
	let grantAccess: (stream: MediaStream) => void = () => {};
	getUserMedia.mockImplementation(
		() =>
			new Promise<MediaStream>((resolve) => {
				grantAccess = resolve;
			}),
	);

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	act(() => {
		result.current.startRecording();
		result.current.startRecording();
	});

	expect(getUserMedia).toHaveBeenCalledTimes(1);
	await waitFor(() => expect(result.current.isStarting).toBe(true));

	await act(async () => {
		grantAccess(fakeStream);
	});

	await waitFor(() => expect(result.current.isRecording).toBe(true));
	expect(result.current.isStarting).toBe(false);
	expect(getUserMedia).toHaveBeenCalledTimes(1);

	act(() => {
		result.current.stopRecording();
	});
});

it("bails when stopRecording lands while the mic prompt is pending", async () => {
	let grantAccess: (stream: MediaStream) => void = () => {};
	getUserMedia.mockImplementation(
		() =>
			new Promise<MediaStream>((resolve) => {
				grantAccess = resolve;
			}),
	);
	track.stop.mockClear();

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	act(() => {
		result.current.startRecording();
	});
	await waitFor(() => expect(result.current.isStarting).toBe(true));

	act(() => {
		result.current.stopRecording();
	});

	await act(async () => {
		grantAccess(fakeStream);
	});

	await waitFor(() => expect(result.current.isStarting).toBe(false));
	expect(result.current.isRecording).toBe(false);
	// the stream acquired after cancellation is released, not held open
	expect(track.stop).toHaveBeenCalled();
});

it("ignores startRecording while already recording", async () => {
	getUserMedia.mockResolvedValue(fakeStream);

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	await act(async () => {
		result.current.startRecording();
	});
	await waitFor(() => expect(result.current.isRecording).toBe(true));

	await act(async () => {
		result.current.startRecording();
	});

	expect(getUserMedia).toHaveBeenCalledTimes(1);

	act(() => {
		result.current.stopRecording();
	});
});

it("reads the voice band of the spectrum into one reused buffer, and null once stopped", async () => {
	const fill = vi.fn((buffer: Uint8Array) => {
		buffer.forEach((_, i) => {
			buffer[i] = i;
		});
	});
	class FakeAudioContext {
		sampleRate = 48000;
		state = "running";
		createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
		createAnalyser = () => ({
			fftSize: 0,
			frequencyBinCount: 128,
			getByteFrequencyData: fill,
			getByteTimeDomainData: vi.fn(),
		});
		close = vi.fn();
	}
	vi.stubGlobal("AudioContext", FakeAudioContext);
	getUserMedia.mockResolvedValue(fakeStream);
	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));
	expect(result.current.getFrequencyData()).toBeNull();

	await act(async () => {
		result.current.startRecording();
	});
	await waitFor(() => expect(result.current.isRecording).toBe(true));

	// 256-point FFT at 48 kHz: 187.5 Hz bins, so 80 Hz to 4 kHz is bins 1 to 22.
	const first = result.current.getFrequencyData();
	expect(first?.length).toBe(22);
	expect(first?.[0]).toBe(1);
	expect(first?.[21]).toBe(22);
	expect(result.current.getFrequencyData()).toBe(first);

	act(() => {
		result.current.stopRecording();
	});
	expect(result.current.getFrequencyData()).toBeNull();
	Reflect.deleteProperty(globalThis, "AudioContext");
});

it("clears the latch when the mic is denied so a retry works", async () => {
	getUserMedia.mockRejectedValueOnce(new Error("denied"));
	getUserMedia.mockResolvedValueOnce(fakeStream);
	const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	await act(async () => {
		result.current.startRecording();
	});
	await waitFor(() => expect(result.current.permissionError).not.toBeNull());
	expect(result.current.isStarting).toBe(false);

	await act(async () => {
		result.current.startRecording();
	});
	await waitFor(() => expect(result.current.isRecording).toBe(true));
	expect(getUserMedia).toHaveBeenCalledTimes(2);

	act(() => {
		result.current.stopRecording();
	});
	consoleError.mockRestore();
});

it("recovers when MediaRecorder construction fails after the mic is granted", async () => {
	const first = makeStream();
	const second = makeStream();
	getUserMedia.mockResolvedValueOnce(first.stream);
	getUserMedia.mockResolvedValueOnce(second.stream);
	recorderFailure.failNextConstruct = true;
	const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	let started: boolean | undefined;
	await act(async () => {
		started = await result.current.startRecording();
	});

	expect(started).toBe(false);
	expect(result.current.isRecording).toBe(false);
	// the mic is released rather than left hot
	expect(first.track.stop).toHaveBeenCalled();

	await act(async () => {
		started = await result.current.startRecording();
	});

	expect(started).toBe(true);
	await waitFor(() => expect(result.current.isRecording).toBe(true));
	expect(getUserMedia).toHaveBeenCalledTimes(2);

	act(() => {
		result.current.stopRecording();
	});
	consoleError.mockRestore();
});

it("recovers when recorder.start() fails after the ref was assigned", async () => {
	const first = makeStream();
	const second = makeStream();
	getUserMedia.mockResolvedValueOnce(first.stream);
	getUserMedia.mockResolvedValueOnce(second.stream);
	recorderFailure.failNextStart = true;
	const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));

	let started: boolean | undefined;
	await act(async () => {
		started = await result.current.startRecording();
	});

	expect(started).toBe(false);
	expect(first.track.stop).toHaveBeenCalled();

	// the retry must not trip over the inactive recorder the failed attempt left
	await act(async () => {
		started = await result.current.startRecording();
	});

	expect(started).toBe(true);
	await waitFor(() => expect(result.current.isRecording).toBe(true));

	act(() => {
		result.current.stopRecording();
	});
	consoleError.mockRestore();
});

it("reports an interruption when a chunk restart fails", async () => {
	vi.useFakeTimers();
	getUserMedia.mockResolvedValue(fakeStream);
	const onRecordingInterrupted = vi.fn();
	const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

	const { result, rerender } = renderHook(() =>
		useChunkedAudioRecorder({ onRecordingInterrupted, sink }),
	);

	await act(async () => {
		await result.current.startRecording();
	});
	expect(result.current.isRecording).toBe(true);

	// the mic ends between chunks, so the next chunk's start() throws
	recorderFailure.failNextStart = true;

	// the chunk timer stops the recorder; its onstop starts the next chunk
	await act(async () => {
		vi.advanceTimersByTime(30000);
		await Promise.resolve();
	});
	rerender();

	expect(onRecordingInterrupted).toHaveBeenCalledTimes(1);
	expect(result.current.hadInterruption).toBe(true);

	// the screen reacts to the callback by stopping, so nothing claims to record
	act(() => {
		result.current.stopRecording();
	});
	expect(result.current.isRecording).toBe(false);
	vi.useRealTimers();
	consoleError.mockRestore();
});

it("writes each slice to the sink as it's recorded, and seals the chunk on stop", async () => {
	getUserMedia.mockResolvedValue(fakeStream);
	const { log, sink } = loggingSink();
	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));
	await act(async () => {
		await result.current.startRecording();
	});

	const recorder = recorders.at(-1);
	expect(recorder?.timeslice).toBe(1000);
	act(() => {
		recorder?.ondataavailable?.(slice(600));
		recorder?.ondataavailable?.(slice(700));
		recorder?.ondataavailable?.(slice(800));
	});
	// Already written, so a crash now loses none of it.
	expect(log).toEqual(["begin", "append 600", "append 700", "append 800"]);

	await act(() => result.current.stopRecording());

	expect(log).toEqual([
		"begin",
		"append 600",
		"append 700",
		"append 800",
		"seal",
	]);
});

it("seals each good chunk at the chunk mark, and discards one too small to hold audio", async () => {
	vi.useFakeTimers();
	getUserMedia.mockResolvedValue(fakeStream);
	const { log, sink } = loggingSink();
	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));
	await act(async () => {
		await result.current.startRecording();
	});

	act(() => recorders.at(-1)?.ondataavailable?.(slice(2048)));
	await act(async () => {
		vi.advanceTimersByTime(30000);
		await Promise.resolve();
	});
	act(() => recorders.at(-1)?.ondataavailable?.(slice(600)));
	await act(async () => {
		vi.advanceTimersByTime(30000);
		await Promise.resolve();
	});

	expect(log).toEqual([
		"begin",
		"append 2048",
		"seal",
		"begin",
		"append 600",
		"discard",
		"begin",
	]);
	act(() => {
		result.current.stopRecording();
	});
	vi.useRealTimers();
});

it("resolves stopRecording once the last chunk is handed over", async () => {
	getUserMedia.mockResolvedValue(fakeStream);
	const { log, sink } = loggingSink();
	const { result } = renderHook(() => useChunkedAudioRecorder({ sink }));
	await act(async () => {
		await result.current.startRecording();
	});
	act(() => recorders.at(-1)?.ondataavailable?.(slice(2048)));

	await act(async () => {
		const stopped = result.current.stopRecording();
		// A second stop, before onstop has run, waits on the same chunk.
		await Promise.all([
			stopped.then(() => log.push("stopped")),
			result.current.stopRecording(),
		]);
	});

	expect(log).toEqual(["begin", "append 2048", "seal", "stopped"]);
});

describe("flushChunk", () => {
	// Recording with fake timers, every chunk 2 KB so none reads as an interruption.
	const startRecorder = async () => {
		vi.useFakeTimers();
		recorderFailure.chunkBytes = 2048;
		getUserMedia.mockResolvedValue(fakeStream);
		const onChunk = vi.fn();
		const hook = renderHook(() =>
			useChunkedAudioRecorder({
				sink: {
					begin: (mimeType) => ({ ...sink.begin(mimeType), seal: onChunk }),
				},
			}),
		);
		await act(async () => {
			await hook.result.current.startRecording();
		});
		return { onChunk, result: hook.result };
	};

	const advance = async (ms: number) => {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(ms);
		});
	};

	afterEach(() => {
		vi.useRealTimers();
	});

	it("cuts one chunk mid-chunk, restarts, and the next timer cut is a full interval later", async () => {
		const { onChunk, result } = await startRecorder();
		await advance(10_000);

		let flushed: Promise<boolean> = Promise.resolve(false);
		act(() => {
			flushed = result.current.flushChunk();
		});
		await advance(0);
		expect(await flushed).toBe(true);
		expect(onChunk).toHaveBeenCalledTimes(1);

		// the old timer would have cut at 30 s; the restarted one cuts at 40 s
		await advance(29_000);
		expect(onChunk).toHaveBeenCalledTimes(1);
		await advance(1_000);
		expect(onChunk).toHaveBeenCalledTimes(2);

		await act(() => result.current.stopRecording());
	});

	it("hands a flush already in progress to the queue before Finish proceeds", async () => {
		const { onChunk, result } = await startRecorder();
		await advance(5000);
		const order: string[] = [];
		onChunk.mockImplementation(() => order.push("sealed"));
		await act(async () => {
			const flushing = result.current.flushChunk();
			const done = result.current
				.stopRecording()
				.then(() => order.push("finished"));
			expect(await flushing).toBe(true);
			await done;
		});
		expect(order).toEqual(["sealed", "finished"]);
	});
	it("waits until a chunk is 2 s old before cutting it", async () => {
		const { onChunk, result } = await startRecorder();
		await advance(30_000);
		expect(onChunk).toHaveBeenCalledTimes(1);
		await advance(500);

		let settled = false;
		act(() => {
			result.current.flushChunk().then(() => {
				settled = true;
			});
		});
		await advance(1_499);
		expect(onChunk).toHaveBeenCalledTimes(1);
		expect(settled).toBe(false);

		await advance(1);
		expect(onChunk).toHaveBeenCalledTimes(2);
		expect(settled).toBe(true);

		await act(() => result.current.stopRecording());
	});

	it("makes one cut for two flushes in a row, and both resolve true", async () => {
		const { onChunk, result } = await startRecorder();
		await advance(10_000);

		let first: Promise<boolean> = Promise.resolve(false);
		let second: Promise<boolean> = Promise.resolve(false);
		act(() => {
			first = result.current.flushChunk();
			second = result.current.flushChunk();
		});
		await advance(0);
		expect(await first).toBe(true);
		expect(await second).toBe(true);
		expect(onChunk).toHaveBeenCalledTimes(1);

		await act(() => result.current.stopRecording());
	});

	it("resolves false and emits nothing while not recording", async () => {
		const onChunk = vi.fn();
		const { result } = renderHook(() =>
			useChunkedAudioRecorder({
				sink: {
					begin: (mimeType) => ({ ...sink.begin(mimeType), seal: onChunk }),
				},
			}),
		);

		await expect(result.current.flushChunk()).resolves.toBe(false);
		expect(onChunk).not.toHaveBeenCalled();
	});

	it("emits one chunk and settles the waiter when stopRecording follows at once", async () => {
		const { onChunk, result } = await startRecorder();
		await advance(10_000);

		let flushed: Promise<boolean> = Promise.resolve(false);
		act(() => {
			flushed = result.current.flushChunk();
			result.current.stopRecording();
		});
		await advance(0);
		expect(await flushed).toBe(true);
		expect(onChunk).toHaveBeenCalledTimes(1);

		await advance(60_000);
		expect(onChunk).toHaveBeenCalledTimes(1);
	});
});

it("unlocks the meter in the recording tap and resumes an interrupted meter without restarting capture", async () => {
	const resume = vi.fn(async () => {
		state = "running";
	});
	const close = vi.fn();
	let state = "suspended";
	class Meter {
		sampleRate = 48000;
		get state() {
			return state;
		}
		resume = resume;
		close = close;
		createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
		createAnalyser = () => ({
			fftSize: 0,
			frequencyBinCount: 128,
			getByteTimeDomainData: (buf: Uint8Array) => buf.fill(160),
		});
	}
	vi.stubGlobal("AudioContext", Meter);
	try {
		getUserMedia.mockImplementationOnce(async () => {
			expect(resume).toHaveBeenCalledTimes(1);
			return fakeStream;
		});
		const { result, unmount } = renderHook(() =>
			useChunkedAudioRecorder({ sink }),
		);
		await act(async () => {
			await result.current.startRecording();
		});
		await waitFor(() =>
			expect(result.current.peekAudioLevel()).toBeGreaterThan(0),
		);
		state = "interrupted";
		expect(result.current.speechMs()).toBeNull();
		await waitFor(() => expect(result.current.peekAudioLevel()).toBe(0));
		document.dispatchEvent(new Event("visibilitychange"));
		await waitFor(() =>
			expect(result.current.peekAudioLevel()).toBeGreaterThan(0),
		);
		state = "suspended";
		document.dispatchEvent(new Event("pointerdown"));
		expect(resume).toHaveBeenCalledTimes(3);
		expect(getUserMedia).toHaveBeenCalledTimes(1);
		expect(result.current.isRecording).toBe(true);
		act(() => {
			void result.current.stopRecording();
		});
		unmount();
		expect(close).toHaveBeenCalledTimes(1);
	} finally {
		Reflect.deleteProperty(globalThis, "AudioContext");
	}
});
