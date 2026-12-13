import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	Group,
	Modal,
	Select,
	SimpleGrid,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { CheckCircle, Plus, Prohibit, Warning } from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import {
	type InAppAnnouncementDto,
	type InAppAnnouncementLevel,
	useInAppAnnouncements,
	usePublishInAppAnnouncement,
	useUpdateInAppAnnouncementExpiry,
} from "@/features/staff/communications/api";
import {
	InAppAnnouncementLevelBadge,
	NO_TRUNCATE_BADGE_STYLES,
} from "@/features/staff/communications/labels";
import { StaffPageHeader } from "@/features/staff/shell";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	DateCell,
	EmptyCell,
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";

export interface InAppBannersObjectPageProps {
	readonly embedded?: boolean;
	readonly createModalOpen?: boolean;
	readonly onOpenCreateModal?: () => void;
	readonly onCloseCreateModal?: () => void;
	readonly hideEmbeddedPrimaryAction?: boolean;
}

interface BannerObjectRow extends InAppAnnouncementDto {
	banner_status: "active" | "retired";
	display_title: string;
}

const LEVEL_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Info", value: "info" },
	{ color: "red", label: "Urgent", value: "urgent" },
];

const STATUS_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Active", value: "active" },
	{ color: "gray", label: "Retired", value: "retired" },
];

function parseBannerExpiry(expiresAt: string | null): Date | null {
	if (!expiresAt) return null;
	const normalized =
		expiresAt.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(expiresAt)
			? expiresAt
			: `${expiresAt}Z`;
	const d = new Date(normalized);
	return Number.isNaN(d.getTime()) ? null : d;
}

export function isBannerActive(
	announcement: InAppAnnouncementDto,
	nowMs = Date.now(),
): boolean {
	const expiry = parseBannerExpiry(announcement.expires_at);
	if (!expiry) return true;
	return expiry.getTime() > nowMs;
}

function getBannerTitle(announcement: InAppAnnouncementDto): string {
	const en = announcement.translations.find((tr) =>
		tr.languages_code.toLowerCase().startsWith("en"),
	);
	const nl = announcement.translations.find((tr) =>
		tr.languages_code.toLowerCase().startsWith("nl"),
	);
	return (
		en?.title ?? nl?.title ?? announcement.translations[0]?.title ?? t`Untitled`
	);
}

