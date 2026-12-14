import { forgetDrafts } from "./drafts";
import { forgetShownError } from "./errors/recent";
import { forgetTrail } from "./trail";

export const AUTH_CACHE_BOUNDARY_EVENT = "dembrane.auth-cache-boundary";

/** Who signed in (null when unknown), the session ran out, or someone signed out. */
export type AuthChange = { signedIn: string | null } | "expired" | "signedOut";

// After a session runs out, drafts wait this long for their writer, then go.
export const DRAFT_GRACE_MS = 30 * 60_000;
const GRACE_KEY = "dembrane.support.drafts.until";
let graceTimer: ReturnType<typeof setTimeout> | undefined;

function forgetAllDrafts(keep?: string) {
	forgetDrafts(keep);
	// Remove drafts left in this tab before staff moved to a separate origin.
	try {
		sessionStorage.removeItem("dembrane.support.staff.drafts");
	} catch {
		/* Storage may be disabled. */
	}
}

function graceEnd(): number | null {
	try {
		const until = Number(sessionStorage.getItem(GRACE_KEY));
		return until > 0 ? until : null;
	} catch {
		return null;
	}
}

function setGrace(until: number | null) {
	clearTimeout(graceTimer);
	graceTimer = undefined;
	try {
		if (until) sessionStorage.setItem(GRACE_KEY, String(until));
		else sessionStorage.removeItem(GRACE_KEY);
	} catch {
		// Blocked storage keeps no drafts either.
	}
	if (until)
		graceTimer = setTimeout(() => {
			forgetAllDrafts();
			setGrace(null);
		}, until - Date.now());
}

/** At start: drafts whose grace ran out while the page was gone go; a grace still running is timed again. */
export function holdDraftsAtStart(): void {
	const until = graceEnd();
	if (until === null) return;
	if (until > Date.now()) {
		setGrace(until);
		return;
	}
	forgetAllDrafts();
	setGrace(null);
}

/** Someone is signed in, however they got there (another tab, a redirect sign-in): a running grace ends as at sign-in. */
export function noteSignedIn(user: string): void {
	const until = graceEnd();
	if (until === null) return;
	forgetAllDrafts(until > Date.now() ? user : undefined);
	setGrace(null);
}

export function emitAuthCacheBoundary(change: AuthChange = "signedOut"): void {
	// The next person in this browser must not send the last one's pages or error to support, nor see their drafts.
	forgetShownError();
	forgetTrail();
	// Drafts are keyed by their writer: a session that ran out keeps them for that writer's return, within the grace.
	if (change === "expired") {
		if (graceEnd() === null) setGrace(Date.now() + DRAFT_GRACE_MS);
	} else {
		const lapsed = (graceEnd() ?? Number.POSITIVE_INFINITY) <= Date.now();
		const keep =
			change === "signedOut" || lapsed
				? undefined
				: (change.signedIn ?? undefined);
		forgetAllDrafts(keep);
		setGrace(null);
	}
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(AUTH_CACHE_BOUNDARY_EVENT));
}
