/**
 * The participant's audio, kept in IndexedDB until the server has it, so a
 * dropped network, a reload or a crash loses at most the last second.
 *
 * Two stores: `slices` holds the 1s pieces of the chunk being recorded right
 * now; `outbox` holds whole chunks waiting to send, in the order they were
 * recorded. Audio is kept as an ArrayBuffer, not a Blob: older iOS
 * Safari loses Blobs stored in IndexedDB.
 */

const DEFAULT_DB_NAME = "dembrane-portal-outbox";
const DB_VERSION = 1;
const SLICES = "slices";
const OUTBOX = "outbox";

export type Slice = {
	/** One per MediaRecorder instance, so one per future chunk. */
	groupId: string;
	index: number;
	conversationId: string;
	audio: ArrayBuffer;
	mimeType: string;
	/** Start time is the fallback when a crash prevents a normal cut. */
	startedAt: string;
	source: string;
	/** The conversation's token, so a later tab can still send this audio. */
	participantToken?: string;
};

export type SliceGroup = {
	groupId: string;
	conversationId: string;
	startedAt: string;
	sliceCount: number;
	bytes: number;
};

export type NewChunk = {
	conversationId: string;
	audio: ArrayBuffer;
	mimeType: string;
	/** The recording time, sent on to confirm-upload. */
	timestamp: string;
	source: string;
	/** The conversation's token, so a later tab can still send this audio. */
	participantToken?: string;
	recovered?: true;
};

export type ChunkItem = NewChunk & {
	kind: "chunk";
	seq: number;
	createdAt: number;
	attempts: number;
	/** Set once S3 has the file, so a retry only re-confirms. */
	uploaded?: { chunk_id: string; file_url: string };
	/**
	 * Set when a recording limit or the token check refused it. Kept, since
	 * that can change (a new month, an upgrade, a valid token), and tried again
	 * later instead of with the queue.
	 */
	parked?: Parked;
};

export type Parked = {
	/** Why the server refused it, e.g. `http_402` or `http_401`. */
	reason: string;
	/** When it was last refused (ms). */
	at: number;
	/** When it is next due a try (ms). */
	retryAt: number;
};

export type OutboxStore = {
	appendSlice: (slice: Slice) => Promise<void>;
	/** Moves a group's slices into one queued chunk, atomically. Null if it has none. */
	sealGroup: (
		groupId: string,
		options?: { recovered?: boolean; cutAt?: string },
	) => Promise<ChunkItem | null>;
	discardGroup: (groupId: string) => Promise<void>;
	listSliceGroups: () => Promise<SliceGroup[]>;
	enqueueChunk: (chunk: NewChunk) => Promise<ChunkItem>;
	/** Every queued chunk, oldest first. */
	list: () => Promise<ChunkItem[]>;
	markUploaded: (seq: number, uploaded: ChunkItem["uploaded"]) => Promise<void>;
	/**
	 * Records an upload unless the item already has one, and returns the one
	 * kept, or null once the item is gone. Two tabs that both uploaded the
	 * same chunk then confirm one chunk_id, which the server stores once.
	 */
	claimUpload: (
		seq: number,
		uploaded: NonNullable<ChunkItem["uploaded"]>,
	) => Promise<NonNullable<ChunkItem["uploaded"]> | null>;
	noteAttempt: (seq: number) => Promise<void>;
	/** Marks a refused chunk to try again later. The server deleted any upload, so that's forgotten. */
	park: (seq: number, parked: Parked) => Promise<void>;
	remove: (seq: number) => Promise<void>;
	/** Removes chunks created before `cutoff` (ms) and returns them. */
	purgeOlderThan: (cutoff: number) => Promise<ChunkItem[]>;
	close: () => void;
};

const request = <T>(req: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

const committed = (tx: IDBTransaction) =>
	new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"));
	});

// Every [groupId, index] key of one group: arrays sort after numbers.
const groupRange = (groupId: string) =>
	IDBKeyRange.bound([groupId], [groupId, []]);

const concat = (buffers: ArrayBuffer[]) => {
	const out = new Uint8Array(buffers.reduce((n, b) => n + b.byteLength, 0));
	let offset = 0;
	for (const buffer of buffers) {
		out.set(new Uint8Array(buffer), offset);
		offset += buffer.byteLength;
	}
	return out.buffer;
};

