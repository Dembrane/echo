import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Group,
	Paper,
	Stack,
	Text,
	Tooltip,
} from "@mantine/core";
import {
	ArrowSquareOutIcon,
	ChatCircleTextIcon,
	EyeIcon,
	LinkSimpleIcon,
	PenNibIcon,
	PrinterIcon,
} from "@phosphor-icons/react";
import { I18nLink } from "@/components/common/i18nLink";
import {
	type DataRoomResource,
	type ResourceLocale,
	resourcePrintUrl,
	type SeenBy,
} from "./api";
import { formatDate, initials, RESOURCE_TYPES, statusChip } from "./personas";

const SEEN_MAX = 5;

/** Colleagues who opened a document: square monograms, the rest as a quiet count. */
export function SeenByStrip({ seenBy }: { seenBy: SeenBy[] }) {
	if (seenBy.length === 0) return null;
	const shown = seenBy.slice(0, SEEN_MAX);
	return (
		<Group gap={4} wrap="nowrap" data-testid="seen-by">
			<Text size="xs" c="dimmed" mr={4}>
				<Trans>Seen by</Trans>
			</Text>
			{shown.map((person) => {
				const who = person.name || person.email;
				return (
					<Tooltip
						key={person.email}
						label={t`${who} · opened ${formatDate(person.last_opened_at)}`}
					>
						<Box
							tabIndex={0}
							aria-label={t`${who} · opened ${formatDate(person.last_opened_at)}`}
							style={{
								alignItems: "center",
								background: "var(--app-action-tint)",
								color: "var(--app-action)",
								display: "flex",
								height: 28,
								justifyContent: "center",
								width: 28,
							}}
						>
							<Text span size="xs" lh={1} c="var(--app-action)">
								{initials(person.name, person.email)}
							</Text>
						</Box>
					</Tooltip>
				);
			})}
			{seenBy.length > SEEN_MAX && (
				<Text size="xs" c="dimmed">
					+{seenBy.length - SEEN_MAX}
				</Text>
			)}
		</Group>
	);
}

/** "v3.1 · Effective 11 Dec 2026 · Commit 75c1bda · 4 min read" */
export const provenanceLine = (r: {
	version: string | null;
	effective_date: string | null;
	git_commit_sha: string | null;
	read_minutes?: number | null;
}) =>
	[
		r.version ? `v${r.version.replace(/^v/, "")}` : null,
		r.effective_date ? t`Effective ${formatDate(r.effective_date)}` : null,
		r.git_commit_sha ? t`Commit ${r.git_commit_sha.slice(0, 7)}` : null,
		r.read_minutes ? t`${r.read_minutes} min read` : null,
	]
		.filter(Boolean)
		.join(" · ");

