import { useQueryClient } from "@tanstack/react-query";
import posthog from "posthog-js";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	portalRecordingRefusal,
	type RecordingRefusal,
	recordingStopOf,
} from "@/lib/freeTier";
import { getParticipantToken } from "@/lib/participantToken";
import type { ChunkSink } from "../hooks/useChunkedAudioRecorder";
import { useUploadConversationChunk } from "../hooks/useUploadConversationChunk";
import type { OutboxApi, OutboxEvent } from "./drainOutbox";
import type { OutboxStore } from "./outboxStore";
import { holdRecordingLock } from "./recordingLock";

// The store, drainer and API load after the first screen: the portal's first
// load has a size budget (scripts/check-portal-bundle.mjs), and nothing here
// is needed before a chunk exists or the page has settled.
const openOutboxStore = () =>
	import("./outboxStore").then((m) => m.openOutboxStore());
const loadOutboxApi = () => import("./outboxApi").then((m) => m.outboxApi);

/**
 * Only one tab sends at a time; the others queue and wait their turn. The tab
 * on screen or recording takes it over: a phone freezes a portal tab left in
 * the background without releasing its lock, and the recording tab would
 * otherwise hold all its audio until the participant finished.
 */
// "-v2": a tab still running the build before this one never stops when its
// lock is taken. Apart, it only drains when it's woken itself, instead of
// on every chunk this tab queues, alongside it.
const DRAIN_LOCK = "portal-audio-outbox-v2";
/** Tells the other tabs the queue changed: wake up, recount. */
const CHANNEL = "portal-audio-outbox-v2";
/**
 * How long a write waits for the store to open before the chunk is sent from
 * memory instead. The open goes on, and later chunks use the store once it's there.
 */
const STORE_WAIT_MS = 10_000;
/**
 * The lock and channel of the build before this one. This build holds the old
 * lock, in turn, so an old-build tab never starts draining beside it, and
 * listens on the old channel, so audio an old-build tab queues still goes out
 * at once. It never posts there: that would wake an old drainer alongside it.
 */
const OLD_DRAIN_LOCK = "portal-audio-outbox";
const OLD_CHANNEL = "portal-audio-outbox";
/** If a drain pass itself fails (IndexedDB trouble), try again after this. */
const DRAIN_ERROR_RETRY_MS = 60_000;

/** One stretch of holding the drain lock. */
type DrainHold = { lost: boolean; stop: () => void };

export type ChunkMeta = {
	conversationId: string;
	source: string;
};

/**
 * What the server said about a conversation's audio. accepted: the chunk was
 * kept. stop: a recording limit was hit, so the recording has to end.
 */
export type RecordingNotice = {
	accepted: boolean;
	stop: RecordingRefusal | null;
	/** When the chunk was recorded (ISO), so a screen can tell its own audio from an earlier page's. */
	recordedAt: string;
};

type NoticeMessage = { conversationId: string; notice: RecordingNotice };

/** The notice a drainer event carries for the recording screen, if any. */
const noticeOf = (event: OutboxEvent): NoticeMessage | null => {
	if (event.type === "delivered")
		return {
			conversationId: event.item.conversationId,
			notice: {
				accepted: true,
				recordedAt: event.item.timestamp,
				stop: recordingStopOf(event.response),
			},
		};
	// Only the first refusal: a parked chunk refused again on a later try says nothing new.
	if (event.type === "parked" && !event.again) {
		const stop = portalRecordingRefusal(event.error);
		if (stop)
			return {
				conversationId: event.item.conversationId,
				notice: { accepted: false, recordedAt: event.item.timestamp, stop },
			};
	}
	return null;
};

