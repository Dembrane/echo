import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";
import { formatDay } from "@/lib/formatDate";
import { testId } from "@/lib/testUtils";

/** Deleted and nothing left: no player and no download to offer. */
export const audioGone = (c?: {
	audio_deleted_at?: string | null;
	audio_left?: boolean | null;
}) => Boolean(c?.audio_deleted_at) && !c?.audio_left;

/** Said wherever the audio would be, so deleted audio never reads as an error. */
export const AudioDeleted = ({ on }: { on: string }) => {
	const date = formatDay(on);
	return (
		<Text size="sm" c="dimmed" {...testId("conversation-audio-deleted")}>
			<Trans>The audio was deleted on {date}</Trans>
		</Text>
	);
};
