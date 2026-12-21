import { z } from "zod4";
import {
	Camera,
	ColorBy,
	ENTITY_MODES,
	POPCORN_MAX,
	RECEIPT_KINDS,
} from "@/features/report-v2/contract/contract.gen";
import {
	EMPTY_FILTERS,
	matchFilters,
} from "@/features/report-v2/model/filters";
import type {
	ReportFrame,
	ReportIndex,
	ReportSurface,
	Selection,
} from "@/features/report-v2/types";
import { stageFilterToFilters } from "@/features/report-v2/ui/state";

export const node = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const theme = z.string().regex(/^t[1-7]$/);
const choice = z.discriminatedUnion("type", [
	z.strictObject({ type: z.literal("none") }),
	z.strictObject({ id: theme, type: z.literal("theme") }),
	z.strictObject({ id: z.enum(RECEIPT_KINDS), type: z.literal("kind") }),
	z.strictObject({ id: node, type: z.literal("popcorn") }),
	z.strictObject({ id: node, type: z.literal("conversation") }),
]);

// Nothing typed by the presenter is a command. Index the published views by
// position and send the resulting ids, even when the filter was a search.
export const MapPosition = z.strictObject({
	arranged: z.boolean(),
	camera: z
		.union([
			Camera,
			z.strictObject({
				anchor: node.optional(),
				type: z.literal("manual"),
				x: z.number().min(-1e9).max(1e9),
				y: z.number().min(-1e9).max(1e9),
				zoom: z.number().positive().max(100000),
			}),
		])
		.optional(),
	chapter: z.number().int().min(-1).max(64),
	colorBy: ColorBy,
	layers: z
		.array(z.enum(["popcorn", "conversation", "project"]))
		.min(1)
		.max(3),
	matches: z
		.array(node)
		.max(POPCORN_MAX * 2)
		.nullable(),
	mode: z.enum(ENTITY_MODES),
	picked: z.boolean(),
	selection: choice,
	treeGroup: z.union([theme, node]).optional(),
	view: z.number().int().min(0).max(100),
});
export type MapPosition = z.infer<typeof MapPosition>;

export function mapPosition({
	index,
	state,
	chapter,
	picked,
	camera,
	matches,
	viewId,
}: Pick<
	ReportSurface,
	"index" | "state" | "chapter" | "picked" | "camera" | "matches" | "viewId"
>): MapPosition {
	return {
		arranged: state.arranged,
		camera,
		chapter: chapter ?? -1,
		colorBy: state.colorBy,
		layers: [...state.layers],
		matches: matches ? [...matches].filter((id) => index.typeOf.has(id)) : null,
		mode: state.entityMode,
		picked,
		selection:
			state.selection.type === "project" ? { type: "none" } : state.selection,
		treeGroup:
			viewId === "mst" && !state.filters.query.trim() && !state.arranged
				? state.treeGroup
				: undefined,
		view: Math.max(
			0,
			index.views.findIndex((v) => v.id === state.viewId),
		),
	};
}

export function readPosition(
	index: ReportIndex,
	position: MapPosition,
): ReportFrame | null {
	const view = index.views[position.view];
	const chapter = index.artifact.chapters[Math.max(0, position.chapter)];
	if (!view || (!chapter && position.chapter >= 0)) return null;
	let selection: Selection = position.selection;
	if (
		(selection.type === "theme" && !index.themes.has(selection.id)) ||
		((selection.type === "popcorn" || selection.type === "conversation") &&
			index.typeOf.get(selection.id) !== selection.type)
	) {
		selection = { type: "none" };
	}
	const { matches, camera } = position;
	const presets = chapter
		? stageFilterToFilters(chapter.stage.filter)
		: EMPTY_FILTERS;
	const expected = matches ? matchFilters(index, presets) : null;
	// Restore the audience's own chapter filters when the sets coincide.
	// An override is deliberately not reconstructible as a search string.
	const filters = !matches
		? EMPTY_FILTERS
		: expected &&
				expected.all.size === matches.length &&
				matches.every((id) => expected.all.has(id))
			? presets
			: { ...EMPTY_FILTERS, resultIds: matches };
	return {
		atCover: position.chapter === -1,
		camera:
			(camera?.type === "closeup" && !index.typeOf.has(camera.id)) ||
			(camera?.type === "manual" &&
				camera.anchor &&
				!index.typeOf.has(camera.anchor))
				? { type: "fit_all" }
				: camera,
		picked: position.picked,
		state: {
			arranged: position.arranged,
			back: [],
			chapter: Math.max(0, position.chapter),
			colorBy: position.colorBy,
			entityMode: position.mode,
			filters,
			layers: position.layers,
			selection,
			treeGroup:
				position.treeGroup && index.artifact.subsetTrees?.[position.treeGroup]
					? position.treeGroup
					: undefined,
			viewId: view.id,
		},
	};
}
