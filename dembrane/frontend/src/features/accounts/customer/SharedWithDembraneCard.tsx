import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Stack,
	Text,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowRightIcon,
	ArrowSquareOutIcon,
	ArrowUpRightIcon,
	ChatTextIcon,
	CheckSquareIcon,
	FileTextIcon,
	FolderOpenIcon,
	LinkSimpleIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { apiUrl, FIXTURE_MODE } from "../api/client";
import { PageSection, Row, Rows } from "./PageSection";

type SharedRoomItemKind =
	| "project"
	| "conversation"
	| "document"
	| "link"
	| "checklist";

interface SharedWorkspaceLink {
	workspace_id: string;
	workspace_name: string;
	workspace_url: string | null;
	openable?: boolean;
	projects_count: number;
	conversations_count: number;
	created_at: string;
}

interface SharedRoomItem {
	id: string;
	org_id: string;
	deal_id: string | null;
	kind: SharedRoomItemKind;
	title: string;
	description: string | null;
	target_id: string | null;
	external_url: string | null;
	visible_to_client: boolean;
	pinned: boolean;
	position: number;
	view_count: number;
	created_at: string;
}

interface SharedRoomResponse {
	org_id: string;
	org_name: string;
	shared_workspace: SharedWorkspaceLink | null;
	items: SharedRoomItem[];
}

async function fetchSharedRoom(
	orgId: string,
): Promise<SharedRoomResponse | null> {
	if (FIXTURE_MODE) return null;
	const res = await fetch(
		apiUrl(`/api/v2/orgs/${encodeURIComponent(orgId)}/shared-room`),
		{ credentials: "include" },
	);
	if (!res.ok) return null;
	return (await res.json()) as SharedRoomResponse;
}

function recordSharedRoomItemView(orgId: string, itemId: string): void {
	if (FIXTURE_MODE) return;
	void fetch(
		apiUrl(
			`/api/v2/orgs/${encodeURIComponent(orgId)}/shared-room/items/${encodeURIComponent(itemId)}/view`,
		),
		{
			body: JSON.stringify({}),
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			keepalive: true,
			method: "POST",
		},
	).catch(() => {});
}

function itemKindIcon(kind: SharedRoomItemKind): ReactNode {
	switch (kind) {
		case "project":
			return <FolderOpenIcon size={16} weight="light" aria-hidden />;
		case "conversation":
			return <ChatTextIcon size={16} weight="light" aria-hidden />;
		case "document":
			return <FileTextIcon size={16} weight="light" aria-hidden />;
		case "checklist":
			return <CheckSquareIcon size={16} weight="light" aria-hidden />;
		case "link":
			return <LinkSimpleIcon size={16} weight="light" aria-hidden />;
	}
}

function itemKindLabel(kind: SharedRoomItemKind): ReactNode {
	switch (kind) {
		case "project":
			return <Trans>Project</Trans>;
		case "conversation":
			return <Trans>Call transcript</Trans>;
		case "document":
			return <Trans>Document</Trans>;
		case "checklist":
			return <Trans>Checklist</Trans>;
		case "link":
			return <Trans>Link</Trans>;
	}
}

function resolveItemDestination(
	orgId: string,
	item: SharedRoomItem,
	workspaceUrl: string | null,
): { external: true; href: string } | { external: false; to: string } | null {
	if (item.external_url) {
		return { external: true, href: item.external_url };
	}
	if (item.kind === "project" && item.target_id && workspaceUrl) {
		return {
			external: false,
			to: `${workspaceUrl}/projects/${item.target_id}`,
		};
	}
	if (item.kind === "conversation" && workspaceUrl) {
		return { external: false, to: workspaceUrl };
	}
	if (item.kind === "document" && item.target_id) {
		return {
			external: false,
			to: `/o/${orgId}/account/documents/${item.target_id}/sign`,
		};
	}
	return null;
}

/**
 * Customer-facing shared workspace and curated room items section.
 * Always offers the way into the organisation's sales data room (/o/:orgId/room); with no
 * openable shared workspace and no visible room items it shows one quiet line under it.
 */
