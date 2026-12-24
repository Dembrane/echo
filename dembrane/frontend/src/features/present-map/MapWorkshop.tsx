import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Loader,
	LoadingOverlay,
	Stack,
	Text,
} from "@mantine/core";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { CHAPTER_MAX } from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { ENABLE_REPORT_V2 } from "@/features/report-v2/flag";
import type { MapIndex } from "@/features/report-v2/types";
import { useStakeholders } from "./api";
import { MapSlide } from "./presentation/MapSlide";
import {
	currentTurn,
	newSessions,
	Popcorn,
	type PopcornSession,
	type StartingTurn,
} from "./presentation/Popcorn";
import type { PresentationMode } from "./presentation/PresentationBar";
import { stageFocusId } from "./presentation/player";
import {
	StakeholderPopcorn,
	StakeholderSlide,
} from "./presentation/StakeholderSlide";
import { piecesOf } from "./presentation/sequence";
import { ProjectRoom, RoomPreview } from "./room/RoomPreview";
import { SavedViewsPanel } from "./SavedViewsPanel";
import { StakeholderViews } from "./stakeholders";
import { buildCells } from "./stakeholders/model";
import {
	captureStep,
	captureView,
	fromStoryStep,
	initialStory,
	resolveStep,
	type SavedView,
} from "./story";
import type { useSavedViews } from "./useSavedViews";
import { type PilotView, PilotViewer } from "./viewer";
import type { MapLayers } from "./viewer/PilotViewer";
import { AskPanel, type AskPanelProps } from "./workspace/AskPanel";
import { Inspector, Items } from "./workspace/Browse";
import { Desk, type DeskLayers } from "./workspace/Desk";
import { Library, SavedViewActions } from "./workspace/Library";
import {
	arrival,
	carryStageSelection,
	changeFormat,
	formatOf,
	inScope,
	matchesScope,
	navigation,
	type Panel,
	type Place,
	restrict,
	resultSet,
	scopedPeople,
	sourcesOf,
	switchEntity,
	type WorkshopContent,
} from "./workspace/navigation";
import { ReportDraft } from "./workspace/ReportDraft";
import { preparePair, preparePoints } from "./workspace/selection";
import { suggestSequence } from "./workspace/sequence";
import { WorkshopSettings } from "./workspace/Tools";
import classes from "./workspace/workspace.module.css";

const ArgumentWorkspace = lazy(() => import("./arguments/ArgumentWorkspace"));
const LocalPieces = lazy(() => import("./local/LocalPieces"));
const LiveAnalysis = lazy(() => import("./workspace/LiveAnalysis"));

function WorkshopPopcorn({
	settings,
	session,
	index,
	view,
	select,
	scope,
	paused,
	snapshot,
}: {
	settings: ReactNode;
	session?: PopcornSession;
	index: MapIndex;
	view: PilotView;
	select: (id: string) => void;
	scope: (ids: string[] | null) => void;
	paused: boolean;
	snapshot: PilotSnapshot;
}) {
	const items = useMemo(
		() => piecesOf(index, view.entity, null, snapshot),
		[index, view.entity, snapshot],
	);
	return (
		<Popcorn
			settings={settings}
			session={session}
			key={view.entity}
			items={items}
			startId={view.selectedId}
			suspended={paused}
			onSelect={(p) => select(p.id)}
			onScope={scope}
		/>
	);
}

