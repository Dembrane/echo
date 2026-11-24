import { Badge } from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import type { CustomerTicket } from "./api";
import { statusLabel } from "./labels";

export const ResolvedCheck = () => (
	<CheckIcon size={12} weight="bold" data-testid="support-resolved-check" />
);

export const StatusBadge = ({ ticket }: { ticket: CustomerTicket }) => (
	<Badge
		size="sm"
		variant="light"
		color={ticket.status === "waiting_on_customer" ? "blue" : "gray"}
		leftSection={ticket.status === "resolved" ? <ResolvedCheck /> : undefined}
	>
		{statusLabel(ticket.status)}
	</Badge>
);
