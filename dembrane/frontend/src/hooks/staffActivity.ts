import type { QueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { staffDeadline, V2_ME_KEY, type V2MeData } from "./useV2Me";

const interactions = ["pointerdown", "keydown", "touchstart", "wheel"] as const;
const lastInteraction = new WeakMap<QueryClient, number>();

/** Links and forms carry no tracking code. Only a foreground input event
 * pings the server. No keys, coordinates or page identity leave the browser. */
export function watchStaffActivity(
	client: QueryClient,
	viewerId: string,
	deadline: number,
) {
	const controller = new AbortController();
	const { signal } = controller;
	const current = () => {
		const me = client.getQueryData<V2MeData>(V2_ME_KEY);
		return (
			me?.is_staff &&
			me.directus_user_id === viewerId &&
			me.staffIdleDeadline === deadline
		);
	};
	const lock = () => {
		if (signal.aborted || !current()) return;
		void client.cancelQueries(
			{ exact: true, queryKey: V2_ME_KEY },
			{ revert: false },
		);
		client.setQueryData<V2MeData>(V2_ME_KEY, (me) => {
			if (!me) return me;
			const { staffIdleDeadline: _, ...profile } = me;
			return {
				...profile,
				is_staff: false,
				staff_locked: true,
				staff_policies: [],
				staff_read_only: [],
			};
		});
		controller.abort();
	};
	const check = () => {
		if (Date.now() >= deadline) lock();
	};
	// A browser may suspend its timer in the background. Check before accepting
	// the first action on return, even if the deadline timer has yet to fire.
	const interact = (event: Event) => {
		check();
		if (signal.aborted || !event.isTrusted || document.hidden || !current())
			return;
		const now = Date.now();
		if (
			now - (lastInteraction.get(client) ?? Number.NEGATIVE_INFINITY) <
			15_000
		)
			return;
		lastInteraction.set(client, now);
		void report(now);
	};
	async function report(start: number) {
		try {
			const res = await fetch(`${API_BASE_URL}/v2/admin/access/activity`, {
				body: "{}",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				method: "POST",
				redirect: "error",
				signal,
			});
			if (res.status === 401 || res.status === 403) return lock();
			if (!res.ok) return;
			const next = staffDeadline(start, (await res.json()).staff_idle_ms);
			if (signal.aborted || !current() || next <= deadline) return;
			client.setQueryData<V2MeData>(V2_ME_KEY, (me) =>
				me ? { ...me, staffIdleDeadline: next } : me,
			);
		} catch {
			// Network failure never extends the current deadline.
		}
	}
	const timer = window.setTimeout(lock, Math.max(0, deadline - Date.now()));
	for (const type of interactions)
		window.addEventListener(type, interact, {
			capture: true,
			passive: true,
			signal,
		});
	window.addEventListener("focus", check, { signal });
	window.addEventListener("pageshow", check, { signal });
	document.addEventListener("visibilitychange", check, { signal });
	check();
	return () => {
		controller.abort();
		window.clearTimeout(timer);
	};
}
