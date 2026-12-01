import { Trans } from "@lingui/react/macro";
import { Anchor, Badge, Group, Text } from "@mantine/core";
import { ClockIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { useV2Me } from "@/hooks/useV2Me";
import { ResolvedCheck } from "../parts";
import type { InboxRow } from "./api";
import {
	humanDuration,
	minutesSince,
	staffStatusColor,
	staffStatusLabel,
	waitColor,
} from "./labels";

export const StaffStatusBadge = ({ row }: { row: InboxRow }) => (
	<Badge
		size="sm"
		color={staffStatusColor(row)}
		leftSection={row.status === "resolved" ? <ResolvedCheck /> : undefined}
		style={{ flexShrink: 0 }}
		data-testid="support-status"
	>
		{staffStatusLabel(row)}
	</Badge>
);

/** Who holds the ticket; an open one nobody holds says so in the warning tint. */
export function AssigneeMark({ row }: { row: InboxRow }) {
	const { data: me } = useV2Me();
	if (!row.assignee_user_id)
		return row.status === "resolved" ? null : (
			<Badge size="sm" color="yellow" style={{ flexShrink: 0 }}>
				<Trans>Unassigned</Trans>
			</Badge>
		);
	const mine = me?.directus_user_id === row.assignee_user_id;
	const name = row.assignee_name;
	return (
		<Group gap={6} wrap="nowrap" miw={0}>
			<PersonAvatar person={{ name }} size={22} />
			<Text size="xs" c="dimmed" truncate data-testid="support-assignee">
				{mine ? <Trans>You</Trans> : (name ?? <Trans>Former user</Trans>)}
			</Text>
		</Group>
	);
}

/** The time now, again every minute, so waits keep counting. */
export function useNow(every = 60_000) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(id);
	}, [every]);
	return now;
}

/** How long the requester has waited on dembrane, coloured as it grows. */
export function WaitClock({ since, now }: { since: string; now: number }) {
	const minutes = minutesSince(since, now);
	return (
		<Text
			span
			size="xs"
			c={waitColor(minutes)}
			style={{
				alignItems: "center",
				display: "inline-flex",
				flexShrink: 0,
				gap: 3,
				whiteSpace: "nowrap",
			}}
			data-testid="support-wait"
		>
			<ClockIcon size={12} aria-hidden />
			{humanDuration(minutes)}
		</Text>
	);
}

/** A side request that failed: one quiet line and a way to ask again. */
export function QuietError({
	children,
	onRetry,
}: {
	children: ReactNode;
	onRetry: () => void;
}) {
	return (
		<Text size="xs" c="dimmed" data-testid="support-load-failed">
			<span>{children}</span>{" "}
			<Anchor component="button" type="button" fz="xs" onClick={onRetry}>
				<Trans>Try again</Trans>
			</Anchor>
		</Text>
	);
}
