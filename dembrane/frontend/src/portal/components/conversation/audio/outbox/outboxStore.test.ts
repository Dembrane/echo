import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { type OutboxStore, openOutboxStore } from "./outboxStore";

let dbName: string;
let now: number;
let store: OutboxStore;

const open = () => openOutboxStore({ dbName, now: () => now });

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const asArray = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer));

const enqueueChunk = (conversationId: string, audio = bytes(1)) =>
	store.enqueueChunk({
		audio,
		conversationId,
		mimeType: "audio/webm",
		source: "PORTAL_AUDIO",
		timestamp: "2026-10-14T10:00:00.000Z",
	});

const slice = (groupId: string, index: number, audio: ArrayBuffer) => ({
	audio,
	conversationId: "conv-1",
	groupId,
	index,
	mimeType: "audio/webm",
	source: "PORTAL_AUDIO",
	startedAt: "2026-10-14T10:00:00.000Z",
});

beforeEach(async () => {
	// A fresh database per test, so nothing leaks between them.
	dbName = `outbox-test-${crypto.randomUUID()}`;
	now = 1_000;
	store = await open();
});

it("enqueues a chunk and gives its audio back intact", async () => {
	await enqueueChunk("conv-1", bytes(1, 2, 3));

	const [item] = await store.list();
	expect(item).toMatchObject({
		attempts: 0,
		conversationId: "conv-1",
		createdAt: 1_000,
		kind: "chunk",
		mimeType: "audio/webm",
		timestamp: "2026-10-14T10:00:00.000Z",
	});
	expect(asArray(item.audio)).toEqual([1, 2, 3]);
});

it("lists chunks in the order they were enqueued", async () => {
	await enqueueChunk("conv-1", bytes(1));
	await enqueueChunk("conv-2", bytes(2));
	await enqueueChunk("conv-1", bytes(3));

	const items = await store.list();
	expect(items.map((i) => [i.conversationId, ...asArray(i.audio)])).toEqual([
		["conv-1", 1],
		["conv-2", 2],
		["conv-1", 3],
	]);
	expect(items[0].seq).toBeLessThan(items[1].seq);
	expect(items[1].seq).toBeLessThan(items[2].seq);
});

it("seals a group's slices into one chunk, in slice order, and clears them", async () => {
	// Written out of order, as an index is what decides the order, not arrival.
	await store.appendSlice(slice("g1", 1, bytes(3, 4)));
	await store.appendSlice(slice("g1", 0, bytes(1, 2)));
	await store.appendSlice(slice("g1", 2, bytes(5)));

	const chunk = await store.sealGroup("g1");

	expect(chunk).toMatchObject({
		conversationId: "conv-1",
		kind: "chunk",
		mimeType: "audio/webm",
		source: "PORTAL_AUDIO",
		timestamp: "2026-10-14T10:00:00.000Z",
	});
	expect(chunk?.recovered).toBeUndefined();
	const [item] = await store.list();
	expect(asArray(item.audio)).toEqual([1, 2, 3, 4, 5]);
	expect(await store.listSliceGroups()).toEqual([]);
});

it("marks a chunk sealed after a crash as recovered", async () => {
	await store.appendSlice(slice("g1", 0, bytes(1)));

	const chunk = await store.sealGroup("g1", { recovered: true });

	expect(chunk?.recovered).toBe(true);
});

it("keeps the participant token with the audio, through the seal", async () => {
	await store.appendSlice({
		...slice("g1", 0, bytes(1)),
		participantToken: "tok",
	});
	await store.appendSlice({
		...slice("g1", 1, bytes(2)),
		participantToken: "tok",
	});
	await store.enqueueChunk({
		audio: bytes(3),
		conversationId: "conv-1",
		mimeType: "audio/webm",
		participantToken: "tok",
		source: "PORTAL_AUDIO",
		timestamp: "2026-10-14T10:00:00.000Z",
	});

	await store.sealGroup("g1", { recovered: true });

	const items = await store.list();
	expect(items.map((i) => i.participantToken)).toEqual(["tok", "tok"]);
});

it("seals nothing for a group with no slices", async () => {
	expect(await store.sealGroup("missing")).toBeNull();
	expect(await store.list()).toEqual([]);
});

it("sealing one group leaves the others' slices alone", async () => {
	await store.appendSlice(slice("g1", 0, bytes(1)));
	await store.appendSlice(slice("g2", 0, bytes(2)));

	await store.sealGroup("g1");

	expect((await store.listSliceGroups()).map((g) => g.groupId)).toEqual(["g2"]);
});

