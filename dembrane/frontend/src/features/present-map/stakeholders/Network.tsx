import { t } from "@lingui/core/macro";
import { useElementSize } from "@mantine/hooks";
import { useMemo, useState } from "react";
import { buildIndex } from "@/features/report-v2/model/index";
import type {
	EngineView,
	MapEngine,
	NoteGraph,
} from "@/features/report-v2/types";
import { MapCanvas } from "@/features/report-v2/ui/MapCanvas";
import type { Cell, StakeholderData } from "./model";
import { relationship, voice } from "./relationship";
import classes from "./StakeholderViews.module.css";

export function stakeholderGraph(
	groups: StakeholderData["stakeholders"],
	pairs: Cell[],
): NoteGraph {
	return {
		links: pairs.map((cell) => {
			const [a, b] = [groups[cell.a].id, groups[cell.b].id].sort();
			const { keyword, color, tone } = relationship(cell);
			// Distance expresses strength, never approval. A tense relationship
			// can be just as close as a cooperative one.
			const strength = Math.max(...cell.relations.map((r) => r.intensity ?? 0));
			return {
				a,
				b,
				color: tone ? color : undefined,
				dashed: !cell.conversations,
				distance: 1 - strength,
				id: cell.key,
				keyword,
			};
		}),
		nodes: groups.map((group) => ({
			icon: "people",
			id: group.id,
			label: voice(group.rung),
			phrase: group.name,
			tint: "neutral",
		})),
	};
}

const fit = { type: "fit_all" } as const;
export function Network({
	groups,
	pairs,
	selected,
	person,
	onGroup,
	onLink,
	engine,
	onZoom,
}: {
	groups: StakeholderData["stakeholders"];
	pairs: Cell[];
	selected?: Cell;
	person: string | null;
	onGroup: (id: string | null) => void;
	onLink: (key: string) => void;
	engine: { current: MapEngine | null };
	onZoom: (k: number) => void;
}) {
	const { ref, width, height } = useElementSize();
	// Bucket changes to keep the graph stable while the panel opens.
	const aspect = height > width * 1.15 ? 0.53 : undefined;
	const index = useMemo(
		() =>
			buildIndex({
				conversations: [],
				graph: { ...stakeholderGraph(groups, pairs), aspect },
				measures: [],
				popcorns: [],
				themes: [],
				views: [
					{
						entityModes: ["popcorns"],
						id: "connections",
						origin: "base",
						title: null,
						type: "tree",
					},
				],
			}),
		[groups, pairs, aspect],
	);
	const [moved, setMoved] = useState<typeof index | null>(null);
	const view = useMemo<EngineView>(
		() => ({
			arrangeIds: null,
			belowHorizon: "dim",
			colorBy: "none",
			compactPoints: true,
			entityMode: "popcorns",
			focusIds: null,
			highlightEdges: [],
			highlightIds: new Set(
				selected ? [groups[selected.a].id, groups[selected.b].id] : [],
			),
			markers: new Set(),
			matchIds: null,
			refitOnResize: true,
			selectedId: selected ? null : person,
			selectedLink: selected?.key,
			spotlightIds: [],
			viewId: "connections",
		}),
		[groups, selected, person],
	);
	return (
		<div ref={ref} className={classes.map}>
			<MapCanvas
				label={t`Stakeholder network`}
				index={index}
				view={view}
				camera={moved === index ? undefined : fit}
				onMove={() => {
					setMoved(index);
				}}
				engineRef={(e) => {
					engine.current = e;
				}}
				onCamera={({ k }) => onZoom(k)}
				onSelect={(id) => {
					if (id && pairs.some((c) => c.key === id)) onLink(id);
					else onGroup(id);
				}}
			/>
		</div>
	);
}
