import { t } from "@lingui/core/macro";
import { Button, Text } from "@mantine/core";
import { ArrowBendUpLeftIcon, BookOpenIcon } from "@phosphor-icons/react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { BeautifulLoading } from "@/components/common/BeautifulLoading";
import type { ReportSurface } from "@/features/report-v2/types";
import { usePilotAccess } from "../api";
import { usePilotCatalog } from "../i18n";
import classes from "../room/Presentation.module.css";
import { mapPosition, readPosition } from "../room/position";
import { RoomControls } from "../room/RoomControls";
import type { RoomContent, RoomPosition } from "../room/roomFrame";
import { reportFrame } from "../room/roomFrame";
import { useProjector } from "../room/screenChannel";
import { initialPilotView } from "../viewer/model";
import {
	ReportGroupQuestion,
	ReportQuestion,
} from "../workspace/ReportQuestion";
import { MapSlide } from "./MapSlide";
import { newSessions, Popcorn, type StartingTurn } from "./Popcorn";
import { PresentationBar } from "./PresentationBar";
import { Player, stageFocusId } from "./player";
import { piecesOf, programSelection, relatedFocus } from "./sequence";
import { ViewSettings } from "./ViewSettings";

const LocalPieces = lazy(() => import("../local/LocalPieces"));

/** A published report gets the same tools to explore, without a host session,
 * project access query, or any of the private question and projection controls. */
export function PublishedReader({
	surface,
	portalHref,
}: {
	surface: ReportSurface;
	portalHref: string | null;
}) {
	if (!usePilotCatalog()) return <BeautifulLoading quiet />;
	return (
		<ReportReader
			surface={surface}
			actions={
				portalHref && (
					<Button
						component="a"
						size="sm"
						href={portalHref}
					>{t`Join the conversation`}</Button>
				)
			}
		/>
	);
}

export function DashboardReader({
	surface,
	actions,
	projectId,
	published,
}: {
	surface: ReportSurface;
	actions: ReactNode;
	projectId?: string;
	published?: number;
}) {
	const access = usePilotAccess(projectId ?? "");
	const allowed =
		!access.isError && !!access.data?.enabled && !!access.data.canProject;
	const frame = useMemo(
		() =>
			published && projectId && allowed
				? reportFrame(projectId, published)
				: null,
		[projectId, published, allowed],
	);
	const screen = useProjector(frame);
	useEffect(() => {
		if (!frame && screen.active) screen.close();
	}, [screen.active, screen.close, frame]);
	if (!usePilotCatalog()) return <BeautifulLoading quiet />;
	return (
		<ReportReader
			hostProject={
				access.data?.enabled && !access.isError ? projectId : undefined
			}
			surface={surface}
			actions={actions}
			projector={frame && <RoomControls compact screen={screen} />}
			broadcast={frame ? screen.move : undefined}
		/>
	);
}

type Playback = Pick<RoomPosition, "order" | "paused" | "cue">;
const defaults: Playback = { cue: null, order: "shuffle", paused: false };