export type Outbox = {
	/**
	 * Where a recorder writes this conversation's audio. Each slice is kept on
	 * this device as it's recorded, so a crash loses at most the last one, and
	 * each sealed chunk is sent when it can be.
	 */
	openChunkSink: (meta: ChunkMeta) => ChunkSink;
	/** Items for this conversation still waiting to send. Re-renders on change. */
	queuedCount: (conversationId: string) => number;
	/**
	 * This conversation's chunks since the page loaded: `sent` of `total`,
	 * with `queued` still waiting. Re-renders on change.
	 */
	progress: (conversationId: string) => OutboxProgress;
	/** Resolves once nothing for this conversation is waiting to send. */
	settled: (conversationId: string) => Promise<void>;
	/**
	 * Calls back with what the server says about this conversation's audio,
	 * from whichever tab sends it. Returns the unsubscribe.
	 */
	onRecordingNotice: (
		conversationId: string,
		listener: (notice: RecordingNotice) => void,
	) => () => void;
};

export type OutboxProgress = { queued: number; sent: number; total: number };

const OutboxContext = createContext<Outbox | null>(null);

export const useOutbox = () => {
	const outbox = useContext(OutboxContext);
	if (!outbox) throw new Error("useOutbox needs an OutboxProvider");
	return outbox;
};

/** Kept with the audio: this tab's sessionStorage is gone by the time a later tab sends it. */
const savedToken = (conversationId: string) =>
	getParticipantToken(conversationId) ?? undefined;

const errorMessage = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

const capture = (event: OutboxEvent) => {
	switch (event.type) {
		case "delivered":
			posthog.capture("portal_outbox_delivered", {
				age_ms: event.ageMs,
				attempts: event.attempts,
				conversation_id: event.item.conversationId,
				kind: event.item.kind,
				// It had been parked: a limit lifted and the audio landed later.
				parked: !!event.item.parked,
				recovered: !!event.item.recovered,
			});
			return;
		case "parked":
			// Once per chunk, not every hourly retry.
			if (!event.again)
				posthog.capture("portal_outbox_parked", {
					conversation_id: event.item.conversationId,
					error: errorMessage(event.error),
				});
			return;
		case "dropped":
			posthog.capture("portal_outbox_dropped", {
				conversation_id: event.item.conversationId,
				kind: event.item.kind,
				reason: event.reason,
			});
			return;
		case "discarded":
			posthog.capture("portal_outbox_dropped", {
				bytes: event.group.bytes,
				conversation_id: event.group.conversationId,
				kind: "slices",
				reason: event.reason,
			});
			return;
		case "recovered":
			posthog.capture("portal_outbox_recovered", {
				bytes: event.group.bytes,
				conversation_id: event.group.conversationId,
				slices: event.group.sliceCount,
			});
			return;
		case "retrying":
			// Once per item, not every retry: delivered/dropped carry the attempts.
			if (event.attempts === 1)
				posthog.capture("portal_outbox_retrying", {
					conversation_id: event.item.conversationId,
					error: errorMessage(event.error),
					kind: event.item.kind,
				});
			return;
	}
};

/**
 * Keeps the participant's audio on the device until the server has it, and
 * sends it from whichever portal page is open. Mounted once, in the layout.
 */
