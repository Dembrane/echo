import { Trans } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef, useState } from "react";
import { useBlocker, useLocation, useNavigate } from "react-router";
import type {
	MapStory,
	MapStorySummary,
	MapStoryWrite,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { bff } from "@/lib/bff";
import { ApiRequestError, errorCode } from "@/lib/errors/read";
import { openConfirm } from "@/lib/openConfirm";
import { pilotPath } from "./api";
import {
	fromStoryStep,
	initialStory,
	resolveStep,
	type SavedView,
	storyReducer,
	toStoryStep,
} from "./story";

interface Saved {
	summary: MapStorySummary;
	steps: SavedView[];
}
interface Bookmark {
	id: string;
	version?: number;
	index?: number;
}
type Failure = "missing" | "changed" | "conflict" | "save" | "open";

function readBookmark(search: string): Bookmark | null {
	const params = new URLSearchParams(search);
	const id = params.get("views") ?? params.get("story");
	if (!id) return null;
	return {
		id,
		index: Number(params.get("viewIndex") ?? params.get("step")) - 1,
		version: params.has("version") ? Number(params.get("version")) : undefined,
	};
}

export function linkToSavedViews(
	{ id, version }: MapStorySummary,
	index: number,
) {
	const params = new URLSearchParams({
		version: String(version),
		views: id,
	});
	if (index > 0) params.set("viewIndex", String(index + 1));
	return `?${params}`;
}

function discard(onConfirm: () => void, onCancel?: () => void) {
	openConfirm({
		children: (
			<Trans>
				You’ll lose your changes to these views. Saved versions stay in the
				library.
			</Trans>
		),
		danger: true,
		labels: {
			cancel: <Trans>Keep editing</Trans>,
			confirm: <Trans>Discard changes</Trans>,
		},
		onCancel,
		onConfirm,
		title: <Trans>Discard unsaved changes?</Trans>,
	});
}

export function useSavedViews(projectId: string, snapshot?: PilotSnapshot) {
	const [story, dispatch] = useReducer(storyReducer, initialStory);
	const [following, setFollowing] = useState(false);
	const [saved, setSaved] = useState<Saved | null>(null);
	const [opened, setOpened] = useState(0);
	const { search, pathname, state } = useLocation();
	const [target, setTarget] = useState<Bookmark | null>(() =>
		readBookmark(search),
	);
	const [failure, setFailure] = useState<Failure | null>(null);
	const [saving, setSaving] = useState(false);
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const path = `${pilotPath(projectId)}/stories`;
	const ready = !!snapshot;
	const previous = saved?.steps ?? initialStory.steps;
	const dirty =
		story.steps.length !== previous.length ||
		story.steps.some((step, i) => step !== previous[i]);
	// The draft request may finish before React has committed the save.
	// Only release the exact steps that were successfully written.
	const written = useRef<typeof story.steps | null>(null);
	const blocker = useBlocker(
		({ currentLocation, nextLocation }) =>
			dirty &&
			written.current !== story.steps &&
			currentLocation.pathname !== nextLocation.pathname,
	);
	const commitURL = (summary?: MapStorySummary, index = 0) => {
		const next = summary ? linkToSavedViews(summary, index) : "?panel=views";
		if (search !== next)
			void navigate(
				{ pathname, search: next },
				{ preventScrollReset: true, replace: true, state },
			);
	};
	useEffect(() => {
		if (!story.steps.length) setFollowing(false);
	}, [story.steps.length]);
	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = true;
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);

	useEffect(() => {
		if (blocker.state === "blocked") discard(blocker.proceed, blocker.reset);
	}, [blocker]);

	// An explicit open pins the requested version. A refresh of the live Map
	// must never replace a host's work with the latest edit from another tab.
	const snapshotRef = useRef(snapshot);
	snapshotRef.current = snapshot;
	const latestURL = useRef(commitURL);
	latestURL.current = commitURL;
	useEffect(() => {
		if (!target || !ready || failure) return;
		const abort = new AbortController();
		const { id, version, index } = target;
		if (
			!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
			(version !== undefined && (!Number.isSafeInteger(version) || version < 1))
		) {
			setFailure("missing");
			return;
		}
		void bff
			.get<MapStory>(
				`${path}/${id}`,
				{ version },
				{ cache: "no-store", signal: abort.signal },
			)
			.then(({ steps: inputs, ...summary }) => {
				const current = snapshotRef.current;
				if (abort.signal.aborted || !current) return;
				const steps = inputs.map((item) => fromStoryStep(item, current));
				const selected = index !== undefined && steps[index] ? index : 0;
				dispatch({
					order: { activeId: steps[selected]?.chapter.id ?? null, steps },
					type: "load",
				});
				written.current = steps;
				setSaved({ steps, summary });
				setFollowing(true);
				setOpened((n) => n + 1);
				setTarget(null);
				latestURL.current(summary, selected);
			})
			.catch((e: unknown) => {
				if (!abort.signal.aborted)
					setFailure(
						e instanceof ApiRequestError && [401, 403, 404].includes(e.status)
							? "missing"
							: "open",
					);
			});
		return () => abort.abort();
	}, [target, path, ready, failure]);

	const open = (bookmark: Bookmark | null) => {
		const apply = () => {
			setFailure(null);
			setTarget(bookmark);
			if (bookmark) return;
			dispatch({ order: initialStory, type: "load" });
			setSaved(null);
			setOpened((n) => n + 1);
			setFollowing(false);
			commitURL();
		};
		if (dirty) discard(apply);
		else apply();
	};
	const save = async (title: string, copy = false) => {
		if (saving || !story.steps.length || !snapshot) return false;
		if (story.steps.some((step) => !resolveStep(step, snapshot))) {
			setFailure("changed");
			return false;
		}
		const base = copy ? null : saved?.summary;
		const id = base?.id ?? crypto.randomUUID();
		const body: MapStoryWrite = {
			baseVersion: base?.version ?? 0,
			steps: story.steps.map(toStoryStep),
			title: title.trim(),
		};
		setSaving(true);
		setFailure(null);
		try {
			const summary = await bff.put<MapStorySummary>(`${path}/${id}`, body);
			written.current = story.steps;
			setSaved({ steps: story.steps, summary });
			commitURL(
				summary,
				story.steps.findIndex((s) => s.chapter.id === story.activeId),
			);
			void queryClient.invalidateQueries({
				queryKey: ["project", projectId, "map-pilot", "stories"],
			});
			return summary;
		} catch (e) {
			setFailure(
				errorCode(e) === "map.selection_other_snapshot"
					? "changed"
					: e instanceof ApiRequestError && e.status === 409
						? "conflict"
						: "save",
			);
			return false;
		} finally {
			setSaving(false);
		}
	};
	return {
		dirty,
		dismiss: () => {
			setFailure(null);
			setTarget(null);
		},
		dispatch,
		failure,
		following: following && story.steps.length > 0,
		loading: !!target && !failure,
		onFollow: setFollowing,
		open,
		opened,
		retry: () => setFailure(null),
		save,
		saved: saved?.summary ?? null,
		saving,
		story,
	};
}

export type SavedViewsSession = ReturnType<typeof useSavedViews>;
