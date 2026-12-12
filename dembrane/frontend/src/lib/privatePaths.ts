/** These dashboard paths carry a credential or a personal code in the path itself. */
export function canRecordSupportPath(path: string): boolean {
	try {
		const clean = decodeURIComponent(path).replace(/\/+/g, "/");
		return !/^\/(?:[^/]+\/)?(?:r|unsubscribe|verify|present\/public)\//i.test(
			clean,
		);
	} catch {
		return false;
	}
}

/** Do not start analytics on staff pages, a private link or a sign-in callback. */
export function mayCaptureUrl(value: string) {
	try {
		const { pathname, searchParams } = new URL(
			value,
			"https://dashboard.invalid",
		);
		const path = decodeURIComponent(pathname).replace(/\/+/g, "/");
		if (
			!canRecordSupportPath(pathname) ||
			/^\/(?:[^/]+\/)?(?:staff|admin)(?:\/|$)/i.test(path)
		)
			return false;
		return !Array.from(searchParams.keys()).some((key) =>
			/^(?:token|code|access_token|id_token|reset_token)$/i.test(key),
		);
	} catch {
		return false;
	}
}
