import { type ReactNode, useMemo } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import type { ColorBy, MapIndex } from "@/features/report-v2/types";
import { piecesOf } from "../presentation/sequence";
import { pointLabels } from "../viewer/pointLabels";
import { LocalStage } from "./LocalStage";
import { localNodes } from "./words";

export default function LocalPieces({
	index,
	colorBy,
	entity,
	allowed,
	snapshot,
	selected,
	select,
	focus,
	groupAction,
}: {
	index: MapIndex;
	entity: "points" | "conversations" | "both";
	colorBy?: ColorBy;
	allowed?: ReadonlySet<string> | null;
	snapshot?: PilotSnapshot;
	selected: string | null;
	select: (id: string) => void;
	focus?: (ids: string[]) => void;
	groupAction?: (ids: string[]) => ReactNode;
}) {
	const items = useMemo(
		() =>
			entity === "both"
				? [
						...piecesOf(index, "points", allowed, snapshot),
						...piecesOf(index, "conversations", allowed, snapshot),
					]
				: piecesOf(index, entity, allowed, snapshot),
		[entity, index, allowed, snapshot],
	);
	const nodes = useMemo(
		() => localNodes(items, index, allowed),
		[items, index, allowed],
	);
	return (
		<LocalStage
			key={entity}
			index={index}
			colorBy={colorBy ?? (entity === "conversations" ? "none" : "kind")}
			pointLabels={snapshot ? pointLabels : undefined}
			nodes={nodes}
			selected={selected}
			select={select}
			focus={focus}
			groupAction={groupAction}
		/>
	);
}