const openDb = (name: string) =>
	new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(name, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			db.createObjectStore(SLICES, { keyPath: ["groupId", "index"] });
			db.createObjectStore(OUTBOX, { autoIncrement: true, keyPath: "seq" });
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

/** How long a reopen may take before callers fall back to sending from memory. */
const OPEN_TIMEOUT_MS = 10_000;

/**
 * A connection, or an error within the timeout: an open that never answers
 * would otherwise hang every write, and the recording's finish with it.
 */
const openWithin = (name: string, ms: number) =>
	new Promise<IDBDatabase>((resolve, reject) => {
		let late = false;
		const timeout = setTimeout(() => {
			late = true;
			reject(new Error("Opening the outbox database timed out"));
		}, ms);
		openDb(name).then(
			(conn) => {
				clearTimeout(timeout);
				if (late) conn.close();
				else resolve(conn);
			},
			(error) => {
				clearTimeout(timeout);
				reject(error);
			},
		);
	});

export const openOutboxStore = async ({
	dbName = DEFAULT_DB_NAME,
	now = Date.now,
	openTimeoutMs = OPEN_TIMEOUT_MS,
}: {
	dbName?: string;
	now?: () => number;
	openTimeoutMs?: number;
} = {}): Promise<OutboxStore> => {
	// No timeout here: the provider stops waiting for a slow first open on its
	// own, and still uses the store once it lands.
	let db = await openDb(dbName);
	let closedByUs = false;
	let reopening: Promise<IDBDatabase> | null = null;

	// Another tab upgrading the schema needs this connection gone.
	const watch = (conn: IDBDatabase) => {
		conn.onversionchange = () => conn.close();
	};
	watch(db);

	const reopen = async () => {
		const conn = await openWithin(dbName, openTimeoutMs);
		// Closed on purpose meanwhile: nobody else would close this one.
		if (closedByUs) {
			conn.close();
			throw new Error("Outbox store closed");
		}
		watch(conn);
		db = conn;
		return conn;
	};

	/**
	 * A transaction on the current connection. The browser can close a live
	 * connection under us (iOS Safari does, after a while in the background):
	 * without a reopen, every write after that fails for the rest of the visit
	 * and the recording loses its copy on the device.
	 */
	const transaction = async (
		stores: string | string[],
		mode: IDBTransactionMode,
	) => {
		try {
			return db.transaction(stores, mode);
		} catch (error) {
			const closed =
				error instanceof DOMException && error.name === "InvalidStateError";
			if (!closed || closedByUs) throw error;
			reopening ??= reopen().finally(() => {
				reopening = null;
			});
			return (await reopening).transaction(stores, mode);
		}
	};

	// Within a transaction, only IDB requests are awaited: awaiting anything
	// else lets the browser commit the transaction early.
	const add = async (
		tx: IDBTransaction,
		item: Omit<ChunkItem, "seq">,
	): Promise<ChunkItem> => {
		const seq = await request(tx.objectStore(OUTBOX).add(item));
		return { ...item, seq } as ChunkItem;
	};

	const update = async (
		seq: number,
		change: (item: ChunkItem) => ChunkItem,
	) => {
		const tx = await transaction(OUTBOX, "readwrite");
		const store = tx.objectStore(OUTBOX);
		const item = await request<ChunkItem | undefined>(store.get(seq));
		if (item) store.put(change(item));
		await committed(tx);
	};

	return {
		appendSlice: async (slice) => {
			const tx = await transaction(SLICES, "readwrite");
			tx.objectStore(SLICES).put(slice);
			await committed(tx);
		},

		claimUpload: async (seq, uploaded) => {
			const tx = await transaction(OUTBOX, "readwrite");
			const store = tx.objectStore(OUTBOX);
			const item = await request<ChunkItem | undefined>(store.get(seq));
			const kept = item ? (item.uploaded ?? uploaded) : null;
			if (item && !item.uploaded) store.put({ ...item, uploaded });
			await committed(tx);
			return kept;
		},

		close: () => {
			closedByUs = true;
			db.close();
		},

		discardGroup: async (groupId) => {
			const tx = await transaction(SLICES, "readwrite");
			tx.objectStore(SLICES).delete(groupRange(groupId));
			await committed(tx);
		},

		enqueueChunk: async (chunk) => {
			const tx = await transaction(OUTBOX, "readwrite");
			const item = await add(tx, {
				...chunk,
				attempts: 0,
				createdAt: now(),
				kind: "chunk",
			});
			await committed(tx);
			return item;
		},

		list: async () => {
			const tx = await transaction(OUTBOX, "readonly");
			return request<ChunkItem[]>(tx.objectStore(OUTBOX).getAll());
		},

		listSliceGroups: async () => {
			const tx = await transaction(SLICES, "readonly");
			const all = await request<Slice[]>(tx.objectStore(SLICES).getAll());
			const groups = new Map<string, SliceGroup>();
			for (const s of all) {
				const group = groups.get(s.groupId) ?? {
					bytes: 0,
					conversationId: s.conversationId,
					groupId: s.groupId,
					sliceCount: 0,
					startedAt: s.startedAt,
				};
				group.bytes += s.audio.byteLength;
				group.sliceCount += 1;
				groups.set(s.groupId, group);
			}
			return [...groups.values()];
		},

		markUploaded: (seq, uploaded) =>
			update(seq, (item) => ({ ...item, uploaded })),

		noteAttempt: (seq) =>
			update(seq, (item) => ({ ...item, attempts: item.attempts + 1 })),

		park: (seq, parked) =>
			update(seq, (item) => ({ ...item, parked, uploaded: undefined })),

		purgeOlderThan: async (cutoff) => {
			const tx = await transaction(OUTBOX, "readwrite");
			const store = tx.objectStore(OUTBOX);
			const all = await request<ChunkItem[]>(store.getAll());
			const old = all.filter((item) => item.createdAt < cutoff);
			for (const item of old) store.delete(item.seq);
			await committed(tx);
			return old;
		},

		remove: async (seq) => {
			const tx = await transaction(OUTBOX, "readwrite");
			tx.objectStore(OUTBOX).delete(seq);
			await committed(tx);
		},

		sealGroup: async (groupId, { recovered, cutAt } = {}) => {
			const tx = await transaction([SLICES, OUTBOX], "readwrite");
			const slices = tx.objectStore(SLICES);
			const found = await request<Slice[]>(slices.getAll(groupRange(groupId)));
			if (found.length === 0) {
				await committed(tx);
				return null;
			}
			const [first] = found;
			const participantToken = found.find(
				(s) => s.participantToken,
			)?.participantToken;
			slices.delete(groupRange(groupId));
			const chunk = await add(tx, {
				attempts: 0,
				audio: concat(found.map((s) => s.audio)),
				conversationId: first.conversationId,
				createdAt: now(),
				kind: "chunk",
				mimeType: first.mimeType,
				source: first.source,
				timestamp: cutAt ?? first.startedAt,
				...(participantToken && { participantToken }),
				...(recovered && { recovered: true as const }),
			});
			await committed(tx);
			return chunk;
		},
	};
};
