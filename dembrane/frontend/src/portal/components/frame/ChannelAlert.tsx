import { Box, Button, Group, Text } from "@mantine/core";
import { WarningIcon } from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";

const TINT = {
	danger: "var(--app-danger-tint)",
	warning: "var(--app-warning-tint)",
} as const;

/**
 * The strip under the Channel when something is wrong with the recording. Not rendered at
 * all when nothing is. Danger is announced as an alert, a warning as a status.
 */
export const ChannelAlert = ({
	tone,
	message,
	actionLabel,
	onAction,
}: {
	tone: "warning" | "danger";
	message: string;
	actionLabel?: string;
	onAction?: () => void;
}) => (
	<Box
		role={tone === "danger" ? "alert" : "status"}
		className="flex-none border-b px-4 py-2"
		style={{ background: TINT[tone], borderColor: "var(--app-rule-color)" }}
		data-tone={tone}
		{...testId("portal-channel-alert")}
	>
		<Group gap="sm" wrap="nowrap" align="center" justify="space-between">
			<Group gap="xs" wrap="nowrap" align="flex-start" className="min-w-0">
				<WarningIcon size={16} weight="light" className="h-[1lh] flex-none" />
				<Text size="sm">{message}</Text>
			</Group>
			{actionLabel && onAction && (
				<Button
					variant="subtle"
					size="md"
					className="shrink-0"
					data-wrap
					onClick={onAction}
					{...testId("portal-channel-alert-action")}
				>
					{actionLabel}
				</Button>
			)}
		</Group>
	</Box>
);
