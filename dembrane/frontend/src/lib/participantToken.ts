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
		globalThis.localStorage.setItem(key, token);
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
		const stored = globalThis.localStorage.getItem(key);
		if (stored) return stored;
	} catch {
		// Private browsing: fall back to the in-memory store.
	}
	return memoryStore.get(key) ?? null;
};

export const clearParticipantToken = (conversationId: string): void => {
	if (!conversationId) return;
	const key = participantTokenKey(conversationId);
	memoryStore.delete(key);
	try {
		globalThis.localStorage.removeItem(key);
	} catch {
		// Ignore storage access failures.
	}
};

export const clearParticipantTokensInMemory = (): void => {
	memoryStore.clear();
};

export const participantTokenHeaders = (
	conversationId: string | null | undefined,
): Record<string, string> => {
	const token = getParticipantToken(conversationId);
	return token ? { [PARTICIPANT_TOKEN_HEADER]: token } : {};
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
 * Resolve the conversationId targeted by a participant API request from its URL
 * or JSON body so apiNoAuth can attach X-Participant-Token automatically.
 */
export const conversationIdFromRequest = (
	url: string | undefined,
	data?: unknown,
): string | null => {
	if (url) {
		let rawPath = url;
		if (/^https?:\/\//i.test(url)) {
			try {
				rawPath = new URL(url).pathname;
			} catch {
				rawPath = url;
			}
		} else {
			rawPath = url.split(/[?#]/, 1)[0];
		}
		const path = rawPath.replace(/^\/+/, "").replace(/^api\//, "");
		const match =
			path.match(
				/^participant\/projects\/[^/]+\/conversations\/([^/]+)(?:\/|$)/,
			) ??
			path.match(/^participant\/conversations\/([^/]+)(?:\/|$)/) ??
			path.match(/^verify\/artifacts\/([^/]+)(?:\/|$)/) ??
			path.match(/^conversations\/([^/]+)(?:\/|$)/);
		if (match?.[1] && match[1] !== "initiate") {
			try {
				return decodeURIComponent(match[1]);
			} catch {
				return match[1];
			}
		}
	}

	if (data && typeof data === "object") {
		const record = data as Record<string, unknown>;
		if (
			typeof record.conversation_id === "string" &&
			record.conversation_id.length > 0
		) {
			return record.conversation_id;
		}
		const useConv = record.useConversation;
		if (useConv && typeof useConv === "object") {
			const nestedId = (useConv as Record<string, unknown>).conversationId;
			if (typeof nestedId === "string" && nestedId.length > 0) {
				return nestedId;
			}
		}
	}

	return null;
};
