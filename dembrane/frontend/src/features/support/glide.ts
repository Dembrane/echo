import { useContext } from "react";
import { UNSAFE_ViewTransitionContext } from "react-router";

/** The one name the ticket's title carries while it glides between the list and its page. */
export const GLIDE = "support-title";

/** True while a page transition runs to or from this path (safe outside a data router). */
export function useGliding(path: string): boolean {
	const vt = useContext(UNSAFE_ViewTransitionContext);
	if (!vt?.isTransitioning) return false;
	return (
		vt.currentLocation.pathname === path || vt.nextLocation.pathname === path
	);
}
