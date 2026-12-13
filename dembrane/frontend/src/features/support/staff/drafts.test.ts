// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { DRAFT_GRACE_MS, emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import {
	draftKey,
	draftOf,
	freshDraft,
	imageKey,
	imagesOf,
	keepDraft,
	keepImages,
	selectDraft,
	settleDraft,
} from "./drafts";

afterEach(() => {
	vi.restoreAllMocks();
	emitAuthCacheBoundary();
	sessionStorage.clear();
});

const shot = () => new File(["png"], "shot.png", { type: "image/png" });

it("forgets staff drafts and their images when someone signs out", () => {
	const kept = {
		...freshDraft(),
		body: "Half an answer",
		mode: "note" as const,
	};
	const ada = draftKey("ada", "t1");
	keepDraft(ada, kept);
	keepImages(ada, [shot()]);
	expect(draftOf(ada)).toEqual(kept);

	emitAuthCacheBoundary();

	expect(draftOf(ada).body).toBe("");
	expect(draftOf(ada).id).not.toBe(kept.id);
	expect(imagesOf(ada)).toEqual([]);
	expect(sessionStorage.length).toBe(0);
});

it("keeps each writer's drafts apart and, at sign-in, only the one who signed in", () => {
	const ada = draftKey("ada", "t1");
	const kim = draftKey("kim", "t1");
	keepDraft(ada, { ...freshDraft(), body: "Ada's answer" });
	keepImages(ada, [shot()]);
	keepDraft(kim, { ...freshDraft(), body: "Kim's answer" });
	keepImages(kim, [shot()]);
	expect(draftOf(kim).body).toBe("Kim's answer");

	emitAuthCacheBoundary({ signedIn: "ada" });
	expect(draftOf(ada).body).toBe("Ada's answer");
	expect(imagesOf(ada)).toHaveLength(1);
	expect(draftOf(kim).body).toBe("");
	expect(imagesOf(kim)).toEqual([]);

	// A session that ran out keeps them for the writer's return.
	emitAuthCacheBoundary("expired");
	expect(draftOf(ada).body).toBe("Ada's answer");
	expect(imagesOf(ada)).toHaveLength(1);
});

it("a run-out session keeps staff drafts, internal notes too, only for the grace", () => {
	vi.useFakeTimers();
	try {
		const ada = draftKey("ada", "t1");
		keepDraft(ada, { ...freshDraft(), body: "Internal: refund", mode: "note" });
		keepImages(ada, [shot()]);
		emitAuthCacheBoundary("expired");
		vi.advanceTimersByTime(DRAFT_GRACE_MS);
		expect(draftOf(ada).body).toBe("");
		expect(imagesOf(ada)).toEqual([]);
		expect(sessionStorage.length).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("a late reply keeps the active note, its image and any edits made during the send", () => {
	const key = draftKey("writer", "one");
	const original = { ...freshDraft(), body: "Answer" };
	const note = {
		...selectDraft(original, "note"),
		body: "Private detail",
		images: 1,
	};
	const sent = shot();
	const privateFile = shot();
	const added = shot();
	keepImages(imageKey(key, "reply"), [sent, added]);
	keepImages(imageKey(key, "note"), [privateFile]);
	keepDraft(key, {
		...note,
		other: { ...original, body: "New answer", images: 2 },
	});
	const request = {
		body: original.body,
		files: [sent],
		id: original.id,
		note: false,
	};
	settleDraft(key, request);
	const kept = draftOf(key);
	expect(kept.mode).toBe("note");
	expect(kept.body).toBe("Private detail");
	expect(kept.id).toBe(note.id);
	expect(imagesOf(imageKey(key, "note"))[0]).toBe(privateFile);
	expect(kept.other).toMatchObject({
		body: "New answer",
		images: 1,
		mode: "reply",
	});
	expect(kept.other?.id).not.toBe(original.id);
	expect(imagesOf(imageKey(key, "reply"))[0]).toBe(added);
	settleDraft(key, request);
	expect(draftOf(key)).toEqual(kept);
});

it("a send still clears only its own files when session storage is disabled", () => {
	const key = draftKey("writer", "two");
	const sent = shot();
	const other = shot();
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	const draft = { ...freshDraft(), body: "One response", images: 1 };
	keepDraft(key, draft);
	keepImages(imageKey(key, "reply"), [sent]);
	keepImages(imageKey(key, "note"), [other]);
	settleDraft(key, { ...draft, files: [sent], note: false });
	expect(imagesOf(imageKey(key, "reply"))).toEqual([]);
	expect(imagesOf(imageKey(key, "note"))[0]).toBe(other);
});

it("rejects a stored pair that assigns the same message ID to both audiences", () => {
	const key = draftKey("writer", "three");
	const note = { ...freshDraft("note"), body: "Private" };
	keepDraft(key, { ...note, other: { ...note, mode: "reply" } });
	expect(draftOf(key).body).toBe("");
	expect(draftOf(key).other).toBeUndefined();
});
