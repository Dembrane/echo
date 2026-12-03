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
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { AudioOutletContext } from "./outletContext";
import { ParticipantConversationAudio } from "./ParticipantConversationAudio";

// Characterization tests: they pin down what the audio screen does today so
// it can be split into hooks and components without changing behaviour.

const navigate = vi.fn();
const finish = vi.fn();
const ping = vi.fn();
const pingLeft = vi.fn();
const capture = vi.fn();
const captureException = vi.fn();
const toastError = vi.fn();
const uploadChunk = vi.fn();

const wakeLock = {
	disableAutoReacquire: vi.fn(),
	enableAutoReacquire: vi.fn(),
	isSupported: true,
	obtainWakeLock: vi.fn(),
	releaseWakeLock: vi.fn(),
};

type RecorderOptions = {
	onChunk: (chunk: Blob) => void;
	onRecordingInterrupted?: () => void;
};

// The recorder the screen sees. The tests drive it: start/stop through the
// screen's buttons, time and chunks through `recorder`.
const recorder = {
	flushChunk: async (): Promise<boolean> => false,
	hadInterruption: false,
	level: 0.5,
	options: null as RecorderOptions | null,
	setRecordingTime: (_seconds: number) => {},
	started: vi.fn(),
	stopped: vi.fn(),
};

vi.mock("./hooks/useChunkedAudioRecorder", async () => {
	const { useState } = await import("react");
	return {
		default: (options: RecorderOptions) => {
			recorder.options = options;
			const [isRecording, setIsRecording] = useState(false);
			const [recordingTime, setRecordingTime] = useState(0);
			recorder.setRecordingTime = setRecordingTime;
			return {
				errored: false,
				flushChunk: () => recorder.flushChunk(),
				getAudioLevel: () => 0.5,
				getChunkHistory: () => [{ size: 10 }, { size: 4096 }],
				hadInterruption: recorder.hadInterruption,
				isRecording,
				isStarting: false,
				peekAudioLevel: () => recorder.level,
				permissionError: null,
				recordingTime,
				speechMs: () => 1200,
				startRecording: async (from = 0) => {
					recorder.started();
					setRecordingTime(from);
					setIsRecording(true);
					return true;
				},
				stopRecording: () => {
					recorder.stopped();
					setIsRecording(false);
					setRecordingTime(0);
				},
			};
		},
	};
});

vi.mock("posthog-js", () => ({
	default: {
		capture: (...args: unknown[]) => capture(...args),
		captureException: (...args: unknown[]) => captureException(...args),
	},
}));

vi.mock("@/lib/api", () => ({
	finishConversation: (...args: unknown[]) => finish(...args),
	pingConversation: (...args: unknown[]) => ping(...args),
	pingConversationLeft: (...args: unknown[]) => pingLeft(...args),
}));

vi.mock("@/lib/deviceTelemetry", () => ({
	readBatteryTelemetry: async () => undefined,
	readNetworkTelemetry: () => undefined,
}));

vi.mock("@/lib/visitorId", () => ({ getVisitorId: () => "visitor1" }));

vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => navigate,
}));

vi.mock("@/hooks/useElementOnScreen", () => ({
	useElementOnScreen: () => [{ current: null }, true],
}));

const net = { online: true };
vi.mock("@/hooks/useOnlineStatus", () => ({
	useOnlineStatus: () => net.online,
}));
vi.mock("@/hooks/useWakeLock", () => ({ useWakeLock: () => wakeLock }));
vi.mock("@/hooks/useVideoWakeLockFallback", () => ({
	useVideoWakeLockFallback: () => {},
}));

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: (...args: unknown[]) => toastError(...args) },
}));

vi.mock("@/components/project/useProjectSharingLink", () => ({
	useProjectSharingLink: () => null,
}));

vi.mock("./hooks/useS3ConnectivityCheck", () => ({
	useS3ConnectivityCheck: () => ({ retry: () => {}, s3Status: "passed" }),
}));

// One reportPing for every render, as the real hook's useCallback gives: a new one each
// render would restart the beacon whenever the screen re-renders.
const health = { connectionHealthy: true, reportPing: () => {} };
vi.mock("./hooks/usePingConnectionHealth", () => ({
	usePingConnectionHealth: () => health,
}));

