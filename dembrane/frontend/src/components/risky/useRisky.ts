import { useState } from "react";
import { useLocation } from "react-router";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { stripLanguagePrefix } from "@/lib/language";

/** The risky action a page is asking about. */
export interface Risk {
	action: string;
	/** What it acts on, where the page has several. */
	id: string | null;
	/** The page of the list that holds it. */
	page: number;
	/** The account that asked, once it has left to log in again. */
	as: string | null;
	/** What was typed into a form behind the dialog. Kept in the tab: nothing secret. */
	draft?: Record<string, string>;
}

interface Left extends Risk {
	scope: string;
	path: string;
	at: number;
}

const KEY = "dembrane.risky";
/** Long enough to log in, short enough that an abandoned one does not resurface. */
const LOGIN_MAY_TAKE_MS = 15 * 60_000;

function left(): Left | null {
	try {
		return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
	} catch {
		return null;
	}
}

/** What this page was asking when the person left to log in again. */
function cameBack(scope: string, path: string): Risk | null {
	const found = left();
	if (found?.scope !== scope || found.path !== path) return null;
	if (Date.now() - found.at > LOGIN_MAY_TAKE_MS) return null;
	const { action, as, draft, id, page } = found;
	return { action, as, draft, id, page };
}

/**
 * One page's guarded actions. Which dialog is open survives logging in again, by any
 * method: it waits in this tab's storage and opens when the same page comes back.
 */
export function useRisky(scope: string) {
	const { pathname, search } = useLocation();
	const navigate = useI18nNavigate();
	const path = stripLanguagePrefix(pathname);
	const [risk, setRisk] = useState<Risk | null>(() => cameBack(scope, path));

	return {
		ask: (
			action: string,
			id: string | null = null,
			page = 1,
			draft?: Record<string, string>,
		) =>
			setRisk((open) => ({
				action,
				// Asked again after logging in anew, it still expects the same account.
				as: open?.action === action && open.id === id ? open.as : null,
				draft,
				id,
				page,
			})),
		close: () => {
			if (left()?.scope === scope) sessionStorage.removeItem(KEY);
			setRisk(null);
		},
		logInAgain: (email: string) => {
			if (!risk) return;
			const waiting: Left = {
				...risk,
				as: risk.as ?? email,
				at: Date.now(),
				path,
				scope,
			};
			sessionStorage.setItem(KEY, JSON.stringify(waiting));
			const next = new URLSearchParams({ again: "1", next: path + search });
			navigate(`/login?${next}`);
		},
		risk,
	};
}

export type Risky = ReturnType<typeof useRisky>;
