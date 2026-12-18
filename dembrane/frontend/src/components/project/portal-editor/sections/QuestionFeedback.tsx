import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiJson } from "@/lib/apiJson";
import { testId } from "@/lib/testUtils";
import type { CardRow } from "./cardRows";

interface FeedbackCount {
	source: "ai" | "host";
	label: string | null;
	step: string | null;
	round: number | null;
	signal:
		| "positive"
		| "negative"
		| "repetitive"
		| "unclear"
		| "intrusive"
		| "off_topic";
	count: number;
}

export function QuestionFeedback({
	projectId,
	rows,
}: {
	projectId: string;
	rows: CardRow[];
}) {
	const [open, setOpen] = useState(false);
	const feedback = useQuery({
		enabled: open,
		queryFn: ({ signal }) =>
			apiJson<{ rows: FeedbackCount[] }>(
				`/v2/projects/${projectId}/question-feedback`,
				{ signal },
			),
		queryKey: ["project-question-feedback", projectId],
	});
	const types = {
		intrusive: t`Too personal`,
		negative: t`Unhelpful`,
		off_topic: t`Off topic`,
		positive: t`Helpful`,
		repetitive: t`Repetitive`,
		unclear: t`Unclear`,
	};
	const steps = rows.filter((row) => row.explore);
	const groups = new Map<string, FeedbackCount[]>();
	for (const item of feedback.data?.rows ?? []) {
		const key = JSON.stringify([item.step, item.label, item.round]);
		groups.set(key, [...(groups.get(key) ?? []), item]);
	}
	return (
		<details
			onToggle={(event) => setOpen(event.currentTarget.open)}
			{...testId("portal-question-feedback")}
		>
			<summary
				style={{ cursor: "pointer", fontSize: "var(--mantine-font-size-sm)" }}
			>
				<Trans>Question feedback</Trans>
			</summary>
			<Stack gap="sm" mt="xs">
				<Text size="xs" c="dimmed">
					<Trans>
						Counts show how many conversations included an explicit comment
						about a question. Silence is never counted. A group can mention more
						than one issue.
					</Trans>
				</Text>
				{feedback.isError ? (
					<Button size="xs" variant="subtle" onClick={() => feedback.refetch()}>
						<Trans>Try again</Trans>
					</Button>
				) : feedback.isPending ? (
					<Text size="sm">
						<Trans>Loading feedback…</Trans>
					</Text>
				) : !groups.size ? (
					<Text size="sm">
						<Trans>No question feedback yet.</Trans>
					</Text>
				) : (
					Array.from(groups, ([key, counts]) => {
						const { step, round, label } = counts[0];
						const index = steps.findIndex((row) => row.id === step) + 1;
						const question =
							label ??
							(index && round
								? t`Explore ${index}, round ${round}`
								: t`Explore`);
						return (
							<Stack key={key} gap={3}>
								<Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>
									{question}
								</Text>
								<Group gap="sm">
									{counts.map((item) => (
										<Text key={item.signal} size="sm">
											{types[item.signal]} <strong>{item.count}</strong>
										</Text>
									))}
								</Group>
							</Stack>
						);
					})
				)}
			</Stack>
		</details>
	);
}
