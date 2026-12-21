import { plural, t } from "@lingui/core/macro";
import {
	Button,
	Group,
	Loader,
	Stack,
	Text,
	UnstyledButton,
	useComputedColorScheme,
} from "@mantine/core";
import {
	CornersOutIcon,
	MagnifyingGlassIcon,
	PauseIcon,
	PlayIcon,
	TreeStructureIcon,
	XIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
	MIN_GROUP_NODES,
	useMapGroups,
} from "@/components/map/hooks/useMapGroups";
import type { GeometryResult } from "@/components/map/layout/geometryResult";
import { useMapGeometry } from "@/components/map/layout/useMapGeometry";
import { LocalMapGraph } from "@/components/map/renderers/LocalMapGraph";
import { MapInteractionProvider } from "@/components/map/state/interactionStore";
import type { MapGraphNode, MapRelation } from "@/components/map/types";
import type { MapNote } from "@/features/report-v2/engine/draw/nodes";
import { SCREEN_ITEM_MAX } from "@/features/report-v2/model/screen";
import type {
	ColorBy,
	MapCanvasProps,
	MapIndex,
} from "@/features/report-v2/types";
import { MapIcons } from "@/features/report-v2/ui/MapCanvas";
import { Tool } from "../workspace/Tools";
import styles from "./LocalStage.module.css";
import { useLocalCards } from "./useLocalCards";
import { lexicalGeometry, sharedWording, termFrequency } from "./words";

interface Props {
	index: MapIndex;
	notes?: ReadonlyMap<string, MapNote>;
	colorBy: ColorBy;
	pointLabels?: MapCanvasProps["pointLabels"];
	nodes: MapGraphNode[];
	selected: string | null;
	select: (id: string) => void;
	focus?: (ids: string[]) => void;
	groupAction?: (ids: string[]) => ReactNode;
	analysis?: {
		resultId: string;
		snapshotId: string | null;
		canEdit: boolean;
		relations: MapRelation[];
		nodeLimit: number;
		edgeLimit: number;
	};
}

export function LocalStage(props: Props) {
	const { nodes, analysis } = props;
	const geometry = useMapGeometry(nodes, {
		nodeLimit: analysis?.nodeLimit ?? SCREEN_ITEM_MAX,
	});
	const layout = useMemo(
		() =>
			geometry.status === "ready" && geometry.key
				? { ...geometry, key: geometry.key }
				: null,
		[geometry],
	);
	if (!layout) {
		return (
			<div className={styles.center}>
				{geometry.status === "computing" ? (
					<Loader size="sm" />
				) : (
					<Text role="status">
						{!nodes.length
							? t`No matches`
							: t`This selection could not be laid out. Try a smaller set.`}
					</Text>
				)}
			</div>
		);
	}
	return (
		<MapInteractionProvider key={geometry.key}>
			<LocalGraph {...props} geometry={layout} />
		</MapInteractionProvider>
	);
}