vi.mock("../../frame/LiveSpline", () => ({
	LiveSpline: ({ paused, tone }: { paused: boolean; tone: string }) => (
		<div data-testid="meter" data-paused={String(paused)} data-tone={tone} />
	),
}));
vi.mock("../../settings/ParticipantSettingsModal", () => ({
	ParticipantSettingsModal: ({ opened }: { opened: boolean }) =>
		opened ? <div data-testid="settings-open" /> : null,
}));
vi.mock("./PermissionErrorModal", () => ({
	PermissionErrorModal: () => null,
}));

let artefacts: { key: string }[];
let receipt: { finish_unlocked: boolean } | null;
vi.mock("../../verify/hooks", () => ({
	useConversationArtefacts: () => ({ data: artefacts }),
	useReceipt: () => ({ data: receipt }),
}));

// What the conversation and project queries return. Tests change these and
// rerender to simulate a refetch.
let conversationQuery: {
	data?: { id: string };
	error?: { message: string; response?: { status: number } };
	isError: boolean;
	isFetching: boolean;
	isLoading: boolean;
};
let project: Record<string, unknown>;
let chunks: { id: string }[];
let uploadPending: boolean;
type ConfirmCallback = (variables: { timestamp: string }) => void;
let uploadOptions: {
	onChunkAccepted?: ConfirmCallback;
	onChunkFailed?: ConfirmCallback;
};

vi.mock("@/portal/components/conversation/queries", () => ({
	useConversationChunksQuery: () => ({ data: chunks }),
	useConversationQuery: () => conversationQuery,
}));
vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({ data: project, isLoading: false }),
}));
vi.mock("./hooks/useUploadConversationChunk", () => ({
	useUploadConversationChunk: (options: typeof uploadOptions) => {
		uploadOptions = options;
		return {
			isPending: uploadPending,
			mutateAsync: (...args: unknown[]) => uploadChunk(...args),
		};
	},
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
		};
	}
});

beforeEach(() => {
	conversationQuery = {
		data: { id: "c1" },
		isError: false,
		isFetching: false,
		isLoading: false,
	};
	project = { id: "p1" };
	chunks = [];
	uploadPending = false;
	artefacts = [];
	receipt = null;
	recorder.flushChunk = async () => false;
	recorder.hadInterruption = false;
	recorder.level = 0.5;
	net.online = true;
	health.connectionHealthy = true;
	finish.mockResolvedValue({});
	ping.mockResolvedValue(true);
	uploadChunk.mockResolvedValue({});
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	vi.useRealTimers();
});

const tree = (path = "/p1/conversation/c1") => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>
			<MemoryRouter initialEntries={[path]}>
				<Routes>
					<Route
						path="/:projectId/conversation/:conversationId/*"
						element={<ParticipantConversationAudio />}
					/>
				</Routes>
			</MemoryRouter>
		</MantineProvider>
	</I18nProvider>
);

const renderAudio = (path?: string) => render(tree(path));

const startRecording = async () => {
	fireEvent.click(screen.getByTestId("portal-audio-record-button"));
	await screen.findByTestId("portal-audio-stop-button");
};

const deferred = () => {
	let resolve: (value: unknown) => void = () => {};
	const promise = new Promise((r) => {
		resolve = r;
	});
	return { promise, resolve };
};

describe("recording", () => {
	it("starts recording and holds a wake lock", async () => {
		renderAudio();
		await startRecording();

		expect(capture).toHaveBeenCalledWith("recording_started", {
			conversation_id: "c1",
			project_id: "p1",
		});
		expect(wakeLock.obtainWakeLock).toHaveBeenCalled();
		expect(wakeLock.enableAutoReacquire).toHaveBeenCalled();
	});

	it("uploads each chunk the recorder hands over", async () => {
		renderAudio();
		await startRecording();

		const chunk = new Blob(["audio"]);
		act(() => recorder.options?.onChunk(chunk));

		expect(uploadChunk).toHaveBeenCalledWith(
			expect.objectContaining({
				chunk,
				conversationId: "c1",
				runFinishHook: false,
				source: "PORTAL_AUDIO",
			}),
		);
	});

	it("stopping pauses at the recorded time and asks to confirm", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(75));

		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));

		expect(await screen.findByTestId("portal-audio-stop-modal")).toBeTruthy();
		expect(
			screen.getByTestId("portal-audio-recording-timer").textContent,
		).toContain("01:15");
		expect(wakeLock.releaseWakeLock).toHaveBeenCalled();
		expect(wakeLock.disableAutoReacquire).toHaveBeenCalled();
	});

	it("keeps the meter, still, behind the stop modal", async () => {
		renderAudio();
		await startRecording();
		expect(screen.getByTestId("meter").dataset.paused).toBe("false");

		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));

		await screen.findByTestId("portal-audio-stop-modal");
		expect(screen.getByTestId("meter").dataset.paused).toBe("true");
	});

	it("keeps Stop in the bar behind the stop modal", async () => {
		renderAudio();
		await startRecording();

		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));

		await screen.findByTestId("portal-audio-stop-modal");
		expect(screen.getByTestId("portal-audio-stop-button")).toBeTruthy();
	});

	it("resuming continues from the paused time", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(75));
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));

		fireEvent.click(
			await screen.findByTestId("portal-audio-stop-resume-button"),
		);

		await screen.findByTestId("portal-audio-stop-button");
		expect(
			screen.getByTestId("portal-audio-recording-timer").textContent,
		).toContain("01:15");
	});

	it("runs the timer live again once resumed, and can stop again", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(75));
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
		fireEvent.click(
			await screen.findByTestId("portal-audio-stop-resume-button"),
		);

		act(() => recorder.setRecordingTime(80));
		await waitFor(() =>
			expect(
				screen.getByTestId("portal-audio-recording-timer").textContent,
			).toContain("01:20"),
		);

		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
		expect(
			await screen.findByTestId("portal-audio-stop-finish-button"),
		).toBeTruthy();
	});
});

