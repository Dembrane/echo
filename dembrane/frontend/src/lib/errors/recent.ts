import { noteTrailError, readTrail } from "../trail";
import { readApiError } from "./read";

const RECENT_ERROR_MAX_AGE_MS = 30 * 60_000;
// This tab's last error, for when the shared trail is blocked or the person not yet known.
let last: { code: string; at: number } | null = null;

export function noteShownError(err: unknown): void {
	const info = readApiError(err);
	const code =
		info.code ??
		(info.network ? "network" : info.status ? `http_${info.status}` : null);
	if (!code) return;
	last = { at: Date.now(), code };
	if (typeof window !== "undefined")
		noteTrailError(code, window.location.pathname);
}

export function forgetShownError(): void {
	last = null;
}

/** The newest error shown in any of this browser's tabs within 30 minutes. */
export function recentError(): { code: string; at: string } | null {
	const shared = readTrail()?.errors.at(-1);
	const mine =
		last && Date.now() - last.at <= RECENT_ERROR_MAX_AGE_MS
			? { at: new Date(last.at).toISOString(), code: last.code }
			: null;
	if (!shared) return mine;
	if (!mine || shared.at > mine.at) return { at: shared.at, code: shared.code };
	return mine;
}
