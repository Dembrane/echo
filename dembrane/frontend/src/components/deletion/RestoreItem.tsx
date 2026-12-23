import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Group, Progress, Text } from "@mantine/core";
import type { ReactNode } from "react";
import { formatTimestamp } from "@/lib/formatDate";
import type { DeletedItem } from "./api";
import { TypeName } from "./format";
import classes from "./RestoreItem.module.css";

/** How much of the time to restore is used, from 0 to 100. */
export const timeUsed = (item: DeletedItem, now = Date.now()) => {
	if (!item.destroy_after) return 0;
	const from = Date.parse(item.deleted_at);
	const length = Date.parse(item.destroy_after) - from;
	if (!(length > 0)) return 100;
	return Math.min(100, Math.max(0, ((now - from) / length) * 100));
};

/** Something deleted that can still come back, with the time left drawn as a bar. */
export const RestoreItem = ({
	item,
	actions,
}: {
	item: DeletedItem;
	actions?: ReactNode;
}) => {
	const deletedOn = formatTimestamp(item.deleted_at, "short");
	const deletedBy = item.deleted_by_name;
	const until =
		item.destroy_after && formatTimestamp(item.destroy_after, "short");
	return (
		<div data-testid="deleted-item">
			<div className={classes.top}>
				<div className={classes.words}>
					<Group gap="xs">
						<Text size="md" className={classes.name}>
							{item.name || item.id}
						</Text>
						<Badge color="gray">
							<TypeName type={item.type} />
						</Badge>
					</Group>
					<Text size="xs" c="dimmed" mt={4}>
						{deletedBy ? (
							<Trans>
								Deleted {deletedOn} by {deletedBy}
							</Trans>
						) : (
							<Trans>Deleted {deletedOn}</Trans>
						)}
					</Text>
				</div>
				{actions}
			</div>
			{!item.destroying && until && (
				// The action colour, never a warning: time passing is not a fault.
				<Progress
					className={classes.bar}
					size={4}
					value={timeUsed(item)}
					aria-label={t`Can be restored until ${until}`}
				/>
			)}
			<Text size="xs" mt={4}>
				{item.destroying ? (
					<Trans>Being deleted permanently</Trans>
				) : until ? (
					<Trans>Can be restored until {until}</Trans>
				) : (
					<Trans>No time limit</Trans>
				)}
			</Text>
		</div>
	);
};
