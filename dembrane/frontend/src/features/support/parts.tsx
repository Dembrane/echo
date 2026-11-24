import { Badge } from "@mantine/core";
import type { CustomerTicket } from "./api";
import { statusLabel } from "./labels";

export const StatusBadge = ({ ticket }: { ticket: CustomerTicket }) => (
	<Badge
		size="sm"
		variant="light"
		color={ticket.status === "waiting_on_customer" ? "blue" : "gray"}
	>
		{statusLabel(ticket.status)}
	</Badge>
);