describe("finishing", () => {
	const stopAndFinish = async () => {
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
		fireEvent.click(
			await screen.findByTestId("portal-audio-stop-finish-button"),
		);
	};

	it("finishes the conversation, then navigates to the finish page", async () => {
		renderAudio();
		await startRecording();
		await stopAndFinish();

		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish"),
		);
		expect(finish).toHaveBeenCalledWith("c1");
		expect(capture).toHaveBeenCalledWith("conversation_finished", {
			conversation_id: "c1",
			project_id: "p1",
		});
	});

	it("waits for chunk uploads still in flight before finishing", async () => {
		const upload = deferred();
		uploadChunk.mockReturnValue(upload.promise);
		renderAudio();
		await startRecording();
		act(() => recorder.options?.onChunk(new Blob(["audio"])));

		await stopAndFinish();
		await new Promise((r) => setTimeout(r, 200));
		expect(finish).not.toHaveBeenCalled();

		upload.resolve({});
		await waitFor(() => expect(finish).toHaveBeenCalledWith("c1"));
	});

	it("gives up waiting on uploads after 30 seconds and finishes anyway", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		uploadChunk.mockReturnValue(new Promise(() => {}));
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderAudio();
		await startRecording();
		act(() => recorder.options?.onChunk(new Blob(["audio"])));

		await stopAndFinish();
		await act(() => vi.advanceTimersByTimeAsync(30_100));

		await waitFor(() => expect(finish).toHaveBeenCalledWith("c1"));
		expect(capture).toHaveBeenCalledWith(
			"portal_uploads_incomplete_on_finish",
			expect.objectContaining({ context: "finish", pending_uploads: 1 }),
		);
	});

	it("shows the modal's Finish as loading until the conversation is finished", async () => {
		let resolveFinish: () => void = () => {};
		finish.mockReturnValue(
			new Promise<void>((resolve) => {
				resolveFinish = resolve;
			}),
		);
		renderAudio();
		await startRecording();
		await stopAndFinish();

		const finishButton = screen.getByTestId("portal-audio-stop-finish-button");
		await waitFor(() =>
			expect(finishButton.hasAttribute("data-loading")).toBe(true),
		);
		expect(navigate).not.toHaveBeenCalled();

		resolveFinish();
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish"),
		);
	});

	it("holds the modal's Finish while a chunk is still uploading", async () => {
		const { rerender } = renderAudio();
		await startRecording();
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
		const finishButton = await screen.findByTestId(
			"portal-audio-stop-finish-button",
		);

		uploadPending = true;
		rerender(tree());
		expect(screen.getByText("Uploading audio...")).toBeTruthy();
		expect(finishButton.hasAttribute("disabled")).toBe(true);

		uploadPending = false;
		rerender(tree());
		expect(screen.queryByText("Uploading audio...")).toBeNull();
		expect(finishButton.hasAttribute("disabled")).toBe(false);
	});

	it("stays on the page and shows an error when finish fails", async () => {
		finish.mockRejectedValue(new Error("boom"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		renderAudio();
		await startRecording();
		await stopAndFinish();

		await waitFor(() => expect(toastError).toHaveBeenCalled());
		expect(navigate).not.toHaveBeenCalled();
	});

	it("shows the modal's Finish as loading after skipping verification", async () => {
		project = {
			id: "p1",
			is_verify_enabled: true,
			is_verify_on_finish_enabled: true,
		};
		let resolveFinish: () => void = () => {};
		finish.mockReturnValue(
			new Promise<void>((resolve) => {
				resolveFinish = resolve;
			}),
		);
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(75));
		await stopAndFinish();
		fireEvent.click(
			await screen.findByTestId("portal-audio-verify-skip-button"),
		);

		// Past the modal's close transition: a closing modal keeps its content
		// mounted for ~200ms, spinner and all.
		await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
		expect(
			screen
				.getByTestId("portal-audio-stop-finish-button")
				.hasAttribute("data-loading"),
		).toBe(true);
		expect(navigate).not.toHaveBeenCalled();

		resolveFinish();
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish"),
		);
	});

	it("finishes from the bar's Finish without recording first", async () => {
		chunks = [{ id: "chunk1" }];
		renderAudio();

		fireEvent.click(screen.getByTestId("portal-audio-finish-button"));
		expect(screen.getByTestId("portal-audio-recording-timer")).toBeTruthy();
		expect(screen.queryByTestId("portal-audio-record-button")).toBeNull();

		fireEvent.click(
			await screen.findByTestId("portal-audio-stop-finish-button"),
		);
		await waitFor(() =>
			expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish"),
		);
	});

	it("shows Finish only once the conversation has chunks", async () => {
		const { rerender } = renderAudio();
		expect(screen.queryByTestId("portal-audio-finish-button")).toBeNull();

		chunks = [{ id: "chunk1" }];
		rerender(tree());
		expect(screen.getByTestId("portal-audio-finish-button")).toBeTruthy();
	});
});

