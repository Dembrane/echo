import { t } from "@lingui/core/macro";
import { Button, Drawer, Group, Loader, Stack, Text } from "@mantine/core";
import { BroadcastIcon } from "@phosphor-icons/react";
import { lazy, Suspense, useState } from "react";
import { useParams } from "react-router";
import { finishedTitle, runningSummary } from "@/features/processes/copy";
import { useToolStatuses } from "@/features/processes/store";
import { Tool } from "./Tools";
import styles from "./workspace.module.css";

const LiveAnalysis = lazy(() => import("./LiveAnalysis"));

/** Host controls stay outside the reader used by the paired screen. */
export function SessionTools({ compact = false }: { compact?: boolean }) {
	const { projectId } = useParams();
	const [opened, setOpened] = useState(false);
	const { present } = useToolStatuses(projectId);
	if (!projectId) return null;
	// Reading and translation count different things. Keep the units with
	// each task instead of adding them to the number of playable points.
	const progress = present?.running
		? runningSummary("present", present)
		: present?.chit
			? finishedTitle("present", present.chit.failed)
			: undefined;
	const liveLabel = t`Live analysis`;
	return (
		<>
			<Group
				gap={0}
				wrap={compact ? "nowrap" : "wrap"}
				className={styles.session}
			>
				{compact ? (
					<Tool
						icon={BroadcastIcon}
						label={liveLabel}
						action={() => setOpened(true)}
						description={progress}
						dialogOpen={opened}
					/>
				) : (
					<Button
						size="sm"
						color="gray"
						variant="subtle"
						aria-haspopup="dialog"
						leftSection={<BroadcastIcon size={18} aria-hidden />}
						onClick={() => setOpened(true)}
					>
						{liveLabel}
					</Button>
				)}
			</Group>
			{opened && (
				<Drawer
					opened
					onClose={() => setOpened(false)}
					position="right"
					title={liveLabel}
					closeButtonProps={{ "aria-label": t`Close` }}
					size="sm"
				>
					<Stack align="start" gap="lg" className="ph-no-capture">
						<Suspense fallback={<Loader size="sm" />}>
							<LiveAnalysis projectId={projectId} />
						</Suspense>
						{progress && (
							<Text size="sm" c="dimmed">
								{progress}
							</Text>
						)}
					</Stack>
				</Drawer>
			)}
		</>
	);
}
