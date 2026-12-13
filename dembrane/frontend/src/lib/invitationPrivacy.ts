import type { CaptureResult } from "posthog-js";

// The URL can also be encoded inside a sign-in redirect or an error message.
const hasInvite =
	/(?:[?&]|%(?:25)*(?:3f|26))(?:invite|h)(?:=|%(?:25)*3d)|\/invite\/accept\?/i;

export const invitationPrivacy = (url: string) => ({
	// Automatic clicks can capture names, labels and document titles from the DOM.
	autocapture: {
		url_ignorelist: [
			/\/(?:o\/[^/?#]+\/(?:account|overview|tasks|documents)|admin\/accounts|invite\/accept|invites|members)(?:[/?#]|$)/,
			/\/(?:o|w)\/[^/?#]+\/members(?:[/?#]|$)/,
		],
	},
	custom_personal_data_properties: [
		"invite",
		"h",
		"iss",
		"role",
		"email",
		"org",
		"ws",
		"redirect",
		"returnTo",
		"next",
		"callbackURL",
	],
	// Mask before the SDK stores initial properties, including in its cookie.
	mask_personal_data_properties: hasInvite.test(url),
});

// The SDK's URL masks do not cover referrers, nested person properties or exception frames.
export function stripInvitationLinks(
	event: CaptureResult | null,
): CaptureResult | null {
	if (!event) return null;
	const seen = new WeakSet<object>();
	function redact(value: unknown): unknown {
		if (typeof value === "string")
			return hasInvite.test(value) ? "[private invitation]" : value;
		if (!value || typeof value !== "object" || value instanceof Date)
			return value;
		if (seen.has(value)) return null;
		seen.add(value);
		const safe = Array.isArray(value)
			? value.map(redact)
			: Object.fromEntries(
					Object.entries(value).map(([key, v]) => [key, redact(v)]),
				);
		seen.delete(value);
		return safe;
	}
	return redact(event) as CaptureResult;
}
