import { forgetShownError } from "./errors/recent";
import { forgetTrail } from "./trail";

export const AUTH_CACHE_BOUNDARY_EVENT = "dembrane.auth-cache-boundary";

export function emitAuthCacheBoundary(): void {
	// The next person in this browser must not send the last one's pages or error to support.
	forgetShownError();
	forgetTrail();
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(AUTH_CACHE_BOUNDARY_EVENT));
}
