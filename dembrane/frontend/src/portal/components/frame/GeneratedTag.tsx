import { Trans } from "@lingui/react/macro";
import { Badge } from "@mantine/core";
import { SparkleIcon } from "@phosphor-icons/react";

/** The brand teal marks only this tag, on a card the language model wrote as it stands. */
export const GeneratedTag = () => (
	<Badge
		data-model-label
		color="cyan"
		ms="auto"
		className="shrink-0"
		leftSection={<SparkleIcon size={16} weight="light" aria-hidden />}
	>
		<Trans id="participant.talk.source.generated">Generated</Trans>
	</Badge>
);
