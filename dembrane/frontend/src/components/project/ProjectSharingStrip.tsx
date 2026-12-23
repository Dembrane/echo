import { Trans } from "@lingui/react/macro";
import {
	Avatar,
	Badge,
	Button,
	Group,
	Loader,
	Paper,
	Text,
} from "@mantine/core";
import { LockIcon, UsersIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useProjectShares } from "@/hooks/useProjectSharing";
import { useWorkspace } from "@/hooks/useWorkspace";
import { avatarUrl, memberInitials } from "@/lib/avatar";
import { offers } from "@/lib/roles";
import { ProjectSharingModal } from "./ProjectSharingModal";

interface ProjectSharingStripProps {
	projectId: string;
	visibility: "workspace" | "private";
	workspaceName?: string;
}

/**
 * Persistent "Shared with" strip on the project overview (designer Ask 3 / W3).
 *
 * Two resting states:
 *   - visibility='workspace': "Visible to everyone in [workspace] · Make private"
 *     Framing is intentional — public is the default, private is the action.
 *   - visibility='private':    "[Private pill] Shared with [avatars] +N more · Manage"
 *
 * Clicking Manage opens the share modal. Making a project private is
 * innovator+ gated server-side; UI shows the upgrade path via the modal.
 */
export function ProjectSharingStrip({
	projectId,
	visibility,
	workspaceName,
}: ProjectSharingStripProps) {
	const [modalOpen, setModalOpen] = useState(false);
	const { data: shares, isLoading } = useProjectShares(projectId);
	const { workspace } = useWorkspace();

	const isPrivate = visibility === "private";
	const shareCount = shares?.length ?? 0;

	return (
		<>
			<Paper withBorder p="md">
				<Group gap="sm" wrap="nowrap">
					{isPrivate ? (
						<>
							<Badge
								color="gray"
								variant="light"
								leftSection={<LockIcon size={16} />}
							>
								<Trans>Private</Trans>
							</Badge>
							{isLoading ? (
								<Loader size="xs" />
							) : shareCount === 0 ? (
								<Text size="sm" c="dimmed">
									<Trans>Just you. Share with specific people.</Trans>
								</Text>
							) : (
								<>
									<Text size="sm" c="dimmed">
										<Trans>Shared with</Trans>
									</Text>
									<Avatar.Group spacing="xs">
										{shares?.slice(0, 3).map((s) => (
											<Avatar
												key={s.user_id}
												size="sm"
												radius="xl"
												src={avatarUrl(s.avatar, 48)}
											>
												{memberInitials(s.display_name, s.email)}
											</Avatar>
										))}
									</Avatar.Group>
									{shareCount > 3 && (
										<Text size="sm" c="dimmed">
											<Trans>+{shareCount - 3} more</Trans>
										</Text>
									)}
								</>
							)}
							{offers(workspace, "project:share") && (
								<Button
									data-testid="project-sharing-strip-manage-button"
									variant="subtle"
									size="compact-sm"
									ml="auto"
									onClick={() => setModalOpen(true)}
								>
									<Trans>Manage</Trans>
								</Button>
							)}
						</>
					) : (
						<>
							<UsersIcon
								size={16}
								style={{ color: "var(--mantine-color-dimmed)" }}
							/>
							<Text size="sm">
								{workspaceName ? (
									<Trans>Visible to everyone in {workspaceName}</Trans>
								) : (
									<Trans>Visible to everyone in this workspace</Trans>
								)}
							</Text>
							{offers(workspace, "project:set_private") && (
								<Button
									data-testid="project-sharing-strip-make-private-button"
									variant="subtle"
									size="compact-sm"
									ml="auto"
									onClick={() => setModalOpen(true)}
								>
									<Trans>Make private</Trans>
								</Button>
							)}
						</>
					)}
				</Group>
			</Paper>

			<ProjectSharingModal
				projectId={projectId}
				opened={modalOpen}
				visibility={visibility}
				workspaceName={workspaceName}
				onClose={() => setModalOpen(false)}
			/>
		</>
	);
}
