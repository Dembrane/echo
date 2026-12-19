import { t } from "@lingui/core/macro";
import { Tabs, Text } from "@mantine/core";
import { SealCheckIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { testId } from "@/lib/testUtils";

export interface Lens {
	id: string;
	label: string;
	/** A short tag after the label, such as "Ready". */
	chip?: string;
}

export interface LensRailProps {
	items: Lens[];
	active: string;
	onSelect: (id: string) => void;
	hidden?: boolean;
	agenda?: (resume: () => void) => ReactNode;
}

/** Arrow keys move focus. Only a deliberate selection may flush audio and enter Verify. */
export const LensRail = ({
	items,
	active,
	onSelect,
	hidden,
	agenda,
	agendaOpen,
	children,
}: LensRailProps & { children?: ReactNode; agendaOpen?: boolean }) => (
	<Tabs
		value={agendaOpen ? "agenda" : active}
		activateTabWithKeyboard={false}
		keepMounted={false}
		onChange={(id) => {
			if (id && id !== (agendaOpen ? "agenda" : active)) onSelect(id);
		}}
		className="flex min-h-0 flex-1 flex-col"
	>
		<Tabs.List
			aria-label={t({ id: "participant.lens.rail_label", message: "Mode" })}
			className="flex-none"
			display={hidden ? "none" : undefined}
			{...testId("portal-lens-rail")}
		>
			{items.map((lens) => (
				<Tabs.Tab
					key={lens.id}
					value={lens.id}
					mih={44}
					rightSection={
						lens.chip && (
							<Text
								component="span"
								size="xs"
								c="dimmed"
								{...testId(`portal-lens-${lens.id}-chip`)}
							>
								{lens.chip}
							</Text>
						)
					}
					{...testId(`portal-lens-${lens.id}`)}
				>
					{lens.id === "verify" ? (
						<span data-model-label className="leading-snug">
							<SealCheckIcon size={16} className="h-[1lh]" aria-hidden />
							{lens.label}
						</span>
					) : (
						lens.label
					)}
				</Tabs.Tab>
			))}
		</Tabs.List>
		{items.map(({ id }) => (
			<Tabs.Panel
				key={id}
				value={id}
				keepMounted={id === active}
				className="flex min-h-0 flex-1 flex-col"
			>
				{id === active
					? children
					: id === "agenda" && agendaOpen
						? agenda?.(() => onSelect(active))
						: null}
			</Tabs.Panel>
		))}
	</Tabs>
);
