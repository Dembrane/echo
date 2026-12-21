import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Popover, Stack, Text } from "@mantine/core";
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
import {
	PresentationBar,
	type PresentationMode,
} from "../presentation/PresentationBar";
import type { MapLayers } from "../viewer/PilotViewer";
import {
	formatOf,
	matchesScope,
	type Panel,
	type Place,
	type Trail,
} from "./navigation";
import { Playback } from "./Playback";
import { SessionTools } from "./SessionTools";
import { Footer, facetLabel, SearchTools, Tool } from "./Tools";
import classes from "./workspace.module.css";

const RoomSetup = lazy(() => import("./PresentationSetup"));

export interface DeskLayers {
	/** Private structured sources can expose their own filtered set. */
	count?: number;
	hideSearch?: boolean;
	tools?: ReactNode;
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
	settings: ReactNode;
	swap: (mode: PresentationMode) => void;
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
	settings,
	swap,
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
	const { view, people, focus, facet, kind, argument } = place;
	const format = formatOf(place);
	const playable = (layers.count ?? map.order.length) > 0;
	const privateContent = !!(people || argument);
	const ask = useProjectAsk();
	const playback = format === "slides";
	const selected = argument
		? argument.id
		: people
			? people === "slides"
				? null
				: place.pair
			: map.current;
	const opened = panel === "details" && !layers.detail ? null : panel;
	const rail = useRef<HTMLDivElement>(null);
	const toggle = (key: Panel) => setPanel(panel === key ? null : key);
	const hide = () => setPanel(null);
	const clearSelection = () => {
		visit(
			argument
				? { argument: { ...argument, id: null } }
				: { pair: null, view: { ...view, playback: false, selectedId: null } },
		);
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
				swap("map");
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
						: argument
							? t`Argument`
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
		<Button
			color="gray"
			variant="subtle"
			size="sm"
			onClick={onAdd}
			leftSection={<BookmarkSimpleIcon size={17} aria-hidden />}
			aria-label={t`Add this view to story`}
		>
			<Trans>Add to story</Trans>
		</Button>
	);
	const project = (
		<Button
			size="sm"
			leftSection={<ProjectorScreenIcon size={17} aria-hidden />}
			onClick={present}
			data-testid="map-present"
			aria-label={t`Present`}
			title={t`Present`}
			data-collapse-label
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
			<PresentationBar
				format={format}
				swap={swap}
				allowSlides={playable}
				allowPopcorn={playable}
			>
				{ask.enabled && <SessionTools compact />}
				{!ask.enabled && (
					<Tool icon={ChatCircleDotsIcon} label={t`Ask`} action={mapAsk} />
				)}
				{opened !== "story" && opened !== "details" && onAdd && (
					<Tool
						className={classes.addShortcut}
						icon={BookmarkSimpleIcon}
						action={onAdd}
						label={t`Add this view to story`}
					/>
				)}
				<Button
					size="sm"
					color="gray"
					variant="subtle"
					leftSection={<BookOpenIcon size={18} aria-hidden />}
					onClick={() => toggle("story")}
					aria-label={t`Story`}
					title={t`Story`}
					data-collapse-label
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
								aria-label={t`Present`}
								title={t`Present`}
								data-collapse-label
								leftSection={<LockSimpleIcon size={17} aria-hidden />}
							>
								<Trans>Present</Trans>
							</Button>
						</Popover.Target>
						<Popover.Dropdown maw="calc(100vw - 24px)">
							<Suspense fallback={<Loader size="sm" />}>
								<RoomSetup enabled={!privateContent}>
									<Stack gap="sm">
										<Text size="sm">
											{argument ? (
												<Trans>
													Arguments and their sources are private. Choose key
													points or conversations to present to the room.
												</Trans>
											) : people ? (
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
										{!privateContent && !conversationsOnly && (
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
			</PresentationBar>
			<div className={classes.body} data-split={!!opened || undefined}>
				<div className={classes.work}>
					{format === "map" && !layers.hideSearch && (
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
							{layers.tools}
						</div>
					)}
					{(matchesScope(place) ||
						argument?.subset ||
						argument?.query ||
						(!privateContent && map.partial) ||
						(hasStory && opened !== "story") ||
						(selected && opened !== "details" && format === "map")) && (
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
									{(matchesScope(place) ||
										argument?.subset ||
										argument?.query) && (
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
							{selected && opened !== "details" && format === "map" && (
								<Button
									size="xs"
									variant="subtle"
									color="gray"
									onClick={() => setPanel("details")}
								>
									<Trans>Details</Trans>
								</Button>
							)}
							{!privateContent && map.partial && (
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
					{privateContent || (playback && !map.current) ? (
						(format === "map" || !playable) && (
							<footer className={classes.footer}>{settings}</footer>
						)
					) : playback ? (
						<Playback map={map} />
					) : (
						view.layout !== "popcorn" && (
							<Footer
								view={view}
								map={map}
								onBrowse={() => toggle("results")}
								settings={settings}
							/>
						)
					)}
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