export function SharedWithDembraneCard({ orgId }: { orgId: string }) {
	const { data } = useQuery({
		enabled: Boolean(orgId) && !FIXTURE_MODE,
		queryFn: () => fetchSharedRoom(orgId),
		queryKey: ["accounts", "shared-room", orgId] as const,
		retry: false,
	});

	if (!data) return null;

	const workspace = data.shared_workspace;
	const workspaceUrl =
		workspace && workspace.openable !== false ? workspace.workspace_url : null;
	const items = data.items ?? [];

	const workspaceAction = workspaceUrl ? (
		<Anchor
			component={I18nLink}
			to={workspaceUrl}
			size="sm"
			c="primary"
			data-testid="shared-room-open-workspace"
		>
			<Group gap={4} wrap="nowrap">
				<span>
					<Trans>Open shared workspace</Trans>
				</span>
				<ArrowUpRightIcon size={16} weight="light" aria-hidden />
			</Group>
		</Anchor>
	) : null;

	return (
		<PageSection
			title={<Trans>Shared with you by dembrane</Trans>}
			count={items.length > 0 ? items.length : undefined}
			action={
				<Group gap="md" wrap="wrap" justify="flex-end">
					{workspaceAction}
					<Button
						component={I18nLink}
						to={`/o/${orgId}/room`}
						size="xs"
						rightSection={<ArrowRightIcon size={16} weight="light" />}
						data-testid="shared-room-open-data-room"
					>
						<Trans>Open sales data room</Trans>
					</Button>
				</Group>
			}
			testId="shared-with-dembrane"
		>
			{items.length === 0 && !workspaceUrl ? (
				<Text size="sm" c="dimmed" py="sm">
					<Trans>
						The offer, privacy and security documents for your team, in one
						place.
					</Trans>
				</Text>
			) : items.length > 0 ? (
				<Rows>
					{items.map((item) => (
						<SharedRoomItemRow
							key={item.id}
							orgId={orgId}
							item={item}
							workspaceUrl={workspaceUrl}
						/>
					))}
				</Rows>
			) : (
				workspace && (
					<Rows>
						<Row testId="shared-room-workspace-summary">
							<Group
								justify="space-between"
								align="center"
								gap={16}
								wrap="nowrap"
							>
								<Stack gap={4}>
									<Text size="sm">{workspace.workspace_name}</Text>
									<Text size="xs" c="dimmed">
										<Trans>
											{workspace.projects_count} projects ·{" "}
											{workspace.conversations_count} conversations
										</Trans>
									</Text>
								</Stack>
							</Group>
						</Row>
					</Rows>
				)
			)}
		</PageSection>
	);
}

function SharedRoomItemRow({
	orgId,
	item,
	workspaceUrl,
}: {
	orgId: string;
	item: SharedRoomItem;
	workspaceUrl: string | null;
}) {
	const destination = resolveItemDestination(orgId, item, workspaceUrl);
	const onOpen = () => recordSharedRoomItemView(orgId, item.id);

	const content = (
		<Group
			justify="space-between"
			align="flex-start"
			gap={16}
			wrap="nowrap"
			w="100%"
		>
			<Group align="flex-start" gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
				<Text span c="dimmed" pt={4}>
					{itemKindIcon(item.kind)}
				</Text>
				<Stack gap={4} style={{ minWidth: 0 }}>
					<Text size="sm" c="primary">
						{item.title}
					</Text>
					{item.description && (
						<Text size="xs" c="dimmed">
							{item.description}
						</Text>
					)}
					<Text size="xs" c="dimmed">
						{itemKindLabel(item.kind)}
						{item.pinned ? ` · ${t`Pinned`}` : ""}
					</Text>
				</Stack>
			</Group>
			{destination && (
				<Text span c="dimmed" pt={4}>
					{destination.external ? (
						<ArrowSquareOutIcon size={16} weight="light" aria-hidden />
					) : (
						<ArrowUpRightIcon size={16} weight="light" aria-hidden />
					)}
				</Text>
			)}
		</Group>
	);

	return (
		<Row testId={`shared-room-item-${item.kind}`} data-item-id={item.id}>
			{destination?.external ? (
				<Anchor
					component="a"
					href={destination.href}
					target="_blank"
					rel="noopener noreferrer"
					underline="never"
					onClick={onOpen}
					style={{ display: "block", width: "100%" }}
					aria-label={item.title}
				>
					{content}
				</Anchor>
			) : destination ? (
				<Anchor
					component={I18nLink}
					to={destination.to}
					underline="never"
					onClick={onOpen}
					style={{ display: "block", width: "100%" }}
					aria-label={item.title}
				>
					{content}
				</Anchor>
			) : (
				<UnstyledButton
					type="button"
					onClick={onOpen}
					style={{ display: "block", textAlign: "left", width: "100%" }}
					aria-label={item.title}
				>
					{content}
				</UnstyledButton>
			)}
		</Row>
	);
}
