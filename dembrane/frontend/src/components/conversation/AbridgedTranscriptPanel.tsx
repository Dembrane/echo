import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { CopyIconButton } from "@/components/common/CopyIconButton";
import { useResponseFeedback } from "@/components/feedback/hooks";
import { ResponseFeedbackControls } from "@/components/feedback/ResponseFeedbackControls";
import { aiBudgetDetails } from "@/lib/freeTier";
import styles from "./ConversationFlow.module.css";
import { type AbridgedTranscript, useGenerateAbridgement } from "./flow";

function FormatFeedback({ id }: { id: string }) {
	const { data, isLoading } = useResponseFeedback("abridged_transcript", [id]);
	return (
		<Group className={styles.callout} gap="xs" justify="space-between">
			<Text size="sm">
				<strong>
					<Trans>Do you like this format?</Trans>
				</strong>
			</Text>
			<ResponseFeedbackControls
				targetId={id}
				targetType="abridged_transcript"
				allTargetIds={[id]}
				current={data?.[id]}
				disabled={isLoading}
			/>
		</Group>
	);
}

export function AbridgedTranscriptPanel({
	id,
	outcome,
	canGenerate,
	onError,
}: {
	id: string;
	outcome: AbridgedTranscript | null;
	canGenerate: boolean;
	onError: (error: Error) => void;
}) {
	const clipboard = useClipboard();
	const generate = useGenerateAbridgement(id, onError);
	return (
		<Stack gap="sm" className={styles.abridgement}>
			<Group gap="sm">
				<Title order={4}>
					<Trans>Abridged transcript</Trans>
				</Title>
				{outcome && (
					<CopyIconButton
						size={20}
						copyTooltip={t`Copy abridged transcript`}
						copied={clipboard.copied}
						onCopy={() => clipboard.copy(outcome.text)}
					/>
				)}
			</Group>
			<Text size="sm" c="dimmed">
				<Trans>
					Selected passages in the speakers’ own words. An ellipsis (…) marks a
					gap.
				</Trans>
			</Text>
			{outcome ? (
				<>
					<div className={`ph-no-capture ${styles.words}`} dir="auto">
						{outcome.text}
					</div>
					<FormatFeedback key={outcome.id} id={outcome.id} />
				</>
			) : canGenerate ? (
				<div>
					<Button
						onClick={() => generate.mutate()}
						loading={generate.isPending}
					>
						{generate.isError ? t`Try again` : t`Generate abridged transcript`}
					</Button>
					{generate.isError && !aiBudgetDetails(generate.error) && (
						<Text mt="sm" c="red" size="sm" role="alert">
							<Trans>
								We couldn’t select passages. The full transcript is still
								available below.
							</Trans>
						</Text>
					)}
				</div>
			) : (
				<Text size="sm">
					<Trans>No abridged transcript yet.</Trans>
				</Text>
			)}
		</Stack>
	);
}