describe("conversation removed mid-recording", () => {
	it.each([404, 403, 410])(
		"stops recording and says the conversation ended on %i",
		async (status) => {
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const { rerender } = renderAudio();
			await startRecording();

			conversationQuery = {
				error: { message: "gone", response: { status } },
				isError: true,
				isFetching: false,
				isLoading: false,
			};
			rerender(tree());

			expect(await screen.findByText("Conversation ended")).toBeTruthy();
			expect(capture).toHaveBeenCalledWith(
				"portal_conversation_deleted_during_recording",
				{ conversation_id: "c1", project_id: "p1" },
			);
		},
	);

	it("treats other errors as a failed load, not a deletion", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const { rerender } = renderAudio();
		await startRecording();

		conversationQuery = {
			error: { message: "flaky", response: { status: 500 } },
			isError: true,
			isFetching: false,
			isLoading: false,
		};
		rerender(tree());

		expect(await screen.findByText("Something went wrong")).toBeTruthy();
		expect(capture).not.toHaveBeenCalledWith(
			"portal_conversation_deleted_during_recording",
			expect.anything(),
		);
	});
});

describe("interruption", () => {
	const interrupt = () => {
		recorder.hadInterruption = true;
		act(() => recorder.options?.onRecordingInterrupted?.());
	};

	it("stops recording and shows the reconnect modal", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(42));

		interrupt();

		expect(
			await screen.findByTestId("portal-audio-interruption-modal"),
		).toBeTruthy();
		expect(capture).toHaveBeenCalledWith("portal_recording_interrupted", {
			conversation_id: "c1",
			project_id: "p1",
			recording_time_seconds: 42,
			suspicious_chunk_count: 1,
			total_chunks: 2,
		});
		expect(wakeLock.releaseWakeLock).toHaveBeenCalled();
		expect(
			screen.getByTestId("portal-audio-recording-timer").textContent,
		).toContain("00:42");
	});

	it("reconnect waits for uploads, then reports the interruption", async () => {
		const upload = deferred();
		uploadChunk.mockReturnValue(upload.promise);
		renderAudio();
		await startRecording();
		act(() => recorder.options?.onChunk(new Blob(["audio"])));
		interrupt();

		fireEvent.click(
			await screen.findByTestId("portal-audio-interruption-reconnect-button"),
		);
		await new Promise((r) => setTimeout(r, 200));
		expect(captureException).not.toHaveBeenCalled();

		upload.resolve({});
		await waitFor(() => expect(captureException).toHaveBeenCalled());
		expect(capture).toHaveBeenCalledWith(
			"portal_recording_error",
			expect.objectContaining({
				issue_type: "audio_interruption",
				total_chunks: 2,
			}),
		);
	});
});

