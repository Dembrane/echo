import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";

export function QuestionDisclosure() {
	return (
		<Text size="sm" c="dimmed">
			<Trans>
				Your host can see the questions you open, your transcript and your
				changes during review. Comments about the questions are counted
				separately and stay in the transcript.
			</Trans>
		</Text>
	);
}