export const OutboxProvider = ({
	children,
	api,
	openStore = openOutboxStore,
	storeWaitMs = STORE_WAIT_MS,
}: {
	children: ReactNode;
	api?: OutboxApi;
	openStore?: () => Promise<OutboxStore>;
	storeWaitMs?: number;
}) => {
	const queryClient = useQueryClient();

	const noticeListeners = useRef(
		new Set<{
			conversationId: string;
			listener: (notice: RecordingNotice) => void;
		}>(),
	);
	const notify = useCallback(({ conversationId, notice }: NoticeMessage) => {
		for (const entry of noticeListeners.current)
			if (entry.conversationId === conversationId) entry.listener(notice);
	}, []);

	// Today's in-memory upload, for when the store can't be used. Its callbacks
	// don't say which conversation, so notices go to the one it last sent for.
	const directConversationRef = useRef("");
	const { mutateAsync: uploadDirectly } = useUploadConversationChunk({
		onChunkAccepted: () =>
			notify({
				conversationId: directConversationRef.current,
				notice: {
					accepted: true,
					recordedAt: new Date().toISOString(),
					stop: null,
				},
			}),
		onRecordingStop: (stop, accepted) =>
			notify({
				conversationId: directConversationRef.current,
				notice: { accepted, recordedAt: new Date().toISOString(), stop },
			}),
	});

	/** The store for a write: null if it failed, or hasn't opened within the wait. */
	const storeRef = useRef<() => Promise<OutboxStore | null>>(async () => null);
	const kickRef = useRef<() => void>(() => {});
	const retryNowRef = useRef<() => void>(() => {});
	/** Takes the drain lock over from whichever tab holds it. */
	const claimRef = useRef<() => void>(() => {});
	const channelRef = useRef<BroadcastChannel | null>(null);
	const refreshRef = useRef<(alongside?: () => void) => Promise<void>>(
		async () => {},
	);
	/** Releases the recording lock of each slice group still being written. */
	const recordingLocks = useRef(new Set<() => void>());

	// Counts live in a ref so waiters resolve the moment they change, not after
	// a render; the version only makes readers of queuedCount re-render.
	const counts = useRef({
		/** Direct uploads that landed: the session total keeps them. */
		directSent: {} as Record<string, number>,
		/** Handed over but not (or never to be) in the store: enqueuing, or direct uploads. */
		inMemory: {} as Record<string, number>,
		/** Every stored item seen since the page loaded, by seq: the session total. */
		seen: {} as Record<string, Set<number>>,
		stored: {} as Record<string, number>,
	});
	const [version, setVersion] = useState(0);
	const waiters = useRef(
		new Set<{ conversationId: string; done: () => void }>(),
	);

	const queued = useCallback(
		(conversationId: string) =>
			(counts.current.stored[conversationId] ?? 0) +
			(counts.current.inMemory[conversationId] ?? 0),
		[],
	);

	const countsChanged = useCallback(() => {
		setVersion((v) => v + 1);
		for (const waiter of waiters.current) {
			if (queued(waiter.conversationId) === 0) {
				waiters.current.delete(waiter);
				waiter.done();
			}
		}
	}, [queued]);

	useEffect(() => {
		let cancelled = false;
		// Made up front, so an unmount that lands while this tab is still becoming the
		// drainer releases the lock too, and the next page can drain.
		let releaseLock = () => {};
		const lockReleased = new Promise<void>((resolve) => {
			releaseLock = resolve;
		});
		const lockAbort = new AbortController();

		const storePromise = openStore().catch((error) => {
			posthog.capture("portal_outbox_store_failed", {
				error: errorMessage(error),
				stage: "open",
			});
			return null;
		});
		let opened: OutboxStore | null = null;
		void storePromise.then((store) => {
			opened = store;
		});
		storeRef.current = () =>
			opened
				? Promise.resolve(opened)
				: Promise.race([
						storePromise,
						new Promise<null>((resolve) =>
							setTimeout(() => resolve(null), storeWaitMs),
						),
					]);

		// `alongside` changes the counts in the same update as the recount, so
		// no reader sees the queue in between.
		const refresh = async (alongside?: () => void) => {
			const store = await storePromise;
			if (!store || cancelled) return;
			let items: Awaited<ReturnType<OutboxStore["list"]>>;
			try {
				items = await store.list();
			} catch (error) {
				// Unreadable: nothing here can be sent from this tab either, so
				// nothing waits on it. It goes out from the next page that can read it.
				posthog.capture("portal_outbox_store_failed", {
					error: errorMessage(error),
					stage: "list",
				});
				items = [];
			}
			if (cancelled) return;
			const next: Record<string, number> = {};
			const { seen } = counts.current;
			for (const item of items) {
				// Parked audio waits on a limit or a token, not the network: nothing waits on
				// it, and progress doesn't count it as sent.
				if (item.parked) {
					seen[item.conversationId]?.delete(item.seq);
					continue;
				}
				next[item.conversationId] = (next[item.conversationId] ?? 0) + 1;
				seen[item.conversationId] ??= new Set();
				seen[item.conversationId].add(item.seq);
			}
			counts.current.stored = next;
			alongside?.();
			countsChanged();
		};
		refreshRef.current = refresh;

		const channel =
			typeof BroadcastChannel === "undefined"
				? null
				: new BroadcastChannel(CHANNEL);
		channelRef.current = channel;
		const oldChannel =
			typeof BroadcastChannel === "undefined"
				? null
				: new BroadcastChannel(OLD_CHANNEL);
		// Never stolen and never drained under: only a fence against old-build drainers.
		let fenceHeld = false;
		void navigator.locks
			?.request?.(OLD_DRAIN_LOCK, { signal: lockAbort.signal }, () => {
				fenceHeld = true;
				return lockReleased;
			})
			.catch(() => {});
		/**
		 * Also tells old-build pages, so one waiting to finish sees its audio
		 * sent. Only while this tab holds the old lock: then no old-build
		 * drainer exists for the message to wake.
		 */
		const post = (message: "changed" | NoticeMessage) => {
			channel?.postMessage(message);
			if (fenceHeld) oldChannel?.postMessage(message);
		};
		const announce = () => post("changed");

		const onEvent = (event: OutboxEvent) => {
			capture(event);
			const message = noticeOf(event);
			if (message) {
				notify(message);
				// The screen recording this conversation may be in another tab.
				post(message);
			}
			if (event.type === "delivered") {
				const { conversationId } = event.item;
				queryClient.invalidateQueries({
					queryKey: ["conversations", conversationId],
				});
				queryClient.invalidateQueries({
					queryKey: ["participant", "conversation_chunks", conversationId],
				});
			}
			if (event.type !== "retrying") {
				void refresh();
				announce();
			}
		};

		// Only the tab holding the drain lock has a drainer; kicking elsewhere is a no-op.
		const becomeDrainer = async (store: OutboxStore, hold: DrainHold) => {
			const [{ createDrainer }, drainApi] = await Promise.all([
				import("./drainOutbox"),
				api ?? loadOutboxApi(),
			]);
			if (cancelled || hold.lost) return;
			const drainer = createDrainer({ api: drainApi, onEvent, store });
			let timer: ReturnType<typeof setTimeout> | undefined;
			const kick = async () => {
				clearTimeout(timer);
				try {
					const wait = await drainer.drain();
					if (!cancelled && !hold.lost && wait !== null)
						timer = setTimeout(kick, wait);
				} catch (error) {
					console.error("[Outbox] drain failed", error);
					if (!cancelled && !hold.lost)
						timer = setTimeout(kick, DRAIN_ERROR_RETRY_MS);
				}
			};
			const kickNow = () => void kick();
			const retryNow = () => {
				drainer.retryNow();
				void kick();
			};
			kickRef.current = kickNow;
			retryNowRef.current = retryNow;
			hold.stop = () => {
				drainer.stop();
				clearTimeout(timer);
				// Only this hold's own: a later hold in this tab may have set them already.
				if (kickRef.current === kickNow) kickRef.current = () => {};
				if (retryNowRef.current === retryNow) retryNowRef.current = () => {};
			};
			await drainer.start();
			if (hold.lost) {
				hold.stop();
				return;
			}
			void refresh();
			void kick();
		};

		/** This tab's stretch of holding the drain lock, while it has one. */
		let current: DrainHold | null = null;
		let waiting = false;
		let claiming = false;
		/**
		 * A claim came while this tab believed it held the lock but another tab
		 * had taken it: a frozen tab learns that only once it wakes. Take it back
		 * when that news arrives, instead of queueing behind the other tab.
		 * Set only when the browser confirms another tab has it, so two awake
		 * tabs don't pass it back and forth.
		 */
		let claimOnLoss = false;
		let retryTimer: ReturnType<typeof setTimeout> | undefined;

		/**
		 * Whether the drain lock is really this tab's. A probe lock, held only
		 * while asking, tells this tab's client id apart from another tab's.
		 * Null if the browser can't say.
		 */
		const holdsDrainLock = () =>
			navigator.locks.request(
				`${DRAIN_LOCK}:probe:${crypto.randomUUID()}`,
				async (probe) => {
					const { held = [] } = await navigator.locks.query();
					const mine = held.find((lock) => lock.name === probe?.name)?.clientId;
					const holder = held.find(
						(lock) => lock.name === DRAIN_LOCK,
					)?.clientId;
					if (!mine || !holder) return null;
					return mine === holder;
				},
			);

		/**
		 * Asks for the drain lock: in turn, or by taking it from the tab that
		 * has it. A tab it's taken from stops sending and queues for it again.
		 */
		const requestDrainLock = (store: OutboxStore, steal: boolean) => {
			if (cancelled || current || (steal ? claiming : waiting)) return;
			if (steal) claiming = true;
			else waiting = true;
			const hold: DrainHold = { lost: false, stop: () => {} };
			// True while the callback runs: a rejection then means the lock was
			// taken, not that the callback failed.
			let running = false;
			let lost = () => {};
			const lostLock = new Promise<void>((resolve) => {
				lost = resolve;
			});
			navigator.locks
				.request(
					DRAIN_LOCK,
					steal ? { steal: true } : { signal: lockAbort.signal },
					async () => {
						if (steal) claiming = false;
						else waiting = false;
						if (cancelled) return;
						current = hold;
						running = true;
						try {
							await becomeDrainer(store, hold);
							// Hold the lock until this provider goes away or another tab takes it.
							await Promise.race([lockReleased, lostLock]);
						} finally {
							running = false;
						}
					},
				)
				.catch((error) => {
					if (steal) claiming = false;
					else waiting = false;
					const taken = running;
					const granted = current === hold;
					if (granted) current = null;
					hold.lost = true;
					hold.stop();
					lost();
					if (cancelled) return;
					if (taken) {
						posthog.capture("portal_outbox_drain_handed_over", {});
						const reclaim = claimOnLoss;
						claimOnLoss = false;
						requestDrainLock(store, false);
						if (reclaim) requestDrainLock(store, true);
						return;
					}
					// The drainer failed to start (IndexedDB trouble) and gave the lock
					// up. Ask again later: asking at once could loop. On screen, take it,
					// so a frozen tab that queued meanwhile doesn't hold it.
					console.error("[Outbox] drain lock lost", error);
					if (granted)
						retryTimer = setTimeout(
							() =>
								requestDrainLock(store, document.visibilityState === "visible"),
							DRAIN_ERROR_RETRY_MS,
						);
				});
		};

		const claim = async (store: OutboxStore) => {
			if (!current) {
				requestDrainLock(store, true);
				return;
			}
			const believed = current;
			const mine = await holdsDrainLock();
			if (cancelled || mine !== false) return;
			if (current === believed) {
				// Taken while this tab wasn't looking; the news is still on its way.
				// Stop sending now, so this tab's old drainer and the new holder's
				// don't both work the queue meanwhile.
				believed.lost = true;
				believed.stop();
				claimOnLoss = true;
				return;
			}
			if (!current) requestDrainLock(store, true);
		};

		void storePromise.then(async (store) => {
			if (!store || cancelled) return;
			void refresh();
			if (!navigator.locks?.request) {
				// Every tab drains: none can tell which tab is alive.
				current = { lost: false, stop: () => {} };
				await becomeDrainer(store, current);
				return;
			}
			claimRef.current = () =>
				void claim(store).catch((error) =>
					console.error("[Outbox] claim failed", error),
				);
			requestDrainLock(store, document.visibilityState === "visible");
		});

		const wake = () => kickRef.current();
		// Failures while offline say nothing about the server: try again now.
		const onOnline = () => retryNowRef.current();
		const onVisible = () => {
			if (document.visibilityState !== "visible") return;
			claimRef.current();
			wake();
		};
		const onMessage = ({ data }: MessageEvent<"changed" | NoticeMessage>) => {
			if (data !== "changed") {
				notify(data);
				return;
			}
			void refresh();
			wake();
		};
		window.addEventListener("online", onOnline);
		document.addEventListener("visibilitychange", onVisible);
		channel?.addEventListener("message", onMessage);
		oldChannel?.addEventListener("message", onMessage);

		return () => {
			cancelled = true;
			clearTimeout(retryTimer);
			current?.stop();
			kickRef.current = () => {};
			retryNowRef.current = () => {};
			claimRef.current = () => {};
			window.removeEventListener("online", onOnline);
			document.removeEventListener("visibilitychange", onVisible);
			channel?.close();
			oldChannel?.close();
			// Work still settling after unmount mustn't post to a closed channel.
			channelRef.current = null;
			lockAbort.abort();
			releaseLock();
			for (const release of recordingLocks.current) release();
			void storePromise.then((store) => store?.close());
		};
	}, [api, openStore, storeWaitMs, queryClient, countsChanged, notify]);

	// A chunk is counted from the moment it's handed over, before any await,
	// so a settled() right after never sees a gap before it's stored.
	const hold = useCallback((conversationId: string, by: number) => {
		const { inMemory } = counts.current;
		inMemory[conversationId] = (inMemory[conversationId] ?? 0) + by;
	}, []);

	const handedToStore = useCallback(
		async (conversationId: string, bytes: number) => {
			posthog.capture("portal_outbox_enqueued", {
				bytes,
				conversation_id: conversationId,
			});
			// The store's count takes over in the same update ours drops.
			await refreshRef.current(() => hold(conversationId, -1));
			channelRef.current?.postMessage("changed");
			kickRef.current();
		},
		[hold],
	);

	/** A whole chunk: what a chunk sink falls back to when its slices can't be stored. */
	const enqueueChunk = useCallback(
		async (chunk: Blob, meta: ChunkMeta & { timestamp: Date }) => {
			hold(meta.conversationId, 1);
			countsChanged();
			const store = await storeRef.current();
			if (store) {
				try {
					await store.enqueueChunk({
						audio: await chunk.arrayBuffer(),
						conversationId: meta.conversationId,
						mimeType: chunk.type,
						participantToken: savedToken(meta.conversationId),
						source: meta.source,
						timestamp: meta.timestamp.toISOString(),
					});
					await handedToStore(meta.conversationId, chunk.size);
					return;
				} catch (error) {
					posthog.capture("portal_outbox_store_failed", {
						error: errorMessage(error),
						stage: "enqueue",
					});
				}
			}
			// No store: today's in-memory upload, still counted until it's done.
			directConversationRef.current = meta.conversationId;
			void uploadDirectly({
				chunk,
				conversationId: meta.conversationId,
				runFinishHook: false,
				source: meta.source,
				timestamp: meta.timestamp,
			})
				.then(() => {
					const { directSent } = counts.current;
					directSent[meta.conversationId] =
						(directSent[meta.conversationId] ?? 0) + 1;
				})
				.catch(() => {}) // the mutation reports its own failure
				.finally(() => {
					hold(meta.conversationId, -1);
					countsChanged();
				});
		},
		[uploadDirectly, countsChanged, hold, handedToStore],
	);

	const openChunkSink = useCallback(
		(meta: ChunkMeta): ChunkSink => ({
			begin: (mimeType) => {
				const { conversationId, source } = meta;
				const groupId = crypto.randomUUID();
				// This tab's audio is sent from this tab, not one the phone may have frozen.
				claimRef.current();
				const timestamp = new Date();
				// The same slices in memory, sent the old way if the store fails.
				const slices: Blob[] = [];
				const lock = holdRecordingLock(groupId);
				const release = () => {
					lock.release();
					recordingLocks.current.delete(release);
				};
				recordingLocks.current.add(release);
				// Whether every write so far landed. Writes go in order, the first
				// once the lock keeps drainers off the group. After a failed write
				// the rest are skipped: a chunk with a hole in it won't play.
				// Without Web Locks (Safari before 15.4) no tab can tell a live
				// group from a dead one, so slices would never be recovered or
				// cleared: write none, and seal the whole chunk from memory.
				let written = navigator.locks
					? lock.held.then(() => true)
					: Promise.resolve(false);

				return {
					append: (slice) => {
						const index = slices.push(slice) - 1;
						written = written.then(async (ok) => {
							const store = ok && (await storeRef.current());
							if (!store) return false;
							try {
								await store.appendSlice({
									audio: await slice.arrayBuffer(),
									conversationId,
									groupId,
									index,
									mimeType,
									participantToken: savedToken(conversationId),
									source,
									startedAt: timestamp.toISOString(),
								});
								return true;
							} catch (error) {
								posthog.capture("portal_outbox_store_failed", {
									error: errorMessage(error),
									stage: "append",
								});
								return false;
							}
						});
					},

					discard: async () => {
						await written;
						await (await storeRef.current())
							?.discardGroup(groupId)
							.catch(() => {});
						release();
					},

					seal: async () => {
						hold(conversationId, 1);
						countsChanged();
						try {
							const store = (await written) && (await storeRef.current());
							if (store) {
								try {
									const item = await store.sealGroup(groupId);
									if (item) {
										await handedToStore(conversationId, item.audio.byteLength);
										return;
									}
								} catch (error) {
									posthog.capture("portal_outbox_store_failed", {
										error: errorMessage(error),
										stage: "seal",
									});
								}
							}
							// Drop the partial slices while the lock still keeps drainers
							// off them, then send the copy in memory the old way.
							await (await storeRef.current())
								?.discardGroup(groupId)
								.catch(() => {});
							const sent = enqueueChunk(new Blob(slices, { type: mimeType }), {
								conversationId,
								source,
								timestamp,
							});
							hold(conversationId, -1);
							countsChanged();
							await sent;
						} finally {
							release();
						}
					},
				};
			},
		}),
		[countsChanged, enqueueChunk, handedToStore, hold],
	);

	const settled = useCallback(
		async (conversationId: string) => {
			await refreshRef.current();
			if (queued(conversationId) === 0) return;
			await new Promise<void>((done) => {
				waiters.current.add({ conversationId, done });
			});
		},
		[queued],
	);

	const progress = useCallback(
		(conversationId: string): OutboxProgress => {
			const { directSent, inMemory, seen } = counts.current;
			const waiting = queued(conversationId);
			const total =
				(seen[conversationId]?.size ?? 0) +
				(inMemory[conversationId] ?? 0) +
				(directSent[conversationId] ?? 0);
			return { queued: waiting, sent: total - waiting, total };
		},
		[queued],
	);

	const onRecordingNotice = useCallback(
		(conversationId: string, listener: (notice: RecordingNotice) => void) => {
			const entry = { conversationId, listener };
			noticeListeners.current.add(entry);
			return () => {
				noticeListeners.current.delete(entry);
			};
		},
		[],
	);

	// A new value per version, so readers of queuedCount re-render.
	// biome-ignore lint/correctness/useExhaustiveDependencies: version is the point
	const value = useMemo<Outbox>(
		() => ({
			onRecordingNotice,
			openChunkSink,
			progress,
			queuedCount: queued,
			settled,
		}),
		[onRecordingNotice, openChunkSink, progress, queued, settled, version],
	);

	return (
		<OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>
	);
};
