import { replaceEqualDeep } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { bff } from "@/lib/bff";
import { pilotPath } from "../api";
import { type RoomContent, type RoomFrame, resolveRoom } from "./roomFrame";

export const ROOM_REFRESH_MS = 5000;
export const ROOM_TIMEOUT_MS = 4000;

type Read = { frame: RoomFrame; result: RoomContent | null };

/** Neither a query cache nor the previous step is a fallback for the room.
 * Stale promises cannot restore a frame after revocation or a step change. */
export function useRoomRead(frame: RoomFrame | null, projector = false) {
	const [read, setRead] = useState<Read | null>(null);
	useEffect(() => {
		if (!frame) {
			setRead(null);
			return;
		}
		let active = true;
		let timer: number | undefined;
		let deadline: number | undefined;
		let current: AbortController | undefined;
		const stop = () => {
			window.clearTimeout(timer);
			window.clearTimeout(deadline);
			current?.abort();
		};
		const clear = () => {
			stop();
			setRead(null);
		};
		const load = async () => {
			if (!active || (projector && document.hidden) || !navigator.onLine) {
				clear();
				return;
			}
			stop();
			const request = new AbortController();
			current = request;
			timer = window.setTimeout(load, ROOM_REFRESH_MS);
			deadline = window.setTimeout(() => {
				request.abort();
				if (active && current === request) setRead({ frame, result: null });
			}, ROOM_TIMEOUT_MS);
			try {
				const response = await bff.get<PilotSnapshot>(
					`${pilotPath(frame.projectId)}/room`,
					frame.reportId
						? { report: frame.reportId }
						: frame.live &&
								!frame.ids.length &&
								frame.entity === "conversations"
							? { opening: "conversations" }
							: undefined,
					{ cache: "no-store", signal: request.signal },
				);
				if (active && !request.signal.aborted) {
					const next = { frame, result: resolveRoom(frame, response) };
					// Keep the canvas and camera still across identical room reads.
					// Never reuse a previous pairing, step or failed result.
					setRead((last) =>
						last?.frame === frame && last.result && next.result
							? replaceEqualDeep(last, next)
							: next,
					);
				}
			} catch {
				if (active && !request.signal.aborted) setRead({ frame, result: null });
			} finally {
				if (current === request) window.clearTimeout(deadline);
			}
		};
		const resume = () => {
			clear();
			void load();
		};
		const visibility = () => {
			if (document.hidden) {
				if (projector) clear();
			} else if (projector) resume();
			else void load();
		};
		window.addEventListener("offline", clear);
		window.addEventListener("online", resume);
		window.addEventListener("pagehide", clear);
		window.addEventListener("pageshow", resume);
		document.addEventListener("visibilitychange", visibility);
		void load();
		return () => {
			active = false;
			stop();
			window.removeEventListener("offline", clear);
			window.removeEventListener("online", resume);
			window.removeEventListener("pagehide", clear);
			window.removeEventListener("pageshow", resume);
			document.removeEventListener("visibilitychange", visibility);
		};
	}, [frame, projector]);
	if (!frame || !navigator.onLine || (projector && document.hidden))
		return { state: "blank" as const };
	if (read?.frame !== frame) return { state: "checking" as const };
	return read.result
		? { content: read.result, state: "ready" as const }
		: { state: "blank" as const };
}
