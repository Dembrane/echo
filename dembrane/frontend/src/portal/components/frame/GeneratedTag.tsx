import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";
import { SparkleIcon } from "@phosphor-icons/react";

/** Says that the language model wrote a card as it stands. Muted, so the card's own text leads. */
export const GeneratedTag = () => (
	<Text
		data-model-label
		component="span"
		size="sm"
		c="dimmed"
		className="ms-auto inline-flex shrink-0 items-center gap-1"
	>
		<SparkleIcon size={16} weight="light" aria-hidden />
		<Trans id="participant.talk.source.generated">Generated</Trans>
	</Text>
);
