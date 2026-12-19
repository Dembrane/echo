import { Trans } from "@lingui/react/macro";
import { Badge, Stack, Text } from "@mantine/core";
import { CompassIcon, SparkleIcon, UserIcon } from "@phosphor-icons/react";
import { Markdown } from "@/components/common/Markdown";
import { API_BASE_URL } from "@/config";
import type { CardImage } from "@/lib/talkCards";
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
	fallback,
	name,
	source,
	text,
	streaming,
	image,
	projectId,
}: {
	fallback?: boolean;
	name: string;
	source: "starter" | "ai";
	text: string;
	streaming?: boolean;
	image?: CardImage;
	projectId?: string;
}) => {
	const picture =
		image?.data ??
		(image && projectId
			? `${API_BASE_URL}/participant/projects/${encodeURIComponent(projectId)}/card-images/${encodeURIComponent(image.id)}`
			: undefined);
	const fromHost = source === "starter";
	const Icon = fromHost ? UserIcon : CompassIcon;
	return (
		<Stack gap="sm" {...testId("portal-talk-card")}>
			<div
				className={classes.source}
				data-source={source}
				{...testId(`${name}-kicker`)}
			>
				<span
					data-model-label={(!fromHost && !fallback) || undefined}
					className="inline-flex items-start gap-2"
				>
					<Icon
						size={20}
						weight="light"
						aria-hidden
						className="h-[1lh] flex-none"
					/>
					<Text size="md" lh={1.3}>
						{fromHost ? (
							<Trans id="participant.talk.source.host">From your host</Trans>
						) : (
							<Trans id="participant.talk.suggested">Suggested</Trans>
						)}
					</Text>
				</span>
				{!fromHost && !fallback && (
					<Badge
						color="gray"
						ms="auto"
						className="shrink-0"
						leftSection={<SparkleIcon size={16} weight="light" aria-hidden />}
					>
						<Trans id="participant.talk.source.generated">Generated</Trans>
					</Badge>
				)}
			</div>
			{image && picture && (
				<img
					src={picture}
					alt={image.alt}
					draggable={false}
					className="max-h-[min(30dvh,18rem)] w-full object-contain"
					{...testId(`${name}-image`)}
				/>
			)}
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

export const TalkTips = () => (
	<StageTip storageKey="dembrane:tip:talk-answer" key="answer">
		<Trans id="participant.explore.prompt">
			Talk through your answer out loud while recording.
		</Trans>
	</StageTip>
);
