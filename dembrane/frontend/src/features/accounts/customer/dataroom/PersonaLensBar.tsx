import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { DataRoomResource, Persona, ResourceType } from "./api";
import {
	filterResourcesByTypeAndSearch,
	isPrioritisedForPersona,
	PERSONAS,
	personaShortLabel,
	RESOURCE_TYPE_ORDER,
	RESOURCE_TYPES,
} from "./personas";

/** A square choice chip: the control-grey box, blue box on the action tint when chosen. */
const Chip = ({
	selected,
	onClick,
	children,
	testId,
}: {
	selected: boolean;
	onClick: () => void;
	children: ReactNode;
	testId?: string;
}) => (
	<UnstyledButton
		className="app-do"
		data-selected={selected || undefined}
		aria-pressed={selected}
		onClick={onClick}
		data-testid={testId}
		px="sm"
		style={{
			alignItems: "center",
			color: selected ? "var(--app-action)" : "var(--app-text)",
			display: "inline-flex",
			flexShrink: 0,
			gap: 8,
			minHeight: 36,
			whiteSpace: "nowrap",
		}}
	>
		{children}
	</UnstyledButton>
);

export function PersonaLensBar({
	resources,
	persona,
	onPersonaChange,
	viewerLabels,
	defaultPersona,
	typeFilter,
	onTypeFilterChange,
	search,
	onSearchChange,
}: {
	resources: DataRoomResource[];
	persona: Persona;
	onPersonaChange: (persona: Persona) => void;
	viewerLabels: string[];
	defaultPersona: string;
	typeFilter: ResourceType | "all";
	onTypeFilterChange: (type: ResourceType | "all") => void;
	search: string;
	onSearchChange: (value: string) => void;
}) {
	const isNarrow = useMediaQuery("(max-width: 768px)");
	const tailored = persona !== "all" && persona === defaultPersona;
	const filteredResources = filterResourcesByTypeAndSearch(
		resources,
		typeFilter,
		search,
	);
	return (
		<Box
			py="sm"
			data-testid="persona-lens-bar"
			style={{
				background: "var(--app-background)",
				borderBottom: "var(--app-stroke) solid var(--app-quiet)",
				position: isNarrow ? "static" : "sticky",
				top: 0,
				zIndex: 20,
			}}
		>
			<Text size="sm" c={tailored ? "var(--app-action)" : "dimmed"} mb="xs">
				{tailored
					? t`Tailored for ${personaShortLabel(persona)}`
					: t`Filter by what you are reviewing:`}
			</Text>
			<Group gap="xs" wrap="wrap" pb={4}>
				{PERSONAS.map(({ id, label, Icon }) => {
					const count = filteredResources.filter((r) =>
						isPrioritisedForPersona(r, id),
					).length;
					return (
						<Chip
							key={id}
							selected={persona === id}
							onClick={() => onPersonaChange(id)}
							testId={`lens-${id}`}
						>
							<Icon size={16} weight="light" aria-hidden />
							<span>{label()}</span>
							<Text span size="xs" c="dimmed">
								{count}
							</Text>
							{viewerLabels.includes(id) && (
								<Box
									aria-label={t`Your role`}
									style={{
										background: "var(--app-action)",
										height: 6,
										width: 6,
									}}
								/>
							)}
						</Chip>
					);
				})}
			</Group>
			<Group gap="xs" mt="xs" justify="space-between" wrap="wrap">
				<Group gap="xs" wrap="wrap" pb={4}>
					<Chip
						selected={typeFilter === "all"}
						onClick={() => onTypeFilterChange("all")}
					>
						<Trans>All types</Trans>
					</Chip>
					{RESOURCE_TYPE_ORDER.map((type) => (
						<Chip
							key={type}
							selected={typeFilter === type}
							onClick={() => onTypeFilterChange(type)}
							testId={`type-${type}`}
						>
							{RESOURCE_TYPES[type].label()}
						</Chip>
					))}
				</Group>
				<TextInput
					size="sm"
					w={{ base: "100%", sm: 260 }}
					value={search}
					onChange={(e) => onSearchChange(e.currentTarget.value)}
					placeholder={t`Search documents`}
					aria-label={t`Search documents`}
					leftSection={<MagnifyingGlassIcon size={16} weight="light" />}
				/>
			</Group>
		</Box>
	);
}
