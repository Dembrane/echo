// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { draftOf, freshDraft, imagesOf, keepDraft, keepImages } from "./drafts";

afterEach(() => sessionStorage.clear());

it("forgets staff drafts and their images when someone signs out", () => {
	const kept = {
		...freshDraft(),
		body: "Half an answer",
		mode: "note" as const,
	};
	keepDraft("t1", kept);
	keepImages("t1", [new File(["png"], "shot.png", { type: "image/png" })]);
	expect(draftOf("t1")).toEqual(kept);

	emitAuthCacheBoundary();

	expect(draftOf("t1").body).toBe("");
	expect(draftOf("t1").id).not.toBe(kept.id);
	expect(imagesOf("t1")).toEqual([]);
	expect(sessionStorage.length).toBe(0);
});
