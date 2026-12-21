import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, Text } from "@mantine/core";
import { isAttemptRunning, type MapAttempt } from "./hooks";

const progressLabel = (attempt: MapAttempt): string => {
	const progress = attempt.progress ?? {};
	if (attempt.status === "embedding") {
		const total = progress.embeddings_total;
		const done = progress.embeddings_done ?? 0;
		return typeof total === "number" && total > 0
			? t`Embedding arguments ${done} of ${total}`
			: t`Embedding arguments`;
	}
	if (attempt.status === "extracting") {
		const total = progress.conversations_total;
		const done = progress.conversations_done ?? 0;
		return typeof total === "number" && total > 0
			? t`Reading conversations ${done} of ${total}`
			: t`Reading conversations`;
	}
	return t`Waiting to start`;
};

export const GenerationControls = ({
	hasResult,
	generateLabel,
	attempt,
	readOnly,
	isStarting,
	nothingToRead,
	onGenerate,
}: {
	hasResult: boolean;
	generateLabel?: string;
	attempt: MapAttempt | null;
	readOnly: boolean;
	isStarting: boolean;
	// No conversation has a transcript yet: a first generation would be empty.
	nothingToRead: boolean;
	onGenerate: () => void;
}) => {
	if (isAttemptRunning(attempt) && attempt) {
		return (
			<Group gap="xs" wrap="nowrap" aria-live="polite">
				<Loader size="sm" color="primary" />
				<Text size="sm">{progressLabel(attempt)}</Text>
			</Group>
		);
	}
	if (readOnly) return null;
	const failed = attempt?.status === "failed";
	return (
		<Button
			variant={hasResult ? undefined : "filled"}
			loading={isStarting}
			disabled={!hasResult && nothingToRead}
			onClick={onGenerate}
		>
			{failed ? (
				<Trans>Try again</Trans>
			) : hasResult ? (
				<Trans>Regenerate</Trans>
			) : (
				(generateLabel ?? <Trans>Generate map</Trans>)
			)}
		</Button>
	);
};
