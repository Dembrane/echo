import { forgetShownError } from "./errors/recent";

export const AUTH_CACHE_BOUNDARY_EVENT = "dembrane.auth-cache-boundary";

export function emitAuthCacheBoundary(): void {
	// The next person in this tab must not send the last one's error to support.
	forgetShownError();
	if (typeof window === "undefined") return;
	window.dispatchEvent(new Event(AUTH_CACHE_BOUNDARY_EVENT));
}
