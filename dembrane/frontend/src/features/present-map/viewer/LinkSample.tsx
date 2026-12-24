import { t } from "@lingui/core/macro";
import type { LinkKind } from "@/features/report-v2/contract/present-map.gen";

/** The strokes `linkStrokes` draws on the Map, on a 48 by 16 field. */
const STROKES: Record<LinkKind, string> = {
	duplicate: "M0 6H48M0 10H48",
	long_shot: "M0 8H14M20 8H28M34 8H48",
	negation: "M0 8H21M21 0V16M27 0V16M27 8H48",
	strong: "M0 8H48",
};

export const linkLabel = (kind: LinkKind) =>
	({
		duplicate: t`Duplicate`,
		long_shot: t`Long shot`,
		negation: t`Opposites`,
		strong: t`Strong tie`,
	})[kind];

export const LinkSample = ({ kind }: { kind: LinkKind }) => (
	<svg
		width="48"
		height="16"
		viewBox="0 0 48 16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.5"
		aria-hidden="true"
	>
		<path d={STROKES[kind]} />
	</svg>
);
