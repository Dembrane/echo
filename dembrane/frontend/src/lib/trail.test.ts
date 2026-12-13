// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emitAuthCacheBoundary } from "./authCacheBoundary";
import {
	notePage,
	noteTrailError,
	onTrailChange,
	pruneTrailAtStart,
	readTrail,
	setTrailUser,
	TRAIL_KEY,
} from "./trail";

const T0 = Date.parse("2026-11-24T10:00:00.000Z");
const min = (n: number) => T0 + n * 60_000;
const at = (ms: number) => vi.setSystemTime(new Date(ms));
const stored = () => localStorage.getItem(TRAIL_KEY);
const pages = () => readTrail()?.pages.map((p) => p.path) ?? [];

beforeEach(() => {
	localStorage.clear();
	vi.useFakeTimers({ toFake: ["Date"] });
	at(T0);
	setTrailUser("u1");
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
	setTrailUser(null);
});

it("records each page by path and time, without language, query or hash", () => {
	notePage("/en-US/w/ws/projects/p/home");
	at(min(2));
	notePage("/nl-NL/w/ws/projects/p/conversations/c");
	expect(readTrail()).toEqual({
		errors: [],
		pages: [
			{ at: "2026-11-24T10:00:00.000Z", path: "/w/ws/projects/p/home" },
			{
				at: "2026-11-24T10:02:00.000Z",
				path: "/w/ws/projects/p/conversations/c",
			},
		],
	});
});

it.each([
	"/r/secret",
	"/nl-NL/Unsubscribe/secret",
	"/verify/code",
	"/present/public/secret",
	"/en-US/%72/secret",
	"/en-US//r/secret",
])(
	"omits a private link from the browser trail and error history (%s)",
	(path) => {
		notePage(path);
		noteTrailError("error", path);
		expect(stored()).toBeNull();
		localStorage.setItem(
			TRAIL_KEY,
			JSON.stringify({ errors: [], pages: [{ at: T0, path }], user: "u1" }),
		);
		expect(readTrail()).toBeNull();
		expect(stored()).toBeNull();
	},
);

it("keeps the last 10 pages and collapses a page visited twice in a row", () => {
	for (let i = 0; i < 12; i++) {
		at(T0 + i * 5000);
		notePage(`/p${i}`);
		notePage(`/p${i}`);
	}
	expect(pages()).toEqual(Array.from({ length: 10 }, (_, i) => `/p${i + 2}`));
	at(min(2));
	notePage("/p11");
	notePage("/p3");
	expect(pages().at(-1)).toBe("/p3");
});

it("records a redirect as the page it landed on", () => {
	notePage("/w/ws/projects/p/conversations/c/overview");
	at(T0 + 120);
	notePage("/w/ws/projects/p/conversations/c");
	at(min(1));
	notePage("/settings");
	expect(readTrail()?.pages).toEqual([
		{
			at: "2026-11-24T10:00:00.120Z",
			path: "/w/ws/projects/p/conversations/c",
		},
		{ at: "2026-11-24T10:01:00.000Z", path: "/settings" },
	]);
});

it("takes only this tab's own page for a redirect, never another tab's", () => {
	notePage("/tab-a/1");
	// Another tab lands on a page a moment ago.
	const other = JSON.parse(stored() ?? "{}");
	other.pages.push({ at: T0 + 5000, path: "/tab-b/1" });
	localStorage.setItem(TRAIL_KEY, JSON.stringify(other));
	at(T0 + 5200);
	notePage("/tab-a/2");
	expect(pages()).toEqual(["/tab-a/1", "/tab-b/1", "/tab-a/2"]);
});

it("never keeps the same page twice in a row after dropping a redirect", () => {
	notePage("/a");
	at(T0 + 5000);
	notePage("/b");
	at(T0 + 5200);
	notePage("/a");
	expect(pages()).toEqual(["/a"]);
});

it("tells listeners when this tab changes the trail or learns whose it is", () => {
	const heard = vi.fn();
	const stop = onTrailChange(heard);
	setTrailUser(null);
	setTrailUser("u1");
	expect(heard).toHaveBeenCalledTimes(2);
	notePage("/a");
	expect(heard).toHaveBeenCalledTimes(3);
	notePage("/a");
	expect(heard).toHaveBeenCalledTimes(3);
	stop();
	notePage("/b");
	expect(heard).toHaveBeenCalledTimes(3);
});

it("discards a stored value with an oversized user at once, and keeps no trail for one", () => {
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({ errors: [], pages: [], user: "x".repeat(10_000) }),
	);
	expect(readTrail()).toBeNull();
	expect(stored()).toBeNull();
	setTrailUser("y".repeat(101));
	notePage("/a");
	expect(stored()).toBeNull();
});

it("never records Support or the sign-in pages", () => {
	for (const p of [
		"/en-US/support",
		"/support/abc",
		"/en-US/login",
		"/register",
		"/password-reset",
		"/request-password-reset",
		"/verify-email",
		"/check-your-email",
		"/",
	])
		notePage(p);
	expect(stored()).toBeNull();
});

it("drops a path longer than 512 characters", () => {
	notePage(`/${"a".repeat(511)}`);
	notePage(`/${"b".repeat(512)}`);
	expect(pages()).toEqual([`/${"a".repeat(511)}`]);
});

