import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";

export function QuestionDisclosure() {
	return (
		<Text size="sm" c="dimmed">
			<Trans>
				Your host can see the questions you open, your transcript and your
				changes during review. Comments about a question stay in the transcript.
				Your host also sees the type of feedback on that question and counts
				across conversations.
			</Trans>
		</Text>
	);
}
