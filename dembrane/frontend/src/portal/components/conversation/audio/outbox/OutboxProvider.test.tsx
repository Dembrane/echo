// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import {
	clearAllParticipantTokens,
	setParticipantToken,
} from "@/lib/participantToken";
import { createDrainer, type OutboxApi } from "./drainOutbox";
import { type Outbox, OutboxProvider, useOutbox } from "./OutboxProvider";
import {
	type ChunkItem,
	type OutboxStore,
	openOutboxStore,
} from "./outboxStore";

const capture = vi.fn();
vi.mock("posthog-js", () => ({
	default: { capture: (...a: unknown[]) => capture(...a) },
}));

const fallbackUpload = vi.fn();
vi.mock("../hooks/useUploadConversationChunk", () => ({
	useUploadConversationChunk: () => ({
		mutateAsync: (...a: unknown[]) => fallbackUpload(...a),
	}),
}));

/**
 * jsdom has no Web Locks. This is a small model of them across tabs: exclusive
 * locks by name, granted in request order a task after they're free; `steal`
 * takes a lock and rejects the old holder's request with an AbortError, which
 * reaches the old tab before the new holder's callback runs, or only once it
 * thaws when that tab is frozen; and query() says which tab holds what.
 */
const lockWorld = () => {
	type Holder = {
		client: string;
		stolen: boolean;
		reject: (e: unknown) => void;
	};
	const holders = new Map<string, Holder>();
	const queues = new Map<string, (() => void)[]>();
	const frozen = new Map<string, (() => void)[]>();
	const later = (fn: () => void) => setTimeout(fn, 0);
	const toClient = (client: string, fn: () => void) => {
		const deferred = frozen.get(client);
		if (deferred) deferred.push(fn);
		else later(fn);
	};
	const abort = () => new DOMException("Aborted", "AbortError");
	const next = (name: string) => queues.get(name)?.shift()?.();

	const client = (id: string) => ({
		query: async () => ({
			held: [...holders].map(([name, holder]) => ({
				clientId: holder.client,
				mode: "exclusive",
				name,
			})),
			pending: [],
		}),
		request: (name: string, ...args: unknown[]) =>
			new Promise((resolve, reject) => {
				const callback = args.at(-1) as (lock: {
					name: string;
					mode: string;
				}) => Promise<unknown>;
				const options = (args.length > 1 ? args[0] : {}) as {
					signal?: AbortSignal;
					steal?: boolean;
				};
				if (options.steal && options.signal)
					return reject(
						new DOMException("steal with signal", "NotSupportedError"),
					);
				const grant = () => {
					const holder: Holder = {
						client: id,
						reject: (e) => toClient(id, () => reject(e)),
						stolen: false,
					};
					holders.set(name, holder);
					later(async () => {
						let result: unknown;
						let failure: unknown;
						let failed = false;
						try {
							result = await callback({ mode: "exclusive", name });
						} catch (error) {
							failed = true;
							failure = error;
						}
						if (holders.get(name) === holder) {
							holders.delete(name);
							next(name);
						}
						// A stolen request was rejected when it was stolen.
						if (holder.stolen) return;
						if (failed) reject(failure);
						else resolve(result);
					});
				};
				if (options.steal) {
					const old = holders.get(name);
					if (old) {
						old.stolen = true;
						old.reject(abort());
					}
					grant();
					return;
				}
				if (options.signal?.aborted) return reject(abort());
				if (!holders.has(name)) {
					grant();
					return;
				}
				const queue = queues.get(name) ?? [];
				queues.set(name, queue);
				const waiter = () => grant();
				queue.push(waiter);
				options.signal?.addEventListener("abort", () => {
					const at = queue.indexOf(waiter);
					if (at === -1) return;
					queue.splice(at, 1);
					reject(abort());
				});
			}),
	});

	return {
		client,
		/** The tab stops hearing back from the lock manager until it thaws. */
		freeze: (id: string) => frozen.set(id, []),
		thaw: (id: string) => {
			const deferred = frozen.get(id) ?? [];
			frozen.delete(id);
			for (const fn of deferred) later(fn);
		},
	};
};

