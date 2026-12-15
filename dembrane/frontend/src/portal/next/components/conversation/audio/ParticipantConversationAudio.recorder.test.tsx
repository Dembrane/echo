// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import Cookies from "js-cookie";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

// The audio screen with its real recorder: only the browser's MediaRecorder and microphone
// are faked, so these see the two disagree (a mic still on behind a closed session).

const fake = vi.hoisted(() => {
	const recorders: FakeMediaRecorder[] = [];
	class FakeMediaRecorder {
		static isTypeSupported = () => true;
		state = "inactive";
		ondataavailable: ((event: { data: Blob }) => void) | null = null;
		onstop: (() => void) | null = null;
		constructor(public stream: unknown) {
			recorders.push(this);
		}
		start() {
			this.state = "recording";
		}
		stop() {
			this.state = "inactive";
			queueMicrotask(() => {
				this.ondataavailable?.({ data: new Blob([new Uint8Array(4096)]) });
				this.onstop?.();
			});
		}
	}
	const getUserMedia = vi.fn();
	vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
	vi.stubGlobal(
		"Audio",
		class {
			load() {}
			pause() {}
			play = async () => {};
		},
	);
	Object.defineProperty(globalThis.navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia },
	});
	return { getUserMedia, recorders };
});

const state = vi.hoisted(() => ({
	finish: vi.fn(),
	navigate: vi.fn(),
	notify: (_stop: string) => {},
	seal: vi.fn(async () => {}),
	toastError: vi.fn(),
}));

import { ParticipantConversationAudio } from "./ParticipantConversationAudio";

vi.mock("posthog-js", () => ({
	default: { capture: vi.fn(), captureException: vi.fn() },
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: state.toastError },
}));
vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => state.navigate,
}));
vi.mock("@/lib/api", () => ({
	finishConversation: state.finish,
	pingConversation: vi.fn(async () => ({})),
	pingConversationLeft: vi.fn(),
}));
vi.mock("@/portal/components/conversation/queries", () => ({
	useConversationChunksQuery: () => ({ data: [], isLoading: false }),
	useConversationQuery: () => ({
		data: { id: "c-1" },
		isError: false,
		isLoading: false,
	}),
}));
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: { id: "p-1", is_get_reply_enabled: true },
		isLoading: false,
	}),
}));
vi.mock("@/portal/components/conversation/audio/outbox/OutboxProvider", () => ({
	useOutbox: () => ({
		onRecordingNotice: (_id: string, listener: (notice: object) => void) => {
			state.notify = (stop) =>
				listener({
					accepted: true,
					recordedAt: new Date().toISOString(),
					stop,
				});
			return () => {};
		},
		openChunkSink: () => ({
			begin: () => ({
				append: () => {},
				discard: async () => {},
				seal: state.seal,
			}),
		}),
		progress: () => ({ queued: 0, sent: 0, total: 0 }),
		queuedCount: () => 0,
		settled: async () => {},
	}),
}));
vi.mock(
	"@/portal/components/conversation/audio/hooks/usePingConnectionHealth",
	() => ({
		usePingConnectionHealth: () => ({
			connectionHealthy: true,
			reportPing: vi.fn(),
		}),
	}),
);
vi.mock(
	"@/portal/components/conversation/audio/hooks/useS3ConnectivityCheck",
	() => ({
		useS3ConnectivityCheck: () => ({ retry: vi.fn(), s3Status: "passed" }),
	}),
);
vi.mock("@/portal/components/verify/hooks", () => ({
	useConversationArtefacts: () => ({ data: [] }),
}));
vi.mock("@/components/project/useProjectSharingLink", () => ({
	useProjectSharingLink: () => "",
}));
vi.mock("@/hooks/useVideoWakeLockFallback", () => ({
	useVideoWakeLockFallback: vi.fn(),
}));
vi.mock(
	"@/portal/components/conversation/audio/ParticipantRecordingWaveform",
	() => ({ ParticipantRecordingWaveform: () => null }),
);
vi.mock("@/portal/components/settings/ParticipantSettingsModal", () => ({
	ParticipantSettingsModal: () => null,
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		} as unknown as typeof ResizeObserver;
	}
	if (!globalThis.IntersectionObserver) {
		globalThis.IntersectionObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		} as unknown as typeof IntersectionObserver;
	}
});

const makeMic = () => {
	const track = { stop: vi.fn() };
	return {
		stream: { getTracks: () => [track] } as unknown as MediaStream,
		track,
	};
};