it("slides a 30 minute window: an entry 29 minutes old stays, 31 minutes old goes", () => {
	notePage("/old");
	noteTrailError("boom", "/en-US/old");
	at(min(2));
	notePage("/newer");
	at(min(29));
	expect(pages()).toEqual(["/old", "/newer"]);
	expect(readTrail()?.errors).toHaveLength(1);
	at(min(31));
	expect(pages()).toEqual(["/newer"]);
	expect(readTrail()?.errors).toEqual([]);
	expect(JSON.parse(stored() ?? "{}").pages).toHaveLength(1);
});

it("removes the key once everything in it has expired", () => {
	notePage("/old");
	at(min(31));
	expect(readTrail()).toBeNull();
	expect(stored()).toBeNull();
});

it("prunes stale data when the app starts, before anyone reads it", () => {
	setTrailUser(null);
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({
			errors: [],
			pages: [
				{ at: min(-40), path: "/gone" },
				{ at: min(-5), path: "/kept" },
			],
			user: "u1",
		}),
	);
	pruneTrailAtStart();
	expect(JSON.parse(stored() ?? "{}").pages).toEqual([
		{ at: min(-5), path: "/kept" },
	]);
	at(min(26));
	pruneTrailAtStart();
	expect(stored()).toBeNull();
});

it("writes only when the content changed", () => {
	notePage("/a");
	const set = vi.spyOn(Storage.prototype, "setItem");
	notePage("/a");
	readTrail();
	expect(set).not.toHaveBeenCalled();
	notePage("/b");
	expect(set).toHaveBeenCalledTimes(1);
});

it("keeps the last 3 errors with the page they were shown on, codes up to 100 characters", () => {
	for (const code of ["a", "b", "c", "d"]) noteTrailError(code, "/en-US/w/x");
	noteTrailError("z".repeat(101), "/w/x");
	expect(readTrail()?.errors).toEqual(
		["b", "c", "d"].map((code) => ({
			at: "2026-11-24T10:00:00.000Z",
			code,
			path: "/w/x",
		})),
	);
});

it("one tab reads what another tab wrote, pages interleaved by time", () => {
	notePage("/tab-a/1");
	// Another tab writes the same key through its own copy of this module.
	const other = JSON.parse(stored() ?? "{}");
	other.pages.push({ at: min(1), path: "/tab-b/1" });
	other.errors.push({ at: min(1), code: "boom", path: "/tab-b/1" });
	localStorage.setItem(TRAIL_KEY, JSON.stringify(other));
	at(min(2));
	notePage("/tab-a/2");
	expect(pages()).toEqual(["/tab-a/1", "/tab-b/1", "/tab-a/2"]);
	expect(readTrail()?.errors.map((e) => e.code)).toEqual(["boom"]);
});

it("ignores and clears a trail left by someone else on this browser", () => {
	notePage("/theirs");
	setTrailUser("u2");
	expect(readTrail()).toBeNull();
	expect(stored()).toBeNull();
	notePage("/mine");
	expect(pages()).toEqual(["/mine"]);
});

it("records nothing and reads nothing before the person is known", () => {
	notePage("/a");
	setTrailUser(null);
	notePage("/b");
	noteTrailError("boom", "/b");
	expect(readTrail()).toBeNull();
	setTrailUser("u1");
	expect(pages()).toEqual(["/a"]);
});

it("is cleared on sign-out", () => {
	notePage("/a");
	emitAuthCacheBoundary();
	expect(stored()).toBeNull();
});

it.each([
	["bad JSON", "{nope"],
	["a list", "[]"],
	["wrong shape", JSON.stringify({ pages: "x", user: "u1" })],
	[
		"a page from the future",
		JSON.stringify({
			errors: [],
			pages: [{ at: min(5), path: "/later" }],
			user: "u1",
		}),
	],
	[
		"a page that is not a path",
		JSON.stringify({
			errors: [],
			pages: [{ at: T0, path: "https://evil.example/x" }],
			user: "u1",
		}),
	],
])("discards %s under its key", (_, raw) => {
	localStorage.setItem(TRAIL_KEY, raw);
	expect(readTrail()).toBeNull();
	expect(stored()).toBeNull();
	notePage("/fresh");
	expect(pages()).toEqual(["/fresh"]);
});

it("keeps the stored value under 8 KB, trimming the oldest first", () => {
	// Two bytes a letter: ten such pages alone pass 8 KB.
	const long = (c: string) => `/${c.repeat(511)}`;
	[..."abcdefghij"].forEach((c, i) => {
		at(T0 + i * 5000);
		notePage(long(c));
	});
	for (const c of "xyz") noteTrailError(c.repeat(100), long("é"));
	const raw = stored() ?? "";
	expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(8192);
	const kept = JSON.parse(raw);
	expect(kept.pages.at(-1).path).toBe(long("j"));
	expect(kept.pages[0].path).not.toBe(long("a"));
	expect(kept.pages.length).toBeLessThan(10);
});

it("carries on with no trail when storage is full or blocked, and removes its key", () => {
	notePage("/a");
	const remove = vi.spyOn(Storage.prototype, "removeItem");
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new DOMException("full", "QuotaExceededError");
	});
	expect(() => notePage("/b")).not.toThrow();
	expect(remove).toHaveBeenCalledWith(TRAIL_KEY);
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new DOMException("blocked", "SecurityError");
	});
	expect(readTrail()).toBeNull();
	expect(() => noteTrailError("boom", "/a")).not.toThrow();
	expect(() => pruneTrailAtStart()).not.toThrow();
});
