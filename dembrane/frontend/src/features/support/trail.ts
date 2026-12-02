import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { useV2Me } from "@/hooks/useV2Me";
import { noteSignedIn } from "@/lib/authCacheBoundary";
import {
	notePage,
	onTrailChange,
	readTrail,
	setTrailUser,
	TRAIL_KEY,
	type Trail,
} from "@/lib/trail";
import { type OpenPlace, usePlaces } from "./api";

/** Records each dashboard page the signed-in person opens, for their support tickets. */
export function useTrailRecorder(signedIn: boolean) {
	const { data: me } = useV2Me({ enabled: signedIn });
	const userId = signedIn ? (me?.directus_user_id ?? null) : null;
	const { pathname } = useLocation();
	useEffect(() => {
		setTrailUser(userId);
		if (userId) noteSignedIn(userId);
	}, [userId]);
	useEffect(() => {
		if (userId) notePage(pathname);
	}, [userId, pathname]);
}

/** The trail as it stands: what is shown and what is sent. Current when this or another tab adds to it. */
export function useTrail(): Trail | null {
	const [trail, setTrail] = useState(readTrail);
	useEffect(() => {
		const reread = () => setTrail(readTrail());
		const onStorage = (e: StorageEvent) => {
			if (e.key === TRAIL_KEY || e.key === null) reread();
		};
		// The person may become known after this mounts, on a fresh load of Support.
		const stop = onTrailChange(reread);
		reread();
		window.addEventListener("storage", onStorage);
		return () => {
			stop();
			window.removeEventListener("storage", onStorage);
		};
	}, []);
	return trail;
}

/** Things visited lately that the person can open, newest first, each once. */
export function useRecentThings(trail: Trail | null): OpenPlace[] {
	const key = [...new Set(trail?.pages.map((p) => p.path))].join("\n");
	const paths = useMemo(() => (key ? key.split("\n") : []), [key]);
	const { data: places } = usePlaces(paths);
	return useMemo(() => {
		const byPath = new Map(places?.map((p) => [p.path, p]));
		const seen = new Set<string>();
		return [...paths].reverse().flatMap((path) => {
			const place = byPath.get(path);
			const id = place && `${place.kind} ${place.id}`;
			if (!place || !id || seen.has(id)) return [];
			seen.add(id);
			return [place];
		});
	}, [places, paths]);
}