export function MapWorkshop({
	projectId,
	snapshot,
	savedViews,
}: {
	snapshot: PilotSnapshot;
	projectId: string;
	savedViews: ReturnType<typeof useSavedViews>;
}) {
	const location = useLocation();
	const [entry] = useState(() => arrival(location.search));
	const [trail, go] = useReducer(navigation, entry.trail);
	const [panel, setPanel] = useState<Panel>(entry.panel);
	const [versions, setVersions] = useState<string | null>(null);
	const viewsPanel = useRef<HTMLDivElement>(null);
	const coversMap = useCallback(() => {
		const panel = viewsPanel.current?.closest("aside");
		return !!panel && getComputedStyle(panel).position === "absolute";
	}, []);
	useEffect(() => {
		if (!savedViews.opened) return;
		setVersions(null);
		setPanel(coversMap() ? null : "story");
		setProposal(null);
	}, [savedViews.opened, coversMap]);
	const [proposal, setProposal] = useState<SavedView[] | null>(null);
	const [preview, setPreview] = useState<
		SavedView | "story" | "conversations" | null
	>(null);
	const ask = useProjectAsk();
	const { proposal: incoming, received } = ask;
	useEffect(() => {
		if (!incoming || incoming.projectId !== projectId) return;
		// The dock survives navigation between project pages. Only this
		// private, current map can resolve the suggested source revisions.
		const steps = incoming.steps.map((step) =>
			fromStoryStep({ ...step, stepId: crypto.randomUUID() }, snapshot),
		);
		setProposal(steps);
		setPreview(null);
		setPanel("ask");
		received(incoming);
	}, [incoming, projectId, received, snapshot]);
	const { story, following, dispatch, onFollow } = savedViews;
	const { here } = trail;
	const step = story.steps.find((s) => s.chapter.id === story.activeId);
	const resolved = useMemo(
		() => step && resolveStep(step, snapshot),
		[step, snapshot],
	);
	const onStage = !!(following && resolved);
	const conversationsOnly =
		!snapshot.points.length && snapshot.conversations.length > 0;
	const place: Place = onStage
		? {
				...here,
				argument: null,
				beforeCrop: null,
				facet: "all",
				focus: { points: resolved.snapshot.points.map((p) => p.id) },
				kind: null,
				pair: null,
				people: null,
				// A historical bookmark can still carry a selected marker.
				// Keep its exact sources but open the map at their full extent.
				view: resolved.view.playback
					? resolved.view
					: { ...resolved.view, selectedId: null },
			}
		: conversationsOnly && here.view.entity === "points"
			? {
					...here,
					view: {
						...here.view,
						entity: "conversations",
						playback: false,
						selectedId: null,
					},
				}
			: here;
	const view = place.view;
	const scope = useMemo(() => inScope(snapshot, here), [snapshot, here]);
	const active = onStage ? resolved.snapshot : scope;
	const shown = useMemo(() => resultSet(active, view), [active, view]);
	const filteredPlace = matchesScope(place);
	const canOpenConversations =
		!!snapshot.canOpenConversations &&
		conversationsOnly &&
		!place.people &&
		!place.argument &&
		!following &&
		!filteredPlace &&
		!view.selectedId &&
		!view.playback;
	const people = useStakeholders(
		projectId,
		!!place.people,
		place.people === "slides" && !filteredPlace,
	);
	const groups = useMemo(
		() =>
			place.people &&
			!people.isError &&
			people.data &&
			people.data.stakeholders.length >= 2
				? scopedPeople(people.data, shown, filteredPlace)
				: null,
		[people.data, people.isError, place.people, shown, filteredPlace],
	);
	const pair = useMemo(
		() =>
			groups && place.pair ? buildCells(groups).cells.get(place.pair) : null,
		[groups, place.pair],
	);
	const sourceIds = pair ? sourcesOf(pair) : [];
	const [crop, setCrop] = useState<string[] | null>(null);
	const [sessions] = useState(newSessions);
	const [turn, setTurn] = useState<StartingTurn>();
	const updateCrop = useCallback(
		(ids: string[] | null) =>
			setCrop((last) =>
				JSON.stringify(ids) === JSON.stringify(last) ? last : ids,
			),
		[],
	);
	const isPopcorn =
		!place.people && !place.argument && view.layout === "popcorn";
	// Browsing a point's conversation (or vice versa) is a detour from
	// the same stage. Keep the keyboard, mask and clock on the original list.
	const beforeSlides =
		!onStage && view.playback ? trail.back.at(-1)?.view : null;
	const stageView =
		isPopcorn && beforeSlides?.layout === "popcorn" && !beforeSlides.playback
			? beforeSlides
			: view;
	const stageEntity = stageView.entity;
	const sessionKey = onStage && step ? step.chapter.id : "workshop";
	useEffect(() => {
		if (!isPopcorn) setCrop(null);
	}, [isPopcorn]);
	// The keyboard, Ask, views and projection all act on the same set.
	// The player itself retains the full list so hidden pieces can be restored.
	const playable = useMemo(
		() =>
			isPopcorn && crop
				? restrict(
						shown,
						stageEntity === "points"
							? { points: crop }
							: { conversations: crop },
					)
				: shown,
		[isPopcorn, crop, shown, stageEntity],
	);
	const target = useMemo(
		() => ({
			...view,
			query: "",
			selectedId: isPopcorn && !view.playback ? null : view.selectedId,
		}),
		[isPopcorn, view],
	);
	const interest = useMemo(() => {
		if (place.argument) return null;
		if (place.people) return groups && pair ? preparePair(groups, pair) : null;
		if (!target.selectedId && !filteredPlace && !(isPopcorn && crop))
			return null;
		return preparePoints(playable, target);
	}, [
		place.people,
		place.argument,
		filteredPlace,
		groups,
		pair,
		target,
		playable,
		isPopcorn,
		crop,
	]);
	const askHere =
		ask.enabled && interest ? () => ask.prepare(interest) : undefined;
	const draft = useMemo(
		() =>
			place.people || place.argument || following
				? null
				: captureStep(playable, target, "draft"),
		[place.people, place.argument, following, playable, target],
	);
	const viewDraft = useMemo(
		() =>
			!target.selectedId || target.playback
				? draft
				: place.people || place.argument || following
					? null
					: captureView(playable, target, "draft"),
		[draft, target, playable, place.people, place.argument, following],
	);
	const visit = (patch: Partial<Place>, replace = false) => {
		if (following) onFollow(false);
		if (patch.view && patch.view.layout !== view.layout && panel === "details")
			setPanel(null);
		const next = carryStageSelection(place, patch, stageEntity, crop);
		go({
			patch: onStage ? { ...place, ...next } : next,
			replace,
			type: "visit",
		});
	};
	// Both dashboard shortcuts land on this route. A second visit should
	// change the stage without remounting a draft or widening its selection.
	const lastEntry = useRef(location.key);
	useEffect(() => {
		if (lastEntry.current === location.key) return;
		lastEntry.current = location.key;
		const params = new URLSearchParams(location.search);
		if (params.has("views") || params.has("story")) return;
		const destination = arrival(location.search);
		if (destination.panel) {
			setPanel(destination.panel);
			if (destination.panel === "library") setVersions(null);
			return;
		}
		if (location.search && !params.has("view")) return;
		const next = destination.trail.here;
		setPreview(null);
		setPanel(null);
		visit({
			argument: next.argument ?? null,
			pair: null,
			people: next.people,
			person: null,
			view: {
				...view,
				entity:
					params.get("view") === "conversations"
						? "conversations"
						: view.entity,
				layout: next.view.layout,
				playback: false,
				selectedId: null,
			},
		});
	});
	const select = (change: Partial<PilotView>) => {
		const next = { ...view, ...change };
		if (
			view.playback &&
			!next.playback &&
			next.layout === "popcorn" &&
			next.query === view.query &&
			next.entity !== stageEntity
		) {
			next.entity = stageEntity;
			next.selectedId = stageView.selectedId;
		}
		visit({ view: next }, view.playback && next.playback);
		if (next.playback || view.playback) setPanel(null);
		else if (next.selectedId) setPanel("details");
		else if (panel === "details") setPanel(null);
	};
	const changeEntity = (entity: WorkshopContent) => {
		const mode = formatOf(place);
		const id =
			!view.playback && isPopcorn
				? (stageFocusId(sessions[view.entity].player?.live) ?? view.selectedId)
				: view.selectedId;
		if (entity === "arguments") {
			visit({
				argument: { id: null, mode, query: "" },
				pair: null,
				people: null,
				person: null,
			});
			setPanel(null);
		} else if (entity === "stakeholders") {
			visit({
				argument: null,
				pair: null,
				people: mode === "map" ? (place.peopleLayout ?? "grid") : mode,
				person: null,
			});
			setPanel(null);
		} else {
			const current = { ...view, selectedId: id };
			const next = switchEntity(active, current, entity, place.lastPoint);
			const layout =
				mode === "map" && next.layout === "popcorn"
					? (place.mapLayout ?? "connections")
					: mode === "popcorn"
						? "popcorn"
						: next.layout;
			visit({
				argument: null,
				lastPoint: view.entity === "points" ? id : place.lastPoint,
				pair: null,
				people: null,
				view: { ...next, layout, playback: mode === "slides" },
			});
			if (place.people || place.argument || mode !== "map") setPanel(null);
		}
	};
	const openSources = (
		ids: string[],
		entity: PilotView["entity"],
		selectedId: string | null = null,
	) => {
		visit({
			argument: null,
			focus: { ...place.focus, conversations: ids },
			pair: null,
			people: null,
			view: {
				...view,
				entity,
				layout: "frames",
				playback: false,
				selectedId,
			},
		});
		setPanel(selectedId ? "details" : "results");
	};
	const add =
		viewDraft && story.steps.length < CHAPTER_MAX
			? () => {
					dispatch({
						step: {
							...viewDraft,
							chapter: { ...viewDraft.chapter, id: crypto.randomUUID() },
						},
						type: "add",
					});
					setPanel("story");
				}
			: null;
	const propose = () => {
		setProposal(suggestSequence(playable, target));
		if (ask.opened) ask.close();
		setPanel("ask");
	};
	const action: AskPanelProps["open"] = (id) => {
		if (id === "draft") {
			propose();
			return;
		}
		if (id === "people") changeEntity("stakeholders");
		else if (id === "timeline") {
			visit({
				argument: null,
				pair: null,
				people: null,
				view: {
					...view,
					layout: "timeline",
					playback: false,
					selectedId: null,
				},
			});
			setPanel(null);
		} else {
			visit({
				argument: null,
				kind: "objection",
				pair: null,
				people: null,
				view: { ...view, playback: false, selectedId: null },
			});
			setPanel("results");
		}
	};
	const askPanel = (
		<AskPanel
			snapshot={proposal ? snapshot : playable}
			focus={askHere}
			focusLabel={interest?.label}
			open={action}
			proposal={proposal}
			dismiss={() => {
				setProposal(null);
				if (panel === "ask") setPanel(null);
			}}
			used={story.steps.length}
			accept={(steps) => {
				dispatch({ steps, type: "append" });
				setProposal(null);
				if (ask.opened) ask.close();
				onFollow(true);
				setPanel("story");
			}}
		/>
	);
	if (preview === "conversations") {
		return (
			<RoomPreview
				opening
				turn={turn}
				snapshot={snapshot}
				projectId={projectId}
				story={initialStory}
				onStep={() => {}}
				onExit={() => setPreview(null)}
			/>
		);
	}
	if (preview) {
		const activeStory =
			preview === "story"
				? story
				: { activeId: preview.chapter.id, steps: [preview], undo: [] };
		const Reader =
			preview !== "story" && !matchesScope(place) && !view.selectedId && !crop
				? ProjectRoom
				: RoomPreview;
		return (
			<Reader
				turn={turn}
				snapshot={snapshot}
				projectId={projectId}
				story={activeStory}
				onStep={(id) => dispatch({ id, type: "select" })}
				onExit={() => setPreview(null)}
			/>
		);
	}
	const present = () => {
		setTurn(
			isPopcorn && !view.playback && !following
				? currentTurn(sessions[stageEntity])
				: undefined,
		);
		if (canOpenConversations && !crop) setPreview("conversations");
		else if (following && step) setPreview("story");
		else if (draft) setPreview(draft);
	};
	const follow = (next: boolean) => {
		if (next && coversMap()) setPanel(null);
		if (!next && onStage) visit(place);
		else onFollow(next);
	};
	const storyContent = (
		<Stack ref={viewsPanel} gap="md">
			{(savedViews.failure === "open" || savedViews.failure === "missing") && (
				<Stack gap="xs">
					<Text size="sm" role="alert">
						{savedViews.failure === "open"
							? t`Could not open these views.`
							: t`These views are unavailable for this project or account.`}
					</Text>
					<Group gap="xs">
						{savedViews.failure === "open" && (
							<Button size="sm" onClick={savedViews.retry}>
								<Trans>Try again</Trans>
							</Button>
						)}
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={savedViews.dismiss}
						>
							<Trans>Dismiss</Trans>
						</Button>
					</Group>
				</Stack>
			)}
			{panel === "library" ? (
				<Library
					projectId={projectId}
					session={savedViews}
					history={versions}
					back={() => setPanel("story")}
				/>
			) : (
				<>
					<SavedViewActions
						session={savedViews}
						library={(id) => {
							setVersions(id);
							setPanel("library");
						}}
					/>
					<SavedViewsPanel
						key={savedViews.opened}
						snapshot={snapshot}
						story={story}
						dispatch={dispatch}
						onAdd={add}
						following={following}
						onFollow={follow}
						onDraft={propose}
					/>
					{ENABLE_REPORT_V2 &&
						snapshot.canBuildReport &&
						story.steps.length > 0 && (
							<ReportDraft
								projectId={projectId}
								snapshot={snapshot}
								session={savedViews}
							/>
						)}
					{following && !resolved && (
						<Text role="status" size="sm">
							<Trans>A source changed or was removed. Replace this view.</Trans>
						</Text>
					)}
					{following && resolved && !resolved.roomEligible && (
						<Text c="dimmed" size="sm">
							<Trans>
								This view includes material that cannot be shown in the room.
							</Trans>
						</Text>
					)}
				</>
			)}
		</Stack>
	);
	const render = (map: MapLayers) => {
		const settings = (
			<WorkshopSettings
				place={place}
				conversationsOnly={conversationsOnly}
				onVisit={visit}
				onSelect={changeEntity}
			/>
		);
		const swap = (mode: PresentationMode) => {
			const turn =
				isPopcorn && !view.playback && !onStage
					? currentTurn(sessions[stageEntity])
					: null;
			const lead = stageFocusId(turn?.program);
			const selectedId = place.argument
				? place.argument.id
				: (lead ?? deck.current ?? (mode === "slides" ? filtered[0] : null));
			visit(changeFormat(place, mode, selectedId));
			setPanel(null);
		};
		const desk = (layers: DeskLayers) => (
			<>
				<LoadingOverlay visible={savedViews.loading} />
				<Desk
					proposal={askPanel}
					askHere={askHere}
					layers={layers}
					map={deck}
					place={place}
					trail={trail}
					visit={visit}
					settings={settings}
					swap={swap}
					panel={panel}
					setPanel={setPanel}
					clear={() => {
						onFollow(false);
						visit({
							argument: place.argument
								? { ...place.argument, id: null, query: "", subset: undefined }
								: null,
							facet: "all",
							focus: null,
							kind: null,
							pair: null,
							view: { ...view, query: "", selectedId: null },
						});
						setPanel(null);
					}}
					history={(type) => {
						onFollow(false);
						go({ type });
						const page = (type === "back" ? trail.back : trail.forward).at(-1);
						setPanel(
							page?.pair ||
								page?.argument?.id ||
								(!page?.people &&
									!page?.argument &&
									page?.view.selectedId &&
									!page?.view.playback)
								? "details"
								: null,
						);
					}}
					kinds={new Set(snapshot.points.flatMap((p) => p.kind ?? []))}
					present={present}
					conversationsOnly={conversationsOnly}
					roomReady={
						(canOpenConversations && !crop) ||
						(following
							? !!resolved?.roomEligible
							: !!(draft && resolveStep(draft, snapshot)?.roomEligible))
					}
					storyContent={storyContent}
					historyOpen={!!versions}
					onAdd={add}
				/>
			</>
		);
		const allowed =
			isPopcorn && crop
				? new Set(
						view.entity === "points"
							? playable.points.map((p) => p.id)
							: playable.conversations.map((c) => c.id),
					)
				: null;
		const filtered = allowed
			? map.order.filter((id) => allowed.has(id))
			: map.order;
		const deck = allowed
			? {
					...map,
					// When a selected point disappears, advance only within the
					// current list. Hidden points remain in the player's index.
					current:
						map.current && allowed.has(map.current)
							? map.current
							: view.playback
								? (filtered[0] ?? null)
								: null,
					order: filtered,
					step: (i: number) => {
						const selectedId = filtered[i];
						if (selectedId) select({ selectedId });
					},
				}
			: map;
		const selectedArgument = place.argument;
		if (selectedArgument) {
			return (
				<Suspense
					fallback={desk({
						count: 0,
						hideSearch: true,
						stage: <Loader size="sm" />,
					})}
				>
					<ArgumentWorkspace
						index={map.index}
						projectId={projectId}
						place={selectedArgument}
						settings={settings}
						render={desk}
						setPanel={setPanel}
						conversations={snapshot.conversations}
						sources={filteredPlace ? shown.conversations : undefined}
						openSources={openSources}
						update={(patch, replace) =>
							visit({ argument: { ...selectedArgument, ...patch } }, replace)
						}
					/>
				</Suspense>
			);
		}
		if (place.people) {
			if (!groups)
				return desk({
					count: 0,
					hideSearch: true,
					stage: (
						<Stack align="center" justify="center" h="100%" p="lg">
							{people.isPending ? (
								<Loader size="sm" />
							) : people.isError ? (
								<>
									<Text role="alert">
										<Trans>
											Stakeholder relationships could not be loaded.
										</Trans>
									</Text>
									<Button color="gray" onClick={() => void people.refetch()}>
										<Trans>Try again</Trans>
									</Button>
								</>
							) : (
								<Stack align="start" gap="sm" maw="100%">
									<Text role="status" size="lg">
										<Trans>No stakeholder relationships yet.</Trans>
									</Text>
									<Suspense fallback={<Loader size="sm" />}>
										<LiveAnalysis projectId={projectId} stakeholdersOnly />
									</Suspense>
								</Stack>
							)}
						</Stack>
					),
				});
			if (place.people === "popcorn")
				return desk({
					count: groups.stakeholders.length,
					stage: (
						<StakeholderPopcorn
							data={groups}
							settings={settings}
							person={place.person}
							select={(person) => {
								visit({ pair: null, people: "slides", person });
								setPanel(null);
							}}
						/>
					),
				});
			if (place.people === "slides")
				return desk({
					count: groups.stakeholders.length,
					stage: (
						<StakeholderSlide
							settings={settings}
							data={groups}
							person={place.person}
							pair={pair}
							onSelect={(person, key) => {
								visit({ pair: key ?? null, person }, true);
								setPanel(null);
							}}
							conversation={(id) => openSources([id], "conversations", id)}
							exit={() => {
								visit({ people: place.peopleLayout ?? "grid" });
								setPanel(null);
							}}
							openPair={(cell) => {
								visit({ pair: cell.key, people: place.peopleLayout ?? "grid" });
								setPanel("details");
							}}
						/>
					),
				});
			return (
				<StakeholderViews
					data={groups}
					workspace={{
						onConversation: (id) => openSources([id], "conversations", id),
						onPerson: (person, showList) => {
							visit({ pair: null, person });
							setPanel(person || showList ? "results" : null);
						},
						onSelect: (key) => {
							visit({ pair: key, person: null });
							setPanel("details");
						},
						person: place.person,
						render: ({ stage, detail, key, footer }) =>
							desk({
								count: groups.stakeholders.length,
								detail: pair && (
									<Stack gap="md">
										{detail}
										<Button
											color="gray"
											size="sm"
											onClick={() => {
												visit({
													people: "slides",
													person: groups.stakeholders[pair.a]?.id,
												});
												setPanel(null);
											}}
										>
											<Trans>Open slides</Trans>
										</Button>
										{sourceIds.length > 0 && (
											<>
												<Text size="sm" c="dimmed">
													<Trans>
														Explore what else came up in the cited
														conversations. Other points may be unrelated to this
														pair.
													</Trans>
												</Text>
												<Group gap="xs">
													<Button
														size="sm"
														color="gray"
														onClick={() =>
															openSources(sourceIds, "conversations")
														}
													>
														<Trans>See conversations</Trans>
													</Button>
													<Button
														size="sm"
														color="gray"
														variant="subtle"
														onClick={() => openSources(sourceIds, "points")}
													>
														<Trans>See key points</Trans>
													</Button>
												</Group>
											</>
										)}
									</Stack>
								),
								footer,
								results: key,
								stage,
							}),
						selected: place.pair,
						view: place.people === "network" ? "network" : "grid",
					}}
				/>
			);
		}
		const unavailable = following && !resolved;
		const showOnMap = () => {
			visit({
				view: {
					...view,
					layout: isPopcorn ? (place.mapLayout ?? "connections") : view.layout,
					playback: false,
				},
			});
			setPanel("details");
		};
		const presentation = (
			<>
				{isPopcorn ? (
					<div
						className={classes.slideOverlay}
						inert={view.playback}
						aria-hidden={view.playback || undefined}
					>
						<WorkshopPopcorn
							settings={!view.playback && settings}
							key={sessionKey}
							session={onStage ? undefined : sessions[stageEntity]}
							index={map.index}
							view={stageView}
							snapshot={active}
							select={(id) => select({ playback: true, selectedId: id })}
							scope={updateCrop}
							paused={view.playback || (!!map.current && panel === "details")}
						/>
					</div>
				) : (
					!view.playback &&
					(view.layout === "local" ? (
						<Suspense fallback={<Loader size="sm" />}>
							<LocalPieces
								key={sessionKey}
								index={map.index}
								entity={view.entity}
								snapshot={active}
								selected={map.current}
								select={(id) => select({ selectedId: id })}
								groupAction={
									ask.enabled
										? (ids) => {
												const selected = restrict(
													shown,
													view.entity === "points"
														? { points: ids }
														: { conversations: ids },
												);
												const interest = preparePoints(selected, {
													entity: view.entity,
													selectedId: null,
												});
												return (
													interest && (
														<Button
															size="xs"
															color="gray"
															variant="subtle"
															onClick={() => ask.prepare(interest)}
														>{t`Ask about this`}</Button>
													)
												);
											}
										: undefined
								}
								focus={(ids) => {
									visit({
										focus: {
											...place.focus,
											...(view.entity === "points"
												? { points: ids }
												: { conversations: ids }),
										},
										view: { ...view, selectedId: null },
									});
									setPanel("results");
								}}
							/>
						</Suspense>
					) : (
						map.stage
					))
				)}
				{view.playback && !deck.current && (
					<Text
						p="md"
						role="status"
					>{t`No contributions in this selection.`}</Text>
				)}
				{view.playback && deck.current && (
					<div className={classes.slideOverlay}>
						<MapSlide
							settings={settings}
							index={map.index}
							entity={view.entity}
							current={deck.current}
							privateSnapshot={active}
							order={filtered}
							allowedPoints={
								allowed ? new Set(playable.points.map((p) => p.id)) : undefined
							}
							select={(selectedId) => select({ selectedId })}
							switchTo={(entity, selectedId) => select({ entity, selectedId })}
							showOnMap={showOnMap}
							actions={
								askHere && (
									<Button
										color="gray"
										size="sm"
										variant="subtle"
										onClick={askHere}
									>
										<Trans>Ask about this</Trans>
									</Button>
								)
							}
							navigation={false}
						/>
					</div>
				)}
			</>
		);
		return desk({
			detail: !unavailable && map.current && (
				<Inspector
					view={view}
					snapshot={active}
					map={map}
					visit={select}
					focus={(ids) => openSources(ids, "points")}
				/>
			),
			results: (
				<Items
					view={view}
					map={map}
					select={(selectedId) => select({ selectedId })}
				/>
			),
			stage: unavailable ? (
				<Text role="status" p="lg">{t`View source changed`}</Text>
			) : (
				presentation
			),
		});
	};
	return (
		<>
			{ask.host && ask.opened && createPortal(askPanel, ask.host)}
			<PilotViewer
				overviewKey={onStage ? `${savedViews.opened}/${sessionKey}` : undefined}
				linksOf={onStage ? undefined : projectId}
				snapshot={active}
				view={view}
				onChange={select}
				renderWorkspace={render}
			/>
		</>
	);
}