it("summarises slice groups without sealing them", async () => {
	await store.appendSlice(slice("g1", 0, bytes(1, 2)));
	await store.appendSlice(slice("g1", 1, bytes(3)));
	await store.appendSlice({
		...slice("g2", 0, bytes(4)),
		conversationId: "conv-2",
	});

	expect(await store.listSliceGroups()).toEqual([
		{
			bytes: 3,
			conversationId: "conv-1",
			groupId: "g1",
			sliceCount: 2,
			startedAt: "2026-10-14T10:00:00.000Z",
		},
		{
			bytes: 1,
			conversationId: "conv-2",
			groupId: "g2",
			sliceCount: 1,
			startedAt: "2026-10-14T10:00:00.000Z",
		},
	]);
});

it("discards one group's slices without enqueueing anything", async () => {
	await store.appendSlice(slice("g1", 0, bytes(1)));
	await store.appendSlice(slice("g2", 0, bytes(2)));

	await store.discardGroup("g1");

	expect((await store.listSliceGroups()).map((g) => g.groupId)).toEqual(["g2"]);
	expect(await store.list()).toEqual([]);
});

it("remembers an upload and counts attempts on an item", async () => {
	const { seq } = await enqueueChunk("conv-1");

	await store.markUploaded(seq, { chunk_id: "c1", file_url: "https://s3/c1" });
	await store.noteAttempt(seq);
	await store.noteAttempt(seq);

	const [item] = await store.list();
	expect(item).toMatchObject({
		attempts: 2,
		uploaded: { chunk_id: "c1", file_url: "https://s3/c1" },
	});
});

it("removes an item", async () => {
	const { seq } = await enqueueChunk("conv-1");

	await store.remove(seq);

	expect(await store.list()).toEqual([]);
});

it("purges items older than a cutoff and returns them", async () => {
	await enqueueChunk("old");
	now = 5_000;
	await enqueueChunk("new");

	const purged = await store.purgeOlderThan(5_000);

	expect(purged.map((i) => i.conversationId)).toEqual(["old"]);
	expect((await store.list()).map((i) => i.conversationId)).toEqual(["new"]);
});

it("keeps everything across a reopen, as after a reload", async () => {
	await enqueueChunk("conv-1");
	await store.appendSlice(slice("g1", 0, bytes(1)));
	store.close();

	const reopened = await open();

	expect((await reopened.list()).map((i) => i.conversationId)).toEqual([
		"conv-1",
	]);
	expect((await reopened.listSliceGroups()).map((g) => g.groupId)).toEqual([
		"g1",
	]);
	reopened.close();
});

it("opens the database again when the browser closes its connection", async () => {
	// Deleting the database closes every connection to it, as iOS Safari's
	// "The database connection is closing" does to a backgrounded page.
	await new Promise((resolve, reject) => {
		const req = indexedDB.deleteDatabase(dbName);
		req.onsuccess = resolve;
		req.onerror = () => reject(req.error);
	});

	await store.appendSlice(slice("g1", 0, bytes(1, 2)));
	await store.sealGroup("g1");

	const [item] = await store.list();
	expect(asArray(item.audio)).toEqual([1, 2]);
});

it("stays closed once it's closed on purpose", async () => {
	store.close();

	await expect(enqueueChunk("conv-1")).rejects.toThrow();
});

const closeEveryConnection = () =>
	new Promise((resolve, reject) => {
		const req = indexedDB.deleteDatabase(dbName);
		req.onsuccess = resolve;
		req.onerror = () => reject(req.error);
	});

it("gives up on a reopen that never answers, so callers can fall back", async () => {
	store = await openOutboxStore({ dbName, openTimeoutMs: 50 });
	await closeEveryConnection();
	// An open that never fires, as a wedged iOS IndexedDB does.
	const open = vi
		.spyOn(indexedDB, "open")
		.mockImplementation(() => ({}) as IDBOpenDBRequest);
	try {
		await expect(store.appendSlice(slice("g1", 0, bytes(1)))).rejects.toThrow(
			/timed out/,
		);
	} finally {
		open.mockRestore();
	}
});

it("doesn't come back to life when it's closed while reopening", async () => {
	await closeEveryConnection();
	const writing = store.appendSlice(slice("g1", 0, bytes(1)));
	store.close();

	await expect(writing).rejects.toThrow();
});

it("keeps the first upload of a chunk, and says when the chunk is gone", async () => {
	const { seq } = await enqueueChunk("conv-1");
	const first = { chunk_id: "a", file_url: "https://s3/a" };

	expect(await store.claimUpload(seq, first)).toEqual(first);
	expect(
		await store.claimUpload(seq, { chunk_id: "b", file_url: "https://s3/b" }),
	).toEqual(first);
	await store.remove(seq);
	expect(await store.claimUpload(seq, first)).toBeNull();
});
