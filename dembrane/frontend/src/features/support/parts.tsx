import { Anchor, Badge, Group, Image } from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import { type Attachment, attachmentHref, type CustomerTicket } from "./api";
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

/** A message's images as thumbnails, each opening the full image in a new tab. */
export function MessageImages({ images }: { images: Attachment[] }) {
	if (images.length === 0) return null;
	return (
		<Group gap="xs" mt="xs">
			{images.map((a) => (
				<Anchor
					key={a.id}
					href={attachmentHref(a.url)}
					target="_blank"
					rel="noreferrer"
				>
					<Image
						src={attachmentHref(a.url)}
						w={96}
						h={96}
						fit="cover"
						radius="sm"
						alt={a.filename}
					/>
				</Anchor>
			))}
		</Group>
	);
}