const DRAIN_LOCK = "portal-audio-outbox-v2";
let locks: ReturnType<typeof lockWorld>;
/** Another portal tab, sharing this tab's locks. */
let otherTab: ReturnType<ReturnType<typeof lockWorld>["client"]>;

const setVisibility = (state: DocumentVisibilityState) => {
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		value: state,
	});
};

/** The page goes on screen, as when the participant switches back to its tab. */
const comeOnScreen = () =>
	act(() => {
		setVisibility("visible");
		document.dispatchEvent(new Event("visibilitychange"));
	});

/** A chunk another tab queued, waiting for whichever tab drains. */
const queueFromAnotherTab = async () => {
	const store = await openSameStore();
	await store.enqueueChunk({
		audio: new Uint8Array([1, 2, 3]).buffer,
		conversationId: "conv-1",
		mimeType: "audio/webm",
		source: "PORTAL_AUDIO",
		timestamp: STARTED_AT,
	});
	store.close();
};

const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

let dbName: string;
let api: { [K in keyof OutboxApi]: Mock<OutboxApi[K]> };
let outbox: Outbox;

const Capture = () => {
	outbox = useOutbox();
	return <span data-testid="count">{outbox.queuedCount("conv-1")}</span>;
};

const tree = (
	openStore: () => Promise<OutboxStore> = () => openOutboxStore({ dbName }),
): ReactNode => (
	<QueryClientProvider client={new QueryClient()}>
		<OutboxProvider api={api} openStore={openStore}>
			<Capture />
		</OutboxProvider>
	</QueryClientProvider>
);

/** When each test's recording starts. */
const STARTED_AT = "2026-10-14T10:00:00.000Z";

const slice = (...bytes: number[]) =>
	new Blob([new Uint8Array(bytes)], { type: "audio/webm" });

/** Opens one chunk, the way the recorder does as a MediaRecorder starts. */
const begin = () =>
	outbox
		.openChunkSink({ conversationId: "conv-1", source: "PORTAL_AUDIO" })
		.begin("audio/webm");

/** Records one chunk the way the recorder does: its slices, then the seal. */
const recordChunk = (...slices: Blob[]) => {
	const writer = begin();
	for (const s of slices.length ? slices : [slice(1, 2, 3)]) writer.append(s);
	return writer.seal();
};

const bytesOf = (audio: ArrayBuffer) => Array.from(new Uint8Array(audio));

/** A second connection to the provider's database, as another tab would have. */
const openSameStore = () => openOutboxStore({ dbName });

const waitForSlices = (store: OutboxStore, sliceCount: number) =>
	waitFor(async () =>
		expect(await store.listSliceGroups()).toEqual([
			expect.objectContaining({ conversationId: "conv-1", sliceCount }),
		]),
	);

const neverSettles = () => new Promise<never>(() => {});

beforeEach(() => {
	dbName = `provider-test-${crypto.randomUUID()}`;
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date(STARTED_AT));
	locks = lockWorld();
	otherTab = locks.client("other-tab");
	Object.defineProperty(navigator, "locks", {
		configurable: true,
		value: locks.client("this-tab"),
	});
	setVisibility("visible");
	api = {
		confirm: vi.fn<OutboxApi["confirm"]>().mockResolvedValue(undefined),
		upload: vi
			.fn<OutboxApi["upload"]>()
			.mockResolvedValue({ chunk_id: "c1", file_url: "https://s3/c1" }),
	};
	fallbackUpload.mockResolvedValue({});
});

afterEach(() => {
	cleanup();
	clearAllParticipantTokens();
	vi.useRealTimers();
	vi.clearAllMocks();
});

it("sends a recorded chunk and settles once it's confirmed", async () => {
	const { getByTestId } = render(tree());

	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));

	expect(api.upload).toHaveBeenCalledWith(
		expect.objectContaining({
			conversationId: "conv-1",
			mimeType: "audio/webm",
			source: "PORTAL_AUDIO",
			timestamp: STARTED_AT,
		}),
	);
	expect(api.confirm).toHaveBeenCalledTimes(1);
	expect(getByTestId("count").textContent).toBe("0");
	expect(capture).toHaveBeenCalledWith(
		"portal_outbox_delivered",
		expect.objectContaining({
			attempts: 1,
			conversation_id: "conv-1",
			kind: "chunk",
		}),
	);
});

