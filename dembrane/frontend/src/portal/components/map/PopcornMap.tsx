import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Button, Loader, Stack, Text } from "@mantine/core";
import {
	ArrowLeftIcon,
	ClockIcon,
	ColumnsIcon,
	CornersOutIcon,
	CrosshairIcon,
	MagnifyingGlassIcon,
	MapTrifoldIcon,
	XIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import type {
	ChapterCamera,
	EngineView,
	ViewSpec,
} from "@/features/report-v2/types";
import { MapCanvas } from "@/features/report-v2/ui/MapCanvas";
import { MapViewSwitcher } from "@/features/report-v2/ui/MapViewSwitcher";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { testId } from "@/lib/testUtils";
import {
	kindLabel,
	popcornIcon,
} from "@/portal/components/verify/receiptLabels";
import { getPopcornMap } from "./api";
import { usePortalMapCatalog } from "./i18n";
import { CreatePortalButton } from "./MapEntry";
import classes from "./PopcornMap.module.css";
import { receiptMapIndex, searchKey } from "./receiptMapIndex";
import type { PopcornMapView } from "./types";

type Route = { projectId: string; token: string; own: boolean };

// Never put the receipt token in an href. Returning to the read-only copy
// retains whose points are shown, without passing any editing credentials.
function Navigation({
	projectId,
	token,
	own,
	invite = true,
}: Route & { invite?: boolean }) {
	const navigate = useI18nNavigate();
	return (
		<footer className={classes.bar} data-steps>
			<Button
				variant="subtle"
				color="gray"
				size="sm"
				px="xs"
				mih={44}
				className="shrink-0"
				leftSection={<ArrowLeftIcon size={16} aria-hidden />}
				onClick={() =>
					navigate(
						`/${projectId}/receipt?${new URLSearchParams({ k: token })}`,
						{ state: { own } },
					)
				}
				{...testId("portal-map-back-to-receipt")}
			>
				<Trans>Back</Trans>
			</Button>
			{invite && (
				<CreatePortalButton projectId={projectId} token={token} surface="map" />
			)}
		</footer>
	);
}

const Page = ({ children }: { children: ReactNode }) => (
	<div className={classes.page} {...testId("portal-popcorn-map")}>
		{children}
	</div>
);

export function PopcornMap({
	projectId,
	token,
}: {
	projectId: string;
	token: string;
}) {
	const ready = usePortalMapCatalog();
	const mapReady = useReportV2Catalog();
	const own = useLocation().state?.own === true;
	const map = useQuery({
		queryFn: () => getPopcornMap(token, projectId),
		queryKey: ["verify", "receipt-map", projectId, token],
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 300_000,
	});
	if (!ready || !mapReady || map.isLoading)
		return (
			<Stack align="center" className="px-4 py-8">
				<Loader size="sm" />
			</Stack>
		);
	if (!map.data?.nodes.length)
		return (
			<Page>
				<Text
					size="lg"
					className="flex-1 px-4 py-8"
					{...testId(map.data ? "portal-map-empty" : "portal-map-unavailable")}
				>
					{map.data ? (
						<Trans>No Popcorns on this map yet.</Trans>
					) : (
						<Trans>This map is not available.</Trans>
					)}
				</Text>
				<Navigation
					projectId={projectId}
					token={token}
					own={own}
					invite={!!map.data}
				/>
			</Page>
		);
	return (
		<MapView
			key={token}
			projectId={projectId}
			token={token}
			own={own}
			view={map.data}
		/>
	);
}

function MapView({
	view,
	projectId,
	token,
	own,
}: Route & { view: PopcornMapView }) {
	const { i18n } = useLingui();
	const fullIndex = useMemo(() => receiptMapIndex(view), [view]);
	const [viewId, setViewId] = useState("mst");
	const [search, setSearch] = useState("");
	const [mine, setMine] = useState(false);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [moved, setMoved] = useState(false);
	const formatDate = useMemo(() => {
		const formatter = new Intl.DateTimeFormat(i18n.locale, {
			dateStyle: "medium",
			timeZone: "UTC",
		});
		return (day: string) => {
			const date = new Date(`${day}T00:00:00Z`);
			return Number.isFinite(date.getTime()) ? formatter.format(date) : "";
		};
	}, [i18n.locale]);

	const markers = useMemo(
		() => new Set(view.nodes.filter((n) => n.mine).map((n) => n.id)),
		[view],
	);
	const texts = useMemo(
		() =>
			view.nodes.map((n) =>
				searchKey(
					[
						n.phrase,
						kindLabel(n.kind),
						n.quote,
						n.date,
						n.date && formatDate(n.date),
					].join(" "),
					i18n.locale,
				),
			),
		[view, i18n.locale, formatDate],
	);
	const query = useDeferredValue(searchKey(search, i18n.locale));
	const results = useMemo(() => {
		if (!query) return view.nodes;
		const terms = query.split(/\s+/);
		return view.nodes.filter((_, i) =>
			terms.every((term) => texts[i].includes(term)),
		);
	}, [query, texts, view]);
	const mineCount = results.filter((n) => n.mine).length;
	const visible = useMemo(
		() => (mine ? results.filter((n) => n.mine) : results),
		[mine, results],
	);
	// Rebuild all three layouts from the same subset. Returning to the full
	// map reuses the original index and its cached layouts.
	const index = useMemo(
		() =>
			visible.length === view.nodes.length || visible.length === 0
				? fullIndex
				: receiptMapIndex(view, visible),
		[visible, fullIndex, view],
	);
	const selected = visible.find((n) => n.id === selectedId);

	const mapView = useMemo<EngineView>(
		() => ({
			arrangeIds: null,
			belowHorizon: "dim",
			colorBy: "none",
			entityMode: "popcorns",
			focusIds: null,
			highlightEdges: [],
			highlightIds: new Set<string>(),
			markers,
			matchIds: null,
			selectedId,
			spotlightIds: [],
			viewId,
		}),
		[viewId, markers, selectedId],
	);
	const camera = useMemo<ChapterCamera>(() => {
		if (selectedId) return { id: selectedId, type: "closeup" };
		// When the whole map belongs to this receipt, focus its lead point.
		if (mine && mineCount === results.length && visible.length)
			return {
				id: visible.find((n) => n.id === view.focus)?.id ?? visible[0].id,
				type: "closeup",
			};
		return { type: "fit_all" };
	}, [selectedId, mine, mineCount, results.length, visible, view.focus]);

	const resetSelection = () => {
		setSelectedId(null);
		setMoved(false);
	};
	const applySearch = (next: string) => {
		setSearch(next);
		setMine(false);
		resetSelection();
	};
	const changeView = (next: string) => {
		if (next === viewId) return;
		setViewId(next);
		resetSelection();
	};
	const resetLabel =
		moved || selected
			? t`Recenter`
			: mine || !mineCount
				? t`Show all contributions`
				: own
					? t`Find my contributions`
					: t`Find this receipt`;
	const locate = () => {
		if (moved || selected) resetSelection();
		else if (mineCount) setMine(!mine);
		else applySearch("");
	};
	const tabs = {
		kinds: {
			icon: ColumnsIcon,
			id: "portal-category-view",
			label: t`Categories`,
		},
		mst: { icon: MapTrifoldIcon, id: "portal-map-view", label: t`Map` },
		timeline: {
			icon: ClockIcon,
			id: "portal-timeline-view",
			label: t`Timeline`,
		},
	};
	const tabFor = ({ id }: ViewSpec) => tabs[id as keyof typeof tabs];
	const legend = own ? t`Your contributions` : t`This receipt`;
	const Icon = selected && popcornIcon(selected.kind);
	return (
		<Page>
			<div className={classes.tools}>
				<div className={classes.search}>
					<MagnifyingGlassIcon size={20} aria-hidden />
					<input
						type="search"
						autoComplete="off"
						className="ph-no-capture"
						aria-label={t`Search contributions`}
						placeholder={t`Search contributions`}
						value={search}
						onChange={(event) => applySearch(event.currentTarget.value)}
						{...testId("portal-map-search")}
					/>
					{search && (
						<>
							<output>
								{visible.length} / {view.nodes.length}
							</output>
							<button
								type="button"
								onClick={() => applySearch("")}
								aria-label={t`Clear search`}
							>
								<XIcon size={16} />
							</button>
						</>
					)}
				</div>
				<MapViewSwitcher
					pills
					views={index.artifact.views}
					viewId={viewId}
					onViewChange={changeView}
					labelFor={(spec) => tabFor(spec).label}
					testIdFor={(spec) => tabFor(spec).id}
					iconFor={(spec) => {
						const TabIcon = tabFor(spec).icon;
						return <TabIcon size={17} aria-hidden />;
					}}
				/>
				{view.capped && (
					<Text size="xs" c="dimmed">
						<Trans>Map and search are limited to 300 contributions.</Trans>
					</Text>
				)}
			</div>
			<section
				className={classes.stage}
				data-view={viewId}
				aria-label={t`Popcorn map`}
				{...testId("portal-map-stage")}
			>
				{visible.length > 0 && (
					<MapCanvas
						index={index}
						view={mapView}
						camera={moved ? undefined : camera}
						label={t`Tap a point to read it. Drag to move or pinch to zoom.`}
						onMove={() => {
							setMoved(true);
							setSelectedId(null);
						}}
						onSelect={(id) => {
							setSelectedId(id);
							if (id) setMoved(false);
						}}
					/>
				)}
				{!visible.length && (
					<Text className={classes.empty} role="status">
						<Trans>No matching contributions</Trans>
					</Text>
				)}
				{selected && Icon && (
					<aside
						className={classes.detail}
						aria-live="polite"
						{...testId("portal-map-detail")}
					>
						<div className={classes.header}>
							<Icon size={19} aria-hidden />
							<span>{kindLabel(selected.kind)}</span>
							{selected.date && (
								<time dateTime={selected.date}>
									{formatDate(selected.date)}
								</time>
							)}
							<button
								type="button"
								aria-label={t`Close`}
								onClick={resetSelection}
							>
								<XIcon size={18} />
							</button>
						</div>
						<p>{selected.phrase}</p>
						{selected.quote && <blockquote>{selected.quote}</blockquote>}
					</aside>
				)}
			</section>
			<ul className="sr-only">
				{visible.map((node) => (
					<li key={node.id}>
						{kindLabel(node.kind)} · {node.phrase}
						{node.mine ? `, ${own ? t`yours` : t`This receipt`}` : ""}
						{node.date && `, ${formatDate(node.date)}`}
						{node.quote && `, ${node.quote}`}
					</li>
				))}
			</ul>
			<div className={classes.controls}>
				{mineCount > 0 && (
					<button
						type="button"
						aria-pressed={mine}
						className={classes.legend}
						onClick={() => {
							setMine(!mine);
							resetSelection();
						}}
						{...testId("portal-map-mine")}
					>
						<span aria-hidden />
						{legend} · {mineCount}
					</button>
				)}
				<button
					type="button"
					className={classes.locate}
					aria-label={resetLabel}
					title={resetLabel}
					disabled={
						!visible.length || (!moved && !selected && !mineCount && !search)
					}
					onClick={locate}
					{...testId("portal-map-fit")}
				>
					{mine && !moved && !selected ? (
						<CornersOutIcon size={22} />
					) : (
						<CrosshairIcon size={23} />
					)}
				</button>
			</div>
			<Navigation projectId={projectId} token={token} own={own} />
		</Page>
	);
}
