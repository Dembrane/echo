import { PARTICIPANT_BASE_URL } from "@/config";

/**
 * A receipt handed from the portal to the dashboard (`/start/receipt`), kept until Create
 * project uses it. It is stored before anyone signs in, so it belongs to the browser, not to a
 * person: it lives two hours and steers one sign-in or onboarding. Dashboard chunks only.
 */
export interface ReceiptHandoff {
	projectId: string;
	token: string;
	at: number;
	redirected: boolean;
}

const KEY = "dembrane_receipt_handoff";
const TTL_MS = 2 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^r1\.[A-Za-z0-9_-]{20,200}$/;

const valid = (projectId: unknown, token: unknown) =>
	typeof projectId === "string" &&
	UUID.test(projectId) &&
	typeof token === "string" &&
	TOKEN.test(token);

const write = (h: ReceiptHandoff) => {
	try {
		localStorage.setItem(KEY, JSON.stringify(h));
		return true;
	} catch {
		return false;
	}
};

export const clearReceiptHandoff = () => {
	try {
		localStorage.removeItem(KEY);
	} catch {}
};

/** Stores the handoff, replacing an older one. False when either value is malformed. */
export const saveReceiptHandoff = (projectId: string, token: string) =>
	valid(projectId, token) &&
	write({ at: Date.now(), projectId, redirected: false, token });

/** The handoff, or null (and removed) when it is missing, expired or malformed. */
export const readReceiptHandoff = (): ReceiptHandoff | null => {
	let h: Partial<ReceiptHandoff> | null;
	try {
		const raw = localStorage.getItem(KEY);
		if (raw === null) return null;
		h = JSON.parse(raw);
	} catch {
		h = null;
	}
	const age = Date.now() - (typeof h?.at === "number" ? h.at : Number.NaN);
	if (!h || !valid(h.projectId, h.token) || !(age >= 0 && age < TTL_MS)) {
		clearReceiptHandoff();
		return null;
	}
	return { ...(h as ReceiptHandoff), redirected: h.redirected === true };
};

/** True once: whether sign-in or onboarding should go to Create project. Marks the handoff as redirected. */
export const takeReceiptRedirect = () => {
	const h = readReceiptHandoff();
	if (!h || h.redirected) return false;
	return write({ ...h, redirected: true });
};

/** The read-only receipt the handoff came from, as the project brief links it. */
export const receiptLinkOf = (h: Pick<ReceiptHandoff, "projectId" | "token">) =>
	`${PARTICIPANT_BASE_URL}/${h.projectId}/receipt?k=${encodeURIComponent(h.token)}`;
