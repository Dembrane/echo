import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Group,
	Menu,
	Paper,
	Select,
	Skeleton,
	Stack,
	Table,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import {
	DotsThreeIcon,
	MagnifyingGlassIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { API_BASE_URL } from "@/config";
import { useUrlSearch } from "@/hooks/useUrlSearch";
import { ApiRequestError } from "@/lib/errors/read";
import { openConfirm } from "@/lib/openConfirm";
import { formatDurationFromHours } from "@/lib/time";

interface OrgProject {
	id: string;
	name: string;
	workspace_id: string;
	workspace_name: string;
	visibility: string;
	conversation_count: number;
	audio_hours: number;
	created_at: string | null;
}

async function fetchOrgProjects(orgId: string): Promise<OrgProject[]> {
	const res = await fetch(`${API_BASE_URL}/v2/orgs/${orgId}/projects`, {
		credentials: "include",
	});
	if (!res.ok) return [];
	return res.json();
}

async function deleteProject(projectId: string) {
	// v1 endpoint; soft-deletes via deleted_at.
	const res = await fetch(`${API_BASE_URL}/projects/${projectId}`, {
		credentials: "include",
		method: "DELETE",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json().catch(() => ({}));
}

function formatDate(iso: string | null): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

/**
 * Organisation-wide projects view (matrix §4 delete-workspace workflow).
 *
 * Organisation admins can scan every project across every organisation workspace and
 * soft-delete from one surface. Prereq for winding down a workspace:
 * delete-workspace is blocked while any project exists, and admins
 * don't want to walk into 20 workspaces one by one.
 *
 * Filter + search are client-side — volume is small enough to render
 * everything.
 */
export const OrganisationProjectsTable = ({ orgId }: { orgId: string }) => {
	const queryClient = useQueryClient();
	const [search, setSearch] = useUrlSearch();
	const [workspaceFilter, setWorkspaceFilter] = useState<string | null>(null);

	const { data: projects = [], isLoading } = useQuery({
		queryFn: () => fetchOrgProjects(orgId),
		queryKey: ["v2", "org", orgId, "projects"],
		staleTime: 30_000,
	});

	const workspaceOptions = useMemo(() => {
		const seen = new Map<string, string>();
		for (const p of projects) {
			if (!seen.has(p.workspace_id)) {
				seen.set(p.workspace_id, p.workspace_name);
			}
		}
		return Array.from(seen.entries()).map(([value, label]) => ({
			label,
			value,
		}));
	}, [projects]);

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		// Sort by conversation_count desc so busiest projects are on top
		// — matches the demo feedback "sort it by the most highest
		// conversations project."
		return projects
			.filter((p) => {
				if (workspaceFilter && p.workspace_id !== workspaceFilter) return false;
				if (!q) return true;
				return (
					p.name.toLowerCase().includes(q) ||
					p.workspace_name.toLowerCase().includes(q)
				);
			})
			.slice()
			.sort((a, b) => b.conversation_count - a.conversation_count);
	}, [projects, search, workspaceFilter]);

	const deleteMutation = useMutation({
		mutationFn: deleteProject,
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			queryClient.invalidateQueries({
				queryKey: ["v2", "org", orgId, "projects"],
			});
			queryClient.invalidateQueries({
				queryKey: ["v2", "org-usage", orgId],
			});
			toast.success(t`Project deleted`);
		},
	});

	const handleDelete = (p: OrgProject) => {
		openConfirm({
			children: (
				<Stack gap="sm">
					<Text size="sm">
						<Trans>
							Delete this project in {p.workspace_name}? All conversations and
							data are permanently removed.
						</Trans>
					</Text>
					{p.conversation_count > 0 && (
						<Text size="sm" c="dimmed">
							<Plural
								value={p.conversation_count}
								one="# conversation will be hidden along with it."
								other="# conversations will be hidden along with it."
							/>
						</Text>
					)}
				</Stack>
			),
			danger: true,
			labels: { cancel: t`Cancel`, confirm: t`Delete` },
			onConfirm: () => deleteMutation.mutate(p.id),
			title: t`Delete ${p.name}?`,
		});
	};

	if (isLoading) return <Skeleton h={240} />;

	return (
		<Paper p="md" withBorder>
			<Stack gap="sm">
				<Group justify="space-between" wrap="wrap">
					<Title order={5}>
						<Trans>Projects across organisation · {projects.length}</Trans>
					</Title>
					<Group gap="xs">
						<TextInput
							leftSection={<MagnifyingGlassIcon size={16} />}
							placeholder={t`Search project or workspace`}
							size="xs"
							value={search}
							onChange={(e) => setSearch(e.currentTarget.value)}
							style={{ minWidth: 220 }}
						/>
						<Select
							size="xs"
							placeholder={t`All workspaces`}
							data={workspaceOptions}
							value={workspaceFilter}
							onChange={setWorkspaceFilter}
							clearable
							style={{ minWidth: 180 }}
						/>
					</Group>
				</Group>

				{filtered.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>No projects match.</Trans>
					</Text>
				) : (
					<Table verticalSpacing="xs" striped highlightOnHover>
						<Table.Thead>
							<Table.Tr>
								<Table.Th>
									<Text size="xs" c="dimmed">
										<Trans>Project</Trans>
									</Text>
								</Table.Th>
								<Table.Th>
									<Text size="xs" c="dimmed">
										<Trans>Workspace</Trans>
									</Text>
								</Table.Th>
								<Table.Th>
									<Text size="xs" c="dimmed">
										<Trans>Hours</Trans>
									</Text>
								</Table.Th>
								<Table.Th>
									<Text size="xs" c="dimmed">
										<Trans>Conversations</Trans>
									</Text>
								</Table.Th>
								<Table.Th>
									<Text size="xs" c="dimmed">
										<Trans>Created</Trans>
									</Text>
								</Table.Th>
								<Table.Th style={{ width: 48 }} />
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{filtered.map((p) => (
								<Table.Tr key={p.id}>
									<Table.Td>
										<Group gap="xs" wrap="nowrap">
											<Text size="sm" truncate>
												{p.name || t`Untitled`}
											</Text>
											{p.visibility === "private" && (
												<Badge size="xs" color="gray" variant="light">
													<Trans>Private</Trans>
												</Badge>
											)}
										</Group>
									</Table.Td>
									<Table.Td>
										<Text size="xs" c="dimmed" truncate>
											{p.workspace_name}
										</Text>
									</Table.Td>
									<Table.Td>
										<Text size="xs">
											{formatDurationFromHours(p.audio_hours)}
										</Text>
									</Table.Td>
									<Table.Td>
										<Text size="xs">{p.conversation_count}</Text>
									</Table.Td>
									<Table.Td>
										<Text size="xs" c="dimmed">
											{formatDate(p.created_at)}
										</Text>
									</Table.Td>
									<Table.Td>
										{/* Destructive action hides behind a row menu
										    so a dense table of rows doesn't offer
										    click-to-delete as the easiest gesture. */}
										<Menu shadow="md" width={160} position="bottom-end">
											<Menu.Target>
												<ActionIcon
													data-testid="organisation-projects-table-project-actions-button"
													variant="subtle"
													color="gray"
													loading={
														deleteMutation.isPending &&
														deleteMutation.variables === p.id
													}
													aria-label={t`Project actions`}
												>
													<DotsThreeIcon size={20} />
												</ActionIcon>
											</Menu.Target>
											<Menu.Dropdown>
												<Menu.Item
													data-testid="organisation-projects-table-delete-menu-item"
													color="red"
													leftSection={<TrashIcon size={16} />}
													onClick={() => handleDelete(p)}
												>
													<Trans>Delete…</Trans>
												</Menu.Item>
											</Menu.Dropdown>
										</Menu>
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				)}
			</Stack>
		</Paper>
	);
};
