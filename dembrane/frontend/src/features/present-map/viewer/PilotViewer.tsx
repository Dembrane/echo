import { plural, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	CloseButton,
	Group,
	Loader,
	SegmentedControl,
	Text,
	TextInput,
} from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import {
	BroadcastIcon,
	CaretLeftIcon,
	CaretRightIcon,
	ChatCircleIcon,
	CircleDashedIcon,
	CornersOutIcon,
	EyeSlashIcon,
	type Icon,
	MagnifyingGlassIcon,
	PlayIcon,
	PopcornIcon,
	QuotesIcon,
	SealCheckIcon,
	XIcon,
} from "@phosphor-icons/react";
import {
	type KeyboardEvent,
	type ReactNode,
	useDeferredValue,
	useMemo,
	useRef,
	useState,
} from "react";
import type {
	LinkKind,
	PilotPoint,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { TAP_K } from "@/features/report-v2/engine/camera";
import { pairKey } from "@/features/report-v2/engine/draw/edges";
import { useReportV2Catalog } from "@/features/report-v2/i18n";
import { CARD_BOXES } from "@/features/report-v2/layout/compute";
import type {
	ChapterCamera,
	EngineView,
	MapEngine,
} from "@/features/report-v2/types";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { MapCanvas } from "@/features/report-v2/ui/MapCanvas";
import { testId } from "@/lib/testUtils";
import { useLinkKinds } from "../api";
import { LinkSample, linkLabel } from "./LinkSample";
import {
	formatDay,
	kindOf,
	type PilotView,
	pilotIndex,
	playOrder,
	viewIdOf,
	worded,
} from "./model";
import classes from "./PilotViewer.module.css";
import { pointKind, pointLabels } from "./pointLabels";

export interface MapLayers {
	zoomFeed: { current: import("@/features/report-v2/ui/Hud").ZoomFeed };
	stage: ReactNode;
	detail: ReactNode;
	legend: ReactNode;
	order: string[];
	index: import("@/features/report-v2/types").MapIndex;
	partial: boolean;
	current: string | null;
	step: (at: number) => void;
	show: (entity: PilotView["entity"]) => void;
	play: (on: boolean) => void;
	recenter: () => void;
	zoom: (factor: number) => void;
	hover: (id: string | null) => void;
}

export interface PilotViewerProps {
	/** The editor and the audience share the same camera and rendering. */
	renderWorkspace?: (layers: MapLayers) => ReactNode;
	/** Distinguish two saved overviews that use the same layout. */
	overviewKey?: string;
	emphasis?: ReadonlySet<string>;
	/** The project whose links the host may have read. Leave it out on a stage: the marks are private. */
	linksOf?: string;

	snapshot: PilotSnapshot;
	view: PilotView;
	onChange: (view: PilotView) => void;
	/** Only the presenter controls this view. */
	readOnly?: boolean;
	/** Use the entire room window. The preview shares the same step layout. */
	projector?: boolean;
}

/** A Present snapshot on the report map's canvas: columns or a timeline, of points or conversations. */
export function PilotViewer(props: PilotViewerProps) {
	// The canvas takes its words from the report map's catalog when it mounts.
	const ready = useReportV2Catalog();
	if (props.projector && props.snapshot.audience !== "room") return null;
	return ready ? <Viewer {...props} /> : <Loader size="sm" />;
}

const Mark = ({ icon: I, children }: { icon: Icon; children: ReactNode }) => (
	<span className={classes.mark}>
		<I size={16} aria-hidden />
		{children}
	</span>
);
const noMarks = new Set<string>();
const LEGEND: LinkKind[] = ["duplicate", "strong", "long_shot", "negation"];

/** One point as its card reads: number and kind, the words, then what is known about them. */
function Point({
	point,
	place,
	home,
	host,
}: {
	point: PilotPoint;
	/** "04.2 · Need" */
	place: string;
	/** The conversation and its day, when the point stands alone. */
	home?: string;
	host: boolean;
}) {
	const [open, setOpen] = useState(false);
	const kind = kindOf(point);
	return (
		<>
			<Mark icon={KIND_ICON[kind] ?? PopcornIcon}>{place}</Mark>
			<p
				className={classes.phrase}
				data-long={point.phrase.length > 140 || undefined}
			>
				{worded(point)}
			</p>
			{home && <Mark icon={ChatCircleIcon}>{home}</Mark>}
			<div className={classes.marks}>
				{point.verified ? (
					<Mark icon={SealCheckIcon}>
						<Trans>Verified by the participant</Trans>
					</Mark>
				) : (
					<Mark icon={CircleDashedIcon}>
						<Trans>Not verified</Trans>
					</Mark>
				)}
				{point.origin === "present" && (
					<Mark icon={BroadcastIcon}>
						<Trans>Live phrase</Trans>
					</Mark>
				)}
				{point.verbatim && (
					<Mark icon={QuotesIcon}>
						<Trans>Word for word</Trans>
					</Mark>
				)}
				{host && !point.roomEligible && (
					<Mark icon={EyeSlashIcon}>
						<Trans>Not shown in the room</Trans>
					</Mark>
				)}
			</div>
			{host && point.evidence && (
				<>
					<Button
						variant="subtle"
						size="xs"
						className="app-flush self-start"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
						{...testId("present-map-evidence-toggle")}
					>
						{open ? <Trans>Hide evidence</Trans> : <Trans>Show evidence</Trans>}
					</Button>
					{open && point.possibleSource && (
						<Text size="sm">
							<Trans>
								This passage shares words with the phrase. Check whether it
								refers to the same thing.
							</Trans>
						</Text>
					)}
					{open && (
						<blockquote
							className={`${classes.evidence} ph-no-capture`}
							{...testId("present-map-evidence")}
						>
							{point.evidence}
						</blockquote>
					)}
				</>
			)}
		</>
	);
}

function Viewer({
	snapshot,
	view,
	onChange,
	readOnly = false,
	projector = false,
	renderWorkspace,
	overviewKey,
	emphasis,
	linksOf,
}: PilotViewerProps) {
	const { locale } = useLingui().i18n;
	const { entity, playback } = view;
	const host = !readOnly && snapshot.audience === "host";
	const searchField = useRef<HTMLInputElement>(null);
	const stage = useElementSize<HTMLDivElement>();

	const query = useDeferredValue(view.query);
	const engine = useRef<MapEngine | null>(null);
	const zoomFeed = useRef<import("@/features/report-v2/ui/Hud").ZoomFeed>({
		k: 1,
		write: null,
	});
	// Share the index across arrangements for animated transitions. On larger
	// projects settle a tree only when requested, leaving the grid immediate.
	// Popcorn only needs the order. Build shared-word links when the host
	// opens a related slide or the map, never on the way to the first phrase.
	const connections =
		view.layout === "popcorn" || view.layout === "local"
			? playback
			: view.layout === "connections" ||
				(!!renderWorkspace && snapshot.points.length <= 160);

	const full = useMemo(
		() => pilotIndex(snapshot, "", locale, connections),
		[snapshot, locale, connections],
	);
	// Lay the matches out on their own. The whole map keeps its index, and so its layouts.
	const index = useMemo(
		() =>
			query.trim() ? pilotIndex(snapshot, query, locale, connections) : full,
		[snapshot, query, locale, full, connections],
	);
	const byId = useMemo(
		() => new Map(snapshot.points.map((point) => [point.id, point])),
		[snapshot],
	);
	// Read the links of the whole Map only. A search draws its own tree, and typing must not
	// start a check per letter.
	const links =
		entity === "points" ? full.popcornEdges : full.conversationEdges;
	const wording = useMemo(() => {
		const words = new Map<string, string>();
		if (entity === "points")
			for (const p of snapshot.points) words.set(p.id, p.phrase);
		else {
			for (const c of snapshot.conversations)
				words.set(c.id, `${c.title}\n${c.summary}`);
			for (const p of snapshot.points)
				words.set(
					p.conversationId,
					`${words.get(p.conversationId)}\n${p.phrase}`,
				);
		}
		return words;
	}, [snapshot, entity]);
	const linkKinds = useLinkKinds(
		host && view.layout === "connections" ? linksOf : undefined,
		entity,
		links,
		wording,
	);
	// Every point on the map comes from the snapshot.
	const pointOf = (id: string) => byId.get(id) as PilotPoint;
	const viewId = viewIdOf(view);
	const order = useMemo(
		() =>
			playOrder(
				index,
				view.layout === "popcorn" || view.layout === "local"
					? "frames"
					: viewId,
				entity,
			),
		[index, viewId, view.layout, entity],
	);
	const total =
		entity === "points"
			? snapshot.points.length
			: snapshot.conversations.length;
	const found = `${order.length} / ${total}`;
	// The server may send part of a project, and the map leaves out what it cannot place.
	const partial =
		snapshot.truncated ||
		full.popcorns.size < snapshot.points.length ||
		full.conversations.size < snapshot.conversations.length;

	// Only what is on the map can be selected: a stale or filtered-out id counts as none.
	const selected =
		view.selectedId !== null && order.includes(view.selectedId)
			? view.selectedId
			: null;
	const current = selected ?? (playback ? (order[0] ?? null) : null);
	// In the editor, a selection keeps its context on the Map. During
	// playback or projection the selected words fill the view.
	const focused =
		(!host || (Boolean(renderWorkspace) && playback)) && current !== null;
	const at = current === null ? -1 : order.indexOf(current);

	// The camera follows the view until the reader moves the map, and again once the view changes.
	const framing = JSON.stringify([
		overviewKey,
		viewId,
		entity,
		current,
		playback,
		query,
	]);
	const [moved, setMoved] = useState<string | null>(null);
	// Only use the usual tap zoom when the whole card fits on the stage.
	const box =
		entity === "points" ? CARD_BOXES.popcorn : CARD_BOXES.conversation;
	const tight = stage.width > 0 && stage.width < box.w * TAP_K;
	const camera = useMemo<ChapterCamera>(
		() =>
			!current
				? { type: "fit_all" }
				: tight
					? { type: "fit_focus" }
					: { id: current, type: "closeup" },
		[current, tight],
	);
	const mapView = useMemo<EngineView>(
		() => ({
			arrangeIds: null,
			belowHorizon: "dim",
			captions: true,
			colorBy: entity === "points" ? "kind" : "none",
			compactPoints: true,
			entityMode: entity === "points" ? "popcorns" : "conversations",
			// One at a time, and a fitted card: the rest of the map steps back.
			focusIds: current && (playback || tight) ? new Set([current]) : null,
			highlightEdges: [],
			highlightIds: emphasis ?? new Set<string>(),
			linkKinds,
			markers:
				viewId === "connections" && entity === "points" ? noMarks : undefined,
			matchIds: null,
			refitOnResize: true,
			selectedId: current,
			spotlightIds: [],
			viewId,
		}),
		[entity, playback, tight, current, viewId, emphasis, linkKinds],
	);

	const change = (patch: Partial<PilotView>) => onChange({ ...view, ...patch });
	// A new search starts at the matching overview. A selection that just
	// disappeared must not decide which points go into the next story step.
	const search = (value: string) =>
		change({ playback: false, query: value, selectedId: null });
	// Starting names the first item, so every screen that follows this view shows the same
	// one. Stopping keeps the item on screen selected.
	const play = (on: boolean) =>
		change({
			playback: on,
			selectedId: current ?? (on ? (order[0] ?? null) : null),
		});
	// Playback has no timer: a saved view always opens on the same item.
	const step = (to: number) => {
		const id = order[Math.max(0, Math.min(order.length - 1, to))];
		if (id && id !== current) change({ selectedId: id });
	};
	const leadOf = (conversationId: string) => {
		const ids = index.conversationMembers.get(conversationId) ?? [];
		return ids.find((id) => pointOf(id).verified) ?? ids[0] ?? null;
	};
	// Keep the reader's place: a point opens its conversation, a conversation its lead point.
	const show = (next: PilotView["entity"]) =>
		change({
			entity: next,
			selectedId: !current
				? null
				: next === "points"
					? leadOf(current)
					: homeOf(current) || null,
		});
	const onKeys = (event: KeyboardEvent<HTMLElement>) => {
		const field = (event.target as HTMLElement).closest(
			"input, textarea, select",
		);
		if (!playback || field || event.altKey || event.ctrlKey || event.metaKey)
			return;
		switch (event.key) {
			case "ArrowRight":
			case "PageDown":
				step(at + 1);
				break;
			case "ArrowLeft":
			case "PageUp":
				step(at - 1);
				break;
			case "Home":
				step(0);
				break;
			case "End":
				step(order.length - 1);
				break;
			case "Escape":
				play(false);
				break;
			default:
				return;
		}
		// During playback these keys step through the items, also with the map focused.
		event.preventDefault();
		event.stopPropagation();
	};

	const nameOf = (conversationId: string) => {
		const node = index.conversations.get(conversationId);
		const code = node?.code ?? "";
		return node?.title || t`Conversation ${code}`;
	};
	const dayOf = (conversationId: string) => {
		const day = index.conversations.get(conversationId)?.createdAt;
		return day ? formatDay(day, locale) : t`No date`;
	};
	const placeOf = (id: string) =>
		`${index.popcorns.get(id)?.code} · ${pointKind(kindOf(pointOf(id)))}`;
	const homeOf = (id: string) => index.popcorns.get(id)?.conversationId ?? "";
	const members = current ? (index.conversationMembers.get(current) ?? []) : [];
	const count = members.length;
	const hint =
		entity === "points"
			? t`Select a key point to read it.`
			: t`Select a conversation to read its key points.`;
	const shown = [...index.popcorns.keys()].map(pointOf);

	const stageLayer = !focused && (
		<div
			ref={stage.ref}
			inert={!host}
			className={classes.stage}
			data-fill={renderWorkspace ? true : undefined}
			{...testId("present-map-stage")}
		>
			{order.length > 0 ? (
				<MapCanvas
					projector={projector}
					engineRef={(instance) => {
						engine.current = instance;
					}}
					onCamera={({ k }) => {
						zoomFeed.current.k = k;
						zoomFeed.current.write?.(k);
					}}
					pointLabels={pointLabels}
					index={index}
					view={mapView}
					camera={moved === framing ? undefined : camera}
					label={
						host
							? `${hint} ${t`Drag to move, pinch or scroll to zoom.`}`
							: t`Map`
					}
					onMove={host ? () => setMoved(framing) : undefined}
					onSelect={(id) => {
						if (!host) return;
						setMoved(null);
						// During playback a tap beside the cards keeps the item on screen.
						if (id || !playback) change({ selectedId: id });
					}}
				/>
			) : (
				<Text className={classes.empty} role="status">
					{view.query.trim() ? (
						<Trans>Nothing matches this search.</Trans>
					) : entity === "points" ? (
						<Trans>No key points to show yet.</Trans>
					) : (
						<Trans>No conversations to show yet.</Trans>
					)}
				</Text>
			)}
		</div>
	);
	const detail = (
		<aside
			className={classes.detail}
			data-inspector={renderWorkspace ? true : undefined}
			aria-live="polite"
			{...testId("present-map-detail")}
		>
			{!current ? (
				host && order.length > 0 && <Text c="dimmed">{hint}</Text>
			) : (
				<>
					{host && !renderWorkspace && !playback && (
						<CloseButton
							className={classes.close}
							icon={<XIcon size={16} aria-hidden />}
							aria-label={t`Clear selection`}
							onClick={() => change({ selectedId: null })}
						/>
					)}
					{entity === "points" ? (
						<Point
							key={current}
							point={pointOf(current)}
							place={placeOf(current)}
							home={`${nameOf(homeOf(current))} · ${dayOf(homeOf(current))}`}
							host={host}
						/>
					) : (
						<>
							<Mark icon={ChatCircleIcon}>
								{`${index.conversations.get(current)?.code} · ${dayOf(current)} · ${plural(
									count,
									{ one: "# key point", other: "# key points" },
								)}`}
							</Mark>
							<p
								className={classes.phrase}
								data-long={nameOf(current).length > 140 || undefined}
							>
								{nameOf(current)}
							</p>
							{!members.length && index.conversations.get(current)?.summary && (
								<Text style={{ whiteSpace: "pre-line" }}>
									{index.conversations.get(current)?.summary}
								</Text>
							)}
							<ul className={classes.list}>
								{members.map((id) => (
									<li key={id}>
										<Point
											point={pointOf(id)}
											place={placeOf(id)}
											host={host}
										/>
									</li>
								))}
							</ul>
						</>
					)}
				</>
			)}
		</aside>
	);
	// The marks on the lines, in words.
	const linksInWords = (id: string) =>
		(entity === "points" ? index.popcorns : index.conversations)
			.get(id)
			?.mstNeighbors.flatMap((other) => {
				const kind = linkKinds.get(pairKey(id, other.id));
				const code = (
					index.popcorns.get(other.id) ?? index.conversations.get(other.id)
				)?.code;
				return kind && code ? [`${linkLabel(kind)}: ${code}`] : [];
			})
			.map((text) => `, ${text}`)
			.join("") ?? "";
	const screenList = !focused && (
		<ul className="sr-only">
			{order.map((id) => (
				<li key={id}>
					{entity === "points"
						? `${placeOf(id)} · ${worded(pointOf(id))}, ${nameOf(homeOf(id))}`
						: `${nameOf(id)}, ${dayOf(id)}, ${index.conversations.get(id)?.summary ?? ""}`}
					{linksInWords(id)}
				</li>
			))}
		</ul>
	);
	const legend = !focused && (
		<div className={classes.marks}>
			{shown.some((point) => point.verified) && (
				<span className={classes.mark}>
					<span className={classes.rule} aria-hidden />
					<Trans>Verified by the participant</Trans>
				</span>
			)}
			{shown.some((point) => !point.verified) && (
				<span className={classes.mark}>
					<span className={classes.rule} data-dashed aria-hidden />
					<Trans>Not verified</Trans>
				</span>
			)}
			{shown.some((point) => point.verbatim) && (
				<Mark icon={QuotesIcon}>
					<Trans>Word for word</Trans>
				</Mark>
			)}
			{linkKinds.size > 0 && (
				<div className={classes.marks} style={{ flexBasis: "100%" }}>
					{LEGEND.map((kind) => (
						<span key={kind} className={classes.mark}>
							<LinkSample kind={kind} />
							{linkLabel(kind)}
						</span>
					))}
					<Text size="sm">
						<Trans>
							AI compares the words at both ends of a line. Check them before
							you rely on a mark.
						</Trans>
						{linkKinds.size < links.length && (
							<>
								{" "}
								<Trans>
									Some lines have not been compared yet. They are plain too.
								</Trans>
							</>
						)}
					</Text>
				</div>
			)}
		</div>
	);
	if (renderWorkspace && host)
		return renderWorkspace({
			current,
			detail: current && !focused ? detail : null,
			hover: (id) => engine.current?.setExternalHover(id),
			index,
			legend,
			order,
			partial,
			play,
			recenter: () => {
				setMoved(null);
				engine.current?.fitAll();
			},
			show,
			stage: (
				<section
					className={classes.embedded}
					aria-label={t`Map`}
					onKeyDownCapture={onKeys}
					{...testId("present-map-viewer")}
				>
					{focused ? detail : stageLayer}
					{screenList}
				</section>
			),
			step,
			zoom: (factor) => {
				setMoved(framing);
				engine.current?.zoomBy(factor);
			},
			zoomFeed,
		});
	return (
		<section
			className={`${classes.root} ph-no-capture`}
			aria-label={t`Map`}
			onKeyDownCapture={host ? onKeys : undefined}
			data-fixed={!host || undefined}
			data-projector={projector || undefined}
			data-focused={focused || undefined}
			{...testId("present-map-viewer")}
		>
			{host && (
				<div className={classes.tools}>
					<TextInput
						type="search"
						ref={searchField}
						autoComplete="off"
						className={`${classes.search} ph-no-capture`}
						aria-label={t`Search the map`}
						placeholder={t`Search the map`}
						value={view.query}
						onChange={(event) => search(event.currentTarget.value)}
						leftSection={<MagnifyingGlassIcon size={16} aria-hidden />}
						leftSectionPointerEvents="none"
						rightSectionWidth={
							view.query ? `calc(${found.length}ch + 40px)` : undefined
						}
						rightSection={
							view.query && (
								<Group gap="xs" wrap="nowrap" ms="auto">
									<Text
										component="output"
										size="sm"
										c="dimmed"
										className="whitespace-nowrap tabular-nums"
									>
										{found}
									</Text>
									<CloseButton
										icon={<XIcon size={16} aria-hidden />}
										aria-label={t`Clear search`}
										onClick={() => {
											search("");
											searchField.current?.focus();
										}}
									/>
								</Group>
							)
						}
						{...testId("present-map-search")}
					/>
					<div className={classes.switches}>
						<SegmentedControl
							aria-label={t`Show`}
							value={entity}
							onChange={(value) => show(value as PilotView["entity"])}
							data={[
								{ label: t`Key points`, value: "points" },
								{ label: t`Conversations`, value: "conversations" },
							]}
						/>
						<SegmentedControl
							aria-label={t`Arrange`}
							value={view.layout}
							onChange={(value) =>
								change({ layout: value as PilotView["layout"] })
							}
							data={[
								{ label: t`Columns`, value: "columns" },
								{ label: t`Timeline`, value: "timeline" },
							]}
						/>
						<Button
							color={playback ? undefined : "gray"}
							className={classes.toggle}
							aria-pressed={playback}
							disabled={!playback && !order.length}
							leftSection={<PlayIcon size={16} aria-hidden />}
							onClick={(event) => {
								// Safari leaves focus outside the viewer after a click. Keep
								// arrow keys available as soon as the presenter starts playback.
								event.currentTarget.focus({ preventScroll: true });
								play(!playback);
							}}
							{...testId("present-map-playback")}
						>
							<Trans>One at a time</Trans>
						</Button>
						{/* aria-disabled, not disabled: a button that is disabled while it has the
					    focus drops the keys pressed after it. */}
						<Group gap="xs" wrap="nowrap" className="grow">
							{playback && (
								<>
									<ActionIcon
										aria-label={t`Previous`}
										aria-disabled={at <= 0}
										data-disabled={at <= 0 || undefined}
										onClick={() => step(at - 1)}
									>
										<CaretLeftIcon size={20} aria-hidden />
									</ActionIcon>
									<Text
										component="output"
										size="sm"
										className="whitespace-nowrap tabular-nums"
										{...testId("present-map-position")}
									>
										{at + 1} / {order.length}
									</Text>
									<ActionIcon
										aria-label={t`Next`}
										aria-disabled={at >= order.length - 1}
										data-disabled={at >= order.length - 1 || undefined}
										onClick={() => step(at + 1)}
									>
										<CaretRightIcon size={20} aria-hidden />
									</ActionIcon>
								</>
							)}
							<ActionIcon
								ms="auto"
								aria-label={t`Recenter`}
								title={t`Recenter`}
								aria-disabled={moved !== framing}
								data-disabled={moved !== framing || undefined}
								onClick={() => setMoved(null)}
							>
								<CornersOutIcon size={20} aria-hidden />
							</ActionIcon>
						</Group>
					</div>
				</div>
			)}
			{partial && (
				<Text size="sm" c="dimmed" role="status">
					<Trans>
						Only part of this project fits on the Map. Counts cover the points
						shown here.
					</Trans>
				</Text>
			)}
			<div className={classes.body}>
				{stageLayer}
				{detail}
			</div>
			{legend}
			{screenList}
		</section>
	);
}
