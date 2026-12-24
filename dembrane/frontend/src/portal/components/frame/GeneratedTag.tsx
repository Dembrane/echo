import { Trans } from "@lingui/react/macro";
import { Badge } from "@mantine/core";
import { SparkleIcon } from "@phosphor-icons/react";

export type ModelAction = "generated" | "extracted" | "rewritten" | "no_change";

/** Says what the language model last did with a card. The soft teal tint means only this. */
export const GeneratedTag = ({
	action = "generated",
}: {
	action?: ModelAction;
}) => (
	<Badge
		data-model-label={action}
		color="cyan"
		className="shrink-0"
		miw="max-content"
		leftSection={<SparkleIcon size={16} weight="light" aria-hidden />}
	>
		{action === "extracted" ? (
			<Trans id="participant.receipt.source.extracted">Extracted</Trans>
		) : action === "rewritten" ? (
			<Trans id="participant.receipt.source.rewritten">Rewritten</Trans>
		) : action === "no_change" ? (
			<Trans>No change</Trans>
		) : (
			<Trans id="participant.talk.source.generated">Generated</Trans>
		)}
	</Badge>
);

/** A person's own wording: no teal, no sparkle. */
export const EditedTag = () => (
	<Badge color="gray" className="shrink-0" miw="max-content" data-edited-label>
		<Trans id="participant.receipt.source.edited">Edited</Trans>
	</Badge>
);