export function RoomResourceCard({
	orgId,
	resource,
	locale,
	quiet = false,
	onRead,
	onInspectDetails,
	onShare,
	onAsk,
}: {
	orgId: string;
	resource: DataRoomResource;
	locale: ResourceLocale;
	quiet?: boolean;
	onRead: (resource: DataRoomResource) => void;
	onInspectDetails?: (resource: DataRoomResource) => void;
	onShare: (resource: DataRoomResource) => void;
	onAsk: (resource: DataRoomResource) => void;
}) {
	const type =
		RESOURCE_TYPES[resource.resource_type] ?? RESOURCE_TYPES.template;
	const status = statusChip(resource.status);
	const provenance = provenanceLine(resource);
	const unsigned = resource.requires_signature && resource.status !== "signed";

	const primary =
		unsigned && resource.sign_url ? (
			resource.sign_url.startsWith("/") ? (
				<Button
					size="xs"
					component={I18nLink}
					to={resource.sign_url}
					leftSection={<PenNibIcon size={16} weight="light" />}
				>
					<Trans>Review and sign</Trans>
				</Button>
			) : (
				<Button
					size="xs"
					component="a"
					href={resource.sign_url}
					leftSection={<PenNibIcon size={16} weight="light" />}
				>
					<Trans>Review and sign</Trans>
				</Button>
			)
		) : resource.slug ? (
			<Button
				size="xs"
				onClick={() => onRead(resource)}
				leftSection={<EyeIcon size={16} weight="light" />}
			>
				<Trans>Read</Trans>
			</Button>
		) : resource.external_url ? (
			<Button
				size="xs"
				component="a"
				href={resource.external_url}
				target="_blank"
				rel="noopener noreferrer"
				leftSection={<ArrowSquareOutIcon size={16} weight="light" />}
			>
				{resource.entry_kind === "room_item" ? (
					<Trans>Open workspace</Trans>
				) : (
					<Trans>Open</Trans>
				)}
			</Button>
		) : onInspectDetails ? (
			<Button
				size="xs"
				variant="default"
				onClick={() => onInspectDetails(resource)}
				leftSection={<EyeIcon size={16} weight="light" />}
			>
				<Trans>View details</Trans>
			</Button>
		) : null;

	return (
		<Paper
			component="article"
			p="md"
			bg="var(--app-surface)"
			h="100%"
			data-testid="room-resource-card"
			data-resource-id={resource.id}
		>
			<Stack gap="sm" h="100%">
				<Group justify="space-between" align="flex-start" wrap="nowrap">
					<Group gap="sm" wrap="nowrap">
						<Box
							aria-hidden
							style={{
								alignItems: "center",
								background: type.tint,
								color: "var(--app-text)",
								display: "flex",
								flexShrink: 0,
								height: 36,
								justifyContent: "center",
								width: 36,
							}}
						>
							<type.Icon size={20} weight="light" />
						</Box>
						<Badge color={type.badgeColor}>{type.label()}</Badge>
					</Group>
					<Badge color={status.color}>{status.label}</Badge>
				</Group>

				<Stack gap={4}>
					<Text size={quiet ? "md" : "lg"}>{resource.title}</Text>
					{resource.summary && (
						<Text size="sm" c="dimmed" lineClamp={2}>
							{resource.summary}
						</Text>
					)}
				</Stack>

				{resource.staff_note && (
					<Text
						size="sm"
						fs="italic"
						px="sm"
						py="xs"
						style={{ borderLeft: "var(--app-stroke) solid var(--app-action)" }}
					>
						{resource.staff_note}
					</Text>
				)}

				{provenance && (
					<Text size="xs" c="dimmed">
						{provenance}
					</Text>
				)}

				<SeenByStrip seenBy={resource.seen_by} />

				<Group
					gap="xs"
					mt="auto"
					pt="sm"
					justify="space-between"
					wrap="nowrap"
					style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
				>
					<Group gap="xs" wrap="wrap">
						{primary}
						{resource.slug &&
							(resource.may_download ? (
								<Button
									size="xs"
									variant="subtle"
									component="a"
									href={resourcePrintUrl(orgId, resource.slug, locale)}
									target="_blank"
									rel="noopener noreferrer"
									leftSection={<PrinterIcon size={16} weight="light" />}
								>
									<Trans>Print / PDF</Trans>
								</Button>
							) : (
								<Tooltip label={t`Download available once signed`}>
									<Button
										size="xs"
										variant="subtle"
										data-disabled
										onClick={(e) => e.preventDefault()}
										leftSection={<PrinterIcon size={16} weight="light" />}
									>
										<Trans>Print / PDF</Trans>
									</Button>
								</Tooltip>
							))}
						{resource.slug && resource.may_share_link && (
							<Button
								size="xs"
								variant="subtle"
								onClick={() => onShare(resource)}
								leftSection={<LinkSimpleIcon size={16} weight="light" />}
							>
								<Trans>Share link</Trans>
							</Button>
						)}
					</Group>
					<Tooltip label={t`Ask a question about this document`}>
						<ActionIcon
							onClick={() => onAsk(resource)}
							aria-label={t`Ask a question about this document`}
						>
							<ChatCircleTextIcon size={20} weight="light" />
						</ActionIcon>
					</Tooltip>
				</Group>
			</Stack>
		</Paper>
	);
}
