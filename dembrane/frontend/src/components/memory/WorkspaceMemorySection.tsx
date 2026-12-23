import { Trans } from "@lingui/react/macro";
import { Stack, Text, Title } from "@mantine/core";
import { useWorkspaceMemories } from "./hooks";
import { MemoryList } from "./MemoryList";

export const WorkspaceMemorySection = ({
	workspaceId,
	canRemove,
}: {
	workspaceId: string;
	/** Removing what everyone shares takes managing the workspace's settings. */
	canRemove: boolean;
}) => {
	const memoriesQuery = useWorkspaceMemories(workspaceId);

	return (
		<Stack gap="sm">
			<Title order={5}>
				<Trans>Assistant memory</Trans>
			</Title>
			<Text size="sm" c="dimmed">
				<Trans>
					Notes the assistant saved about this workspace from chats. Everyone in
					the workspace shares them.
				</Trans>
			</Text>
			<MemoryList
				memories={memoriesQuery.data}
				isLoading={memoriesQuery.isLoading}
				isError={memoriesQuery.isError}
				canRemove={canRemove}
			/>
		</Stack>
	);
};