describe("lens rail", () => {
	const lensIds = () =>
		screen.queryAllByRole("tab").map((tab) => tab.getAttribute("data-testid"));

	it("lists the lenses the project has on while recording", async () => {
		project = { id: "p1", is_get_reply_enabled: true, is_verify_enabled: true };
		renderAudio();
		await startRecording();
		expect(lensIds()).toEqual([
			"portal-lens-listen",
			"portal-lens-explore",
			"portal-lens-verify",
		]);
	});

	it("leaves out a lens the project has off", async () => {
		project = { id: "p1", is_verify_enabled: true };
		renderAudio();
		await startRecording();
		expect(lensIds()).toEqual(["portal-lens-listen", "portal-lens-verify"]);
	});

	it("has no rail with neither Explore nor Verify on", async () => {
		renderAudio();
		await startRecording();
		expect(screen.queryByTestId("portal-lens-rail")).toBeNull();
	});

	it("is hidden while idle with nothing recorded, and shown once there is audio", () => {
		project = { id: "p1", is_get_reply_enabled: true };
		const { rerender } = renderAudio();
		expect(screen.queryByTestId("portal-lens-rail")).toBeNull();

		chunks = [{ id: "chunk1" }];
		rerender(tree());
		expect(screen.getByTestId("portal-lens-rail")).toBeTruthy();
	});

	it("marks Verify ready once there is audio, until finishing unlocks", () => {
		project = { id: "p1", is_verify_enabled: true };
		chunks = [{ id: "chunk1" }];
		const { rerender } = renderAudio();
		expect(screen.getByTestId("portal-lens-verify-chip").textContent).toBe(
			"Ready",
		);

		receipt = { finish_unlocked: true };
		rerender(tree());
		expect(screen.queryByTestId("portal-lens-verify-chip")).toBeNull();
	});

	it("does not mark Verify ready on Verify itself or without AI", () => {
		chunks = [{ id: "chunk1" }];
		project = { id: "p1", is_verify_enabled: true };
		const { unmount } = renderAudio("/p1/conversation/c1/verify");
		expect(screen.queryByTestId("portal-lens-verify-chip")).toBeNull();
		unmount();

		project = { id: "p1", is_ai_available: false, is_verify_enabled: true };
		renderAudio();
		expect(screen.queryByTestId("portal-lens-verify-chip")).toBeNull();
	});

	it("switches lens without stopping or restarting the recorder", async () => {
		project = { id: "p1", is_get_reply_enabled: true, is_verify_enabled: true };
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(12));

		fireEvent.click(screen.getByTestId("portal-lens-explore"));
		expect(navigate).toHaveBeenLastCalledWith("/p1/conversation/c1/explore");
		fireEvent.click(screen.getByTestId("portal-lens-verify"));
		expect(navigate).toHaveBeenLastCalledWith("/p1/conversation/c1/verify", {
			state: { fresh: true },
		});

		expect(recorder.started).toHaveBeenCalledTimes(1);
		expect(recorder.stopped).not.toHaveBeenCalled();
		expect(screen.getByTestId("portal-audio-stop-button")).toBeTruthy();
		expect(
			screen.getByTestId("portal-audio-recording-timer").textContent,
		).toContain("00:12");
	});

	it("goes back to Listen from Explore", () => {
		project = { id: "p1", is_get_reply_enabled: true };
		chunks = [{ id: "chunk1" }];
		renderAudio("/p1/conversation/c1/explore");
		fireEvent.click(screen.getByTestId("portal-lens-listen"));
		expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1");
	});

	it("keeps the query string on a lens switch", () => {
		project = { id: "p1", is_get_reply_enabled: true, is_verify_enabled: true };
		chunks = [{ id: "chunk1" }];
		renderAudio("/p1/conversation/c1/explore?skipOnboarding=1");
		fireEvent.click(screen.getByTestId("portal-lens-listen"));
		expect(navigate).toHaveBeenLastCalledWith(
			"/p1/conversation/c1?skipOnboarding=1",
		);
		fireEvent.click(screen.getByTestId("portal-lens-verify"));
		expect(navigate).toHaveBeenLastCalledWith(
			"/p1/conversation/c1/verify?skipOnboarding=1",
			{ state: { fresh: true } },
		);
	});

	it("puts a compact Record in the Channel on Explore, in place of the Record row", () => {
		project = { id: "p1", is_get_reply_enabled: true };
		chunks = [{ id: "chunk1" }];
		renderAudio("/p1/conversation/c1/explore");
		expect(screen.getByTestId("portal-channel-record-button")).toBeTruthy();
		expect(screen.queryByTestId("portal-audio-record-button")).toBeNull();
	});

	it("points Listen's Dock at Explore first when Explore and Verify are both on", async () => {
		project = { id: "p1", is_get_reply_enabled: true, is_verify_enabled: true };
		renderAudio("/p1/conversation/c1?skipOnboarding=1");
		await startRecording();
		const next = screen.getByTestId("portal-listen-next-lens-button");
		expect(next.textContent).toContain("Explore");
		expect(next.textContent).not.toContain("Check receipt");
		fireEvent.click(next);
		expect(navigate).toHaveBeenLastCalledWith(
			"/p1/conversation/c1/explore?skipOnboarding=1",
		);
		expect(recorder.stopped).not.toHaveBeenCalled();
	});

	it("points Listen's Dock at Verify while recording when only Verify is on, and keeps Record while idle", async () => {
		project = { id: "p1", is_verify_enabled: true };
		renderAudio();
		expect(screen.getByTestId("portal-audio-record-button")).toBeTruthy();
		expect(screen.queryByTestId("portal-listen-next-lens-button")).toBeNull();

		await startRecording();
		const next = screen.getByTestId("portal-listen-next-lens-button");
		expect(next.textContent).toContain("Check receipt");
		fireEvent.click(next);
		expect(navigate).toHaveBeenLastCalledWith("/p1/conversation/c1/verify", {
			state: { fresh: true },
		});
		expect(recorder.stopped).not.toHaveBeenCalled();
	});

	it("points Listen's Dock at Explore when only Explore is on, and at nothing without AI", async () => {
		project = { id: "p1", is_get_reply_enabled: true };
		const { unmount } = renderAudio();
		await startRecording();
		fireEvent.click(screen.getByTestId("portal-listen-next-lens-button"));
		expect(navigate).toHaveBeenLastCalledWith("/p1/conversation/c1/explore");
		unmount();

		project = { id: "p1", is_ai_available: false, is_verify_enabled: true };
		renderAudio();
		await startRecording();
		expect(screen.queryByTestId("portal-listen-next-lens-button")).toBeNull();
	});
});

