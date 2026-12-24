import { t } from "@lingui/core/macro";
import type { Cell } from "./model";

// Keep the room's existing five sentiment steps. Unknown is distinct from neutral.
export const RELATION_COLORS = {
	friction: "#ef00c0",
	neutral: "#4169e1",
	steady: "#009b79",
	strained: "#ff134e",
	working: "#33a900",
};
export type Tone = keyof typeof RELATION_COLORS;
export const TONES: Tone[] = [
	"strained",
	"friction",
	"neutral",
	"steady",
	"working",
];

export function toneOf(value: number): Tone {
	if (Math.abs(value) < 0.15) return "neutral";
	if (value < 0) return value <= -0.55 ? "strained" : "friction";
	return value >= 0.55 ? "working" : "steady";
}

export function toneName(tone: Tone) {
	switch (tone) {
		case "strained":
			return t`Strained`;
		case "friction":
			return t`Friction`;
		case "neutral":
			return t`Neutral`;
		case "steady":
			return t`Steady`;
		case "working":
			return t`Working well`;
	}
}

const aspectLabel = (kind: string) => {
	switch (kind) {
		case "power":
			return t`Power`;
		case "opportunity":
			return t`Opportunity`;
		case "risk":
			return t`Risk`;
		default:
			return kind;
	}
};

export function voice(rung: string) {
	switch (rung) {
		case "voiced":
			return t`Spoke for themselves`;
		case "named":
			return t`Named by others`;
		case "inferred":
			return t`Inferred by a language model`;
		default:
			return t`Not recorded`;
	}
}

/** Multiple readings need to remain visible. Never average disagreement
 * into a neutral rating, or use the order of the readings to pick a side. */
export function relationship(cell: Cell) {
	const scores = cell.relations.map((r) => r.sentiment);
	const tones = new Set(
		scores.flatMap((s) =>
			typeof s === "number" && Number.isFinite(s) ? [toneOf(s)] : [],
		),
	);
	const mixed = tones.size > 1;
	const tone =
		cell.quotes.length && !scores.includes(undefined) && !mixed
			? [...tones][0]
			: undefined;
	const word = tone ? toneName(tone) : mixed ? t`Mixed` : t`Unrated`;
	const aspects = cell.relations.flatMap((r) =>
		(r.aspects ?? []).map((a) => aspectLabel(a.kind)),
	);
	const single = cell.relations.length === 1 ? cell.relations[0] : undefined;
	const label = single?.label.trim();
	const short =
		label && label.length <= 18 && label.split(/\s+/).length <= 2
			? label
			: null;
	const keyword =
		single?.keyword?.trim() ||
		short ||
		(tone || mixed ? word : aspects[0]) ||
		t`Link`;
	const unowned = cell.relations.some((r) => r.unowned);
	const tags = [
		...new Set([keyword, word, ...(unowned ? [t`Unowned`] : []), ...aspects]),
	];
	return {
		color: tone ? RELATION_COLORS[tone] : "var(--app-control-rule)",
		dashed: unowned,
		keyword,
		stroke:
			1 +
			Math.round(
				Math.max(...cell.relations.map((r) => r.intensity ?? 0.25)) * 4,
			),
		tags,
		tone,
		word,
	};
}
