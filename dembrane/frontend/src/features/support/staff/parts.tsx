import { Trans } from "@lingui/react/macro";
import { Badge, Group, Text } from "@mantine/core";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { useV2Me } from "@/hooks/useV2Me";
import { ResolvedCheck } from "../parts";
import type { InboxRow } from "./api";
import { staffStatusColor, staffStatusLabel } from "./labels";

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
