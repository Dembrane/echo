import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	CloseButton,
	Group,
	Menu,
	Popover,
	Text,
	TextInput,
	Tooltip,
} from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	CaretDownIcon,
	CaretLeftIcon,
	CaretRightIcon,
	ChatCircleIcon,
	CheckIcon,
	ClockIcon,
	ColumnsIcon,
	CornersOutIcon,
	FunnelSimpleIcon,
	GraphIcon,
	GridFourIcon,
	type Icon,
	ListBulletsIcon,
	MagnifyingGlassIcon,
	PlayIcon,
	PopcornIcon,
	SquaresFourIcon,
	UsersThreeIcon,
	XIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { RECEIPT_KINDS } from "@/features/report-v2/contract/contract.gen";
import { Hud } from "@/features/report-v2/ui/Hud";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { kindLabel } from "@/lib/receiptKind";
import { testId } from "@/lib/testUtils";
import { projectHref } from "../paths";
import type { PilotView } from "../viewer/model";
import type { MapLayers } from "../viewer/PilotViewer";
import type { PeopleLayout, Place, Trail } from "./navigation";
import classes from "./workspace.module.css";

export function Tool({
	label,
	icon: Icon,
	action,
	disabled,
	pressed,
	children,
}: {
	label: string;
	icon: Icon;
	action: () => void;
	disabled?: boolean;
	pressed?: boolean;
	children?: ReactNode;
}) {
	return (
		<Tooltip label={label} withArrow openDelay={350}>
			<ActionIcon
				type="button"
				aria-label={label}
				aria-pressed={pressed}
				onClick={action}
				disabled={disabled}
				size="lg"
				variant="subtle"
				color="gray"
				className={classes.tool}
			>
				<Icon aria-hidden size={19} />
				{children}
			</ActionIcon>
		</Tooltip>
	);
}

export const facetLabel = (facet: Place["facet"]) =>
	({
		all: t`All key points`,
		live: t`Live phrases`,
		room: t`Available to the room`,
		unverified: t`Not verified`,
		verified: t`Verified`,
	})[facet];

export function SearchTools({
	conversationsOnly,
	trail,
	onVisit,
	history,
	back,
	forward,
	kinds,
	results,
	openResults,
}: {
	trail: Trail;
	conversationsOnly: boolean;
	onVisit: (patch: Partial<Place>, replace?: boolean) => void;
	history: (direction: "back" | "forward") => void;
	back: boolean;
	forward: boolean;
	kinds: ReadonlySet<string>;
	results: boolean;
	openResults: () => void;
}) {
	const { view, facet, kind, people } = trail.here;
	const field = useRef<HTMLInputElement>(null);
	const search = (query: string) =>
		onVisit(
			{
				pair: null,
				view: { ...view, playback: false, query, selectedId: null },
			},
			Boolean(view.query && query),
		);
	const filter = (patch: Partial<Place>) =>
		onVisit({
			...patch,
			pair: null,
			view: { ...view, playback: false, selectedId: null },
		});
	const active = !!kind || facet !== "all";
	useEffect(() => {
		const focus = (e: KeyboardEvent) => {
			if (
				e.key === "/" &&
				!(e.target as HTMLElement)?.closest?.(
					"input,textarea,select,[contenteditable=true]",
				) &&
				!e.ctrlKey &&
				!e.metaKey &&
				!e.altKey
			) {
				e.preventDefault();
				field.current?.focus();
			}
		};
		window.addEventListener("keydown", focus);
		return () => window.removeEventListener("keydown", focus);
	}, []);
	return (
		<div className={classes.searchTools}>
			<Group gap={0} wrap="nowrap">
				<Tool
					icon={ArrowLeftIcon}
					label={t`Go back`}
					disabled={!back}
					action={() => history("back")}
				/>
				<Tool
					icon={ArrowRightIcon}
					label={t`Go forward`}
					disabled={!forward}
					action={() => history("forward")}
				/>
			</Group>
			<TextInput
				ref={field}
				size="sm"
				type="search"
				autoComplete="off"
				className={classes.search}
				leftSection={<MagnifyingGlassIcon size={16} aria-hidden />}
				aria-label={t`Search the map`}
				placeholder={people ? t`Search conversations` : t`Search the map`}
				value={view.query}
				onChange={(e) => search(e.currentTarget.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape" && view.query) {
						e.stopPropagation();
						search("");
					}
				}}
				rightSection={
					view.query ? (
						<CloseButton
							aria-label={t`Clear search`}
							icon={<XIcon aria-hidden size={16} />}
							onClick={() => {
								search("");
								field.current?.focus();
							}}
						/>
					) : null
				}
				{...testId("present-map-search")}
			/>
			{!conversationsOnly && (
				<Menu position="bottom-end" withinPortal>
					<Menu.Target>
						<ActionIcon
							aria-label={t`Filter`}
							title={t`Filter`}
							aria-pressed={active}
							variant="subtle"
							color="gray"
							size="lg"
							className={classes.tool}
						>
							<FunnelSimpleIcon size={19} aria-hidden />
						</ActionIcon>
					</Menu.Target>
					<Menu.Dropdown>
						{(["all", "verified", "unverified", "room", "live"] as const).map(
							(f) => (
								<Menu.Item
									key={f}
									onClick={() => filter({ facet: f })}
									rightSection={
										f === facet ? <CheckIcon size={16} aria-hidden /> : null
									}
								>
									{facetLabel(f)}
								</Menu.Item>
							),
						)}
						{!!kinds.size && (
							<>
								<Menu.Divider />
								<Menu.Item
									onClick={() => filter({ kind: null })}
									rightSection={
										!kind ? <CheckIcon size={16} aria-hidden /> : null
									}
								>{t`All types`}</Menu.Item>
								{RECEIPT_KINDS.filter((k) => kinds.has(k)).map((k) => {
									const I = KIND_ICON[k];
									return (
										<Menu.Item
											key={k}
											leftSection={<I size={16} aria-hidden />}
											rightSection={
												kind === k ? <CheckIcon size={16} aria-hidden /> : null
											}
											onClick={() => filter({ kind: k })}
										>
											{kindLabel(k)}
										</Menu.Item>
									);
								})}
							</>
						)}
					</Menu.Dropdown>
				</Menu>
			)}
			<Tool
				icon={ListBulletsIcon}
				label={t`Browse results`}
				pressed={results}
				action={openResults}
			/>
		</div>
	);
}

