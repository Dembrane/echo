import { useLocation } from "react-router";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { stripLanguagePrefix } from "@/lib/language";

type SupportState = { from?: string } | null;

/** Origin + path only; drops query strings and cross-site referrers. */
export function pageUrl(state: unknown): string | null {
	const raw = (state as SupportState)?.from || document.referrer;
	if (!raw) return null;
	const url = new URL(raw, window.location.origin);
	return url.origin === window.location.origin
		? `${url.origin}${url.pathname}`
		: null;
}

/** Opens /support, remembering the page it was opened from. */
export function useOpenSupport() {
	const navigate = useI18nNavigate();
	const { pathname, state } = useLocation();
	const onSupport = /^\/support(\/|$)/.test(stripLanguagePrefix(pathname));
	return () =>
		navigate("/support", {
			state: onSupport ? state : ({ from: pathname } satisfies SupportState),
		});
}
