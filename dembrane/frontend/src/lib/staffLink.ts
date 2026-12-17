/** Only carry recognised paths across origins. Legacy invitation, support and
 * sign-in links may contain credentials in a query or a fragment. */
export function staffLink(
	origin: string | undefined,
	staff: boolean,
	pathname = "",
) {
	if (!origin || !staff) return null;
	try {
		const url = new URL(origin);
		if (url.protocol !== "https:" || url.origin !== origin) return null;
		const path = /^\/(?:[a-z]{2}-[A-Z]{2}\/)?(?:admin|staff)\/(.+)$/.exec(
			pathname,
		)?.[1];
		if (
			path &&
			/^(?:accounts|support|training|partners|ai-costs|payments|free-tier-limits|usage-and-billing|response-feedback)(?:\/[a-zA-Z0-9_-]{1,64}){0,5}$/.test(
				path,
			)
		) {
			url.pathname = `/admin/${path}`;
		}
		return url.href;
	} catch {
		return null;
	}
}