export function EntityPicker({
	place,
	onSelect,
	conversationsOnly,
}: {
	place: Place;
	conversationsOnly: boolean;
	onSelect: (entity: PilotView["entity"] | "stakeholders") => void;
}) {
	const selected = place.people ? "stakeholders" : place.view.entity;
	return (
		<fieldset className={classes.entities} aria-label={t`Show`}>
			{(
				[
					["points", PopcornIcon, t`Key points`],
					["conversations", ChatCircleIcon, t`Conversations`],
					["stakeholders", UsersThreeIcon, t`Stakeholders`],
				] as const
			)
				.filter(([v]) => !conversationsOnly || v !== "points")
				.map(([v, I, label]) => (
					<Button
						color="gray"
						size="sm"
						key={v}
						variant="subtle"
						aria-pressed={v === selected}
						onClick={() => onSelect(v)}
						leftSection={<I aria-hidden size={18} />}
						{...testId(`map-${v}`)}
					>
						{label}
					</Button>
				))}
		</fieldset>
	);
}

export function arrangement(
	layout: PilotView["layout"] | PeopleLayout,
	entity: PilotView["entity"],
): [Icon, string] {
	switch (layout) {
		case "popcorn":
			return [PopcornIcon, t`Popcorn`];
		case "connections":
			return [GraphIcon, t`Shared words`];
		case "columns":
			return [
				ColumnsIcon,
				entity === "points" ? t`By type` : t`By verification`,
			];
		case "timeline":
			return [ClockIcon, t`Timeline`];
		case "frames":
			return [
				SquaresFourIcon,
				entity === "points" ? t`By conversation` : t`Cards`,
			];
		case "grid":
			return [GridFourIcon, t`Heatmap`];
		case "network":
			return [GraphIcon, t`Network`];
		case "slides":
			return [PlayIcon, t`Slides`];
		case "topics":
			return [ColumnsIcon, t`Topics`];
	}
}
export function Arrangements({
	place,
	onVisit,
}: {
	place: Place;
	onVisit: (patch: Partial<Place>) => void;
}) {
	const { view, people } = place;
	const [I, label] = arrangement(people ?? view.layout, view.entity);
	const { workspaceId, projectId } = useParams();
	return (
		<Menu position="bottom-start" withinPortal>
			<Menu.Target>
				<Button
					className={classes.arrange}
					aria-label={label}
					title={label}
					size="sm"
					color="gray"
					leftSection={<I size={18} aria-hidden />}
					rightSection={<CaretDownIcon size={14} aria-hidden />}
					{...testId("map-arrange")}
				>
					{label}
				</Button>
			</Menu.Target>
			<Menu.Dropdown>
				{(people
					? (["grid", "network", "slides"] as const)
					: ([
							"connections",
							"columns",
							"frames",
							"timeline",
							"popcorn",
						] as const)
				).map((layout) => {
					const [Option, text] = arrangement(layout, view.entity);
					return (
						<Menu.Item
							key={layout}
							leftSection={<Option aria-hidden size={18} />}
							rightSection={
								layout === (people ?? view.layout) ? (
									<CheckIcon aria-hidden size={16} />
								) : null
							}
							onClick={() =>
								onVisit(
									layout === "grid" ||
										layout === "network" ||
										layout === "slides"
										? { people: layout }
										: { view: { ...view, layout } },
								)
							}
						>
							{text}
						</Menu.Item>
					);
				})}
				{projectId && (
					<>
						<Menu.Divider />
						<Menu.Item
							component={I18nLink}
							to={`${projectHref(projectId, workspaceId)}/map`}
							leftSection={<GraphIcon size={18} aria-hidden />}
						>{t`Argument map`}</Menu.Item>
					</>
				)}
			</Menu.Dropdown>
		</Menu>
	);
}

