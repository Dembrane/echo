import { type ReactNode, useCallback, useMemo } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import {
	resolveNodeColorSpec,
	toneCss,
} from "@/features/report-v2/model/colors";
import type { ColorBy, MapIndex } from "@/features/report-v2/types";
import { piecesOf } from "../presentation/sequence";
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
	const markers = useMemo(
		() => new Map(items.map((item) => [item.id, item.marker])),
		[items],
	);
	const nodeFill = useCallback(
		(id: string) => {
			const neutral = "var(--app-tag-neutral, var(--app-control-rule))";
			if (!colorBy) return markers.get(id) ?? neutral;
			const tone = resolveNodeColorSpec(index, id, colorBy);
			if (tone.kind === "blend") return toneCss(tone);
			if (tone.kind === "token" && tone.token !== "neutral")
				return toneCss({ a: tone.token, b: null });
			return neutral;
		},
		[markers, index, colorBy],
	);
	return (
		<LocalStage
			key={entity}
			nodeFill={nodeFill}
			nodes={nodes}
			selected={selected}
			select={select}
			focus={focus}
			groupAction={groupAction}
		/>
	);
}
