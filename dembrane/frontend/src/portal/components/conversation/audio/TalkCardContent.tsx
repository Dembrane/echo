import { Trans } from "@lingui/react/macro";
import { Stack, Text } from "@mantine/core";
import {
	ChatCircleDotsIcon,
	SparkleIcon,
	UserIcon,
} from "@phosphor-icons/react";
import { Markdown } from "@/components/common/Markdown";
import { testId } from "@/lib/testUtils";
import { StageTip } from "../../frame/StageTip";
import classes from "./TalkCardContent.module.css";

// A standalone prompt already has a position in the deck. Keep the host's
// original text for editing and visit matching, and leave lists within a card intact.
function displayPrompt(text: string) {
	// Legacy cards can include an introduction before the numbered prompt.
	const marker = /^(?:[-*+•]|\d{1,3}[.)])[ \t]+(?=\S)/gm;
	if (text.match(marker)?.length !== 1 || /^ *(?:```|~~~)/m.test(text))
		return text;
	return text.replace(marker, "");
}

/** The prompt and its source, shared by the recorder and the host's preview. */
export const TalkCardContent = ({
	name,
	source,
	text,
	streaming,
}: {
	name: string;
	source: "starter" | "ai";
	text: string;
	streaming?: boolean;
}) => {
	const fromHost = source === "starter";
	const Icon = fromHost ? UserIcon : ChatCircleDotsIcon;
	return (
		<Stack gap="sm" {...testId("portal-talk-card")}>
			<div
				className={classes.source}
				data-source={source}
				{...testId(`${name}-kicker`)}
			>
				<Icon size={20} weight="light" aria-hidden className="flex-none" />
				<Text size="md" lh={1.3}>
					{fromHost ? (
						<Trans id="participant.talk.source.host">From your host</Trans>
					) : (
						<Trans id="participant.talk.suggested">Suggested</Trans>
					)}
				</Text>
				{!fromHost && (
					<span className={classes.generated}>
						<SparkleIcon size={16} weight="light" aria-hidden />
						<Trans id="participant.talk.source.generated">Generated</Trans>
					</span>
				)}
			</div>
			<div
				className={streaming ? "animate-pulse" : undefined}
				{...testId(`${name}-question`)}
			>
				<Markdown
					className={classes.prompt}
					content={fromHost ? displayPrompt(text) : text}
				/>
			</div>
		</Stack>
	);
};

/** Keep instructions off the draggable card. Each tip can be dismissed independently. */
export const TalkTips = ({ canRate }: { canRate: boolean }) => (
	<>
		<StageTip storageKey="dembrane:tip:talk-answer">
			<Trans id="participant.explore.prompt">
				Talk through your answer out loud while recording.
			</Trans>
		</StageTip>
		{canRate && (
			<StageTip storageKey="dembrane:tip:talk-swipe">
				<Trans id="participant.explore.swipe_hint">
					Swipe right for a good question, left if it did not help.
				</Trans>
			</StageTip>
		)}
	</>
);
