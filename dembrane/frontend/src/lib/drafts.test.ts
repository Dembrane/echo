// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
	DRAFT_GRACE_MS,
	emitAuthCacheBoundary,
	holdDraftsAtStart,
	noteSignedIn,
} from "./authCacheBoundary";
import {
	DRAFTS_KEY,
	imagesOf,
	keepDraft,
	keepImages,
	readDraft,
} from "./drafts";

afterEach(() => {
	vi.restoreAllMocks();
	sessionStorage.clear();
	emitAuthCacheBoundary();
});

const ANNA = "0199a1bd-0000-7000-8000-00000000a001";
const BEN = "0199a1bd-0000-7000-8000-00000000b001";

const draft = (
	body: string,
	id = "0199a1bd-0000-7000-8000-0000000000aa",
	images = 0,
) => ({ fields: { body }, id, images });

const png = (name: string) => new File(["png"], name, { type: "image/png" });

it("keeps each draft for this tab under its own name, with its id", () => {
	keepDraft(ANNA, "reply:t1", draft("Half a thought"));
	keepDraft(
		ANNA,
		"ask",
		draft("Upload stuck", "0199a1bd-0000-7000-8000-0000000000bb"),
	);
	expect(readDraft(ANNA, "reply:t1")).toEqual(draft("Half a thought"));
	expect(readDraft(ANNA, "ask")).toEqual(
		draft("Upload stuck", "0199a1bd-0000-7000-8000-0000000000bb"),
	);
	expect(readDraft(ANNA, "reply:t2")).toBeNull();
	expect(localStorage.length).toBe(0);
});

it("never shows one person's draft to another signed in on the same tab", () => {
	keepDraft(ANNA, "ask", draft("Anna's question"));
	expect(readDraft(BEN, "ask")).toBeNull();
	keepDraft(BEN, "ask", draft("Ben's question"));
	expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
	expect(readDraft(BEN, "ask")?.fields.body).toBe("Ben's question");
});

it("forgets a draft given none, images included", () => {
	keepDraft(ANNA, "reply:t1", draft("Half", undefined, 1));
	keepImages(ANNA, "reply:t1", [png("a.png")]);
	keepDraft(ANNA, "reply:t1", null);
	expect(readDraft(ANNA, "reply:t1")).toBeNull();
	expect(imagesOf(ANNA, "reply:t1")).toEqual([]);
	expect(sessionStorage.getItem(DRAFTS_KEY)).toBeNull();
});

it("keeps images in this page only, per person and draft", () => {
	const shot = png("shot.png");
	keepImages(ANNA, "ask", [shot]);
	expect(imagesOf(ANNA, "ask")).toEqual([shot]);
	expect(imagesOf(BEN, "ask")).toEqual([]);
	expect(imagesOf(ANNA, "reply:t1")).toEqual([]);
	expect(sessionStorage.getItem(DRAFTS_KEY)).toBeNull();
	keepImages(ANNA, "ask", []);
	expect(imagesOf(ANNA, "ask")).toEqual([]);
});

it("keeps only the 20 most recent drafts", () => {
	for (let i = 0; i < 25; i++) {
		vi.spyOn(Date, "now").mockReturnValue(1_000 + i);
		keepDraft(ANNA, `reply:t${i}`, draft(`Reply ${i}`));
	}
	expect(readDraft(ANNA, "reply:t4")).toBeNull();
	expect(readDraft(ANNA, "reply:t5")?.fields.body).toBe("Reply 5");
	expect(readDraft(ANNA, "reply:t24")?.fields.body).toBe("Reply 24");
	expect(
		Object.keys(JSON.parse(sessionStorage.getItem(DRAFTS_KEY) ?? "{}")),
	).toHaveLength(20);
});

it("ignores what it did not write: broken JSON, odd shapes, oversized text", () => {
	sessionStorage.setItem(DRAFTS_KEY, "{not json");
	expect(readDraft(ANNA, "ask")).toBeNull();
	sessionStorage.setItem(
		DRAFTS_KEY,
		JSON.stringify({
			[`${ANNA}:ask`]: { at: 1, fields: { body: 42 }, id: "x", images: 0 },
			[`${ANNA}:huge`]: {
				at: 1,
				fields: { body: "x".repeat(20_000) },
				id: "y",
				images: 0,
			},
			[`${ANNA}:list`]: [],
			[`${ANNA}:pics`]: { at: 1, fields: {}, id: "z", images: "many" },
		}),
	);
	expect(readDraft(ANNA, "ask")).toBeNull();
	expect(readDraft(ANNA, "huge")).toBeNull();
	expect(readDraft(ANNA, "list")).toBeNull();
	expect(readDraft(ANNA, "pics")).toBeNull();
	keepDraft(ANNA, "reply:t1", draft("Fine"));
	expect(readDraft(ANNA, "reply:t1")?.fields.body).toBe("Fine");
});

it("never throws when the browser refuses to keep or read anything", () => {
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new DOMException("full", "QuotaExceededError");
	});
	expect(() => keepDraft(ANNA, "ask", draft("Upload stuck"))).not.toThrow();
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new DOMException("blocked", "SecurityError");
	});
	expect(readDraft(ANNA, "ask")).toBeNull();
});