it("counts a chunk as queued while it can't be sent", async () => {
	api.upload.mockImplementation(neverSettles);
	const { getByTestId } = render(tree());

	await act(() => recordChunk());

	await waitFor(() => expect(getByTestId("count").textContent).toBe("1"));
});

it("keeps a chunk it couldn't send across a reload, and sends it then", async () => {
	api.upload.mockRejectedValue(new Error("Network Error"));
	const first = render(tree());
	await act(() => recordChunk());
	await waitFor(() => expect(api.upload).toHaveBeenCalled());
	first.unmount();

	api.upload.mockResolvedValue({ chunk_id: "c1", file_url: "https://s3/c1" });
	render(tree());

	await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	await act(() => outbox.settled("conv-1"));
});

it("hands the queue to the next page when the first goes away while it's starting up", async () => {
	const queued = await openSameStore();
	await queued.enqueueChunk({
		audio: new Uint8Array([1, 2, 3]).buffer,
		conversationId: "conv-1",
		mimeType: "audio/webm",
		source: "PORTAL_AUDIO",
		timestamp: STARTED_AT,
	});
	queued.close();
	let reachedLastStep = () => {};
	const lastStep = new Promise<void>((resolve) => {
		reachedLastStep = resolve;
	});
	let finishStartup = () => {};
	// The drainer's last startup step, held open until the page is gone.
	const openStore = async () => ({
		...(await openSameStore()),
		purgeOlderThan: () => {
			reachedLastStep();
			return new Promise<ChunkItem[]>((resolve) => {
				finishStartup = () => resolve([]);
			});
		},
	});
	const first = render(tree(openStore));
	await act(() => lastStep);
	first.unmount();
	await act(async () => finishStartup());

	render(tree());

	await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
});

it("timestamps a normal cut at the end of the clip for Verify, even if the outbox sends it later", async () => {
	render(tree());
	const writer = begin();
	writer.append(slice(1, 2, 3));
	const cutAt = new Date(Date.parse(STARTED_AT) + 20000);
	vi.setSystemTime(new Date(cutAt.getTime() + 30000));
	await act(() => writer.seal(cutAt));
	await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	expect(api.confirm.mock.calls[0][0].timestamp).toBe(cutAt.toISOString());
});

it("sends a chunk with its participant token after the tab that recorded it is gone", async () => {
	setParticipantToken("conv-1", "p1.conv1.sig");
	api.upload.mockRejectedValue(new Error("Network Error"));
	const first = render(tree());
	await act(() => recordChunk());
	await waitFor(() => expect(api.upload).toHaveBeenCalled());
	first.unmount();
	clearAllParticipantTokens(); // a new tab starts with none

	api.upload.mockResolvedValue({ chunk_id: "c1", file_url: "https://s3/c1" });
	render(tree());

	await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	expect(api.confirm.mock.calls[0][0].participantToken).toBe("p1.conv1.sig");
});

