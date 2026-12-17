import type { Message } from "@ai-sdk/react";
import { t } from "@lingui/core/macro";
import { Stack } from "@mantine/core";
import { testId } from "@/lib/testUtils";
import { EchoReplyMessage } from "@/portal/components/conversation/EchoReplyMessage";
import { EchoErrorAlert } from "./EchoErrorAlert";

type ParticipantEchoMessagesProps = {
	echoMessages: Message[];
	isLoading: boolean;
	status: string;
	error: Error | undefined;
};

export const ParticipantEchoMessages = ({
	echoMessages,
	isLoading,
	status,
	error,
}: ParticipantEchoMessagesProps) => {
	// User messages render nothing.
	const firstReplyIndex = echoMessages.findIndex((m) => m.role === "assistant");
	const ruleClass = (isFirst: boolean) =>
		isFirst ? "!border-y-0" : "!border-b-0";

	return (
		<Stack gap="sm" {...testId("portal-explore-messages-container")}>
			{echoMessages && echoMessages.length > 0 && (
				<Stack gap={0}>
					{echoMessages.map((message, index) => (
						<EchoReplyMessage
							key={message.id}
							message={{
								content_text: message.content,
								date_created: new Date().toISOString(),
								// @ts-expect-error - id is a string
								id: Number.parseInt(message.id, 10) || 0,
								type: message.role === "assistant" ? "assistant_reply" : "user",
							}}
							loading={index === echoMessages.length - 1 && isLoading}
							className={ruleClass(index === firstReplyIndex)}
							dataTestId={`portal-explore-message-${index}`}
						/>
					))}
					{status !== "streaming" && status !== "ready" && !error && (
						<EchoReplyMessage
							key="thinking"
							message={{
								content_text: t`Thinking...`,
								date_created: new Date().toISOString(),
								// @ts-expect-error - id is a string
								id: 0,
								type: "assistant_reply",
							}}
							loading={true}
							className={ruleClass(firstReplyIndex === -1)}
							dataTestId="portal-explore-thinking"
						/>
					)}
				</Stack>
			)}

			{error && <EchoErrorAlert error={error} />}
		</Stack>
	);
};
