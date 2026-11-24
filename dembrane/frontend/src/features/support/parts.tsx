import { Trans } from "@lingui/react/macro";
import { Badge, Group, Radio, Stack } from "@mantine/core";
import type { CustomerTicket } from "./api";
import { privacyLabel, privacyLine, statusLabel } from "./labels";

export const Badges = ({ ticket }: { ticket: CustomerTicket }) => (
	<Group gap="xs" wrap="nowrap">
		<Badge
			size="sm"
			variant="light"
			color={ticket.status === "waiting_on_customer" ? "blue" : "gray"}
		>
			{statusLabel(ticket.status)}
		</Badge>
		<Badge size="sm" variant="outline" color="gray">
			{privacyLabel(ticket.private)}
		</Badge>
	</Group>
);

export function WhoCanSee({
	value,
	onChange,
}: {
	value: boolean;
	onChange: (priv: boolean) => void;
}) {
	return (
		<Radio.Group
			label={<Trans>Who can see it?</Trans>}
			value={value ? "private" : "shared"}
			onChange={(v) => onChange(v === "private")}
		>
			<Stack gap="xs" mt="xs">
				{[false, true].map((p) => (
					<Radio
						key={String(p)}
						value={p ? "private" : "shared"}
						label={privacyLabel(p)}
						description={privacyLine(p)}
					/>
				))}
			</Stack>
		</Radio.Group>
	);
}