it("signing out forgets every draft and image in this tab", () => {
	keepDraft(ANNA, "ask", draft("Upload stuck"));
	keepImages(ANNA, "ask", [png("a.png")]);
	keepDraft(BEN, "ask", draft("Other"));
	emitAuthCacheBoundary();
	expect(readDraft(ANNA, "ask")).toBeNull();
	expect(readDraft(BEN, "ask")).toBeNull();
	expect(imagesOf(ANNA, "ask")).toEqual([]);
});

it("signing in keeps that person's drafts and drops everyone else's", () => {
	keepDraft(ANNA, "ask", draft("Anna's question"));
	keepImages(ANNA, "ask", [png("a.png")]);
	keepDraft(BEN, "ask", draft("Ben's question"));
	keepImages(BEN, "ask", [png("b.png")]);
	emitAuthCacheBoundary({ signedIn: ANNA });
	expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
	expect(imagesOf(ANNA, "ask")).toHaveLength(1);
	expect(readDraft(BEN, "ask")).toBeNull();
	expect(imagesOf(BEN, "ask")).toEqual([]);
	expect(sessionStorage.getItem(DRAFTS_KEY)).not.toContain(BEN);
});

it("signing in as someone unknown keeps nobody's drafts", () => {
	keepDraft(ANNA, "ask", draft("Anna's question"));
	emitAuthCacheBoundary({ signedIn: null });
	expect(readDraft(ANNA, "ask")).toBeNull();
});

it("a session that runs out keeps every draft for when its writer signs in again", () => {
	keepDraft(ANNA, "ask", draft("Anna's question"));
	keepImages(ANNA, "ask", [png("a.png")]);
	emitAuthCacheBoundary("expired");
	expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
	expect(imagesOf(ANNA, "ask")).toHaveLength(1);
	emitAuthCacheBoundary({ signedIn: ANNA });
	expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
	emitAuthCacheBoundary("expired");
	emitAuthCacheBoundary({ signedIn: BEN });
	expect(readDraft(ANNA, "ask")).toBeNull();
});

it("a run-out session keeps drafts only for the grace, even with nobody signing in", () => {
	vi.useFakeTimers();
	try {
		keepDraft(ANNA, "ask", draft("Anna's question"));
		keepImages(ANNA, "ask", [png("a.png")]);
		emitAuthCacheBoundary("expired");
		vi.advanceTimersByTime(DRAFT_GRACE_MS - 1000);
		expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
		vi.advanceTimersByTime(1000);
		expect(readDraft(ANNA, "ask")).toBeNull();
		expect(imagesOf(ANNA, "ask")).toEqual([]);
		expect(sessionStorage.length).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("a reload after the grace ran out finds no drafts; within it, the writer gets them back", () => {
	const T0 = 1_800_000_000_000;
	vi.useFakeTimers({ now: T0 });
	try {
		keepDraft(ANNA, "ask", draft("Anna's question"));
		emitAuthCacheBoundary("expired");
		// The page is gone while the grace runs: no timer survives a reload.
		vi.clearAllTimers();
		vi.setSystemTime(T0 + DRAFT_GRACE_MS - 1000);
		holdDraftsAtStart();
		emitAuthCacheBoundary({ signedIn: ANNA });
		expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");

		const T1 = T0 + DRAFT_GRACE_MS;
		vi.setSystemTime(T1);
		emitAuthCacheBoundary("expired");
		vi.clearAllTimers();
		vi.setSystemTime(T1 + DRAFT_GRACE_MS + 1);
		holdDraftsAtStart();
		expect(readDraft(ANNA, "ask")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it("signing in after the grace ran out, before its timer fired, keeps nothing", () => {
	const T0 = 1_800_000_000_000;
	vi.useFakeTimers({ now: T0 });
	try {
		keepDraft(ANNA, "ask", draft("Anna's question"));
		emitAuthCacheBoundary("expired");
		vi.clearAllTimers();
		vi.setSystemTime(T0 + DRAFT_GRACE_MS + 1);
		emitAuthCacheBoundary({ signedIn: ANNA });
		expect(readDraft(ANNA, "ask")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it("a sign-in seen outside the login form (another tab, a redirect) ends the grace for that person", () => {
	const T0 = 1_800_000_000_000;
	vi.useFakeTimers({ now: T0 });
	try {
		keepDraft(ANNA, "ask", draft("Anna's question"));
		keepDraft(BEN, "ask", draft("Ben's question"));
		emitAuthCacheBoundary("expired");
		noteSignedIn(ANNA);
		vi.advanceTimersByTime(DRAFT_GRACE_MS * 2);
		expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
		expect(readDraft(BEN, "ask")).toBeNull();

		// Seen only after the grace ran out: nothing is kept.
		const T1 = T0 + DRAFT_GRACE_MS * 2;
		vi.setSystemTime(T1);
		emitAuthCacheBoundary("expired");
		vi.clearAllTimers();
		vi.setSystemTime(T1 + DRAFT_GRACE_MS + 1);
		noteSignedIn(ANNA);
		expect(readDraft(ANNA, "ask")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it("seeing who is signed in with no grace running leaves every draft alone", () => {
	keepDraft(ANNA, "ask", draft("Anna's question"));
	noteSignedIn(BEN);
	expect(readDraft(ANNA, "ask")?.fields.body).toBe("Anna's question");
});
