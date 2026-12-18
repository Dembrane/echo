import { Trans } from "@lingui/react/macro";
import { Alert, Text } from "@mantine/core";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { AiUnavailableText, isAiUnavailableError } from "../../AiUnavailable";

export const EchoErrorAlert = ({ error }: { error?: Error }) => {
	if (isAiUnavailableError(error)) {
		return <AiUnavailableText className="my-5 md:my-7" />;
	}
	return (
		<Alert
			icon={<WarningCircleIcon size={20} />}
			color="red"
			className="my-5 md:my-7"
		>
			<Text size="sm">
				{error?.message === "audio pending" ? (
					<Trans>
						Your latest recording hasn’t reached us yet. Check your connection
						and try again.
					</Trans>
				) : error?.message?.includes("CONTENT_POLICY_VIOLATION") ? (
					<Trans>
						We couldn’t make a question about this part. You can keep talking or
						go back.
					</Trans>
				) : (
					<Trans>The next question didn’t load. You can keep talking.</Trans>
				)}
			</Text>
		</Alert>
	);
};