describe("the drain lock", () => {
	/** A portal tab the phone froze in the background: it holds the drain lock and never lets go. */
	const frozenTabHoldsTheLock = () => {
		const state = { lost: false };
		locks.freeze("other-tab");
		void otherTab
			.request(DRAIN_LOCK, () => neverSettles())
			.catch(() => {
				state.lost = true;
			});
		return state;
	};

	it("is taken from a frozen tab when this tab starts recording", async () => {
		setVisibility("hidden"); // so only the recording start can take it
		frozenTabHoldsTheLock();
		render(tree());
		await act(() => tick());

		await act(() => recordChunk());
		await act(() => outbox.settled("conv-1"));

		expect(api.confirm).toHaveBeenCalledTimes(1);
	});

	it("is taken from a frozen tab when this tab comes on screen", async () => {
		setVisibility("hidden");
		frozenTabHoldsTheLock();
		render(tree());
		await queueFromAnotherTab();
		await act(() => tick());
		expect(api.upload).not.toHaveBeenCalled();

		await comeOnScreen();

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	});

	it("is taken from a frozen tab by a page that opens on screen", async () => {
		const frozen = frozenTabHoldsTheLock();
		render(tree());
		await queueFromAnotherTab();

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		locks.thaw("other-tab");
		await waitFor(() => expect(frozen.lost).toBe(true));
	});

	it("stops this tab sending once another tab takes it, and sends again once it's free", async () => {
		render(tree());
		await act(() => outbox.settled("conv-1")); // this tab's drainer has started
		let releaseOther = () => {};
		await act(
			() =>
				new Promise<void>((tookIt) => {
					void otherTab.request(
						DRAIN_LOCK,
						{ steal: true },
						() =>
							new Promise<void>((resolve) => {
								tookIt();
								releaseOther = resolve;
							}),
					);
				}),
		);

		await queueFromAnotherTab();
		act(() => {
			window.dispatchEvent(new Event("online"));
		});
		await act(() => tick());
		expect(api.upload).not.toHaveBeenCalled();

		await act(async () => releaseOther());

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		expect(capture).toHaveBeenCalledWith("portal_outbox_drain_handed_over", {});
	});

	it("is taken back by a frozen tab that wakes on screen to find it gone", async () => {
		setVisibility("hidden");
		render(tree());
		await act(() => outbox.settled("conv-1")); // this tab holds the lock
		// The phone freezes this tab; another tab takes the lock and is frozen in turn.
		locks.freeze("this-tab");
		void otherTab
			.request(DRAIN_LOCK, { steal: true }, () => neverSettles())
			.catch(() => {});
		await act(() => tick());

		// This tab wakes on screen; the news that its lock was taken comes after.
		await comeOnScreen();
		await act(() => tick());
		locks.thaw("this-tab");
		await waitFor(() =>
			expect(capture).toHaveBeenCalledWith(
				"portal_outbox_drain_handed_over",
				{},
			),
		);

		// Its old drainer has stopped: only a drainer it gets back can send this.
		await queueFromAnotherTab();
		act(() => {
			window.dispatchEvent(new Event("online"));
		});
		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	});

	it("isn't asked for again in a loop when this tab's drainer fails to start", async () => {
		const purge = vi.fn(async () => {
			throw new DOMException("Transaction aborted", "AbortError");
		});
		const openStore = async () => ({
			...(await openSameStore()),
			purgeOlderThan: purge,
		});
		render(tree(openStore));

		await waitFor(() => expect(purge).toHaveBeenCalled());
		await act(() => tick(200));

		expect(purge).toHaveBeenCalledTimes(1);
		expect(capture).not.toHaveBeenCalledWith(
			"portal_outbox_drain_handed_over",
			expect.anything(),
		);
	});
});

it("settles at finish when the store can no longer be read", async () => {
	const openStore = async () => ({
		...(await openSameStore()),
		list: async () => {
			throw new Error("Reopening the outbox database timed out");
		},
	});
	render(tree(openStore));

	await act(() => outbox.settled("conv-1"));

	expect(capture).toHaveBeenCalledWith(
		"portal_outbox_store_failed",
		expect.objectContaining({ stage: "list" }),
	);
});

it("sends from memory while the store is slow to open, and uses the store once it's there", async () => {
	let opened = () => {};
	const openStore = async () => {
		await new Promise<void>((resolve) => {
			opened = resolve;
		});
		return openSameStore();
	};
	render(
		<QueryClientProvider client={new QueryClient()}>
			<OutboxProvider api={api} openStore={openStore} storeWaitMs={50}>
				<Capture />
			</OutboxProvider>
		</QueryClientProvider>,
	);

	await act(() => recordChunk());
	await waitFor(() => expect(fallbackUpload).toHaveBeenCalledTimes(1));
	expect(api.upload).not.toHaveBeenCalled();

	await act(async () => opened());
	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));

	expect(api.confirm).toHaveBeenCalledTimes(1);
	expect(fallbackUpload).toHaveBeenCalledTimes(1);
});