export function Totals({
	points,
	conversations,
}: {
	points: number;
	conversations: number;
}) {
	return (
		<>
			{plural(points, { one: "# key point", other: "# key points" })} ·{" "}
			{plural(conversations, {
				one: "# conversation",
				other: "# conversations",
			})}
		</>
	);
}

export function Footer({
	map,
	view,
	onBrowse,
	popcorn,
}: {
	map: MapLayers;
	view: PilotView;
	onBrowse: () => void;
	popcorn: () => void;
}) {
	const { order, current, index } = map;
	const at = current ? order.indexOf(current) : -1;
	return (
		<footer className={classes.footer}>
			<Button
				size="sm"
				variant="subtle"
				color="gray"
				className={classes.total}
				onClick={onBrowse}
			>
				<Totals
					points={index.popcorns.size}
					conversations={index.conversations.size}
				/>
			</Button>
			<Popover position="top-start" width={336} withArrow>
				<Popover.Target>
					<Button size="xs" color="gray" variant="subtle">
						<Trans>Key</Trans>
					</Button>
				</Popover.Target>
				<Popover.Dropdown maw="calc(100vw - 24px)">
					{map.legend}
					{view.layout === "connections" && (
						<Text size="sm" mt="xs">
							<Trans>
								Lines join items that share words. They can still express
								opposing views.
							</Trans>
						</Text>
					)}
				</Popover.Dropdown>
			</Popover>
			<Button
				size="sm"
				color="gray"
				variant="subtle"
				leftSection={<PopcornIcon aria-hidden size={17} />}
				disabled={!order.length}
				onClick={popcorn}
				{...testId("map-play-popcorn")}
			>
				<Trans>Popcorn</Trans>
			</Button>
			<Button
				size="sm"
				color="gray"
				variant="subtle"
				leftSection={<PlayIcon aria-hidden size={17} />}
				disabled={!order.length}
				onClick={() => map.play(true)}
				{...testId("present-map-playback")}
			>
				<Trans>Slides</Trans>
			</Button>
			<div className={classes.hud}>
				<Hud
					zoomFeed={map.zoomFeed}
					onFit={map.recenter}
					onZoomOut={() => map.zoom(1 / 1.35)}
					onZoomIn={() => map.zoom(1.35)}
				/>
			</div>
			<div className={classes.smallHud}>
				<Tool icon={CornersOutIcon} label={t`Fit map`} action={map.recenter} />
			</div>
			{at >= 0 && (
				<Group gap={0} wrap="nowrap" className={classes.steps}>
					<Tool
						icon={CaretLeftIcon}
						label={t`Previous`}
						action={() => map.step(at - 1)}
						disabled={at <= 0}
					/>
					<Text size="xs" component="output">
						{at + 1} / {order.length}
					</Text>
					<Tool
						icon={CaretRightIcon}
						label={t`Next`}
						action={() => map.step(at + 1)}
						disabled={at >= order.length - 1}
					/>
				</Group>
			)}
		</footer>
	);
}