describe("alert strip", () => {
	it("is not shown while recording goes well", async () => {
		renderAudio();
		await startRecording();
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();
		expect(screen.getByTestId("meter").dataset.tone).toBe("healthy");
	});

	it("says so when offline, until dismissed, and again when it comes back", async () => {
		net.online = false;
		const { rerender } = renderAudio();
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();
		await startRecording();

		const alert = screen.getByTestId("portal-channel-alert");
		expect(alert.getAttribute("role")).toBe("status");
		expect(alert.textContent).toContain("You are offline.");
		expect(screen.getByTestId("meter").dataset.tone).toBe("warning");

		fireEvent.click(screen.getByTestId("portal-channel-alert-action"));
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();

		net.online = true;
		rerender(tree());
		net.online = false;
		rerender(tree());
		expect(screen.getByTestId("portal-channel-alert").textContent).toContain(
			"You are offline.",
		);
	});

	it("says so when the connection is unstable", async () => {
		health.connectionHealthy = false;
		renderAudio();
		await startRecording();
		expect(screen.getByTestId("portal-channel-alert").textContent).toContain(
			"Connection unstable.",
		);
	});

	it("keeps a dismissed unstable row hidden through an offline bounce", async () => {
		health.connectionHealthy = false;
		const { rerender } = renderAudio();
		await startRecording();
		fireEvent.click(screen.getByTestId("portal-channel-alert-action"));
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();

		net.online = false;
		rerender(tree());
		expect(screen.getByTestId("portal-channel-alert").textContent).toContain(
			"You are offline.",
		);
		fireEvent.click(screen.getByTestId("portal-channel-alert-action"));
		net.online = true;
		rerender(tree());
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();
	});

	it("flags a silent microphone, with no dismiss, and opens settings from it", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		recorder.level = 0;
		renderAudio();
		await startRecording();
		expect(screen.queryByTestId("portal-channel-alert")).toBeNull();

		await act(() => vi.advanceTimersByTimeAsync(8_200));

		const alert = screen.getByTestId("portal-channel-alert");
		expect(alert.getAttribute("role")).toBe("alert");
		expect(alert.textContent).toContain("No microphone sound detected.");
		expect(screen.getByTestId("meter").dataset.tone).toBe("danger");
		// Settings no longer opens by itself.
		expect(screen.queryByTestId("settings-open")).toBeNull();

		fireEvent.click(screen.getByTestId("portal-channel-alert-action"));
		expect(screen.getByTestId("settings-open")).toBeTruthy();
	});
});

