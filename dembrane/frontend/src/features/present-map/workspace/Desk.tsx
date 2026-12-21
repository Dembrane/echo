import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Loader,
	Popover,
	Stack,
	Text,
	Tooltip,
} from "@mantine/core";
import {
	BookmarkSimpleIcon,
	BookOpenIcon,
	CaretRightIcon,
	ChatCircleDotsIcon,
	LockSimpleIcon,
	ProjectorScreenIcon,
	XIcon,
} from "@phosphor-icons/react";
import { lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import { kindLabel } from "@/lib/receiptKind";
import type { PilotView } from "../viewer/model";
import type { MapLayers } from "../viewer/PilotViewer";
import { matchesScope, type Panel, type Place, type Trail } from "./navigation";
import { Playback } from "./Playback";
import { SessionTools } from "./SessionTools";
import {
	Arrangements,
	EntityPicker,
	Footer,
	facetLabel,
	SearchTools,
	Tool,
} from "./Tools";
import classes from "./workspace.module.css";

const RoomSetup = lazy(() => import("./PresentationSetup"));

export interface DeskLayers {
	stage: ReactNode;
	detail?: ReactNode;
	results?: ReactNode;
}
interface Props {
	layers: DeskLayers;
	map: MapLayers;
	place: Place;
	trail: Trail;
	visit: (patch: Partial<Place>, replace?: boolean) => void;
	clear: () => void;
	history: (direction: "back" | "forward") => void;
	pickEntity: (entity: PilotView["entity"] | "stakeholders") => void;
	panel: Panel;
	setPanel: (panel: Panel) => void;
	kinds: ReadonlySet<string>;
	present: () => void;
	roomReady: boolean;
	conversationsOnly: boolean;
	storyContent: ReactNode;
	historyOpen: boolean;
	proposal: ReactNode;
	askHere?: () => void;
	hasStory: boolean;
	following: boolean;
	onFollow: (on: boolean) => void;
	onAdd: (() => void) | null;
}

export function Desk({
	layers,
	map,
	place,
	trail,
	visit,
	clear,
	history,
	pickEntity,
	panel,
	setPanel,
	kinds,
	present,
	roomReady,
	conversationsOnly,
	storyContent,
	historyOpen,
	proposal,
	askHere,
	hasStory,
	following,
	onFollow,
	onAdd,
}: Props) {
	const { view, people, focus, facet, kind } = place;
	const ask = useProjectAsk();
	const playback = !people && view.playback;
	const selected = people
		? people === "slides"
			? null
			: place.pair
		: map.current;
	const opened = panel === "details" && !layers.detail ? null : panel;
	const rail = useRef<HTMLDivElement>(null);
	const toggle = (key: Panel) => setPanel(panel === key ? null : key);
	const hide = () => setPanel(null);
	const clearSelection = () => {
		visit({ pair: null, view: { ...view, playback: false, selectedId: null } });
		setPanel(null);
	};
	useEffect(() => {
		const onEscape = (e: KeyboardEvent) => {
			if (
				e.key !== "Escape" ||
				e.defaultPrevented ||
				(e.target as HTMLElement)?.closest?.(
					"input,textarea,[role=dialog],[role=menu],[data-project-ask]",
				)
			)
				return;
			if (
				playback &&
				!document.querySelector("[data-testid=focus-deck][data-below]")
			)
				map.play(false);
			else if (opened) hide();
			else if (selected) clearSelection();
		};
		window.addEventListener("keydown", onEscape);
		return () => window.removeEventListener("keydown", onEscape);
	});
	const label =
		opened === "library"
			? historyOpen
				? t`Version history`
				: t`Library`
			: opened === "story"
				? t`Story`
				: opened === "results"
					? people
						? t`Who spoke`
						: t`Results`
					: opened === "ask"
						? t`Ask`
						: people
							? t`Cited passages`
							: view.entity === "points"
								? t`Key point`
								: t`Conversation`;
	const mapAsk = () => (ask.enabled ? ask.open() : setPanel("ask"));
	const showStory = () => {
		setPanel("story");
		if (ask.opened && rail.current?.clientWidth === 0) ask.close();
	};
	const resume = () => {
		onFollow(true);
		showStory();
	};
	const add = onAdd && (
		<Tooltip label={t`Add this view to story`} openDelay={350}>
			<Button
				color="gray"
				variant="subtle"
				size="sm"
				onClick={onAdd}
				leftSection={<BookmarkSimpleIcon size={17} aria-hidden />}
				aria-label={t`Add this view to story`}
				className={classes.add}
			>
				<Trans>Add to story</Trans>
			</Button>
		</Tooltip>
	);
	const project = (
		<Button
			size="sm"
			leftSection={<ProjectorScreenIcon size={17} aria-hidden />}
			onClick={present}
			data-testid="map-present"
		>
			<Trans>Present</Trans>
		</Button>
	);
	return (
		<div
			className={classes.desk}
			data-panel={opened || undefined}
			data-playback={playback || undefined}
		>
			<header className={classes.header}>
				<EntityPicker
					place={place}
					onSelect={pickEntity}
					conversationsOnly={conversationsOnly}
				/>
				<div className={classes.actions}>
					{ask.enabled && <SessionTools compact />}
					{!ask.enabled && (
						<Tool icon={ChatCircleDotsIcon} label={t`Ask`} action={mapAsk} />
					)}
					{opened !== "story" && opened !== "details" && add}
					<Button
						size="sm"
						color="gray"
						variant="subtle"
						leftSection={<BookOpenIcon size={18} aria-hidden />}
						onClick={() => toggle("story")}
						aria-expanded={opened === "story"}
					>
						<Trans>Story</Trans>
					</Button>
					{roomReady ? (
						project
					) : (
						<Popover position="bottom-end" width={352} withArrow>
							<Popover.Target>
								<Button
									color="gray"
									size="sm"
									leftSection={<LockSimpleIcon size={17} aria-hidden />}
								>
									<Trans>Present</Trans>
								</Button>
							</Popover.Target>
							<Popover.Dropdown maw="calc(100vw - 24px)">
								<Suspense fallback={<Loader size="sm" />}>
									<RoomSetup enabled={!people}>
										<Stack gap="sm">
											<Text size="sm">
												{people ? (
													<Trans>
														Stakeholder relationships and their passages stay
														private. Select a pair and open its key points to
														choose what to show.
													</Trans>
												) : conversationsOnly ? (
													<Trans>
														Only the full set of approved conversations can open
														in a room with sharing enabled.
													</Trans>
												) : (
													<Trans>
														Some of this view is private. Choose points cleared
														for the room to preview them before presenting.
													</Trans>
												)}
											</Text>
											{!people && !conversationsOnly && (
												<Button
													color="gray"
													size="sm"
													onClick={() =>
														visit({
															facet: "room",
															view: {
																...view,
																playback: false,
																selectedId: null,
															},
														})
													}
												>
													<Trans>Only show points available to the room</Trans>
												</Button>
											)}
										</Stack>
									</RoomSetup>
								</Suspense>
							</Popover.Dropdown>
						</Popover>
					)}
				</div>
			</header>
			<div className={classes.body} data-split={!!opened || undefined}>
				<div className={classes.work}>
					{!playback && (
						<div className={classes.controls}>
							<SearchTools
								conversationsOnly={conversationsOnly}
								trail={{ ...trail, here: place }}
								onVisit={visit}
								history={history}
								back={!!trail.back.length}
								forward={!!trail.forward.length}
								kinds={kinds}
								results={opened === "results"}
								openResults={() => toggle("results")}
							/>
							<Arrangements
								place={place}
								onVisit={(patch) => {
									visit(patch);
									if (patch.people === "slides") hide();
								}}
							/>
						</div>
					)}
					{(matchesScope(place) ||
						map.partial ||
						(hasStory && opened !== "story") ||
						(selected && opened !== "details" && !playback)) && (
						<div className={classes.strip}>
							{following ? (
								<Text size="xs" c="dimmed">
									<Trans>Following story</Trans>
								</Text>
							) : (
								<>
									{focus && (
										<Text size="xs">
											<Trans>Selection</Trans>
										</Text>
									)}
									{facet !== "all" && (
										<Text size="xs">{facetLabel(facet)}</Text>
									)}
									{kind && (
										<Text size="xs">
											{kindLabel(kind as Parameters<typeof kindLabel>[0])}
										</Text>
									)}
									{matchesScope(place) && (
										<Button
											size="xs"
											color="gray"
											variant="subtle"
											leftSection={<XIcon size={14} aria-hidden />}
											onClick={clear}
										>
											<Trans>Clear filters</Trans>
										</Button>
									)}
								</>
							)}
							{selected && opened !== "details" && !playback && (
								<Button
									size="xs"
									variant="subtle"
									color="gray"
									onClick={() => setPanel("details")}
								>
									<Trans>Details</Trans>
								</Button>
							)}
							{map.partial && (
								<Text role="status" c="dimmed" size="xs">
									<Trans>
										Only part of this project fits on the Map. Counts cover the
										points shown here.
									</Trans>
								</Text>
							)}
							{hasStory && opened !== "story" && (
								<Button
									size="xs"
									ms="auto"
									variant="subtle"
									color="gray"
									rightSection={<CaretRightIcon size={14} aria-hidden />}
									onClick={resume}
								>
									<Trans>Resume</Trans>
								</Button>
							)}
						</div>
					)}
					<div className={classes.stage} data-people={!!people || undefined}>
						{layers.stage}
					</div>
					{!people &&
						(playback ? (
							<Playback map={map} />
						) : (
							view.layout !== "popcorn" && (
								<Footer
									view={view}
									map={map}
									onBrowse={() => toggle("results")}
									popcorn={() => {
										visit({ view: { ...view, layout: "popcorn" } });
										hide();
									}}
								/>
							)
						))}
				</div>
				{opened && (
					<aside aria-label={label} className={classes.rail}>
						<header className={classes.railTop}>
							<Text size="lg">{label}</Text>
							<Group gap="xs" wrap="nowrap">
								{opened === "details" && askHere && (
									<Tool
										icon={ChatCircleDotsIcon}
										action={askHere}
										label={t`Ask about this`}
									/>
								)}
								<Tool
									icon={XIcon}
									label={
										opened === "story"
											? t`Hide story`
											: opened === "details"
												? t`Clear selection`
												: t`Close`
									}
									action={opened === "details" ? clearSelection : hide}
								/>
							</Group>
						</header>
						<div
							key={`${opened}-${opened === "details" ? (selected ?? "") : ""}`}
							className={classes.railContent}
							ref={rail}
						>
							{opened === "story" || opened === "library"
								? storyContent
								: opened === "details"
									? layers.detail
									: opened === "results"
										? layers.results
										: proposal}
						</div>
						{opened === "details" && add && (
							<footer className={classes.railBottom}>{add}</footer>
						)}
					</aside>
				)}
			</div>
		</div>
	);
}
