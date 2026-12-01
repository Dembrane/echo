// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { emitAuthCacheBoundary } from "./authCacheBoundary";
import { DRAFTS_KEY, keepDraft, readDraft } from "./drafts";

afterEach(() => {
	vi.restoreAllMocks();
	sessionStorage.clear();
});

const draft = (body: string, id = "0199a1bd-0000-7000-8000-0000000000aa") => ({
	fields: { body },
	id,
});

it("keeps each draft for this tab under its own name, with its id", () => {
	keepDraft("reply:t1", draft("Half a thought"));
	keepDraft(
		"ask",
		draft("Upload stuck", "0199a1bd-0000-7000-8000-0000000000bb"),
	);
	expect(readDraft("reply:t1")).toEqual(draft("Half a thought"));
	expect(readDraft("ask")).toEqual(
		draft("Upload stuck", "0199a1bd-0000-7000-8000-0000000000bb"),
	);
	expect(readDraft("reply:t2")).toBeNull();
	expect(localStorage.length).toBe(0);
});

it("forgets a draft given none", () => {
	keepDraft("reply:t1", draft("Half"));
	keepDraft("reply:t1", null);
	expect(readDraft("reply:t1")).toBeNull();
	expect(sessionStorage.getItem(DRAFTS_KEY)).toBeNull();
});

it("keeps only the 20 most recent drafts", () => {
	for (let i = 0; i < 25; i++) {
		vi.spyOn(Date, "now").mockReturnValue(1_000 + i);
		keepDraft(`reply:t${i}`, draft(`Reply ${i}`));
	}
	expect(readDraft("reply:t4")).toBeNull();
	expect(readDraft("reply:t5")?.fields.body).toBe("Reply 5");
	expect(readDraft("reply:t24")?.fields.body).toBe("Reply 24");
	expect(
		Object.keys(JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? "{}")),
	).toHaveLength(20);
});

it("ignores what it did not write: broken JSON, odd shapes, oversized text", () => {
	sessionStorage.setItem(DRAFTS_KEY, "{not json");
	expect(readDraft("ask")).toBeNull();
	sessionStorage.setItem(
		DRAFTS_KEY,
		JSON.stringify({
			ask: { at: 1, fields: { body: 42 }, id: "x" },
			huge: { at: 1, fields: { body: "x".repeat(20_000) }, id: "y" },
			list: [],
		}),
	);
	expect(readDraft("ask")).toBeNull();
	expect(readDraft("huge")).toBeNull();
	expect(readDraft("list")).toBeNull();
	keepDraft("reply:t1", draft("Fine"));
	expect(readDraft("reply:t1")?.fields.body).toBe("Fine");
});

it("never throws when the browser refuses to keep or read anything", () => {
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new DOMException("full", "QuotaExceededError");
	});
	expect(() => keepDraft("ask", draft("Upload stuck"))).not.toThrow();
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new DOMException("blocked", "SecurityError");
	});
	expect(readDraft("ask")).toBeNull();
});

it("the next person in this tab never sees the last one's drafts", () => {
	keepDraft("ask", draft("Upload stuck"));
	emitAuthCacheBoundary();
	expect(readDraft("ask")).toBeNull();
});
