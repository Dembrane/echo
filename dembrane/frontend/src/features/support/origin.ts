import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { provideContactSupport } from "@/components/error/contactSupport";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { stripLanguagePrefix } from "@/lib/language";
import { canRecordSupportPath } from "@/lib/privatePaths";
import type { Topic } from "./labels";

export type Compose = {
	topic?: Topic;
	subject?: string;
	error_code?: string | null;
};
export type SupportState = {
	from?: string;
	compose?: Compose;
	/** A page outside Support that opened a ticket directly; the ticket's Back returns there. */
	back?: string;
} | null;

/** Origin + path only; drops query strings and cross-site referrers. */
export function pageUrl(state: unknown): string | null {
	const raw = (state as SupportState)?.from || document.referrer;
	if (!raw) return null;
	const url = new URL(raw, window.location.origin);
	return url.origin === window.location.origin &&
		canRecordSupportPath(url.pathname)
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

export function useProvideContactSupport(signedIn: boolean) {
	const navigate = useI18nNavigate();
	const { pathname } = useLocation();
	const latest = useRef({ navigate, pathname });
	latest.current = { navigate, pathname };
	useEffect(() => {
		if (!signedIn) return;
		return provideContactSupport(({ subject, error_code }) =>
			latest.current.navigate("/support/new", {
				state: {
					compose: { error_code, subject, topic: "problem" },
					from: latest.current.pathname,
				} satisfies SupportState,
			}),
		);
	}, [signedIn]);
}