function LocalGraph({
	index,
	notes,
	colorBy,
	pointLabels,
	nodes,
	selected,
	select,
	focus,
	groupAction,
	analysis,
	geometry,
}: Props & {
	geometry: GeometryResult;
}) {
	const dark = useComputedColorScheme("light") === "dark";
	const [fit, fitMap] = useState(0);
	const [paused, pause] = useState(false);
	const [hover, setHover] = useState<string | null>(null);
	const [group, preview] = useState<string[]>([]);
	const [expanded, expand] = useState(false);
	const byId = useMemo(
		() => new Map(nodes.map((node) => [node.id, node])),
		[nodes],
	);
	const semantic = !!analysis;
	const { mstEdges, neighbours } = useMemo(
		() => (semantic ? geometry : lexicalGeometry(geometry, byId)),
		[byId, geometry, semantic],
	);
	const inspectedIds = useMemo(
		() => (group.length ? new Set(group) : undefined),
		[group],
	);
	const nodeRadius = nodes.length < 100 ? 12 : 7;
	const { cards, iconHost } = useLocalCards({
		colorBy,
		hover,
		index,
		inspectedIds,
		nodeRadius,
		nodes,
		notes,
		pointLabels,
		selected,
	});
	const corpus = useMemo(
		() => termFrequency(nodes.map((n) => n.label)),
		[nodes],
	);
	useEffect(() => {
		if (!group.length) return;
		const onEscape = (e: KeyboardEvent) => {
			if (
				e.key !== "Escape" ||
				e.defaultPrevented ||
				(e.target as HTMLElement)?.closest?.(
					"input,textarea,[role=dialog],[role=menu],[data-project-ask]",
				)
			)
				return;
			e.preventDefault();
			preview([]);
			expand(false);
		};
		document.addEventListener("keydown", onEscape);
		return () => document.removeEventListener("keydown", onEscape);
	}, [group]);
	const groups = useMapGroups({
		canCommit: !!analysis?.canEdit,
		edges: mstEdges,
		nodes,
		onPreview: (ids) => {
			if (!expanded) preview(ids);
		},
		resultId: analysis?.resultId ?? null,
		snapshotId: analysis?.snapshotId,
	});
	const members = useMemo(
		() => group.flatMap((id) => byId.get(id) ?? []),
		[group, byId],
	);
	const wording = useMemo(
		() =>
			sharedWording(
				members.map((node) => node.label),
				corpus,
			),
		[members, corpus],
	);
	const saved =
		analysis &&
		groups.history.find(
			(item) =>
				item.nodeIds.length === group.length &&
				item.nodeIds.every((id) => group.includes(id)),
		);
	const nearby = useMemo(
		() =>
			selected
				? [
						selected,
						...neighbours.nnLinks
							.filter((link) => link.source === selected)
							.slice(0, 6)
							.map((link) => link.target),
					]
				: [],
		[neighbours, selected],
	);
	const open = (id: string) => {
		preview([]);
		expand(false);
		select(id);
	};
	const hovered = hover && byId.get(hover)?.label;
	const count = members.length;
	return (
		<div className={styles.stage} data-testid="local-map">
			<div ref={iconHost} hidden aria-hidden="true">
				<MapIcons />
				{notes && (
					<>
						<span data-sprite="claim">
							<MagnifyingGlassIcon size={20} weight="light" />
						</span>
						<span data-sprite="argument">
							<TreeStructureIcon size={20} weight="light" />
						</span>
					</>
				)}
			</div>
			<LocalMapGraph
				ariaLabel={t`Local Map`}
				cards={cards}
				nodes={nodes}
				selectedId={selected}
				nodeRadius={nodeRadius}
				darkMode={dark}
				edgeLimit={analysis?.edgeLimit ?? SCREEN_ITEM_MAX}
				relations={analysis?.relations}
				neighbours={neighbours}
				mstEdges={mstEdges}
				showForceSettings={false}
				fitRequest={fit}
				paused={paused}
				onNodeClick={open}
				onNodeHover={(node) => setHover(node?.id ?? null)}
				timerActive={!expanded && groups.timerActive}
				timerProgress={groups.timerProgress}
			/>
			<div className={styles.tools}>
				<Tool
					icon={paused ? PlayIcon : PauseIcon}
					action={() => pause(!paused)}
					label={paused ? t`Resume motion` : t`Pause motion`}
				/>
				<Tool
					icon={CornersOutIcon}
					action={() => fitMap((n) => n + 1)}
					label={t`Fit map`}
				/>
			</div>
			{(hovered || (groups.timerActive && !count)) && (
				<Text className={styles.preview} size="sm" lineClamp={3}>
					{hovered || t`Hold still to explore this group`}
				</Text>
			)}
			{!count && nearby.length >= MIN_GROUP_NODES && (
				<div className={styles.group}>
					<Button
						size="sm"
						variant="subtle"
						color="gray"
						onClick={() => {
							preview(nearby);
							expand(true);
						}}
					>{t`Explore nearby`}</Button>
				</div>
			)}
			{count >= MIN_GROUP_NODES && (
				<Stack className={styles.group} gap={6} data-testid="local-group">
					<Group wrap="nowrap" gap={4} justify="space-between">
						<Stack gap={2} role="status">
							{(saved?.title || wording) && (
								<Text size="sm">{saved?.title || wording}</Text>
							)}
							<Text
								size="sm"
								c={saved?.title || wording ? "dimmed" : undefined}
							>
								{plural(count, { one: "# item", other: "# items" })}
								{saved?.status === "pending" && ` · ${t`Generating title…`}`}
								{saved?.status === "too-large" &&
									` · ${t`Try a smaller group`}`}
							</Text>
						</Stack>
						<Tool
							icon={XIcon}
							label={t`Clear selection`}
							action={() => {
								preview([]);
								expand(false);
							}}
						/>
					</Group>
					{expanded && (
						<div className={styles.list}>
							{members.map(({ id, label }) => (
								<UnstyledButton key={id} onClick={() => open(id)}>
									{label}
								</UnstyledButton>
							))}
						</div>
					)}
					<Group gap={4}>
						<Button
							size="xs"
							variant="subtle"
							color="gray"
							aria-expanded={expanded}
							onClick={() => expand(!expanded)}
						>
							{expanded ? t`Collapse` : t`Inspect`}
						</Button>
						{groupAction?.(group)}
						{focus && (
							<Button
								size="xs"
								color="gray"
								onClick={() => {
									focus(group);
									preview([]);
									expand(false);
								}}
							>{t`Show only these`}</Button>
						)}
						{analysis?.canEdit && (!saved || saved.status === "failed") && (
							<Button
								size="xs"
								color="gray"
								variant="subtle"
								onClick={() => groups.distill(group)}
							>
								{saved ? t`Try again` : t`Save and generate title`}
							</Button>
						)}
					</Group>
				</Stack>
			)}
		</div>
	);
}