function defaultExpiryLocalInput(): string {
	const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function InAppBannersObjectPage({
	embedded = false,
	createModalOpen,
	onOpenCreateModal,
	onCloseCreateModal,
	hideEmbeddedPrimaryAction = false,
}: InAppBannersObjectPageProps) {
	const { write: canPublish } = useStaffGrant("staff:announcements");
	const announcementsQuery = useInAppAnnouncements(true);
	const retireMutation = useUpdateInAppAnnouncementExpiry();

	const [internalModalOpen, setInternalModalOpen] = useState(false);
	const [retireError, setRetireError] = useState<string | null>(null);
	const [retiringId, setRetiringId] = useState<string | null>(null);
	const [successMsg, setSuccessMsg] = useState<string | null>(null);

	const modalOpened =
		createModalOpen !== undefined ? createModalOpen : internalModalOpen;
	const openModal = () => {
		setSuccessMsg(null);
		if (onOpenCreateModal) {
			onOpenCreateModal();
		} else {
			setInternalModalOpen(true);
		}
	};
	const closeModal = () => {
		if (onCloseCreateModal) {
			onCloseCreateModal();
		} else {
			setInternalModalOpen(false);
		}
	};

	const rows = useMemo<BannerObjectRow[]>(() => {
		const list = Array.isArray(announcementsQuery.data)
			? announcementsQuery.data
			: [];
		return list.map((item) => ({
			...item,
			banner_status: isBannerActive(item) ? "active" : "retired",
			display_title: getBannerTitle(item),
		}));
	}, [announcementsQuery.data]);

	const handleRetire = useCallback(
		async (id: string) => {
			setRetireError(null);
			setSuccessMsg(null);
			setRetiringId(id);
			try {
				await retireMutation.mutateAsync({
					expiresAt: new Date(Date.now() - 60_000).toISOString(),
					id,
				});
				setSuccessMsg(
					t`Banner retired. Users will no longer see it in their in-app inbox.`,
				);
			} catch (err) {
				setRetireError(
					err instanceof Error ? err.message : t`Could not retire this banner.`,
				);
			} finally {
				setRetiringId(null);
			}
		},
		[retireMutation],
	);

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "status", operator: "eq", value: "active" }],
				id: "active",
				name: t`Active`,
			},
			{
				filters: [{ field: "level", operator: "eq", value: "urgent" }],
				id: "urgent",
				name: t`Urgent`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "retired" }],
				id: "retired",
				name: t`Retired`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<BannerObjectRow>[]>(
		() => [
			{
				accessor: (row) => row.display_title,
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Title`,
				minWidth: 240,
				render: (row) => (
					<Text size="sm" truncate>
						{row.display_title}
					</Text>
				),
				width: 300,
			},
			{
				accessor: (row) => row.level,
				groupable: true,
				id: "level",
				kind: "select",
				label: t`Level`,
				options: LEVEL_OPTIONS,
				render: (row) => <InAppAnnouncementLevelBadge level={row.level} />,
				width: 110,
			},
			{
				accessor: (row) => row.banner_status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) =>
					row.banner_status === "active" ? (
						<Badge
							size="sm"
							color="green"
							variant="outline"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>Active</Trans>
						</Badge>
					) : (
						<Badge
							size="sm"
							color="gray"
							variant="outline"
							styles={NO_TRUNCATE_BADGE_STYLES}
						>
							<Trans>Retired</Trans>
						</Badge>
					),
				width: 110,
			},
			{
				accessor: (row) => row.created_at,
				id: "starts",
				kind: "date",
				label: t`Starts`,
				render: (row) => <DateCell value={row.created_at} />,
				width: 140,
			},
			{
				accessor: (row) => row.expires_at,
				deadline: true,
				id: "ends",
				kind: "date",
				label: t`Ends`,
				render: (row) =>
					row.expires_at ? (
						<DateCell value={row.expires_at} deadline />
					) : (
						<Text size="xs" c="dimmed">
							<Trans>No expiry</Trans>
						</Text>
					),
				width: 140,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (row) =>
					canPublish && row.banner_status === "active" ? (
						<Button
							size="compact-xs"
							variant="default"
							color="red"
							leftSection={<Prohibit size={16} weight="light" />}
							loading={retiringId === row.id}
							onClick={(event) => {
								event.stopPropagation();
								void handleRetire(row.id);
							}}
						>
							<Trans>Retire now</Trans>
						</Button>
					) : (
						<EmptyCell />
					),
				sortable: false,
				width: 130,
			},
		],
		[canPublish, retiringId, handleRetire],
	);

	const newBannerButton = canPublish && (
		<Button
			size="sm"
			variant="filled"
			leftSection={<Plus size={16} weight="light" />}
			onClick={openModal}
		>
			<Trans>New in-app banner</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`In-app banners`}
					description={t`Bilingual notices published to every user's in-app inbox until expiry or retirement.`}
					primaryAction={newBannerButton}
				/>
			) : null}

			{retireError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					{retireError}
				</Alert>
			) : null}

			{successMsg ? (
				<Alert
					color="green"
					variant="outline"
					icon={<CheckCircle size={16} weight="light" />}
				>
					{successMsg}
				</Alert>
			) : null}

			{announcementsQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load in-app banners.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="in_app_banner"
				urlNamespace={embedded ? "in_app_banners" : undefined}
				rows={rows}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={announcementsQuery.isLoading}
				primaryAction={
					embedded && !hideEmbeddedPrimaryAction ? newBannerButton : undefined
				}
				searchPlaceholder={t`Search banners by title`}
				csvFilename="in-app-banners.csv"
				emptyTitle={t`No in-app banners yet`}
				emptyDescription={t`Publish an in-app banner to notify users inside dembrane.`}
			/>

			<PublishBannerModal
				opened={canPublish && modalOpened}
				onClose={closeModal}
				onPublished={() => {
					closeModal();
					setSuccessMsg(t`In-app banner published to user inboxes.`);
				}}
			/>
		</Stack>
	);
}

