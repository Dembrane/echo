import {
	RECEIPT_KINDS,
	type ReceiptKind,
	THEME_COLOR_TOKENS,
	type ThemeColorToken,
} from "../contract/contract.gen";
import type { ColorBy, ReportIndex } from "../types";

/** The seven theme tints, then five blends of neighbours: twelve tones from echo tokens. */
const TONES: readonly (readonly [ThemeColorToken, ThemeColorToken | null])[] = [
	["blue", null],
	["green", null],
	["mauve", null],
	["amber", null],
	["cyan", null],
	["coral", null],
	["lime", null],
	["blue", "green"],
	["mauve", "coral"],
	["amber", "lime"],
	["cyan", "blue"],
	["coral", "amber"],
];

export type NodeColorSpec =
	| { kind: "surface" }
	| { kind: "token"; token: ThemeColorToken | "neutral" }
	| { kind: "blend"; a: ThemeColorToken; b: ThemeColorToken | null };

/**
 * A conversation's tone for "Colour by: Conversation": one tag tint, or an even blend of
 * two (`mix(a, b)` in the engine, `color-mix(in srgb, var(--app-tag-a), var(--app-tag-b))`
 * in CSS). Conversations are numbered in code order, so the tone is stable per artifact.
 */
export function conversationTone(
	index: ReportIndex,
	conversationId: string,
): { a: ThemeColorToken; b: ThemeColorToken | null } {
	const codes = [...index.conversations.values()]
		.map((c) => c.code)
		.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
	const code = index.conversations.get(conversationId)?.code;
	const i = code === undefined ? 0 : Math.max(0, codes.indexOf(code));
	const [a, b] = TONES[i % TONES.length];
	return { a, b };
}

/** A project's tone for "Colour by: Project", by its place in the artifact's project list. */
export function projectTone(
	index: ReportIndex,
	projectId: string,
): { a: ThemeColorToken; b: ThemeColorToken | null } {
	const i = Math.max(0, [...index.projects.keys()].indexOf(projectId));
	const [a, b] = TONES[i % TONES.length];
	return { a, b };
}

/** The project of a Popcorn, a conversation or a project node; undefined on a one-project map. */
export function projectOfNode(
	index: ReportIndex,
	nodeId: string,
): string | undefined {
	if (index.projects.has(nodeId)) return nodeId;
	const convId = index.popcorns.get(nodeId)?.conversationId ?? nodeId;
	return index.conversations.get(convId)?.projectId;
}

/** Tag token for a Popcorn kind (builder spec 5.6). */
export function kindColorToken(kind: ReceiptKind): ThemeColorToken {
	const idx = RECEIPT_KINDS.indexOf(kind);
	return THEME_COLOR_TOKENS[(idx >= 0 ? idx : 0) % 7];
}

/** Tag token for a categories measure bucket by its index in `measure.buckets`. */
export function bucketColorToken(bucketIndex: number): ThemeColorToken {
	return THEME_COLOR_TOKENS[
		Math.max(0, bucketIndex) % THEME_COLOR_TOKENS.length
	];
}

/** Tag token for a node under `colorBy = "category:<measureId>"`; unassigned nodes get `"neutral"`. */
export function categoryColorToken(
	index: ReportIndex,
	measureId: string,
	nodeId: string,
): ThemeColorToken | "neutral" {
	const measure = index.measures.get(measureId);
	if (!measure || measure.type !== "categories") return "neutral";
	const bucketId = measure.assignments[nodeId];
	if (!bucketId) return "neutral";
	const bucketIdx = measure.buckets.findIndex((b) => b.id === bucketId);
	if (bucketIdx < 0) return "neutral";
	return bucketColorToken(bucketIdx);
}

/** Resolves a node's fill spec for any `ColorBy` mode (theme, conversation, kind, category:<id>, none). */
export function resolveNodeColorSpec(
	index: ReportIndex,
	nodeId: string,
	colorBy: ColorBy,
): NodeColorSpec {
	if (colorBy === "none") {
		return { kind: "surface" };
	}

	const nodeType = index.typeOf.get(nodeId);

	if (colorBy === "project") {
		const projectId = projectOfNode(index, nodeId);
		if (!projectId) return { kind: "surface" };
		const tone = projectTone(index, projectId);
		return { a: tone.a, b: tone.b, kind: "blend" };
	}
	// A project node is neutral in every other colouring.
	if (nodeType === "project") return { kind: "token", token: "neutral" };

	if (colorBy === "conversation") {
		const convId =
			nodeType === "popcorn"
				? index.popcorns.get(nodeId)?.conversationId
				: nodeId;
		if (!convId) return { kind: "surface" };
		const tone = conversationTone(index, convId);
		return { a: tone.a, b: tone.b, kind: "blend" };
	}

	if (colorBy === "kind") {
		if (nodeType === "popcorn") {
			const pop = index.popcorns.get(nodeId);
			if (pop) return { kind: "token", token: kindColorToken(pop.kind) };
		}
		return { kind: "token", token: "neutral" };
	}

	if (colorBy.startsWith("category:")) {
		const measureId = colorBy.slice("category:".length);
		return {
			kind: "token",
			token: categoryColorToken(index, measureId, nodeId),
		};
	}

	// Default: "theme".
	if (nodeType === "popcorn") {
		const pop = index.popcorns.get(nodeId);
		// None of the above: grey, like an unassigned category.
		if (pop && pop.themeId === null) return { kind: "token", token: "neutral" };
		const theme = pop?.themeId ? index.themes.get(pop.themeId) : undefined;
		return theme
			? { kind: "token", token: theme.colorToken }
			: { kind: "surface" };
	}
	const conv = index.conversations.get(nodeId);
	const theme = conv ? index.themes.get(conv.primaryThemeId) : undefined;
	return theme
		? { kind: "token", token: theme.colorToken }
		: { kind: "surface" };
}

/** CSS colour for a tone, for legend swatches. */
export function toneCss(tone: {
	a: ThemeColorToken;
	b: ThemeColorToken | null;
}): string {
	return tone.b
		? `color-mix(in srgb, var(--app-tag-${tone.a}), var(--app-tag-${tone.b}))`
		: `var(--app-tag-${tone.a})`;
}