describe("tabs and audio from the build before this one", () => {
	it("sends audio an earlier build left queued, keeping the upload it had made", async () => {
		// Written by the earlier build: the same database and the same item shape.
		const store = await openSameStore();
		const { seq } = await store.enqueueChunk({
			audio: new Uint8Array([1, 2, 3]).buffer,
			conversationId: "conv-1",
			mimeType: "audio/webm",
			source: "PORTAL_AUDIO",
			timestamp: STARTED_AT,
		});
		await store.markUploaded(seq, {
			chunk_id: "old",
			file_url: "https://s3/old",
		});
		store.close();

		render(tree());

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		expect(api.upload).not.toHaveBeenCalled();
		expect(api.confirm.mock.calls[0][1]).toEqual({
			chunk_id: "old",
			file_url: "https://s3/old",
		});
	});

	it("holds the earlier build's drain lock, so an old-build tab can't start draining beside it", async () => {
		render(tree());

		await waitFor(async () =>
			expect((await navigator.locks.query()).held).toContainEqual(
				expect.objectContaining({
					clientId: "this-tab",
					name: "portal-audio-outbox",
				}),
			),
		);
	});

	it("tells old-build pages when it has sent their audio, so their finish completes", async () => {
		render(tree());
		await act(() => outbox.settled("conv-1"));
		const heard: unknown[] = [];
		const oldPage = new BroadcastChannel("portal-audio-outbox");
		oldPage.onmessage = ({ data }) => heard.push(data);
		await queueFromAnotherTab();

		const oldTab = new BroadcastChannel("portal-audio-outbox");
		oldTab.postMessage("changed");
		oldTab.close();

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		// The first is the old tab's own announcement; the next comes from this tab.
		await waitFor(() =>
			expect(heard.filter((m) => m === "changed").length).toBeGreaterThan(1),
		);
		oldPage.close();
	});

	it("sends at once what an old-build tab queues and announces", async () => {
		render(tree());
		await act(() => outbox.settled("conv-1")); // this tab drains, and is idle
		await queueFromAnotherTab();

		const oldTab = new BroadcastChannel("portal-audio-outbox");
		oldTab.postMessage("changed");
		oldTab.close();

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
	});
});

it("tries again as soon as the browser is back online", async () => {
	api.upload.mockRejectedValueOnce(new Error("Network Error"));
	render(tree());
	await act(() => recordChunk());
	await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));

	// The clock is stopped, so only the online event can explain a retry.
	act(() => {
		window.dispatchEvent(new Event("online"));
	});

	await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1), {
		timeout: 1_000,
	});
});

it("uploads the whole chunk directly, as before, when the store can't be opened", async () => {
	render(tree(() => Promise.reject(new Error("IndexedDB unavailable"))));

	await act(() => recordChunk(slice(1, 2), slice(3)));
	await act(() => outbox.settled("conv-1"));

	expect(fallbackUpload).toHaveBeenCalledTimes(1);
	const [{ chunk, ...rest }] = fallbackUpload.mock.calls[0];
	expect(rest).toMatchObject({
		conversationId: "conv-1",
		source: "PORTAL_AUDIO",
		timestamp: new Date(STARTED_AT),
	});
	expect(chunk.type).toBe("audio/webm");
	expect(bytesOf(await chunk.arrayBuffer())).toEqual([1, 2, 3]);
	expect(api.upload).not.toHaveBeenCalled();
	expect(capture).toHaveBeenCalledWith(
		"portal_outbox_store_failed",
		expect.objectContaining({ stage: "open" }),
	);
});

it("counts a direct upload as queued until it's done", async () => {
	let finishUpload = () => {};
	fallbackUpload.mockReturnValue(
		new Promise<void>((resolve) => {
			finishUpload = resolve;
		}),
	);
	const { getByTestId } = render(
		tree(() => Promise.reject(new Error("IndexedDB unavailable"))),
	);

	await act(() => recordChunk());
	expect(getByTestId("count").textContent).toBe("1");

	await act(async () => finishUpload());
	await act(() => outbox.settled("conv-1"));
	expect(getByTestId("count").textContent).toBe("0");
});

it("counts a chunk from the moment it's sealed, before it's stored", async () => {
	render(tree());
	await act(() => outbox.settled("conv-1")); // the store is open

	let sealed: Promise<void> = Promise.resolve();
	act(() => {
		sealed = recordChunk();
	});

	expect(outbox.queuedCount("conv-1")).toBe(1);
	await act(() => sealed);
});

it("counts the whole session, not just what's queued now", async () => {
	render(tree());
	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));
	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));
	expect(outbox.progress("conv-1")).toEqual({ queued: 0, sent: 2, total: 2 });

	api.upload.mockImplementation(neverSettles);
	await act(() => recordChunk());
	await waitFor(() =>
		expect(outbox.progress("conv-1")).toEqual({ queued: 1, sent: 2, total: 3 }),
	);
});

