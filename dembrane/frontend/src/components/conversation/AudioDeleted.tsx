import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";
import { formatDay } from "@/lib/formatDate";
import { testId } from "@/lib/testUtils";

/** Said wherever the audio would be, so deleted audio never reads as an error. */
export const AudioDeleted = ({ on }: { on: string }) => {
	const date = formatDay(on);
	return (
		<Text size="sm" c="dimmed" {...testId("conversation-audio-deleted")}>
			<Trans>The audio was deleted on {date}</Trans>
		</Text>
	);
};
