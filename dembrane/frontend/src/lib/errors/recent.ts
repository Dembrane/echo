import { readApiError } from "./read";

const RECENT_ERROR_MAX_AGE_MS = 30 * 60_000;
let last: { code: string; at: number } | null = null;

export function noteShownError(err: unknown): void {
	const info = readApiError(err);
	const code =
		info.code ??
		(info.network ? "network" : info.status ? `http_${info.status}` : null);
	if (code) last = { at: Date.now(), code };
}

export function forgetShownError(): void {
	last = null;
}

export function recentError(): { code: string; at: string } | null {
	if (!last || Date.now() - last.at > RECENT_ERROR_MAX_AGE_MS) return null;
	return { at: new Date(last.at).toISOString(), code: last.code };
}
