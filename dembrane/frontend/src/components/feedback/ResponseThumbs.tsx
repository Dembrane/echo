import { t } from "@lingui/core/macro";
import { ActionIcon, Group, Tooltip } from "@mantine/core";
import { ThumbsDown, ThumbsUp } from "@phosphor-icons/react";
import type { FeedbackRating } from "./hooks";

/** Shared controls. The dashboard and recording device have separate permissions. */
export function ResponseThumbs({
	rating: shownRating,
	format = false,
	disabled,
	onThumb,
}: {
	rating: FeedbackRating | null | undefined;
	format?: boolean;
	disabled?: boolean;
	onThumb: (value: FeedbackRating) => void;
}) {
	const up = format ? t`I like this format` : t`Good response`;
	const down = format ? t`I don’t like this format` : t`Poor response`;
	return (
		<Group gap="xs">
			<Tooltip label={up}>
				<ActionIcon
					aria-label={up}
					size={format ? "lg" : undefined}
					variant={format && shownRating === "up" ? "light" : "subtle"}
					color={shownRating === "up" ? "primary" : "gray"}
					disabled={disabled}
					aria-pressed={shownRating === "up"}
					data-testid="response-feedback-up"
					onClick={() => onThumb("up")}
				>
					<ThumbsUp size={20} />
				</ActionIcon>
			</Tooltip>
			<Tooltip label={down}>
				<ActionIcon
					aria-label={down}
					size={format ? "lg" : undefined}
					variant={format && shownRating === "down" ? "light" : "subtle"}
					color={shownRating === "down" ? "primary" : "gray"}
					disabled={disabled}
					aria-pressed={shownRating === "down"}
					data-testid="response-feedback-down"
					onClick={() => onThumb("down")}
				>
					<ThumbsDown size={20} />
				</ActionIcon>
			</Tooltip>
		</Group>
	);
}
