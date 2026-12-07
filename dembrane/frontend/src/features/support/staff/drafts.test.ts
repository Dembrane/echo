// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { DRAFT_GRACE_MS, emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import {
	draftKey,
	draftOf,
	freshDraft,
	imagesOf,
	keepDraft,
	keepImages,
} from "./drafts";

afterEach(() => {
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