describe("host monitor beacon", () => {
	it("pings on arrival as waiting, then as recording", async () => {
		renderAudio();
		await waitFor(() =>
			expect(ping).toHaveBeenCalledWith(
				"c1",
				expect.objectContaining({
					mode: "voice",
					project_id: "p1",
					state: "waiting",
					visitor_id: "visitor1",
				}),
			),
		);

		await startRecording();
		await waitFor(() =>
			expect(ping).toHaveBeenLastCalledWith(
				"c1",
				expect.objectContaining({ audio_level: 0.5, state: "recording" }),
			),
		);
	});

	it("pings every 3 seconds", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		renderAudio();
		await waitFor(() => expect(ping).toHaveBeenCalledTimes(1));

		await act(() => vi.advanceTimersByTimeAsync(3_000));
		expect(ping).toHaveBeenCalledTimes(2);
	});

	it("reports the paused length while the stop modal is open", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(75));
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));

		await waitFor(() =>
			expect(ping).toHaveBeenLastCalledWith(
				"c1",
				expect.objectContaining({ recorded_seconds: 75, state: "paused" }),
			),
		);
	});

	it("sends a left beacon and an abandon event when the tab closes mid-recording", async () => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(30));

		window.dispatchEvent(new Event("pagehide"));

		expect(pingLeft).toHaveBeenCalledWith("c1", "p1");
		expect(capture).toHaveBeenCalledWith(
			"portal_abandoned",
			expect.objectContaining({
				conversation_id: "c1",
				participant_state: "recording",
				recording_time_seconds: 30,
			}),
		);
	});
});

describe("recording telemetry", () => {
	it("reports going offline and coming back", async () => {
		renderAudio();

		window.dispatchEvent(new Event("offline"));
		window.dispatchEvent(new Event("online"));

		expect(capture).toHaveBeenCalledWith(
			"portal_network_offline",
			expect.objectContaining({ conversation_id: "c1" }),
		);
		expect(capture).toHaveBeenCalledWith(
			"portal_network_online",
			expect.objectContaining({ conversation_id: "c1", offline_seconds: 0 }),
		);
	});

	it("reports backgrounding while recording, and returning", async () => {
		renderAudio();
		await startRecording();

		const setHidden = (hidden: boolean) => {
			Object.defineProperty(document, "hidden", {
				configurable: true,
				value: hidden,
			});
			act(() => {
				document.dispatchEvent(new Event("visibilitychange"));
			});
		};
		setHidden(true);
		setHidden(false);

		expect(capture).toHaveBeenCalledWith(
			"portal_recording_backgrounded",
			expect.objectContaining({ conversation_id: "c1" }),
		);
		expect(capture).toHaveBeenCalledWith(
			"portal_recording_foregrounded",
			expect.objectContaining({ conversation_id: "c1" }),
		);
	});
});

type Flushed = Awaited<ReturnType<AudioOutletContext["flushAudio"]>>;

