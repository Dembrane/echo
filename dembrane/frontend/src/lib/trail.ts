import { stripLanguagePrefix } from "./language";
import { canRecordSupportPath } from "./privatePaths";

// The pages someone visited and the errors they saw, shared by this browser's tabs, for support tickets.
export const TRAIL_KEY = "dembrane.support.trail";
const MAX_AGE_MS = 30 * 60_000;
const MAX_PAGES = 10;
const MAX_ERRORS = 3;
const MAX_PATH = 512;
const MAX_CODE = 100;
const MAX_BYTES = 8192;
const MAX_USER = 100;
const REDIRECT_MS = 1000;
// Tabs share one clock, give or take a jump.
const FUTURE_SLACK_MS = 60_000;
const NOT_RECORDED =
	/^\/(support|login|register|password-reset|request-password-reset|verify-email|check-your-email)(\/|$)/;
const PATH = /^\/(?!\/)[^?#\s\\]*$/;

type Page = { path: string; at: number };
type Shown = { code: string; at: number; path: string };
type Stored = { user: string; pages: Page[]; errors: Shown[] };
export type Trail = {
	pages: { path: string; at: string }[];
	errors: { code: string; at: string; path: string }[];
};

let user: string | null = null;
// The page this tab recorded last; another tab's page is never taken for a redirect here.
let mine: Page | null = null;
const listeners = new Set<() => void>();
const notify = () => {
	for (const fn of listeners) fn();
};

/** Calls `fn` when this tab changes the trail or learns whose it is; returns the unsubscribe. */
export function onTrailChange(fn: () => void): () => void {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}

const bytes = (s: string) => new TextEncoder().encode(s).length;
const isPath = (v: unknown): v is string =>
	typeof v === "string" &&
	v.length <= MAX_PATH &&
	PATH.test(v) &&
	canRecordSupportPath(v);
const isTime = (v: unknown, now: number): v is number =>
	typeof v === "number" && Number.isFinite(v) && v <= now + FUTURE_SLACK_MS;

function valid(v: unknown, now: number): v is Stored {
	if (!v || typeof v !== "object") return false;
	const s = v as Stored;
	return (
		typeof s.user === "string" &&
		s.user.length <= MAX_USER &&
		Array.isArray(s.pages) &&
		Array.isArray(s.errors) &&
		s.pages.every((p) => isPath(p?.path) && isTime(p.at, now)) &&
		s.errors.every(
			(e) =>
				typeof e?.code === "string" &&
				e.code.length <= MAX_CODE &&
				isPath(e.path) &&
				isTime(e.at, now),
		)
	);
}

/** Null when even with nothing in it the value would not fit. */
function pruned(s: Stored, now: number): Stored | null {
	const fresh = <T extends { at: number }>(xs: T[], max: number) =>
		xs.filter((x) => now - x.at <= MAX_AGE_MS).slice(-max);
	const out = {
		errors: fresh(s.errors, MAX_ERRORS),
		pages: fresh(s.pages, MAX_PAGES),
		user: s.user,
	};
	while (bytes(JSON.stringify(out)) > MAX_BYTES) {
		const page = out.pages[0];
		const error = out.errors[0];
		if (!page && !error) return null;
		if (page && (!error || page.at <= error.at)) out.pages.shift();
		else out.errors.shift();
	}
	return out;
}

function forget(): void {
	try {
		localStorage.removeItem(TRAIL_KEY);
	} catch {}
}

/** Writes the pruned value only when it changed; empty removes the key. */
function save(s: Stored, raw: string | null, now: number): Stored | null {
	const next = pruned(s, now);
	if (!next) {
		forget();
		return null;
	}
	const empty = !next.pages.length && !next.errors.length;
	const text = empty ? null : JSON.stringify(next);
	if (text === raw) return empty ? null : next;
	try {
		if (text === null) localStorage.removeItem(TRAIL_KEY);
		else localStorage.setItem(TRAIL_KEY, text);
	} catch {
		forget();
		return null;
	}
	return empty ? null : next;
}

/** The pruned trail; anything corrupt, or someone else's, is removed. */
function load(
	now: number,
	anyone = false,
): { s: Stored | null; raw: string | null } {
	let raw: string | null;
	try {
		raw = localStorage.getItem(TRAIL_KEY);
	} catch {
		return { raw: null, s: null };
	}
	if (raw === null) return { raw, s: null };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = null;
	}
	if (!valid(parsed, now) || (!anyone && user && parsed.user !== user)) {
		forget();
		return { raw: null, s: null };
	}
	if (!anyone && !user) return { raw, s: null };
	return { raw, s: save(parsed, raw, now) };
}

/** Whose trail this tab keeps; null until known and after sign-out. */
export function setTrailUser(id: string | null): void {
	const next = id && id.length <= MAX_USER ? id : null;
	if (next === user) return;
	user = next;
	mine = null;
	if (next) load(Date.now());
	notify();
}

/** Drops what has expired since a past visit, whoever it belonged to. */
export function pruneTrailAtStart(): void {
	load(Date.now(), true);
}

function change(edit: (s: Stored) => Stored | null): void {
	if (!user) return;
	const now = Date.now();
	const { s, raw } = load(now);
	const next = edit(s ?? { errors: [], pages: [], user });
	if (!next) return;
	save(next, raw, now);
	notify();
}

export function notePage(pathname: string): void {
	const path = stripLanguagePrefix(pathname) || "/";
	if (path === "/" || NOT_RECORDED.test(path) || !isPath(path)) return;
	change((s) => {
		const last = s.pages.at(-1);
		if (last?.path === path) return null;
		const now = Date.now();
		// This tab's page left within a second was a redirect on the way here.
		const hop =
			last?.path === mine?.path &&
			last?.at === mine?.at &&
			!!last &&
			now - last.at < REDIRECT_MS;
		const kept = hop ? s.pages.slice(0, -1) : s.pages;
		if (kept.at(-1)?.path === path) {
			mine = null;
			return { ...s, pages: kept };
		}
		mine = { at: now, path };
		return { ...s, pages: [...kept, mine] };
	});
}

export function noteTrailError(code: string, pathname: string): void {
	const path = stripLanguagePrefix(pathname) || "/";
	if (code.length > MAX_CODE || !isPath(path)) return;
	change((s) => ({
		...s,
		errors: [...s.errors, { at: Date.now(), code, path }],
	}));
}

/** Oldest first; null when there is none. */
export function readTrail(): Trail | null {
	const { s } = load(Date.now());
	if (!s) return null;
	const iso = (at: number) => new Date(at).toISOString();
	return {
		errors: s.errors.map((e) => ({ ...e, at: iso(e.at) })),
		pages: s.pages.map((p) => ({ ...p, at: iso(p.at) })),
	};
}

export function forgetTrail(): void {
	forget();
	mine = null;
	notify();
}
