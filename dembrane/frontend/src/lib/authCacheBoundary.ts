import { forgetStaffDrafts } from "@/features/support/staff/drafts";
import { forgetDrafts } from "./drafts";
import { forgetShownError } from "./errors/recent";
import { forgetTrail } from "./trail";

export const AUTH_CACHE_BOUNDARY_EVENT = "dembrane.auth-cache-boundary";

/** Who signed in (null when unknown), or the session is over: signed out or run out. */
export type AuthChange = { signedIn: string | null } | "signedOut";

function forgetAllDrafts(keep?: string) {
	forgetDrafts(keep);
	forgetStaffDrafts(keep);
}

/** Someone is signed in, however they got there (another tab, a redirect sign-in): anyone else's drafts go. */
export function noteSignedIn(user: string): void {
	forgetAllDrafts(user);
}

export function emitAuthCacheBoundary(change: AuthChange = "signedOut"): void {
	// The next person in this browser must not send the last one's pages or error to support, nor see their drafts.
	forgetShownError();
	forgetTrail();
	// A session that is over leaves nothing written in the tab; signing in keeps only the writer's own.
	forgetAllDrafts(
		change === "signedOut" ? undefined : (change.signedIn ?? undefined),
	);
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(AUTH_CACHE_BOUNDARY_EVENT));
}