describe("what Verify gets from the recording screen", () => {
	let context: AudioOutletContext | null = null;
	const Capture = () => {
		context = useOutletContext<AudioOutletContext>();
		return null;
	};
	const renderWithVerify = () =>
		render(
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/p1/conversation/c1/verify"]}>
						<Routes>
							<Route
								path="/:projectId/conversation/:conversationId"
								element={<ParticipantConversationAudio />}
							>
								<Route path="verify" element={<Capture />} />
							</Route>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>,
		);
	// On Verify the Record row is the Channel's compact Record.
	const startRecording = async () => {
		fireEvent.click(screen.getByTestId("portal-channel-record-button"));
		await screen.findByTestId("portal-audio-stop-button");
	};
	const ctx = () => {
		if (!context) throw new Error("no outlet context");
		return context;
	};
	const flush = async () => {
		const out: { flushed: Flushed } = { flushed: null };
		await act(async () => {
			out.flushed = await ctx().flushAudio();
		});
		return out.flushed;
	};

	beforeEach(() => {
		context = null;
		// the cut chunk goes to onChunk before the flush resolves, as in the recorder
		recorder.flushChunk = async () => {
			recorder.options?.onChunk(new Blob(["audio"]));
			return true;
		};
	});

	it("hands the recorder's state and speech counter to the screen it hosts", async () => {
		renderWithVerify();
		await startRecording();
		expect(ctx().isRecording).toBe(true);
		expect(ctx().isFinishing).toBe(false);
		expect(ctx().speechMs()).toBe(1200);
	});

	it("resolves the flushed chunk's landing once the server keeps it", async () => {
		renderWithVerify();
		await startRecording();

		const flushed = await flush();
		if (!flushed) throw new Error("nothing flushed");
		const { until, landed } = flushed;
		const sent = uploadChunk.mock.calls[0][0] as { timestamp: Date };
		expect(sent.timestamp.toISOString()).toBe(until);

		let done = false;
		landed.then(() => {
			done = true;
		});
		await act(async () => {});
		expect(done).toBe(false);

		act(() => uploadOptions.onChunkAccepted?.({ timestamp: until }));
		await act(async () => {});
		expect(done).toBe(true);
	});

	it("rejects the landing when the server refuses the chunk", async () => {
		renderWithVerify();
		await startRecording();
		const flushed = await flush();
		if (!flushed) throw new Error("nothing flushed");
		const { until, landed } = flushed;

		act(() => uploadOptions.onChunkFailed?.({ timestamp: until }));
		await expect(landed).rejects.toThrow();
	});

	it("rejects the landing when the upload itself fails", async () => {
		uploadChunk.mockRejectedValue(new Error("S3 down"));
		renderWithVerify();
		await startRecording();
		const flushed = await flush();
		if (!flushed) throw new Error("nothing flushed");
		await expect(flushed.landed).rejects.toThrow();
	});

	it("counts the chunks the server accepted", async () => {
		renderWithVerify();
		await startRecording();
		expect(ctx().chunksLanded).toBe(0);

		act(() =>
			uploadOptions.onChunkAccepted?.({ timestamp: new Date().toISOString() }),
		);
		expect(ctx().chunksLanded).toBe(1);
	});

	it("answers null when the recorder cut nothing", async () => {
		recorder.flushChunk = async () => false;
		renderWithVerify();
		await startRecording();
		expect(await flush()).toBeNull();
	});

	it("finishes from Verify the way Stop then Finish does, once for two taps", async () => {
		renderWithVerify();
		await startRecording();

		await act(async () => {
			await Promise.all([ctx().finishRecording(), ctx().finishRecording()]);
		});

		expect(finish).toHaveBeenCalledTimes(1);
		expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish");
		expect(wakeLock.releaseWakeLock).toHaveBeenCalled();
	});

	it("finishes from Verify while the recorder is idle after a reload", async () => {
		renderWithVerify();
		await waitFor(() => expect(context).not.toBeNull());

		await act(async () => {
			await ctx().finishRecording();
		});

		expect(finish).toHaveBeenCalledTimes(1);
		expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/finish");
	});
});

describe("verify on finish", () => {
	beforeEach(() => {
		project = {
			id: "p1",
			is_verify_enabled: true,
			is_verify_on_finish_enabled: true,
		};
	});

	const stopAfter = async (seconds = 75) => {
		renderAudio();
		await startRecording();
		act(() => recorder.setRecordingTime(seconds));
		fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
		fireEvent.click(
			await screen.findByTestId("portal-audio-stop-finish-button"),
		);
	};

	it("asks to verify while the receipt has not unlocked finishing", async () => {
		artefacts = [{ key: "receipt" }];
		receipt = { finish_unlocked: false };
		await stopAfter();
		expect(
			await screen.findByTestId("portal-audio-verify-button"),
		).toBeTruthy();
	});

	it("asks after only a few seconds of recording", async () => {
		await stopAfter(5);
		expect(
			(await screen.findByTestId("portal-audio-verify-button")).textContent,
		).toContain("Check receipt");
	});

	it("does not ask once the receipt unlocks finishing", async () => {
		receipt = { finish_unlocked: true };
		await stopAfter();
		// Finish goes straight on, as with an approved outcome
		await waitFor(() => expect(finish).toHaveBeenCalled());
		expect(screen.queryByTestId("portal-audio-verify-button")).toBeNull();
	});

	it("opens Verify fresh", async () => {
		await stopAfter();
		fireEvent.click(await screen.findByTestId("portal-audio-verify-button"));
		expect(navigate).toHaveBeenCalledWith("/p1/conversation/c1/verify", {
			state: { fresh: true },
		});
	});
});
