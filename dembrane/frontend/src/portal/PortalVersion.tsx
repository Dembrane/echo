import { createContext, type ReactNode, useContext, useState } from "react";

const Classic = createContext(false);

/** Mount once per conversation. A project refetch must never replace a live recorder. */
export function PortalVersion({
	conversationId,
	cards,
	children,
}: {
	conversationId: string;
	cards: boolean;
	children: ReactNode;
}) {
	const [classic] = useState(() => {
		const key = `portal-cards-${conversationId}`;
		try {
			const stored = sessionStorage.getItem(key);
			if (stored !== null) return stored === "false";
			sessionStorage.setItem(key, String(cards));
		} catch {
			// Blocked storage still leaves this visit pinned for its whole lifetime.
		}
		return !cards;
	});
	return <Classic.Provider value={classic}>{children}</Classic.Provider>;
}

export const useClassicPortal = () => useContext(Classic);

export function VersionedScreen({
	classic,
	children,
}: {
	classic: ReactNode;
	children: ReactNode;
}) {
	return useClassicPortal() ? classic : children;
}
