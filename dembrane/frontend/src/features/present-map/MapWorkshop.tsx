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
import { StakeholderSlide } from "./presentation/StakeholderSlide";
import { piecesOf } from "./presentation/sequence";
import { ProjectRoom, RoomPreview } from "./room/RoomPreview";
import { StoryPanel } from "./StoryPanel";
import { StakeholderViews } from "./stakeholders";
import { buildCells } from "./stakeholders/model";
import {
	captureStep,
	initialStory,
	type RehearsalStep,
	resolveStep,
} from "./story";
import type { useRehearsal } from "./useRehearsal";
import { type PilotView, PilotViewer } from "./viewer";
import type { MapLayers } from "./viewer/PilotViewer";
import { AskPanel, type AskPanelProps } from "./workspace/AskPanel";
import { Inspector, Items } from "./workspace/Browse";
import { Desk, type DeskLayers } from "./workspace/Desk";
import { Library, StoryActions } from "./workspace/Library";
import {
	arrival,
	carryStageSelection,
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
} from "./workspace/navigation";
import { preparePair, preparePoints } from "./workspace/selection";
import { suggestSequence } from "./workspace/sequence";
import classes from "./workspace/workspace.module.css";

function WorkshopPopcorn({
	session,
	index,
	view,
	select,
	scope,
	paused,
	snapshot,
}: {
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
	rehearsal,
}: {
	snapshot: PilotSnapshot;
	projectId: string;
	rehearsal: ReturnType<typeof useRehearsal>;
}) {
	const location = useLocation();
	const [entry] = useState(() => arrival(location.search));
	const [trail, go] = useReducer(navigation, entry.trail);
	const [panel, setPanel] = useState<Panel>(entry.panel);
	const [versions, setVersions] = useState<string | null>(null);
	useEffect(() => {
		if (!rehearsal.opened) return;
		setVersions(null);
		setPanel("story");
		setProposal(null);
	}, [rehearsal.opened]);
	const [proposal, setProposal] = useState<RehearsalStep[] | null>(null);
	const [preview, setPreview] = useState<
		RehearsalStep | "story" | "conversations" | null
	>(null);
	const ask = useProjectAsk();
	const { story, following, dispatch, onFollow } = rehearsal;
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
				beforeCrop: null,
				facet: "all",
				focus: { points: resolved.snapshot.points.map((p) => p.id) },
				kind: null,
				pair: null,
				people: null,
				view: resolved.view,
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
	const isPopcorn = !place.people && view.layout === "popcorn";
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
	// The keyboard, Ask, rehearsal and projection all act on the same set.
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
		if (place.people) return groups && pair ? preparePair(groups, pair) : null;
		if (!target.selectedId && !filteredPlace && !(isPopcorn && crop))
			return null;
		return preparePoints(playable, target);
	}, [
		place.people,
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
			place.people || following ? null : captureStep(playable, target, "draft"),
		[place.people, following, playable, target],
	);
	const visit = (patch: Partial<Place>, replace = false) => {
		if (following) onFollow(false);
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
		if (params.has("story")) return;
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
	const changeEntity = (entity: PilotView["entity"] | "stakeholders") => {
		if (entity === "stakeholders") {
			visit({
				pair: null,
				people: "grid",
				person: null,
				view: { ...view, playback: false },
			});
			setPanel(null);
		} else {
			const next = switchEntity(active, view, entity);
			visit({ pair: null, people: null, view: next });
			if (place.people) setPanel(next.selectedId ? "details" : null);
		}
	};
	const openSources = (
		ids: string[],
		entity: PilotView["entity"],
		selectedId: string | null = null,
	) => {
		visit({
			facet: "all",
			focus: { conversations: ids },
			kind: null,
			pair: null,
			people: null,
			view: {
				...view,
				entity,
				layout: "frames",
				playback: false,
				query: "",
				selectedId,
			},
		});
		setPanel(selectedId ? "details" : "results");
	};
	const add =
		draft && story.steps.length < CHAPTER_MAX
			? () => {
					dispatch({
						step: {
							...draft,
							chapter: { ...draft.chapter, id: crypto.randomUUID() },
						},
						type: "add",
					});
					setPanel("story");
				}
			: null;
	const propose = () => {
		setProposal(suggestSequence(playable, target));
		if (ask.enabled) ask.open();
		else setPanel("ask");
	};
	const action: AskPanelProps["open"] = (id) => {
		if (id === "draft") {
			propose();
			return;
		}
		if (id === "people") changeEntity("stakeholders");
		else if (id === "timeline") {
			visit({
				pair: null,
				people: null,
				view: { ...view, layout: "timeline", playback: false },
			});
			setPanel(null);
		} else {
			visit({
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
			snapshot={playable}
			focus={askHere}
			focusLabel={interest?.label}
			open={action}
			proposal={proposal}
			dismiss={() => setProposal(null)}
			used={story.steps.length}
			accept={(steps) => {
				dispatch({ steps, type: "append" });
				setProposal(null);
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
		if (!next && onStage) visit(place);
		else onFollow(next);
	};
	const storyContent = (
		<Stack gap="md">
			{(rehearsal.failure === "open" || rehearsal.failure === "missing") && (
				<Stack gap="xs">
					<Text size="sm" role="alert">
						{rehearsal.failure === "open"
							? t`Could not open this story.`
							: t`This story is unavailable for this project or account.`}
					</Text>
					<Group gap="xs">
						{rehearsal.failure === "open" && (
							<Button size="sm" onClick={rehearsal.retry}>
								<Trans>Try again</Trans>
							</Button>
						)}
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={rehearsal.dismiss}
						>
							<Trans>Dismiss</Trans>
						</Button>
					</Group>
				</Stack>
			)}
			{panel === "library" ? (
				<Library
					projectId={projectId}
					session={rehearsal}
					history={versions}
					back={() => setPanel("story")}
				/>
			) : (
				<>
					<StoryActions
						session={rehearsal}
						library={(id) => {
							setVersions(id);
							setPanel("library");
						}}
					/>
					<StoryPanel
						key={rehearsal.opened}
						snapshot={snapshot}
						story={story}
						dispatch={dispatch}
						onAdd={add}
						following={following}
						onFollow={follow}
						onDraft={propose}
					/>
					{following && !resolved && (
						<Text role="status" size="sm">
							<Trans>
								A source changed or was removed. Explore the Map to choose a new
								view for this step.
							</Trans>
						</Text>
					)}
					{following && resolved && !resolved.roomEligible && (
						<Text c="dimmed" size="sm">
							<Trans>
								This step is private because some of its sources cannot be shown
								in the room.
							</Trans>
						</Text>
					)}
				</>
			)}
		</Stack>
	);
	const render = (map: MapLayers) => {
		const desk = (layers: DeskLayers) => (
			<>
				<LoadingOverlay visible={rehearsal.loading} />
				<Desk
					proposal={askPanel}
					askHere={askHere}
					layers={layers}
					map={deck}
					place={place}
					trail={trail}
					visit={visit}
					pickEntity={changeEntity}
					panel={panel}
					setPanel={setPanel}
					clear={() => {
						onFollow(false);
						go({ type: "home" });
						setPanel(null);
					}}
					history={(type) => {
						onFollow(false);
						go({ type });
						const page = (type === "back" ? trail.back : trail.forward).at(-1);
						setPanel(
							page?.pair ||
								(!page?.people && page?.view.selectedId && !page?.view.playback)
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
					hasStory={!!step}
					following={following}
					onFollow={follow}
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
					order: filtered,
					step: (i: number) => {
						const selectedId = filtered[i];
						if (selectedId) select({ selectedId });
					},
				}
			: map;
		if (place.people) {
			if (!groups)
				return desk({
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
								<Text role="status">
									<Trans>
										No stakeholder relationships are available yet. Run the
										stakeholder analysis in Present to see the cited
										conversations here.
									</Trans>
								</Text>
							)}
						</Stack>
					),
				});
			if (place.people === "slides")
				return desk({
					stage: (
						<StakeholderSlide
							data={groups}
							person={place.person}
							pair={pair}
							onSelect={(person, key) => {
								visit({ pair: key ?? null, person }, true);
								setPanel(null);
							}}
							conversation={(id) => openSources([id], "conversations", id)}
							exit={() => {
								visit({ people: "grid" });
								setPanel(null);
							}}
							openPair={(cell) => {
								visit({ pair: cell.key, people: "grid" });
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
						onSelect: (key) => {
							visit({ pair: key, person: null });
							setPanel("details");
						},
						render: ({ stage, detail, key }) =>
							desk({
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
					layout: isPopcorn ? "connections" : view.layout,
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
					!view.playback && map.stage
				)}
				{view.playback && map.current && (
					<div className={classes.slideOverlay}>
						<MapSlide
							index={map.index}
							entity={view.entity}
							current={map.current}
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
				<Text role="status" p="lg">{t`This step has changed`}</Text>
			) : (
				presentation
			),
		});
	};
	return (
		<>
			{ask.host && ask.opened && createPortal(askPanel, ask.host)}
			<PilotViewer
				snapshot={active}
				view={view}
				onChange={select}
				renderWorkspace={render}
			/>
		</>
	);
}