it("counts a direct upload that landed as sent", async () => {
	render(tree(() => Promise.reject(new Error("IndexedDB unavailable"))));

	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));

	expect(outbox.progress("conv-1")).toEqual({ queued: 0, sent: 1, total: 1 });
});

it("tells the conversation's listener a chunk was kept, and any limit it hit", async () => {
	api.confirm.mockResolvedValueOnce({ recording_stop: "audio_conversation" });
	render(tree());
	const conv1 = vi.fn();
	const conv2 = vi.fn();
	act(() => {
		outbox.onRecordingNotice("conv-1", conv1);
		outbox.onRecordingNotice("conv-2", conv2);
	});

	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));

	expect(conv1).toHaveBeenCalledWith({
		accepted: true,
		recordedAt: STARTED_AT,
		stop: "audio_conversation",
	});
	expect(conv2).not.toHaveBeenCalled();
});

it("parks a chunk a recording limit refuses, says so once, and settles", async () => {
	api.upload.mockRejectedValueOnce(
		Object.assign(new Error("HTTP 402"), {
			isAxiosError: true,
			response: {
				data: { detail: { error: "FREE_TIER_LIMIT", limit: "ai_budget" } },
				status: 402,
			},
		}),
	);
	render(tree());
	const listener = vi.fn();
	act(() => {
		outbox.onRecordingNotice("conv-1", listener);
	});

	await act(() => recordChunk());
	await act(() => outbox.settled("conv-1"));

	expect(listener).toHaveBeenCalledTimes(1);
	expect(listener).toHaveBeenCalledWith({
		accepted: false,
		recordedAt: STARTED_AT,
		stop: "ai_budget",
	});
	expect(api.upload).toHaveBeenCalledTimes(1);
	// Kept on the device, but nothing waits on it: Finish isn't held up.
	expect(outbox.queuedCount("conv-1")).toBe(0);
	const store = await openSameStore();
	expect(await store.list()).toHaveLength(1);
	store.close();
});

it("keeps whole chunks only, as before, in a browser without Web Locks", async () => {
	Object.defineProperty(navigator, "locks", {
		configurable: true,
		value: undefined,
	});
	render(tree());
	const other = await openSameStore();

	const writer = begin();
	writer.append(slice(1, 2));
	writer.append(slice(3));
	await act(async () => {});
	// Nothing could ever recover these, or clear them away.
	expect(await other.listSliceGroups()).toEqual([]);

	await act(() => writer.seal());
	await act(() => outbox.settled("conv-1"));

	expect(api.upload).toHaveBeenCalledTimes(1);
	expect(bytesOf(api.upload.mock.calls[0][0].audio)).toEqual([1, 2, 3]);
	other.close();
});

