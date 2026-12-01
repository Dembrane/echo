import { forgetStaffDrafts } from "@/features/support/staff/drafts";
import { forgetDrafts } from "./drafts";
import { forgetShownError } from "./errors/recent";
import { forgetTrail } from "./trail";

export const AUTH_CACHE_BOUNDARY_EVENT = "dembrane.auth-cache-boundary";

/** Who signed in (null when unknown), the session ran out, or someone signed out. */
export type AuthChange = { signedIn: string | null } | "expired" | "signedOut";

export function emitAuthCacheBoundary(change: AuthChange = "signedOut"): void {
	// The next person in this browser must not send the last one's pages or error to support, nor see their drafts.
	forgetShownError();
	forgetTrail();
	// Drafts are keyed by their writer, so a session that ran out keeps them for that writer's return.
	if (change !== "expired") {
		const keep =
			change === "signedOut" ? undefined : (change.signedIn ?? undefined);
		forgetDrafts(keep);
		forgetStaffDrafts(keep);
	}
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(AUTH_CACHE_BOUNDARY_EVENT));
}