/** The next mic request waits until the returned function grants it. */
const holdMicPrompt = () => {
	let grant: (stream: MediaStream) => void = () => {};
	fake.getUserMedia.mockImplementationOnce(
		() =>
			new Promise<MediaStream>((resolve) => {
				grant = resolve;
			}),
	);
	return (stream: MediaStream) => act(async () => grant(stream));
};

const deferred = <T,>() => {
	let resolve: (value: T) => void = () => {};
	let reject: (error: Error) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, reject, resolve };
};

const running = () => fake.recorders.filter((r) => r.state === "recording");
const click = (id: string) =>
	act(async () => {
		fireEvent.click(await screen.findByTestId(id));
	});
const tick = (seconds: number) =>
	act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
const timer = () =>
	screen.queryByTestId("portal-audio-recording-timer")?.textContent;
const changeMic = (id: string) =>
	act(async () => {
		Cookies.set("micDeviceId", id);
		window.dispatchEvent(new CustomEvent("microphoneDeviceChanged"));
	});

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	Cookies.set("micDeviceId", "mic-old");
	fake.recorders.length = 0;
	fake.getUserMedia.mockReset();
	fake.getUserMedia.mockImplementation(async () => makeMic().stream);
	state.finish.mockResolvedValue({});
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.clearAllMocks();
	Cookies.remove("micDeviceId");
	localStorage.clear();
});

const open = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/conversation/c-1"]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId"
							element={<ParticipantConversationAudio />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

const record = async (seconds: number) => {
	await click("portal-audio-record-button");
	await waitFor(() => expect(running()).toHaveLength(1));
	await tick(seconds);
};

it("does not record behind the wrap-up when a limit lands while resuming", async () => {
	open();
	await record(3);
	await click("portal-audio-stop-button");
	const grant = holdMicPrompt();
	await click("portal-audio-stop-resume-button");

	// The server's answer to the chunk the stop just sent.
	await act(async () => state.notify("audio_account"));
	const mic = makeMic();
	await grant(mic.stream);

	expect(running()).toHaveLength(0);
	expect(mic.track.stop).toHaveBeenCalled();
});

it("goes on recording with the new mic, time kept, when the mic changes", async () => {
	open();
	await record(5);
	expect(timer()).toBe("00:05");

	await changeMic("mic-new");

	await waitFor(() => expect(running()).toHaveLength(1));
	expect(state.seal).toHaveBeenCalledTimes(1);
	expect(fake.getUserMedia).toHaveBeenLastCalledWith({
		audio: { deviceId: { exact: "mic-new" } },
	});
	expect(timer()).toBe("00:05");
	await tick(2);
	expect(timer()).toBe("00:07");
});

it("resumes on the new mic when it changes while resuming", async () => {
	open();
	await record(5);
	await click("portal-audio-stop-button");
	const grant = holdMicPrompt();
	await click("portal-audio-stop-resume-button");

	await changeMic("mic-new");
	const abandoned = makeMic();
	await grant(abandoned.stream);

	expect(abandoned.track.stop).toHaveBeenCalled();
	await waitFor(() => expect(running()).toHaveLength(1));
	await tick(2);
	expect(timer()).toBe("00:07");
	await click("portal-audio-stop-button");
	expect(running()).toHaveLength(0);
});

it("does not start recording when the mic changes before Record", async () => {
	open();
	await changeMic("mic-new");
	expect(fake.getUserMedia).not.toHaveBeenCalled();
});

it("stays on the new page when a finish lands after leaving the screen", async () => {
	const sending = deferred<object>();
	state.finish.mockReturnValue(sending.promise);
	const { unmount } = open();
	await record(3);
	await click("portal-audio-stop-button");
	await click("portal-audio-stop-finish-button");
	await waitFor(() => expect(state.finish).toHaveBeenCalled());

	unmount();
	await act(async () => sending.resolve({}));

	expect(state.navigate).not.toHaveBeenCalled();
});

it("leaves a resumed recording alone when the finish it called off fails", async () => {
	const sending = deferred<object>();
	state.finish.mockReturnValueOnce(sending.promise);
	open();
	await record(3);
	await click("portal-audio-stop-button");
	await click("portal-audio-stop-finish-button");
	await waitFor(() => expect(state.finish).toHaveBeenCalled());
	await click("portal-audio-stop-resume-button");
	await waitFor(() => expect(running()).toHaveLength(1));

	await act(async () => sending.reject(new Error("offline")));

	expect(state.toastError).not.toHaveBeenCalled();
	expect(running()).toHaveLength(1);
});

it("offers Explore again after a reload cut off its reply", async () => {
	localStorage.setItem("refine_disabled_c-1", "true");
	open();
	await record(61);
	expect(
		screen.getByTestId("portal-audio-echo-button").hasAttribute("disabled"),
	).toBe(false);
});
