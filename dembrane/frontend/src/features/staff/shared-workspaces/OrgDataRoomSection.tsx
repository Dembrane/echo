import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Loader,
	Modal,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowDown,
	ArrowSquareOut,
	ArrowUp,
	CheckSquare,
	Copy,
	Eye,
	EyeSlash,
	FileText,
	Folders,
	LinkSimple,
	MagnifyingGlass,
	Microphone,
	Plus,
	PushPin,
	Trash,
	UserPlus,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { toast } from "@/components/common/Toaster";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { OrgRoomCuration } from "@/features/staff/resources/OrgRoomCuration";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	type AccountRoomItem,
	type RoomItemKind,
	type RoomViewEvent,
	type SharedWorkspaceConversation,
	type SharedWorkspaceProject,
	useCreateRoomItem,
	useDeleteRoomItem,
	useInviteSharedWorkspaceMember,
	useJoinSharedWorkspaceAsStaff,
	useOrgSharedWorkspace,
	useProvisionSharedWorkspace,
	useUpdateRoomItem,
} from "./api";

const INVENTORY_PREVIEW_LIMIT = 6;

export interface OrgDataRoomSectionProps {
	orgId: string;
	dealId?: string;
	orgName?: string;
}

function getRoomItemKindLabel(kind: RoomItemKind): string {
	switch (kind) {
		case "checklist":
			return t`Checklist`;
		case "conversation":
			return t`Conversation`;
		case "document":
			return t`Document`;
		case "project":
			return t`Project`;
		default:
			return t`Link`;
	}
}

function RoomKindIcon({ kind }: { kind: RoomItemKind }) {
	switch (kind) {
		case "project":
			return <Folders size={16} weight="light" />;
		case "conversation":
			return <Microphone size={16} weight="light" />;
		case "document":
			return <FileText size={16} weight="light" />;
		case "checklist":
			return <CheckSquare size={16} weight="light" />;
		default:
			return <LinkSimple size={16} weight="light" />;
	}
}

function formatDateTimeShort(iso: string | null | undefined): string {
	if (!iso) return t`Never`;
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(date);
}

function formatDuration(seconds: number | null | undefined): string {
	if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "";
	const mins = Math.floor(seconds / 60);
	const secs = Math.round(seconds % 60);
	if (mins === 0) return `${secs}s`;
	if (secs === 0) return `${mins}m`;
	return `${mins}m ${secs}s`;
}

