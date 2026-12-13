import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Group, Stack, Text } from "@mantine/core";
import type { AudiencePreviewResponse } from "./api";
import { exclusionReasonLabel } from "./labels";

// The server counts each address once and returns a single reason if it is
// excluded. Both the composer and explorer must show the same breakdown.
export function AudienceEstimate({
	preview,
}: {
	preview: AudiencePreviewResponse;
}) {
	const reasons = Object.entries(preview.excludedCounts).filter(
		([, count]) => count > 0,
	);
	const total = reasons.reduce((sum, [, count]) => sum + count, 0);
	return (
		<Stack
			gap="xs"
			role="status"
			aria-label={t`Audience estimate`}
			style={{ fontVariantNumeric: "tabular-nums" }}
		>
			<Group align="baseline" gap="lg">
				<Group align="baseline" gap="xs">
					<Text size="xl" fw={600}>
						{preview.eligibleCount}
					</Text>
					<Text size="sm">
						<Trans>eligible recipients</Trans>
					</Text>
				</Group>
				<Group align="baseline" gap="xs">
					<Text size="xl" fw={600}>
						{total}
					</Text>
					<Text size="sm">
						<Trans>excluded</Trans>
					</Text>
				</Group>
			</Group>
			{preview.eligibleCount > 0 && (
				<Group gap="sm" wrap="wrap">
					{Object.entries(preview.byLocale).map(([locale, count]) => (
						<Text key={locale} size="xs" c="dimmed">
							{locale} · {count}
						</Text>
					))}
				</Group>
			)}
			{total > 0 && (
				<Stack
					gap={4}
					component="dl"
					m={0}
					pt="xs"
					style={{ borderTop: "1px solid var(--app-quiet)" }}
				>
					{reasons.map(([key, count]) => (
						<Group key={key} justify="space-between" gap="sm" wrap="nowrap">
							<Text size="sm" component="dt">
								{exclusionReasonLabel(key)}
							</Text>
							<Text size="sm" component="dd" m={0} fw={500}>
								{count}
							</Text>
						</Group>
					))}
				</Stack>
			)}
		</Stack>
	);
}
