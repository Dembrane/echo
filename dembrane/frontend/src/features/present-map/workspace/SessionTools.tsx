import { t } from "@lingui/core/macro";
import {
	ActionIcon,
	Button,
	Drawer,
	Group,
	Loader,
	Stack,
	Tooltip,
} from "@mantine/core";
import { BroadcastIcon, SlidersHorizontalIcon } from "@phosphor-icons/react";
import { lazy, Suspense, useState } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { projectHref } from "../paths";
import styles from "./workspace.module.css";

const LiveAnalysis = lazy(() => import("./LiveAnalysis"));

/** Host controls stay outside the reader used by the paired screen. */
export function SessionTools({ compact = false }: { compact?: boolean }) {
	const { projectId, workspaceId } = useParams();
	const [opened, setOpened] = useState(false);
	if (!projectId) return null;
	const editor = `${projectHref(projectId, workspaceId)}/present`;
	const editorLabel = t`Presentation editor`;
	const liveLabel = t`Live analysis`;
	const edit = (
		<Button
			color="gray"
			variant="subtle"
			size="sm"
			component={I18nLink}
			to={editor}
			leftSection={<SlidersHorizontalIcon size={18} aria-hidden />}
		>
			{editorLabel}
		</Button>
	);
	return (
		<>
			<Group
				gap={0}
				wrap={compact ? "nowrap" : "wrap"}
				className={styles.session}
			>
				{compact ? (
					<>
						<Tooltip label={editorLabel} openDelay={250}>
							<ActionIcon
								aria-label={editorLabel}
								size="lg"
								variant="subtle"
								color="gray"
								component={I18nLink}
								to={editor}
							>
								<SlidersHorizontalIcon aria-hidden size={19} />
							</ActionIcon>
						</Tooltip>
						<Tooltip label={liveLabel} openDelay={250}>
							<ActionIcon
								size="lg"
								variant="subtle"
								color="gray"
								aria-label={liveLabel}
								aria-haspopup="dialog"
								aria-expanded={opened}
								onClick={() => setOpened(true)}
							>
								<BroadcastIcon size={19} aria-hidden />
							</ActionIcon>
						</Tooltip>
					</>
				) : (
					<>
						{edit}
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
					</>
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
						{edit}
					</Stack>
				</Drawer>
			)}
		</>
	);
}
