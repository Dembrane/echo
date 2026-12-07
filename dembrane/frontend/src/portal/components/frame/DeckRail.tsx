import { ActionIcon, Box, Group, Text } from "@mantine/core";
import type { ReactNode } from "react";
import { testId } from "@/lib/testUtils";

/** Where a card stands. Talk uses current, approved (good), dropped (not helpful), pending and waiting. */
export type PipState =
	| "current"
	| "approved"
	| "dropped"
	| "rewriting"
	| "skipped"
	| "pending"
	| "waiting";

const PIP_CLASS: Record<PipState, string> = {
	approved: "bg-[var(--app-success)]",
	current: "bg-[var(--app-action)]",
	dropped: "bg-[var(--app-muted)]",
	pending: "bg-[var(--app-rule-color)]",
	rewriting: "bg-[var(--app-action-tint)]",
	skipped: "bg-[var(--app-muted)] opacity-40",
	waiting: "animate-pulse bg-[var(--app-action-tint)]",
};

/**
 * A deck's rail, the same in Talk and Verify: one way back on the left, a pip per card in
 * the middle, the count on the right. The way forward is the Dock's pill, not the rail's.
 * Children are an optional second line under the pips (Verify's status and Finish).
 */
export const DeckRail = ({
	back,
	pips,
	count,
	name,
	children,
}: {
	back: {
		label: string;
		icon: ReactNode;
		disabled: boolean;
		onClick: () => void;
	};
	pips: { id: string; state: PipState }[];
	count: ReactNode;
	/** Test ids of the rail, its back button and its count. */
	name: { rail: string; back: string; count: string };
	children?: ReactNode;
}) => (
	<Box
		px="md"
		py="xs"
		className="grid flex-none grid-cols-[auto_1fr_auto] items-center gap-x-3 border-b"
		style={{ borderColor: "var(--app-rule-color)" }}
		{...testId(name.rail)}
	>
		<ActionIcon
			variant="default"
			size={44}
			aria-label={back.label}
			disabled={back.disabled}
			onClick={back.onClick}
			{...testId(name.back)}
		>
			{back.icon}
		</ActionIcon>
		<Group gap={4} wrap="nowrap" aria-hidden>
			{pips.map((pip) => (
				<Box
					key={pip.id}
					className={`h-1 flex-1 rounded-full ${PIP_CLASS[pip.state]}`}
					data-state={pip.state}
				/>
			))}
		</Group>
		<Text
			size="sm"
			c="dimmed"
			className="whitespace-nowrap"
			{...testId(name.count)}
		>
			{count}
		</Text>
		{children && <Box className="col-span-2 col-start-2">{children}</Box>}
	</Box>
);
