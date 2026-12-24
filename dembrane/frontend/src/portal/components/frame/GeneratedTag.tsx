import { Trans } from "@lingui/react/macro";
import { Badge } from "@mantine/core";
import { SparkleIcon } from "@phosphor-icons/react";

/** Says that the language model wrote a card's text. The soft teal tint means only this. */
export const GeneratedTag = () => (
	<Badge
		data-model-label
		color="cyan"
		className="shrink-0"
		leftSection={<SparkleIcon size={16} weight="light" aria-hidden />}
	>
		<Trans id="participant.talk.source.generated">Generated</Trans>
	</Badge>
);