function PublishBannerModal({
	opened,
	onClose,
	onPublished,
}: {
	readonly opened: boolean;
	readonly onClose: () => void;
	readonly onPublished: () => void;
}) {
	const publishMutation = usePublishInAppAnnouncement();
	const [level, setLevel] = useState<InAppAnnouncementLevel>("info");
	const [expiresAtInput, setExpiresAtInput] = useState(defaultExpiryLocalInput);
	const [enTitle, setEnTitle] = useState("");
	const [enMessage, setEnMessage] = useState("");
	const [nlTitle, setNlTitle] = useState("");
	const [nlMessage, setNlMessage] = useState("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const resetAndClose = () => {
		setErrorMsg(null);
		onClose();
	};

	const handleSubmit = async () => {
		setErrorMsg(null);
		if (!enTitle.trim() || !enMessage.trim()) {
			setErrorMsg(
				t`English title and message are required as the fallback language.`,
			);
			return;
		}
		const hasAnyNl = Boolean(nlTitle.trim() || nlMessage.trim());
		if (hasAnyNl && (!nlTitle.trim() || !nlMessage.trim())) {
			setErrorMsg(
				t`Provide both a Dutch title and message, or leave both blank for English only.`,
			);
			return;
		}
		const expiryDate = new Date(expiresAtInput);
		if (Number.isNaN(expiryDate.getTime()) || expiryDate <= new Date()) {
			setErrorMsg(t`Choose an expiry date and time in the future.`);
			return;
		}

		const translations: Array<{
			languages_code: string;
			title: string;
			message: string;
		}> = [
			{
				languages_code: "en-US",
				message: enMessage.trim(),
				title: enTitle.trim(),
			},
		];
		if (hasAnyNl) {
			translations.push({
				languages_code: "nl-NL",
				message: nlMessage.trim(),
				title: nlTitle.trim(),
			});
		}

		try {
			await publishMutation.mutateAsync({
				expires_at: expiryDate.toISOString(),
				level,
				translations,
			});
			setEnTitle("");
			setEnMessage("");
			setNlTitle("");
			setNlMessage("");
			setLevel("info");
			setExpiresAtInput(defaultExpiryLocalInput());
			onPublished();
		} catch (err) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: t`Could not publish in-app banner.`,
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={resetAndClose}
			title={t`Publish in-app banner`}
			size="lg"
		>
			<Stack gap="md">
				<Text size="sm" c="dimmed">
					<Trans>
						Publishes immediately to every user&apos;s in-app inbox until the
						expiry date, or until retired by staff.
					</Trans>
				</Text>

				<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
					<Select
						label={t`Severity level`}
						value={level}
						onChange={(v) => {
							if (v === "info" || v === "urgent") setLevel(v);
						}}
						data={[
							{ label: t`Info (standard notice)`, value: "info" },
							{ label: t`Urgent (highlighted banner)`, value: "urgent" },
						]}
					/>
					<TextInput
						label={t`Expires at (local time)`}
						type="datetime-local"
						value={expiresAtInput}
						onChange={(e) => setExpiresAtInput(e.currentTarget.value)}
					/>
				</SimpleGrid>

				<Stack gap="xs">
					<Text size="sm">
						<b>
							<Trans>English (en-US, required)</Trans>
						</b>
					</Text>
					<TextInput
						label={t`English title`}
						placeholder={t`Scheduled maintenance on Friday`}
						value={enTitle}
						onChange={(e) => setEnTitle(e.currentTarget.value)}
					/>
					<Textarea
						label={t`English message (Markdown)`}
						placeholder={t`Short announcement shown inside the in-app inbox.`}
						minRows={3}
						autosize
						value={enMessage}
						onChange={(e) => setEnMessage(e.currentTarget.value)}
					/>
				</Stack>

				<Stack gap="xs">
					<Text size="sm">
						<b>
							<Trans>Dutch (nl-NL, optional)</Trans>
						</b>
					</Text>
					<TextInput
						label={t`Dutch title`}
						placeholder={t`Gepland onderhoud op vrijdag`}
						value={nlTitle}
						onChange={(e) => setNlTitle(e.currentTarget.value)}
					/>
					<Textarea
						label={t`Dutch message (Markdown)`}
						placeholder={t`Korte melding zichtbaar in de in-app inbox.`}
						minRows={3}
						autosize
						value={nlMessage}
						onChange={(e) => setNlMessage(e.currentTarget.value)}
					/>
				</Stack>

				{errorMsg ? (
					<Alert color="red" variant="outline">
						{errorMsg}
					</Alert>
				) : null}

				<Group gap="sm">
					<Button
						variant="filled"
						loading={publishMutation.isPending}
						onClick={handleSubmit}
					>
						<Trans>Publish banner</Trans>
					</Button>
					<Button variant="default" onClick={resetAndClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
