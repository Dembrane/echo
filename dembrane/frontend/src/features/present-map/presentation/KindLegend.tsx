import { t } from "@lingui/core/macro";
import { Button, Group, Tooltip } from "@mantine/core";
import { RECEIPT_KINDS } from "@/features/report-v2/contract/contract.gen";
import type { ReceiptKind } from "@/features/report-v2/types";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { kindLabel } from "@/lib/receiptKind";
import classes from "./Popcorn.module.css";
import type { Piece } from "./sequence";

export type KindMask = { kind: ReceiptKind; mode: "only" | "except" } | null;
export function cycle(current: KindMask, kind: ReceiptKind): KindMask {
	if (current?.kind !== kind) return { kind, mode: "only" };
	if (current.mode === "only") return { kind, mode: "except" };
	return null;
}
export function accepts(mask: KindMask, piece: Piece) {
	return !mask || (piece.kind === mask.kind) === (mask.mode === "only");
}
export function describeMask(mask: KindMask) {
	if (!mask) return t`All types`;
	const name = kindLabel(mask.kind);
	return mask.mode === "only" ? t`Only: ${name}` : t`Except: ${name}`;
}

/** One press solos a kind. A second inverts the selection. The third clears it. */
export function KindLegend({
	items,
	mask,
	change,
}: {
	items: readonly Piece[];
	mask: KindMask;
	change: (mask: KindMask) => void;
}) {
	const present = new Set(items.map((item) => item.kind));
	const choices = RECEIPT_KINDS.filter(
		(kind) => present.has(kind) || mask?.kind === kind,
	);
	if (choices.length < 2 && !mask) return null;
	return (
		<Group
			gap={4}
			role="group"
			aria-label={t`Filter by type`}
			className={classes.kinds}
		>
			{choices.map((kind) => {
				const Icon = KIND_ICON[kind];
				const active = mask?.kind === kind;
				const next = cycle(mask, kind);
				return (
					<Tooltip key={kind} label={describeMask(next)} openDelay={250}>
						<Button
							size="sm"
							color="gray"
							variant="subtle"
							leftSection={<Icon size={17} aria-hidden />}
							aria-label={active ? describeMask(mask) : kindLabel(kind)}
							aria-pressed={active}
							data-mode={active ? mask.mode : undefined}
							onClick={() => change(next)}
						>
							{kindLabel(kind)}
						</Button>
					</Tooltip>
				);
			})}
		</Group>
	);
}