export function ReportReader({
	hostProject,
	turn,
	surface,
	actions,
	projector,
	content,
	receive,
	broadcast,
}: {
	hostProject?: string;
	turn?: StartingTurn;
	surface: ReportSurface;
	actions?: ReactNode;
	projector?: ReactNode;
	content?: RoomContent;
	receive?: RoomPosition | null;
	broadcast?: (position: RoomPosition) => void;
}) {
	const { index, state, shown, matches } = surface;
	const saved =
		surface.chapter === null || surface.picked
			? undefined
			: index.artifact.chapters[surface.chapter]?.stage.savedView;
	const initial = content?.view ?? initialPilotView;
	const [format, setFormat] = useState<RoomPosition["surface"]>(
		content?.report
			? "map"
			: initial.playback
				? "slides"
				: initial.layout === "popcorn"
					? "popcorn"
					: "map",
	);
	const [local, setLocal] = useState(
		initial.layout === "local" || saved?.layout === "local",
	);
	const chapter = useRef<number | null | undefined>(undefined);
	const [showRail, setRail] = useState(format === "map");
	const [source, setSource] = useState<"points" | "conversations">(
		initial.entity,
	);
	const [fromPopcorn, setFromPopcorn] = useState<RoomPosition["entity"] | null>(
		initial.layout === "popcorn" ? initial.entity : null,
	);
	const [playing, setPlaying] = useState<Playback>(() =>
		turn ? { cue: null, order: turn.order, paused: turn.paused } : defaults,
	);
	const [sessions] = useState(() => {
		const memory = newSessions();
		if (turn) memory[initial.entity].player = new Player(turn.program);
		return memory;
	});
	const [rejoined, rejoin] = useState(0);
	const [program, setProgram] = useState<RoomPosition["program"]>(null);
	const [branch, setBranch] = useState<{
		subject: string;
		id: string | null;
	} | null>(null);
	const [scope, setScope] = useState<string[] | null>(null);
	const [inherited, setInherited] = useState<string[] | null>(null);
	const [browsing, setBrowsing] = useState(false);
	const [focus, setFocus] = useState<string | null>(initial.selectedId);
	const [railKey, reposition] = useState(0);
	const last = useRef<RoomPosition | null>(null);
	const remote = !!receive && !browsing;
	const node =
		state.selection.type === "conversation" ||
		state.selection.type === "popcorn"
			? state.selection.id
			: null;
	const lastPoint = useRef<string | null>(null);
	const both = !!shown?.includes("conversation") && shown.includes("popcorn");
	const points =
		!shown?.includes("conversation") ||
		(both && state.selection.type !== "conversation");
	const activeSource =
		format === "map" ? (points ? "points" : "conversations") : source;
	const stageSource =
		format === "slides" && fromPopcorn ? fromPopcorn : activeSource;
	const roomSubset = remote ? receive.subset : inherited;
	const available = useMemo(
		() => programSelection(index, matches, roomSubset),
		[index, matches, roomSubset],
	);
	// Keep the full keyboard behind the slides. Only the matching phrases
	// can play or be followed, but the host can restore one at any time.
	const visible = useMemo(
		() =>
			remote || !scope ? available : programSelection(index, available, scope),
		[index, remote, available, scope],
	);
	const liveSource = content?.report ? undefined : content?.snapshot;
	const items = useMemo(
		() => piecesOf(index, stageSource, available, liveSource),
		[index, stageSource, available, liveSource],
	);
	const ordered = useMemo(() => {
		const entries =
			activeSource === stageSource
				? items
				: piecesOf(index, activeSource, visible);
		return entries
			.filter((p) => !visible || visible.has(p.id))
			.map((p) => p.id);
	}, [activeSource, stageSource, items, index, visible]);
	const current = focus && ordered.includes(focus) ? focus : ordered[0];
	const stageFocus = () => {
		const live = sessions[stageSource].player?.live ?? receive?.program;
		return stageFocusId(live) ?? focus;
	};
	const changeSource = (to: RoomPosition["entity"], id: string | null) => {
		setSource(to);
		setFocus(id);
		setScope(null);
		setProgram(null);
		setFromPopcorn(format === "slides" && !fromPopcorn ? null : to);
		setPlaying((controls) => ({ ...controls, cue: null }));
	};
	const show = (to: RoomPosition["entity"] | "both") => {
		if (to === "both") {
			surface.setEntity("both");
			return;
		}
		const id =
			format === "map" ? node : format === "slides" ? current : stageFocus();
		if (id && index.popcorns.has(id)) lastPoint.current = id;
		const next = relatedFocus(index, visible, to, id, lastPoint.current);
		if (format !== "map") changeSource(to, next);
		// Update the same map the reader will return to. Keep its filters,
		// rather than drilling into a new single-conversation tree.
		surface.setEntity(
			to === "points" ? "popcorns" : "conversations",
			next
				? { id: next, type: to === "points" ? "popcorn" : "conversation" }
				: node
					? { type: "none" }
					: undefined,
		);
	};
	const swap = (to: RoomPosition["surface"]) => {
		if (to === "map") {
			if (current && format === "slides") {
				surface.setEntity(
					both ? "both" : source === "points" ? "popcorns" : "conversations",
					{
						id: current,
						type: source === "points" ? "popcorn" : "conversation",
					},
				);
			}
			setRail(true);
			setScope(null);
			setInherited(null);
			setFromPopcorn(null);
		} else {
			if (format === "map") {
				changeSource(
					activeSource,
					relatedFocus(index, visible, activeSource, node, lastPoint.current),
				);
				setFromPopcorn(to === "popcorn" ? activeSource : null);
			} else if (format === "slides" && fromPopcorn) {
				setSource(fromPopcorn);
			} else if (format === "popcorn") {
				setFromPopcorn(source);
				setFocus(stageFocus());
			}
			setRail(false);
		}
		setFormat(to);
	};
	const detach = (event: { target: EventTarget }) => {
		// Making the projector full screen changes only this display. The
		// audience should keep following the presenter through the resize.
		if (
			event.target instanceof Element &&
			event.target.closest("[data-room-display]")
		)
			return;
		if (!broadcast && receive && !browsing) {
			setInherited(receive.subset);
			setBrowsing(true);
		}
	};
	// A detour belongs to this reader only. Rejoining applies the latest
	// position, even if several chapters went by while they looked around.
	useEffect(() => {
		if (!receive || !remote) return;
		const prior = last.current;
		if (prior === receive) return;
		last.current = receive;
		if (!prior || JSON.stringify(prior.map) !== JSON.stringify(receive.map)) {
			const next = readPosition(index, receive.map);
			if (next) surface.follow(next);
			if (!prior || prior.map.chapter !== receive.map.chapter)
				reposition((n) => n + 1);
		}
		setFocus(receive.selected);
		setSource(receive.entity);
		setFormat(receive.surface);
		if (receive.surface !== "slides")
			setFromPopcorn(receive.surface === "popcorn" ? receive.entity : null);
		setLocal(!!receive.local);
		setRail(receive.rail);
		setPlaying({
			cue: receive.cue,
			order: receive.order,
			paused: receive.paused,
		});
	}, [receive, remote, index, surface]);

	useEffect(() => {
		if (!broadcast) return;
		broadcast({
			...playing,
			branch:
				format === "slides" && branch?.subject === current
					? (branch?.id ?? null)
					: null,
			entity: activeSource,
			...(local ? { local: true as const } : {}),
			map: mapPosition(surface),
			program: format === "popcorn" ? program : null,
			rail: showRail,
			selected:
				format === "map"
					? node
					: format === "slides"
						? (current ?? null)
						: focus,
			subset: scope,
			surface: format,
		});
	}, [
		local,
		surface,
		node,
		activeSource,
		format,
		showRail,
		current,
		scope,
		broadcast,
		playing,
		focus,
		program,
		branch,
	]);
	useEffect(() => {
		if (surface.chapter === chapter.current) return;
		const opening = chapter.current === undefined;
		chapter.current = surface.chapter;
		if (remote || (opening && !saved)) return;
		setLocal(saved?.layout === "local");
		setFormat(
			saved?.playback
				? "slides"
				: saved?.layout === "popcorn"
					? "popcorn"
					: "map",
		);
		setFocus(saved?.selectedId ?? null);
		setSource(
			state.entityMode === "conversations" ? "conversations" : "points",
		);
		setFromPopcorn(null);
		setScope(null);
		setInherited(null);
		setRail(true);
	}, [surface.chapter, saved, remote, state.entityMode]);
	const previousSelection = useRef(state.selection);
	useEffect(() => {
		if (
			previousSelection.current !== state.selection &&
			state.selection.type !== "none" &&
			!remote &&
			format === "map"
		)
			setRail(true);
		previousSelection.current = state.selection;
	}, [state.selection, remote, format]);
	const settings = (
		<ViewSettings
			options={
				!index.popcorns.size
					? ["conversations"]
					: format === "map" && surface.canCombine
						? ["points", "conversations", "both"]
						: ["points", "conversations"]
			}
			selected={format === "map" && both ? "both" : activeSource}
			onSelect={show}
			layouts={
				format === "map"
					? [...surface.layouts, { id: "local", label: t`Local Map` }]
					: undefined
			}
			viewId={local ? "local" : surface.viewId}
			onView={(id) => {
				setLocal(id === "local");
				if (id !== "local") surface.setView(id);
			}}
		/>
	);
	const readerControls = (
		<PresentationBar
			format={format}
			swap={swap}
			allowSlides={!!ordered.length}
			allowPopcorn={!!items.length}
		>
			{browsing && receive && (
				<Button
					size="sm"
					onClick={() => {
						last.current = null;
						setScope(null);
						setInherited(null);
						setBrowsing(false);
						rejoin((n) => n + 1);
					}}
					leftSection={<ArrowBendUpLeftIcon aria-hidden size={16} />}
					data-collapse-label
					aria-label={t`Rejoin presenter`}
					title={t`Rejoin presenter`}
					data-testid="room-rejoin"
				>{t`Rejoin presenter`}</Button>
			)}
			{(format === "map" || saved) && (
				<Button
					color="gray"
					size="sm"
					variant="subtle"
					leftSection={<BookOpenIcon aria-hidden size={17} />}
					data-collapse-label
					aria-expanded={showRail}
					aria-label={state.selection.type !== "none" ? t`Details` : t`Views`}
					title={state.selection.type !== "none" ? t`Details` : t`Views`}
					data-testid="presentation-story"
					onClick={() => setRail((v) => !v)}
				>
					{state.selection.type !== "none" ? t`Details` : t`Views`}
				</Button>
			)}
			{(format === "map" || saved) && actions}
			{projector}
		</PresentationBar>
	);
	return (
		<div
			className={`${classes.reader} ph-no-capture`}
			data-testid={content ? "room-reader" : "report-reader"}
			data-surface={format}
			onPointerDownCapture={detach}
			onWheelCapture={detach}
			onKeyDownCapture={(e) => {
				if (!["Tab", "Shift", "Alt", "Meta", "Control"].includes(e.key))
					detach(e);
			}}
		>
			{readerControls}
			{format === "map" && hostProject && (
				<ReportQuestion projectId={hostProject} surface={surface} />
			)}
			<div className={classes.workspace} data-rail={showRail || undefined}>
				<div className={classes.sheet} hidden={format !== "map"}>
					{surface.map(
						format === "map" ? settings : undefined,
						local && format === "map" ? (
							<Suspense fallback={<BeautifulLoading quiet />}>
								<LocalPieces
									key={surface.chapter}
									index={index}
									allowed={visible}
									entity={both ? "both" : activeSource}
									selected={node}
									snapshot={liveSource}
									colorBy={state.colorBy}
									groupAction={
										hostProject && index.isHost && !content
											? (ids) => (
													<ReportGroupQuestion
														projectId={hostProject}
														index={index}
														group={ids}
														visible={visible}
													/>
												)
											: undefined
									}
									select={(id) => {
										const point = index.popcorns.has(id);
										surface.setEntity(
											both ? "both" : point ? "popcorns" : "conversations",
											{ id, type: point ? "popcorn" : "conversation" },
										);
									}}
								/>
							</Suspense>
						) : undefined,
					)}
				</div>
				{(format === "popcorn" || (format === "slides" && fromPopcorn)) && (
					<div
						className={classes.show}
						inert={format === "slides"}
						aria-hidden={format === "slides" || undefined}
					>
						<Popcorn
							settings={format === "popcorn" ? settings : undefined}
							items={items}
							key={`${stageSource}-${rejoined}-${surface.chapter}`}
							session={remote ? undefined : sessions[stageSource]}
							startId={focus}
							suspended={format === "slides"}
							announce={broadcast ? setProgram : undefined}
							follow={remote ? receive.program : null}
							onSelect={(p) => {
								setFromPopcorn(stageSource);
								setFocus(p.id);
								setFormat("slides");
							}}
							onScope={remote ? undefined : setScope}
							playback={playing}
							change={setPlaying}
						/>
					</div>
				)}
				{format === "slides" && (
					<div className={classes.slides}>
						{current ? (
							<MapSlide
								settings={settings}
								entity={source}
								actions={
									hostProject && (
										<ReportQuestion
											projectId={hostProject}
											surface={surface}
											slide={{ entity: source, id: current }}
										/>
									)
								}
								current={current}
								order={ordered}
								select={setFocus}
								allowedPoints={visible ?? undefined}
								remoteBranch={remote ? receive.branch : undefined}
								onBranch={
									broadcast
										? (id) => setBranch({ id, subject: current })
										: undefined
								}
								index={index}
								switchTo={(to, id) => {
									// Following a link is a detour. Close resumes the paused stage.
									if (index.popcorns.has(current)) lastPoint.current = current;
									setSource(to);
									setFocus(id);
								}}
								showOnMap={() => swap("map")}
								exit={() => swap(fromPopcorn ? "popcorn" : "map")}
							/>
						) : (
							<>
								<Text
									p="md"
									role="status"
								>{t`No contributions in this selection.`}</Text>
								{settings}
							</>
						)}
					</div>
				)}
				{showRail && (format === "map" || saved) && (
					<div className={classes.rail} key={railKey}>
						{surface.rail}
					</div>
				)}
			</div>
		</div>
	);
}