export function OrgDataRoomSection({
	orgId,
	dealId,
	orgName,
}: OrgDataRoomSectionProps) {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const navigate = useI18nNavigate();
	const detailQuery = useOrgSharedWorkspace(orgId, dealId);
	const provisionMutation = useProvisionSharedWorkspace();
	const joinStaffMutation = useJoinSharedWorkspaceAsStaff();
	const inviteMutation = useInviteSharedWorkspaceMember();
	const createRoomItemMutation = useCreateRoomItem();
	const updateRoomItemMutation = useUpdateRoomItem();
	const deleteRoomItemMutation = useDeleteRoomItem();

	const [inviteModalOpen, setInviteModalOpen] = useState(false);
	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteName, setInviteName] = useState("");
	const [inviteRole, setInviteRole] = useState<"observer" | "member">(
		"observer",
	);

	const [inventorySearch, setInventorySearch] = useState("");
	const [showAllProjects, setShowAllProjects] = useState(false);
	const [showAllConversations, setShowAllConversations] = useState(false);

	const [addItemModalOpen, setAddItemModalOpen] = useState(false);
	const [itemKind, setItemKind] = useState<RoomItemKind>("link");
	const [itemTitle, setItemTitle] = useState("");
	const [itemDescription, setItemDescription] = useState("");
	const [itemExternalUrl, setItemExternalUrl] = useState("");
	const [itemTargetId, setItemTargetId] = useState("");
	const [itemVisibleToClient, setItemVisibleToClient] = useState(true);
	const [itemPinned, setItemPinned] = useState(false);

	const data = detailQuery.data;

	const pinnedTargetIds = useMemo(() => {
		const ids = new Set<string>();
		if (!data) return ids;
		for (const item of data.room_items) {
			if (item.target_id) ids.add(item.target_id);
		}
		return ids;
	}, [data]);

	const sortedRoomItems = useMemo(() => {
		if (!data) return [];
		return [...data.room_items].sort((a, b) => {
			if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
			if (a.position !== b.position) return a.position - b.position;
			const createdDiff = (a.created_at ?? "").localeCompare(
				b.created_at ?? "",
			);
			if (createdDiff !== 0) return createdDiff;
			return a.id.localeCompare(b.id);
		});
	}, [data]);

	const engagementStats = useMemo<StatStripItem[]>(() => {
		if (!data) return [];
		const visibleCount = data.room_items.filter(
			(item) => item.visible_to_client,
		).length;
		const uniqueViewers = new Set<string>();
		for (const ev of data.view_events) {
			const email = ev.viewer_email?.trim().toLowerCase();
			if (email) uniqueViewers.add(email);
		}
		const sharedAssetsCount = data.projects.length + data.conversations.length;

		return [
			{
				id: "shared-items",
				label: t`Shared items`,
				tone: visibleCount > 0 ? "primary" : "default",
				value: visibleCount.toLocaleString(),
			},
			{
				id: "total-client-views",
				label: t`Total client views`,
				tone: data.total_views > 0 ? "positive" : "default",
				value: data.total_views.toLocaleString(),
			},
			{
				id: "unique-viewers",
				label: t`Unique viewers`,
				value: uniqueViewers.size.toLocaleString(),
			},
			{
				id: "shared-transcripts-demos",
				label: t`Shared transcripts & demos`,
				value: sharedAssetsCount.toLocaleString(),
			},
		];
	}, [data]);

	const resolvedOrgName = data?.org_name ?? orgName ?? t`Organisation`;
	const workspaceTitle =
		data?.workspace?.name ?? `dembrane x ${resolvedOrgName}`;

	const handleCopyClientRoomLink = async () => {
		const clientRoomUrl = `${window.location.origin}/o/${orgId}/room`;
		try {
			if (!navigator.clipboard?.writeText) {
				throw new Error("Clipboard unavailable");
			}
			await navigator.clipboard.writeText(clientRoomUrl);
			toast.success(t`Client room link copied`);
		} catch {
			toast.error(t`Could not copy client room link. Try again.`);
		}
	};

	const handleProvision = async () => {
		await provisionMutation.mutateAsync({
			auto_invite_org_admins: true,
			orgId,
		});
	};

	const handleOpenSharedWorkspace = async (workspaceId: string) => {
		try {
			const joined = await joinStaffMutation.mutateAsync({ orgId });
			const targetWorkspaceId = joined.workspace_id ?? workspaceId;
			navigate(`/w/${targetWorkspaceId}`);
		} catch (err) {
			toast.error(
				err instanceof Error
					? err.message
					: t`Could not open shared workspace.`,
			);
		}
	};

	const handleInviteMember = async () => {
		const email = inviteEmail.trim();
		if (!email) return;
		await inviteMutation.mutateAsync({
			email,
			name: inviteName.trim() || undefined,
			orgId,
			role: inviteRole,
		});
		setInviteEmail("");
		setInviteName("");
		setInviteRole("observer");
		setInviteModalOpen(false);
	};

	const handleAddRoomItem = async () => {
		const title = itemTitle.trim();
		if (!title) return;
		await createRoomItemMutation.mutateAsync({
			deal_id: dealId ?? null,
			description: itemDescription.trim() || null,
			external_url: itemExternalUrl.trim() || null,
			kind: itemKind,
			orgId,
			pinned: itemPinned,
			position: (data?.room_items.length ?? 0) * 10,
			target_id: itemTargetId.trim() || null,
			title,
			visible_to_client: itemVisibleToClient,
		});
		setItemTitle("");
		setItemDescription("");
		setItemExternalUrl("");
		setItemTargetId("");
		setItemKind("link");
		setItemVisibleToClient(true);
		setItemPinned(false);
		setAddItemModalOpen(false);
	};

	const handlePinProject = async (project: SharedWorkspaceProject) => {
		await createRoomItemMutation.mutateAsync({
			deal_id: dealId ?? null,
			kind: "project",
			orgId,
			pinned: true,
			position: 0,
			target_id: project.id,
			title: project.name,
			visible_to_client: true,
		});
	};

	const handlePinConversation = async (
		conversation: SharedWorkspaceConversation,
	) => {
		await createRoomItemMutation.mutateAsync({
			deal_id: dealId ?? null,
			description: conversation.project_name
				? `Project: ${conversation.project_name}`
				: null,
			kind: "conversation",
			orgId,
			pinned: true,
			position: 0,
			target_id: conversation.id,
			title: conversation.title,
			visible_to_client: true,
		});
	};

	const handleToggleVisible = (item: AccountRoomItem) => {
		updateRoomItemMutation.mutate({
			itemId: item.id,
			orgId,
			visible_to_client: !item.visible_to_client,
		});
	};

	const handleTogglePinned = (item: AccountRoomItem) => {
		updateRoomItemMutation.mutate({
			itemId: item.id,
			orgId,
			pinned: !item.pinned,
		});
	};

	const handleMoveItem = (item: AccountRoomItem, direction: "up" | "down") => {
		const groupItems = sortedRoomItems.filter(
			(candidate) => candidate.pinned === item.pinned,
		);
		const currentIndex = groupItems.findIndex(
			(candidate) => candidate.id === item.id,
		);
		const targetIndex =
			direction === "up" ? currentIndex - 1 : currentIndex + 1;
		if (
			currentIndex < 0 ||
			targetIndex < 0 ||
			targetIndex >= groupItems.length
		) {
			return;
		}
		const neighbor = groupItems[targetIndex];
		const hasDuplicatePositions = groupItems.some(
			(entry, idx) => idx > 0 && groupItems[idx - 1].position >= entry.position,
		);
		if (!hasDuplicatePositions) {
			updateRoomItemMutation.mutate({
				itemId: item.id,
				orgId,
				position: neighbor.position,
			});
			updateRoomItemMutation.mutate({
				itemId: neighbor.id,
				orgId,
				position: item.position,
			});
			return;
		}
		const reordered = [...groupItems];
		reordered[currentIndex] = neighbor;
		reordered[targetIndex] = item;
		for (let idx = 0; idx < reordered.length; idx += 1) {
			const entry = reordered[idx];
			const nextPosition = idx;
			if (
				entry.position !== nextPosition ||
				entry.id === item.id ||
				entry.id === neighbor.id
			) {
				updateRoomItemMutation.mutate({
					itemId: entry.id,
					orgId,
					position: nextPosition,
				});
			}
		}
	};

	const handleDeleteItem = (item: AccountRoomItem) => {
		deleteRoomItemMutation.mutate({
			itemId: item.id,
			orgId,
		});
	};

	const viewEventColumns = useMemo<StaffColumnDef<RoomViewEvent>[]>(
		() => [
			{
				accessor: (ev) => ev.viewer_email ?? t`Anonymous viewer`,
				id: "viewer",
				isPrimary: true,
				kind: "text",
				label: t`Viewer`,
				render: (ev) => (
					<Text size="sm">{ev.viewer_email ?? t`Anonymous viewer`}</Text>
				),
				width: 220,
			},
			{
				accessor: (ev) => ev.room_item_title ?? ev.room_item_id,
				id: "item",
				kind: "text",
				label: t`Item`,
				render: (ev) => (
					<Text size="sm" c="dimmed">
						{ev.room_item_title ?? ev.room_item_id}
					</Text>
				),
				width: 240,
			},
			{
				accessor: (ev) => ev.duration_seconds ?? 0,
				id: "duration",
				kind: "number",
				label: t`Duration`,
				render: (ev) => (
					<Text
						size="xs"
						c="dimmed"
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						{formatDuration(ev.duration_seconds) || "n/a"}
					</Text>
				),
				width: 110,
			},
			{
				accessor: (ev) => ev.viewed_at ?? null,
				id: "viewed_at",
				kind: "date",
				label: t`Viewed at`,
				render: (ev) => (
					<Text
						size="xs"
						c="dimmed"
						style={{ fontVariantNumeric: "tabular-nums" }}
					>
						{formatDateTimeShort(ev.viewed_at)}
					</Text>
				),
				width: 160,
			},
		],
		[],
	);

	if (detailQuery.isLoading) {
		return (
			<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading shared workspace and data room...</Trans>
					</Text>
				</Group>
			</Box>
		);
	}

	if (detailQuery.isError || !data) {
		return (
			<Alert color="red">
				<Text size="sm">
					<Trans>
						Could not load shared workspace details for this organisation.
					</Trans>
				</Text>
			</Alert>
		);
	}

	const latestEvent = data.view_events[0] ?? null;

	return (
		<Stack gap="lg" data-testid="org-data-room-section" style={{ minWidth: 0 }}>
			<StatStrip
				ariaLabel={t`Data room engagement metrics`}
				items={engagementStats}
			/>

			<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
				<Stack gap="sm">
					<Group justify="space-between" align="flex-start" gap="sm">
						<Stack gap={4}>
							<Group gap="xs" wrap="wrap">
								<Title order={4}>{workspaceTitle}</Title>
								<Badge
									color={data.provisioned ? "green" : "gray"}
									size="xs"
									variant="outline"
								>
									{data.provisioned ? (
										<Trans>Provisioned</Trans>
									) : (
										<Trans>Not provisioned</Trans>
									)}
								</Badge>
							</Group>
							<Text size="xs" c="dimmed">
								{data.provisioned ? (
									<Trans>
										Shared workspace accessible to staff and invited client
										observers.
									</Trans>
								) : (
									<Trans>
										Create a dedicated shared workspace to host client demos,
										call transcripts, and curated sales materials.
									</Trans>
								)}
							</Text>
						</Stack>

						{canEdit && (
							<Group gap="xs" wrap="wrap">
								{data.provisioned && data.workspace ? (
									<>
										<Button
											size="xs"
											variant="outline"
											loading={joinStaffMutation.isPending}
											leftSection={<ArrowSquareOut size={16} weight="light" />}
											onClick={() => {
												if (data.workspace) {
													void handleOpenSharedWorkspace(data.workspace.id);
												}
											}}
										>
											<Trans>Open shared workspace</Trans>
										</Button>
										<Button
											size="xs"
											leftSection={<Copy size={16} weight="light" />}
											onClick={() => void handleCopyClientRoomLink()}
										>
											<Trans>Copy client room link</Trans>
										</Button>
										<Button
											size="xs"
											leftSection={<UserPlus size={16} weight="light" />}
											onClick={() => setInviteModalOpen(true)}
										>
											<Trans>Invite client observer</Trans>
										</Button>
									</>
								) : (
									<>
										<Button
											size="xs"
											variant="outline"
											loading={provisionMutation.isPending}
											leftSection={<Plus size={16} weight="light" />}
											onClick={() => void handleProvision()}
										>
											<Trans>Provision shared workspace</Trans>
										</Button>
										<Button
											size="xs"
											leftSection={<Copy size={16} weight="light" />}
											onClick={() => void handleCopyClientRoomLink()}
										>
											<Trans>Copy client room link</Trans>
										</Button>
									</>
								)}
							</Group>
						)}
					</Group>

					{data.provisioned && data.members.length > 0 && (
						<Box
							pt="sm"
							style={{ borderTop: "1px solid var(--border-subtle)" }}
						>
							<Group gap="xs" wrap="wrap">
								<Text size="xs" c="dimmed">
									Client observers ({data.members.length}):
								</Text>
								{data.members.map((member) => (
									<Badge
										key={member.id}
										color="gray"
										size="xs"
										variant="outline"
									>
										{member.name
											? `${member.name} · ${member.email}`
											: member.email}
									</Badge>
								))}
							</Group>
						</Box>
					)}
				</Stack>
			</Box>

			{data.provisioned &&
				(() => {
					const needle = inventorySearch.trim().toLowerCase();
					const totalInventoryCount =
						data.projects.length + data.conversations.length;

					const filteredProjects = data.projects.filter(
						(project) =>
							!needle ||
							project.name.toLowerCase().includes(needle) ||
							(project.kind ?? "").toLowerCase().includes(needle),
					);
					const pinnedProjects = filteredProjects.filter(
						(project) =>
							Boolean(project.pinned_room_item_id) ||
							pinnedTargetIds.has(project.id),
					);
					const unpinnedProjects = filteredProjects.filter(
						(project) =>
							!project.pinned_room_item_id && !pinnedTargetIds.has(project.id),
					);
					const visibleProjects =
						showAllProjects || needle
							? [...pinnedProjects, ...unpinnedProjects]
							: [
									...pinnedProjects,
									...unpinnedProjects.slice(0, INVENTORY_PREVIEW_LIMIT),
								];
					const hiddenProjectsCount =
						filteredProjects.length - visibleProjects.length;

					const filteredConversations = data.conversations.filter(
						(conv) =>
							!needle ||
							conv.title.toLowerCase().includes(needle) ||
							(conv.project_name ?? "").toLowerCase().includes(needle),
					);
					const pinnedConversations = filteredConversations.filter(
						(conv) =>
							Boolean(conv.pinned_room_item_id) || pinnedTargetIds.has(conv.id),
					);
					const unpinnedConversations = filteredConversations.filter(
						(conv) =>
							!conv.pinned_room_item_id && !pinnedTargetIds.has(conv.id),
					);
					const visibleConversations =
						showAllConversations || needle
							? [...pinnedConversations, ...unpinnedConversations]
							: [
									...pinnedConversations,
									...unpinnedConversations.slice(0, INVENTORY_PREVIEW_LIMIT),
								];
					const hiddenConversationsCount =
						filteredConversations.length - visibleConversations.length;

					return (
						<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
							<Stack gap="md">
								<Group
									justify="space-between"
									align="center"
									gap="sm"
									wrap="wrap"
								>
									<Group gap="sm" align="baseline">
										<Title order={5}>
											<Trans>Workspace inventory</Trans>
										</Title>
										<Text size="xs" c="dimmed">
											<Trans>
												{data.projects.length} projects ·{" "}
												{data.conversations.length} call transcripts
											</Trans>
										</Text>
									</Group>
									{totalInventoryCount > INVENTORY_PREVIEW_LIMIT && (
										<TextInput
											size="xs"
											w={{ base: "100%", sm: 240 }}
											value={inventorySearch}
											onChange={(e) =>
												setInventorySearch(e.currentTarget.value)
											}
											placeholder={t`Filter projects or transcripts`}
											aria-label={t`Filter workspace inventory`}
											leftSection={<MagnifyingGlass size={16} weight="light" />}
										/>
									)}
								</Group>

								<Stack gap="xs">
									<Text size="xs" c="dimmed">
										<Trans>Projects and demos</Trans>
									</Text>
									{data.projects.length === 0 ? (
										<Text size="sm" c="dimmed">
											<Trans>No projects in this shared workspace yet.</Trans>
										</Text>
									) : visibleProjects.length === 0 ? (
										<Text size="sm" c="dimmed">
											<Trans>No projects match this filter.</Trans>
										</Text>
									) : (
										<Stack gap={0}>
											{visibleProjects.map((project) => {
												const isPinned =
													Boolean(project.pinned_room_item_id) ||
													pinnedTargetIds.has(project.id);
												return (
													<Box
														key={project.id}
														py="xs"
														style={{
															borderTop: "1px solid var(--border-subtle)",
														}}
													>
														<Group
															justify="space-between"
															align="center"
															gap="sm"
															wrap="nowrap"
														>
															<Group
																gap="xs"
																wrap="nowrap"
																style={{ minWidth: 0 }}
															>
																<Folders
																	size={16}
																	weight="light"
																	style={{ flexShrink: 0 }}
																/>
																<Stack gap={0} style={{ minWidth: 0 }}>
																	<Text size="sm" truncate>
																		<b>{project.name}</b>
																	</Text>
																	<Text size="xs" c="dimmed" truncate>
																		{project.kind ?? "Workspace project"} ·{" "}
																		{project.conversation_count} conversations
																	</Text>
																</Stack>
															</Group>

															<Group
																gap="xs"
																wrap="nowrap"
																style={{ flexShrink: 0 }}
															>
																{isPinned ? (
																	<Badge
																		color="green"
																		size="xs"
																		variant="outline"
																	>
																		<Trans>In data room</Trans>
																	</Badge>
																) : (
																	canEdit && (
																		<Button
																			size="xs"
																			variant="subtle"
																			loading={createRoomItemMutation.isPending}
																			leftSection={
																				<PushPin size={16} weight="light" />
																			}
																			onClick={() =>
																				void handlePinProject(project)
																			}
																		>
																			<Trans>Pin to data room</Trans>
																		</Button>
																	)
																)}
															</Group>
														</Group>
													</Box>
												);
											})}
											{!needle &&
												(hiddenProjectsCount > 0 ||
													(showAllProjects &&
														unpinnedProjects.length >
															INVENTORY_PREVIEW_LIMIT)) && (
													<Box
														pt="xs"
														style={{
															borderTop: "1px solid var(--border-subtle)",
														}}
													>
														<Button
															size="xs"
															variant="subtle"
															onClick={() =>
																setShowAllProjects((prev) => !prev)
															}
														>
															{showAllProjects ? (
																<Trans>Show fewer projects</Trans>
															) : (
																<Trans>
																	Show {hiddenProjectsCount} more projects
																</Trans>
															)}
														</Button>
													</Box>
												)}
										</Stack>
									)}
								</Stack>

								<Box
									pt="sm"
									style={{ borderTop: "1px solid var(--border-subtle)" }}
								>
									<Stack gap="xs">
										<Text size="xs" c="dimmed">
											<Trans>Shared call recordings and transcripts</Trans>
										</Text>
										{data.conversations.length === 0 ? (
											<Text size="sm" c="dimmed">
												<Trans>No shared call recordings yet.</Trans>
											</Text>
										) : visibleConversations.length === 0 ? (
											<Text size="sm" c="dimmed">
												<Trans>No transcripts match this filter.</Trans>
											</Text>
										) : (
											<Stack gap={0}>
												{visibleConversations.map((conv) => {
													const isPinned =
														Boolean(conv.pinned_room_item_id) ||
														pinnedTargetIds.has(conv.id);
													const dur = formatDuration(conv.duration_seconds);
													return (
														<Box
															key={conv.id}
															py="xs"
															style={{
																borderTop: "1px solid var(--border-subtle)",
															}}
														>
															<Group
																justify="space-between"
																align="center"
																gap="sm"
																wrap="nowrap"
															>
																<Group
																	gap="xs"
																	wrap="nowrap"
																	style={{ minWidth: 0 }}
																>
																	<Microphone
																		size={16}
																		weight="light"
																		style={{ flexShrink: 0 }}
																	/>
																	<Stack gap={0} style={{ minWidth: 0 }}>
																		<Text size="sm" truncate>
																			<b>{conv.title}</b>
																		</Text>
																		<Text size="xs" c="dimmed" truncate>
																			{[
																				conv.project_name,
																				dur,
																				conv.has_transcript
																					? t`Transcript ready`
																					: null,
																				conv.recorded_at
																					? formatDateTimeShort(
																							conv.recorded_at,
																						)
																					: null,
																			]
																				.filter(Boolean)
																				.join(" · ")}
																		</Text>
																	</Stack>
																</Group>

																<Group
																	gap="xs"
																	wrap="nowrap"
																	style={{ flexShrink: 0 }}
																>
																	{isPinned ? (
																		<Badge
																			color="green"
																			size="xs"
																			variant="outline"
																		>
																			<Trans>In data room</Trans>
																		</Badge>
																	) : (
																		canEdit && (
																			<Button
																				size="xs"
																				variant="subtle"
																				loading={
																					createRoomItemMutation.isPending
																				}
																				leftSection={
																					<PushPin size={16} weight="light" />
																				}
																				onClick={() =>
																					void handlePinConversation(conv)
																				}
																			>
																				<Trans>Pin to data room</Trans>
																			</Button>
																		)
																	)}
																</Group>
															</Group>
														</Box>
													);
												})}
												{!needle &&
													(hiddenConversationsCount > 0 ||
														(showAllConversations &&
															unpinnedConversations.length >
																INVENTORY_PREVIEW_LIMIT)) && (
														<Box
															pt="xs"
															style={{
																borderTop: "1px solid var(--border-subtle)",
															}}
														>
															<Button
																size="xs"
																variant="subtle"
																onClick={() =>
																	setShowAllConversations((prev) => !prev)
																}
															>
																{showAllConversations ? (
																	<Trans>Show fewer transcripts</Trans>
																) : (
																	<Trans>
																		Show {hiddenConversationsCount} more
																		transcripts
																	</Trans>
																)}
															</Button>
														</Box>
													)}
											</Stack>
										)}
									</Stack>
								</Box>
							</Stack>
						</Box>
					);
				})()}

			<Box p="md" style={{ border: "1px solid var(--border-subtle)" }}>
				<Stack gap="sm">
					<Group justify="space-between" align="center" gap="sm">
						<Stack gap={0}>
							<Title order={5}>
								<Trans>Sales data room</Trans>
							</Title>
							<Text size="xs" c="dimmed">
								<Trans>
									Curated client-facing demos, transcripts, documents, links,
									and checklists.
								</Trans>
							</Text>
						</Stack>
						{canEdit && (
							<Button
								size="xs"
								leftSection={<Plus size={16} weight="light" />}
								onClick={() => setAddItemModalOpen(true)}
							>
								<Trans>Add room item</Trans>
							</Button>
						)}
					</Group>

					{sortedRoomItems.length === 0 ? (
						<Box
							py="md"
							style={{ borderTop: "1px solid var(--border-subtle)" }}
						>
							<Text size="sm" c="dimmed">
								<Trans>
									No items in this data room yet. Pin a workspace project or
									call transcript above, or add a custom item.
								</Trans>
							</Text>
						</Box>
					) : (
						<Stack gap={0}>
							{sortedRoomItems.map((item, idx) => {
								const canMoveUp =
									idx > 0 && sortedRoomItems[idx - 1].pinned === item.pinned;
								const canMoveDown =
									idx < sortedRoomItems.length - 1 &&
									sortedRoomItems[idx + 1].pinned === item.pinned;
								return (
									<Box
										key={item.id}
										py="sm"
										data-testid={`room-item-${item.id}`}
										style={{ borderTop: "1px solid var(--border-subtle)" }}
									>
										<Group
											justify="space-between"
											align="flex-start"
											gap="sm"
											wrap="nowrap"
										>
											<Group gap="xs" align="flex-start" wrap="nowrap">
												<Box pt={4}>
													<RoomKindIcon kind={item.kind} />
												</Box>
												<Stack gap={4}>
													<Group gap="xs" wrap="wrap">
														<Text size="sm">
															<b>{item.title}</b>
														</Text>
														<Badge color="gray" size="xs" variant="outline">
															{getRoomItemKindLabel(item.kind)}
														</Badge>
														{item.pinned && (
															<Badge
																color="limeYellow"
																size="xs"
																variant="outline"
															>
																<Trans>Pinned</Trans>
															</Badge>
														)}
														{!item.visible_to_client && (
															<Badge color="gray" size="xs" variant="outline">
																<Trans>Staff only</Trans>
															</Badge>
														)}
													</Group>
													{item.description && (
														<Text size="xs" c="dimmed">
															{item.description}
														</Text>
													)}
													<Group gap="sm" wrap="wrap">
														<Text
															size="xs"
															c="dimmed"
															style={{ fontVariantNumeric: "tabular-nums" }}
														>
															{item.view_count === 1 ? (
																<Trans>{item.view_count} view</Trans>
															) : (
																<Trans>{item.view_count} views</Trans>
															)}
														</Text>
														{item.last_viewed_by_email && (
															<Text size="xs" c="dimmed">
																<Trans>
																	Last viewed by {item.last_viewed_by_email}
																</Trans>
															</Text>
														)}
														{item.last_viewed_at && (
															<Text size="xs" c="dimmed">
																{formatDateTimeShort(item.last_viewed_at)}
															</Text>
														)}
														{item.external_url && (
															<Anchor
																href={item.external_url}
																target="_blank"
																rel="noreferrer"
																size="xs"
																c="primary"
															>
																<Trans>Open link</Trans>
															</Anchor>
														)}
													</Group>
												</Stack>
											</Group>

											{canEdit && (
												<Group gap={4} wrap="nowrap">
													<ActionIcon
														variant="subtle"
														color="gray"
														size="sm"
														disabled={
															!canMoveUp || updateRoomItemMutation.isPending
														}
														aria-label={t`Move ${item.title} up`}
														onClick={() => handleMoveItem(item, "up")}
													>
														<ArrowUp size={16} weight="light" />
													</ActionIcon>
													<ActionIcon
														variant="subtle"
														color="gray"
														size="sm"
														disabled={
															!canMoveDown || updateRoomItemMutation.isPending
														}
														aria-label={t`Move ${item.title} down`}
														onClick={() => handleMoveItem(item, "down")}
													>
														<ArrowDown size={16} weight="light" />
													</ActionIcon>
													<ActionIcon
														variant="subtle"
														color={item.visible_to_client ? "primary" : "gray"}
														size="sm"
														aria-label={
															item.visible_to_client
																? t`Hide ${item.title} from client`
																: t`Show ${item.title} to client`
														}
														onClick={() => handleToggleVisible(item)}
													>
														{item.visible_to_client ? (
															<Eye size={16} weight="light" />
														) : (
															<EyeSlash size={16} weight="light" />
														)}
													</ActionIcon>
													<ActionIcon
														variant="subtle"
														color={item.pinned ? "primary" : "gray"}
														size="sm"
														aria-label={
															item.pinned
																? t`Unpin ${item.title}`
																: t`Pin ${item.title}`
														}
														onClick={() => handleTogglePinned(item)}
													>
														<PushPin size={16} weight="light" />
													</ActionIcon>
													<ActionIcon
														variant="subtle"
														color="gray"
														size="sm"
														aria-label={t`Remove ${item.title}`}
														onClick={() => handleDeleteItem(item)}
													>
														<Trash size={16} weight="light" />
													</ActionIcon>
												</Group>
											)}
										</Group>
									</Box>
								);
							})}
						</Stack>
					)}
				</Stack>
			</Box>

			<Box
				p="md"
				style={{ border: "1px solid var(--border-subtle)", minWidth: 0 }}
			>
				<Stack gap="sm">
					<Group justify="space-between" align="center" gap="sm">
						<Title order={5}>
							<Trans>Viewer engagement log</Trans>
						</Title>
						<Text
							size="xs"
							c="dimmed"
							style={{ fontVariantNumeric: "tabular-nums" }}
						>
							{latestEvent?.viewer_email ? (
								<Trans>
									{data.total_views} total views · Latest:{" "}
									{latestEvent.viewer_email}
								</Trans>
							) : (
								<Trans>{data.total_views} total views</Trans>
							)}
						</Text>
					</Group>

					{data.view_events.length === 0 ? (
						<Text size="sm" c="dimmed">
							<Trans>No client views recorded yet.</Trans>
						</Text>
					) : (
						<StaffDataView
							objectKey="data_room_view_events"
							urlNamespace="room_views"
							rows={data.view_events.slice(0, 20)}
							columns={viewEventColumns}
							getRowId={(ev) => ev.id}
							enableRemoteViews={false}
							enableCsvExport
							searchPlaceholder={t`Search viewers or items...`}
							emptyTitle={t`No client views`}
							emptyDescription={t`Client view events for this data room will appear here.`}
						/>
					)}
				</Stack>
			</Box>

			<OrgRoomCuration orgId={orgId} />

			<Modal
				opened={inviteModalOpen}
				onClose={() => setInviteModalOpen(false)}
				title={t`Invite client observer`}
			>
				<Stack gap="md">
					<Text size="xs" c="dimmed">
						<Trans>
							Invite a stakeholder from {resolvedOrgName} into {workspaceTitle}.
						</Trans>
					</Text>
					<TextInput
						label={t`Email address`}
						placeholder="name@organisation.nl"
						required
						size="sm"
						value={inviteEmail}
						onChange={(e) => setInviteEmail(e.currentTarget.value)}
					/>
					<TextInput
						label={t`Full name (optional)`}
						placeholder="Sanne de Vries"
						size="sm"
						value={inviteName}
						onChange={(e) => setInviteName(e.currentTarget.value)}
					/>
					<Select
						label={t`Workspace role`}
						data={[
							{ label: t`Client observer`, value: "observer" },
							{ label: t`Member`, value: "member" },
						]}
						size="sm"
						value={inviteRole}
						onChange={(val) => {
							if (val === "observer" || val === "member") {
								setInviteRole(val);
							}
						}}
					/>
					<Group gap="sm">
						<Button
							size="sm"
							variant="filled"
							disabled={inviteEmail.trim().length === 0}
							loading={inviteMutation.isPending}
							onClick={() => void handleInviteMember()}
						>
							<Trans>Send invitation</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setInviteModalOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>

			<Modal
				opened={addItemModalOpen}
				onClose={() => setAddItemModalOpen(false)}
				title={t`Add room item`}
			>
				<Stack gap="md">
					<Select
						label={t`Item type`}
						data={[
							{ label: t`Project`, value: "project" },
							{ label: t`Conversation`, value: "conversation" },
							{ label: t`Document`, value: "document" },
							{ label: t`Link`, value: "link" },
							{ label: t`Checklist`, value: "checklist" },
						]}
						size="sm"
						value={itemKind}
						onChange={(val) => {
							if (
								val === "project" ||
								val === "conversation" ||
								val === "document" ||
								val === "link" ||
								val === "checklist"
							) {
								setItemKind(val);
							}
						}}
					/>
					<TextInput
						label={t`Title`}
						placeholder={t`For example: Security and ISO 27001 pack`}
						required
						size="sm"
						value={itemTitle}
						onChange={(e) => setItemTitle(e.currentTarget.value)}
					/>
					<Textarea
						label={t`Description`}
						placeholder={t`Short context shown to the client`}
						size="sm"
						minRows={2}
						value={itemDescription}
						onChange={(e) => setItemDescription(e.currentTarget.value)}
					/>
					{itemKind === "link" || itemKind === "document" ? (
						<TextInput
							label={t`External URL`}
							placeholder="https://..."
							size="sm"
							value={itemExternalUrl}
							onChange={(e) => setItemExternalUrl(e.currentTarget.value)}
						/>
					) : null}
					{itemKind === "project" ||
					itemKind === "conversation" ||
					itemKind === "document" ? (
						<TextInput
							label={t`Target record ID (optional)`}
							placeholder={t`UUID of project, conversation, or document`}
							size="sm"
							value={itemTargetId}
							onChange={(e) => setItemTargetId(e.currentTarget.value)}
						/>
					) : null}
					<Checkbox
						label={t`Visible to client`}
						size="sm"
						checked={itemVisibleToClient}
						onChange={(e) => setItemVisibleToClient(e.currentTarget.checked)}
					/>
					<Checkbox
						label={t`Pin to top of data room`}
						size="sm"
						checked={itemPinned}
						onChange={(e) => setItemPinned(e.currentTarget.checked)}
					/>
					<Group gap="sm">
						<Button
							size="sm"
							variant="filled"
							disabled={itemTitle.trim().length === 0}
							loading={createRoomItemMutation.isPending}
							onClick={() => void handleAddRoomItem()}
						>
							<Trans>Add item</Trans>
						</Button>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							onClick={() => setAddItemModalOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Stack>
	);
}
