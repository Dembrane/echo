import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import { ChatCircleIcon, FolderIcon, PopcornIcon } from "@phosphor-icons/react";
import { useReportV2Catalog } from "../i18n";
import type { NodeType } from "../types";
import classes from "./StageBar.module.css";

export interface EntityToggleProps {
	compact?: boolean;
	/** The types of card the view offers, finest first. */
	layers: readonly NodeType[];
	/** The types the map shows; null when none fits on the screen. */
	shown: readonly NodeType[] | null;
	/** Types that would take the map over the screen limit, with the reason. */
	notes?: ReadonlyMap<NodeType, string>;
	onToggle: (layer: NodeType) => void;
}

/**
 * Popcorns, conversations and projects on the map, each switched on or off; at least one stays
 * on. Shown only where the view offers a choice. A type over the screen limit stays pressable,
 * so the reader can ask for it (the bar then says why it is not shown), but reads as disabled.
 */
export function EntityToggle({
	compact,
	layers,
	shown,
	notes,
	onToggle,
}: EntityToggleProps) {
	useReportV2Catalog();
	if (layers.length < 2) return null;

	const label = (layer: NodeType) =>
		layer === "popcorn"
			? t`Popcorns`
			: layer === "conversation"
				? t`Conversations`
				: t`Projects`;
	return (
		<Button.Group aria-label={t`Show on the map`} className="shrink-0">
			{layers.map((layer) => {
				const on = shown?.includes(layer) ?? false;
				const Icon =
					layer === "conversation"
						? ChatCircleIcon
						: layer === "popcorn"
							? PopcornIcon
							: FolderIcon;
				return (
					<Button
						size="xs"
						color={on ? undefined : "gray"}
						px="sm"
						aria-disabled={notes?.has(layer) || undefined}
						aria-pressed={on}
						className={classes.toggle}
						data-testid={`report-v2-layer-${layer}`}
						key={layer}
						onClick={() => onToggle(layer)}
						title={notes?.get(layer) ?? (compact ? label(layer) : undefined)}
						aria-label={label(layer)}
						type="button"
					>
						{compact && (
							<Icon aria-hidden size={17} className={classes.smallIcon} />
						)}
						<span className={classes.fullLabel}>{label(layer)}</span>
					</Button>
				);
			})}
		</Button.Group>
	);
}