describe("a chunk written a slice at a time", () => {
	it("keeps each slice on the device as it's recorded, before the chunk is sealed", async () => {
		render(tree());
		const store = await openSameStore();

		const writer = begin();
		writer.append(slice(1, 2));
		writer.append(slice(3));

		await waitFor(async () =>
			expect(await store.listSliceGroups()).toEqual([
				expect.objectContaining({
					bytes: 3,
					conversationId: "conv-1",
					sliceCount: 2,
					startedAt: STARTED_AT,
				}),
			]),
		);
		expect(api.upload).not.toHaveBeenCalled();
		store.close();
	});

	it("seals the slices into one chunk, timed from when recording began", async () => {
		render(tree());
		const writer = begin();
		writer.append(slice(1, 2));
		writer.append(slice(3, 4));
		writer.append(slice(5));
		vi.setSystemTime(new Date("2026-10-14T10:00:30.000Z"));

		await act(() => writer.seal());
		await act(() => outbox.settled("conv-1"));

		expect(api.upload).toHaveBeenCalledTimes(1);
		const [item] = api.upload.mock.calls[0];
		expect(bytesOf(item.audio)).toEqual([1, 2, 3, 4, 5]);
		expect(item).toMatchObject({
			conversationId: "conv-1",
			mimeType: "audio/webm",
			source: "PORTAL_AUDIO",
			timestamp: STARTED_AT,
		});
		expect(item.recovered).toBeUndefined();
		const store = await openSameStore();
		expect(await store.listSliceGroups()).toEqual([]);
		store.close();
	});

	it("waits in a settled() called right after the seal, until that chunk is sent", async () => {
		let sendUpload = () => {};
		api.upload.mockReturnValueOnce(
			new Promise((resolve) => {
				sendUpload = () =>
					resolve({ chunk_id: "c1", file_url: "https://s3/c1" });
			}),
		);
		render(tree());
		await act(() => outbox.settled("conv-1")); // the store is open
		const writer = begin();
		writer.append(slice(1, 2, 3));

		let settled = false;
		act(() => {
			void writer.seal();
			void outbox.settled("conv-1").then(() => {
				settled = true;
			});
		});
		await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
		expect(settled).toBe(false);

		await act(async () => sendUpload());
		await waitFor(() => expect(settled).toBe(true));
		expect(api.confirm).toHaveBeenCalledTimes(1);
	});

	it("isn't taken for a dead recording by another tab while it's still recording", async () => {
		render(tree());
		await act(() => outbox.settled("conv-1")); // this tab's drainer has started
		const store = await openSameStore();
		const writer = begin();
		writer.append(slice(...new Array(1200).fill(7)));
		await waitForSlices(store, 1);

		// Another tab opens, and its drainer looks for recordings that died mid-chunk.
		await createDrainer({ api, store }).start();

		expect(await store.listSliceGroups()).toHaveLength(1);
		expect(await store.list()).toEqual([]);
		await act(() => writer.seal());
		await act(() => outbox.settled("conv-1"));
		expect(api.upload).toHaveBeenCalledTimes(1);
		expect(api.upload.mock.calls[0][0].recovered).toBeUndefined();
		store.close();
	});

	it("is sent as recovered by the next page when its tab went away mid-chunk", async () => {
		const first = render(tree());
		const store = await openSameStore();
		const writer = begin();
		writer.append(slice(...new Array(800).fill(1)));
		writer.append(slice(...new Array(800).fill(2)));
		await waitForSlices(store, 2);
		store.close();

		first.unmount(); // never sealed
		render(tree());

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		const [item] = api.upload.mock.calls[0];
		expect(item).toMatchObject({
			conversationId: "conv-1",
			recovered: true,
			timestamp: STARTED_AT,
		});
		expect(item.audio.byteLength).toBe(1_600);
		expect(capture).toHaveBeenCalledWith(
			"portal_outbox_recovered",
			expect.objectContaining({ conversation_id: "conv-1", slices: 2 }),
		);
	});

	it("keeps the participant token with a recording that died mid-chunk", async () => {
		setParticipantToken("conv-1", "p1.conv1.sig");
		const first = render(tree());
		const store = await openSameStore();
		const writer = begin();
		writer.append(slice(...new Array(1600).fill(1)));
		await waitForSlices(store, 1);
		store.close();
		first.unmount(); // never sealed
		clearAllParticipantTokens(); // the browser was killed

		render(tree());

		await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
		expect(api.upload.mock.calls[0][0]).toMatchObject({
			participantToken: "p1.conv1.sig",
			recovered: true,
		});
	});

	it("sends the whole chunk once, from memory, when a slice can't be stored", async () => {
		const openStore = async () => {
			const store = await openOutboxStore({ dbName });
			return {
				...store,
				appendSlice: (s: Parameters<OutboxStore["appendSlice"]>[0]) =>
					s.index === 1
						? Promise.reject(new Error("QuotaExceededError"))
						: store.appendSlice(s),
			};
		};
		render(tree(openStore));

		await act(() => recordChunk(slice(1, 2), slice(3, 4), slice(5)));
		await act(() => outbox.settled("conv-1"));

		expect(api.upload).toHaveBeenCalledTimes(1);
		expect(bytesOf(api.upload.mock.calls[0][0].audio)).toEqual([1, 2, 3, 4, 5]);
		// The slice that did land is gone, so no later page sends it again.
		const store = await openSameStore();
		expect(await store.listSliceGroups()).toEqual([]);
		store.close();
		expect(capture).toHaveBeenCalledWith(
			"portal_outbox_store_failed",
			expect.objectContaining({ stage: "append" }),
		);
	});
});
