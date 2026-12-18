import { Box, Group, Text } from "@mantine/core";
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
 * A deck's rail, the same in Talk and Verify: a pip per card, the count on the right. Back
 * and the way forward are the Dock's. Children are an optional second line under the pips
 * (Verify's status and Finish).
 */
export const DeckRail = ({
	pips,
	count,
	name,
	children,
}: {
	pips: { id: string; state: PipState }[];
	count: ReactNode;
	/** Test ids of the rail and its count. */
	name: { rail: string; count: string };
	children?: ReactNode;
}) => (
	<Box
		px="md"
		py="xs"
		className="grid flex-none grid-cols-[1fr_auto] items-center gap-x-3 border-b"
		style={{ borderColor: "var(--app-rule-color)" }}
		{...testId(name.rail)}
	>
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
		{children && <Box className="col-span-2">{children}</Box>}
	</Box>
);
