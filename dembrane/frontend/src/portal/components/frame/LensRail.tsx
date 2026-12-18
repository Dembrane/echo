import { t } from "@lingui/core/macro";
import { Box, Group, Text, UnstyledButton } from "@mantine/core";
import { Fragment } from "react";
import { testId } from "@/lib/testUtils";

export interface Lens {
	id: string;
	label: string;
	/** A short tag after the label, such as "Ready". */
	chip?: string;
}

/**
 * The row of lenses under the Channel: Listen › Explore › Verify. A tablist; the selected
 * lens carries a line along the bottom. Scrolls sideways on a narrow screen.
 */
export const LensRail = ({
	items,
	active,
	onSelect,
}: {
	items: Lens[];
	active: string;
	onSelect: (id: string) => void;
}) => (
	<Group
		role="tablist"
		aria-label={t({ id: "participant.lens.rail_label", message: "Mode" })}
		gap={0}
		wrap="nowrap"
		align="center"
		className="h-12 flex-none overflow-x-auto border-b px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
		style={{ borderColor: "var(--app-rule-color)" }}
		{...testId("portal-lens-rail")}
	>
		{items.map((lens, i) => {
			const selected = lens.id === active;
			return (
				<Fragment key={lens.id}>
					{i > 0 && (
						<Box
							component="span"
							aria-hidden
							className="inline-flex flex-none items-center px-2"
							style={{ color: "var(--app-muted)" }}
						>
							›
						</Box>
					)}
					<UnstyledButton
						role="tab"
						aria-selected={selected}
						onClick={() => onSelect(lens.id)}
						className="inline-flex flex-none items-center gap-1.5 rounded-full border px-3.5 py-1 transition-colors"
						style={{
							backgroundColor: selected
								? "var(--mantine-color-text)"
								: "transparent",
							borderColor: selected
								? "var(--mantine-color-text)"
								: "var(--app-control-rule)",
						}}
						{...testId(`portal-lens-${lens.id}`)}
					>
						<Text
							size="sm"
							style={{
								color: selected ? "var(--app-surface)" : "var(--app-muted)",
							}}
						>
							{lens.label}
						</Text>
						{lens.chip && (
							<Text
								component="span"
								size="xs"
								className="inline-flex items-center rounded-full px-1.5"
								style={{
									background: selected
										? "var(--app-surface)"
										: "var(--app-action-tint)",
									color: selected
										? "var(--mantine-color-text)"
										: "var(--app-action)",
								}}
								{...testId(`portal-lens-${lens.id}-chip`)}
							>
								{lens.chip}
							</Text>
						)}
					</UnstyledButton>
				</Fragment>
			);
		})}
	</Group>
);
