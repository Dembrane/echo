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
		align="stretch"
		className="h-10 flex-none overflow-x-auto border-b px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
							className="inline-flex flex-none items-center px-1"
							style={{ color: "var(--app-rule-color)" }}
						>
							›
						</Box>
					)}
					<UnstyledButton
						role="tab"
						aria-selected={selected}
						onClick={() => onSelect(lens.id)}
						className="inline-flex h-full flex-none items-center gap-1 border-b-2 px-2"
						style={{
							borderColor: selected ? "var(--app-action)" : "transparent",
						}}
						{...testId(`portal-lens-${lens.id}`)}
					>
						<Text size="sm" c={selected ? undefined : "dimmed"}>
							{lens.label}
						</Text>
						{lens.chip && (
							<Text
								component="span"
								size="xs"
								className="inline-flex items-center px-1"
								style={{ background: "var(--app-action-tint)" }}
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
