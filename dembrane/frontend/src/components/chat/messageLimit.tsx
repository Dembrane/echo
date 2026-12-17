import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";

/**
 * The longest chat message the API takes (MAX_CHAT_MESSAGE_LENGTH in platform
 * packages/chats/src/budget.ts); the agentic chat has the same limit.
 */
export const MAX_CHAT_MESSAGE_LENGTH = 32000;

export const isTooLong = (input: string) =>
	input.length > MAX_CHAT_MESSAGE_LENGTH;

/** Shown as a message nears the limit; past it, Send is off and this says why. */
export const MessageLengthHint = ({ input }: { input: string }) =>
	input.length > 25000 ? (
		<Text size="xs" c={isTooLong(input) ? "red" : "orange"} className="mt-1">
			{isTooLong(input) ? (
				<Trans>
					Message is too long (maximum 32,000 characters). Please attach
					conversations or shorten your message.
				</Trans>
			) : (
				<Trans>
					Approaching limit: {input.length.toLocaleString()} / 32,000 characters
				</Trans>
			)}
		</Text>
	) : null;
