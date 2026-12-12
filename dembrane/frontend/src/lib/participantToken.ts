import { readApiError } from "./errors/read";

export const PARTICIPANT_TOKEN_HEADER = "X-Participant-Token";

const STORAGE_PREFIX = "portal:token:";
const memoryStore = new Map<string, string>();

export const participantTokenKey = (conversationId: string): string =>
	`${STORAGE_PREFIX}${conversationId}`;

export const setParticipantToken = (
	conversationId: string,
	token: string,
): void => {
	if (!conversationId || !token) return;
	const key = participantTokenKey(conversationId);
	try {
		globalThis.sessionStorage.setItem(key, token);
		memoryStore.delete(key);
	} catch {
		// Private browsing or storage quota: keep the token for this page session.
		memoryStore.set(key, token);
	}
};

export const getParticipantToken = (
	conversationId: string | null | undefined,
): string | null => {
	if (!conversationId) return null;
	const key = participantTokenKey(conversationId);
	try {
		const stored = globalThis.sessionStorage.getItem(key);
		if (stored) return stored;
	} catch {
		// Private browsing: fall back to the in-memory store.
	}
	return memoryStore.get(key) ?? null;
};

export const clearParticipantToken = (
	conversationId: string | null | undefined,
): void => {
	if (!conversationId) return;
	const key = participantTokenKey(conversationId);
	memoryStore.delete(key);
	try {
		globalThis.sessionStorage.removeItem(key);
	} catch {
		// Ignore storage access failures.
	}
};

/**
 * Remove any stored participant token whose value matches a rejected token
 * (for example after a server secret rotation returns 403).
 */
export const clearParticipantTokenValue = (token: string): void => {
	if (!token) return;
	for (const [key, value] of memoryStore.entries()) {
		if (value === token) {
			memoryStore.delete(key);
		}
	}
	try {
		const storage = globalThis.sessionStorage;
		const keysToRemove: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key?.startsWith(STORAGE_PREFIX) && storage.getItem(key) === token) {
				keysToRemove.push(key);
			}
		}
		for (const key of keysToRemove) {
			storage.removeItem(key);
		}
	} catch {
		// Ignore storage access failures.
	}
};

export const clearAllParticipantTokens = (): void => {
	memoryStore.clear();
	try {
		const storage = globalThis.sessionStorage;
		const keysToRemove: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key?.startsWith(STORAGE_PREFIX)) {
				keysToRemove.push(key);
			}
		}
		for (const key of keysToRemove) {
			storage.removeItem(key);
		}
	} catch {
		// Ignore storage access failures.
	}
};

/** `saved` is a token kept with queued audio; it wins over this tab's. */
export const participantTokenHeaders = (
	conversationId: string | null | undefined,
	saved?: string,
): Record<string, string> => {
	const token = saved || getParticipantToken(conversationId);
	return token ? { [PARTICIPANT_TOKEN_HEADER]: token } : {};
};

export const participantTokenConfig = (
	conversationId: string | null | undefined,
	saved?: string,
): { headers: Record<string, string> } | undefined => {
	const headers = participantTokenHeaders(conversationId, saved);
	return Object.keys(headers).length > 0 ? { headers } : undefined;
};

export const readResponseHeader = (
	headers: unknown,
	name: string,
): string | null => {
	if (!headers || typeof headers !== "object") return null;
	if (
		"get" in headers &&
		typeof (headers as { get: unknown }).get === "function"
	) {
		const value = (headers as { get: (headerName: string) => unknown }).get(
			name,
		);
		if (typeof value === "string" && value.length > 0) return value;
	}
	const target = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === target) {
			if (typeof value === "string" && value.length > 0) return value;
			if (
				Array.isArray(value) &&
				typeof value[0] === "string" &&
				value[0].length > 0
			) {
				return value[0];
			}
		}
	}
	return null;
};

/**
 * Matches the server's participant.token_invalid from either axios or a useChat stream.
 * Other 403s (a closed project, a Verify switched off) say nothing about the token.
 */
export const isParticipantTokenRejection = (err: unknown): boolean => {
	const parsed = readApiError(err);
	if (parsed.code === "participant.token_invalid") return true;
	if (err instanceof Error) {
		try {
			return JSON.parse(err.message)?.code === "participant.token_invalid";
		} catch {
			return false;
		}
	}
	return false;
};
