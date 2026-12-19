import type { CaptureResult } from "posthog-js";

/** A shared receipt link (`/<project>/receipt?k=<share token>`): its `k` is a secret. */
const RECEIPT_PATH = /\/receipt\/*$/i;

/** The URL without its share token, or the value unchanged when it carries none. */
export function stripFromUrl(value: unknown): unknown {
	if (typeof value !== "string" || !value.includes("?")) return value;
	try {
		// Match the router even when a client re-encodes the link or reports
		// only the path and query rather than an absolute URL.
		const relative = value.startsWith("/") && !value.startsWith("//");
		const url = new URL(value, relative ? "https://portal.invalid" : undefined);
		if (
			!url.searchParams.has("k") ||
			!RECEIPT_PATH.test(decodeURIComponent(url.pathname))
		)
			return value;
		url.searchParams.delete("k");
		return relative ? url.pathname + url.search + url.hash : url.toString();
	} catch {
		return value;
	}
}

/**
 * Strips every string in the event, however deep (web vitals nest their own URL), keys
 * included: heatmap events key their `$heatmap_data` by the page URL.
 */
const strip = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(strip);
	if (!value || typeof value !== "object") return stripFromUrl(value);
	const record = value as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		const clean = stripFromUrl(key) as string;
		const inner = strip(record[key]);
		if (clean !== key) delete record[key];
		record[clean] = inner;
	}
	return record;
};

/**
 * PostHog `before_send`: removes the receipt share token from every URL an event carries
 * (`$current_url`, `$referrer`, `$initial_current_url`, ... in the properties and in the
 * person properties it sets), so analytics never holds a link that opens a receipt.
 */
export const stripShareToken = (
	event: CaptureResult | null,
): CaptureResult | null => (event ? (strip(event) as CaptureResult) : event);
