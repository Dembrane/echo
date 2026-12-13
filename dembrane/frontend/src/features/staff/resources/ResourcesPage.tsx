import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Modal,
	MultiSelect,
	Select,
	SimpleGrid,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	ArrowSquareOut,
	GitBranch,
	ListMagnifyingGlass,
	Plus,
} from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { roles } from "@/colors";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	EmptyCell,
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	type AdminResourceSummary,
	type CreateResourcePayload,
	createAdminResource,
	type GitMirrorStatus,
	PUBLIC_SECTIONS,
	type PublicSection,
	RESOURCE_LOCALES,
	RESOURCE_TYPES,
	RESOURCE_VISIBILITIES,
	type ResourceLocale,
	type ResourceLocaleSummary,
	type ResourceType,
	type ResourceVisibility,
	ROOM_LABELS,
	useAdminResources,
	useResourceMutation,
} from "./api";
import {
	formatDate,
	personaLabel,
	personaShortLabel,
	ResourceTypeBadge,
	resourceTypeLabel,
	VisibilityBadge,
	visibilityLabel,
} from "./labels";
import { PublicManifestModal } from "./PublicManifestModal";
import { ResourceEditorDrawer } from "./ResourceEditorDrawer";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const CODE: CSSProperties = {
	...TABULAR,
	fontFamily: "var(--mantine-font-family-monospace)",
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
};

export interface ResourcesPageProps {
	readonly enableRemoteViews?: boolean;
}

export function resourceTitle(resource: AdminResourceSummary): string {
	const en =
		resource.locales.find((l) => l.locale === "en") ?? resource.locales[0];
	return (
		en?.current_version?.title ??
		en?.draft_title ??
		resource.slug ??
		t`Untitled`
	);
}

const hasUnpublished = (r: AdminResourceSummary) =>
	r.locales.some((l) => l.has_unpublished_changes);

export function DraftDot() {
	return (
		<Box
			component="span"
			aria-label={t`Draft changes`}
			title={t`Draft changes`}
			style={{
				background: roles.warningFill,
				borderRadius: "50%",
				display: "inline-block",
				flexShrink: 0,
				height: 8,
				width: 8,
			}}
		/>
	);
}

function LocaleCell({ summary }: { summary?: ResourceLocaleSummary }) {
	if (!summary) {
		return <EmptyCell />;
	}
	const current = summary.current_version;
	const details = current
		? [
				current.git_commit_sha &&
					t`Commit ${current.git_commit_sha.slice(0, 7)}`,
				current.effective_date &&
					t`Effective ${formatDate(current.effective_date)}`,
			]
				.filter(Boolean)
				.join(", ")
		: "";
	return (
		<Group gap={4} wrap="nowrap">
			{current ? (
				<Badge
					size="sm"
					variant="outline"
					color="gray"
					radius={0}
					title={details || undefined}
					style={{ ...TABULAR, flexShrink: 0 }}
				>
					v{current.version}
				</Badge>
			) : (
				<Text size="xs" c="dimmed">
					<Trans>Not published</Trans>
				</Text>
			)}
			{summary.has_unpublished_changes && <DraftDot />}
		</Group>
	);
}

const WRAPPING_BADGE_STYLES = {
	label: {
		overflow: "visible",
		textOverflow: "clip",
		whiteSpace: "normal",
	},
	root: {
		height: "auto",
		maxWidth: "100%",
		minHeight: 24,
		paddingBlock: 3,
	},
	section: {
		flexShrink: 0,
	},
} as const;

export function GitMirrorBadge({ mirror }: { mirror?: GitMirrorStatus }) {
	if (!mirror?.enabled) {
		return (
			<Badge
				size="md"
				variant="outline"
				color="gray"
				styles={WRAPPING_BADGE_STYLES}
				leftSection={<GitBranch size={16} weight="light" />}
			>
				<Trans>Git mirror off</Trans>
			</Badge>
		);
	}
	return (
		<Group gap="xs" wrap="wrap">
			<Badge
				size="md"
				variant="outline"
				color="green"
				styles={WRAPPING_BADGE_STYLES}
				leftSection={<GitBranch size={16} weight="light" />}
			>
				{mirror.branch
					? t`dembrane-site on ${mirror.branch}`
					: t`dembrane-site mirror on`}
			</Badge>
			{mirror.preview_base_url && (
				<Anchor
					href={mirror.preview_base_url}
					target="_blank"
					rel="noreferrer"
					size="xs"
					style={{ flexShrink: 0 }}
				>
					<Group gap={4} wrap="nowrap">
						<Trans>Site preview</Trans>
						<ArrowSquareOut
							size={16}
							weight="light"
							style={{ flexShrink: 0 }}
						/>
					</Group>
				</Anchor>
			)}
		</Group>
	);
}

export function ResourcesPage({
	enableRemoteViews = true,
}: ResourcesPageProps = {}) {
	const query = useAdminResources({});
	const [openId, setOpenId] = useState<string | null>(null);
	const [manifestOpen, setManifestOpen] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);

	const resources = query.data?.resources ?? [];

	const openResource = useCallback((resource: AdminResourceSummary) => {
		setOpenId(resource.id);
	}, []);

	const stats = useMemo<StatStripItem[]>(() => {
		const count = (v: ResourceVisibility) =>
			resources.filter((r) => r.visibility === v).length;
		const drafts = resources.filter(hasUnpublished).length;
		return [
			{ id: "total", label: t`Resources`, value: resources.length },
			{
				hint: t`Mirrored to dembrane-site`,
				id: "public",
				label: t`Public`,
				tone: "positive",
				value: count("public"),
			},
			{ id: "room", label: t`Room only`, value: count("room_member") },
			{ id: "org", label: t`One organisation`, value: count("org_specific") },
			{
				id: "drafts",
				label: t`Unpublished drafts`,
				tone: drafts > 0 ? "danger" : "default",
				value: drafts,
			},
		];
	}, [resources]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const publicCount = resources.filter(
			(r) => r.visibility === "public",
		).length;
		const roomMemberCount = resources.filter(
			(r) => r.visibility === "room_member",
		).length;
		const orgSpecificCount = resources.filter(
			(r) => r.visibility === "org_specific",
		).length;
		const draftCount = resources.filter(hasUnpublished).length;

		return [
			{
				badgeCount: resources.length,
				id: "all",
				name: t`All`,
			},
			{
				badgeCount: publicCount,
				filters: [{ field: "visibility", operator: "eq", value: "public" }],
				id: "public",
				name: t`Public (site)`,
			},
			{
				badgeCount: roomMemberCount,
				filters: [
					{ field: "visibility", operator: "eq", value: "room_member" },
				],
				id: "room_member",
				name: t`Room members`,
			},
			{
				badgeCount: orgSpecificCount,
				filters: [
					{ field: "visibility", operator: "eq", value: "org_specific" },
				],
				id: "org_specific",
				name: t`Org-specific`,
			},
			{
				badgeCount: draftCount,
				filters: [
					{ field: "has_unpublished_changes", operator: "eq", value: true },
				],
				id: "draft_changes",
				name: t`Unpublished changes`,
			},
		];
	}, [resources]);

	const columns = useMemo<readonly StaffColumnDef<AdminResourceSummary>[]>(
		() => [
			{
				accessor: (r) => resourceTitle(r),
				aggregation: { kind: "count" },
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Title`,
				minWidth: 200,
				width: 240,
			},
			{
				accessor: (r) => r.slug,
				id: "slug",
				kind: "text",
				label: t`Slug`,
				minWidth: 140,
				render: (r) => (
					<Text size="xs" c="dimmed" title={r.slug} style={CODE}>
						{r.slug}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (r) => r.resource_type,
				groupable: true,
				id: "resource_type",
				kind: "select",
				label: t`Type`,
				minWidth: 112,
				options: RESOURCE_TYPES.map((type) => ({
					label: resourceTypeLabel(type),
					value: type,
				})),
				render: (r) => <ResourceTypeBadge type={r.resource_type} />,
				width: 124,
			},
			{
				accessor: (r) => r.visibility,
				groupable: true,
				id: "visibility",
				kind: "select",
				label: t`Visibility`,
				minWidth: 140,
				options: [
					{ color: "green", label: visibilityLabel("public"), value: "public" },
					{
						color: "primary",
						label: visibilityLabel("room_member"),
						value: "room_member",
					},
					{
						color: "limeYellow",
						label: visibilityLabel("org_specific"),
						value: "org_specific",
					},
					{
						color: "gray",
						label: visibilityLabel("staff_only"),
						value: "staff_only",
					},
				],
				render: (r) => <VisibilityBadge visibility={r.visibility} />,
				width: 156,
			},
			{
				accessor: (r) => r.org_name ?? "",
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				minWidth: 132,
				width: 156,
			},
			{
				accessor: (r) => r.audiences.map(personaShortLabel).join(", "),
				id: "audiences",
				kind: "text",
				label: t`Audience`,
				minWidth: 140,
				width: 168,
			},
			{
				accessor: (r) => {
					const summary = r.locales.find((l) => l.locale === "en");
					return summary?.current_version
						? `v${summary.current_version.version}`
						: "";
				},
				id: "en_version",
				kind: "text",
				label: "EN",
				minWidth: 96,
				render: (r) => (
					<LocaleCell summary={r.locales.find((l) => l.locale === "en")} />
				),
				width: 112,
			},
			{
				accessor: (r) => {
					const summary = r.locales.find((l) => l.locale === "nl");
					return summary?.current_version
						? `v${summary.current_version.version}`
						: "";
				},
				id: "nl_version",
				kind: "text",
				label: "NL",
				minWidth: 96,
				render: (r) => (
					<LocaleCell summary={r.locales.find((l) => l.locale === "nl")} />
				),
				width: 112,
			},
			{
				accessor: (r) => hasUnpublished(r),
				defaultHidden: true,
				groupable: true,
				id: "has_unpublished_changes",
				kind: "boolean",
				label: t`Draft changes`,
				minWidth: 120,
				width: 132,
			},
			{
				accessor: (r) => r.updated_at,
				id: "updated_at",
				kind: "date",
				label: t`Updated`,
				minWidth: 144,
				width: 152,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 110,
				render: (r) => (
					<Button
						size="xs"
						variant="subtle"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						onClick={() => openResource(r)}
					>
						<Trans>Edit</Trans>
					</Button>
				),
				resizable: false,
				sortable: false,
				width: 110,
			},
		],
		[openResource],
	);

	return (
		<Stack
			gap="lg"
			data-testid="staff-resources-page"
			style={{ maxWidth: "100%", minWidth: 0 }}
		>
			<StaffPageHeader
				navId="resources"
				badge={<GitMirrorBadge mirror={query.data?.git_mirror} />}
				actions={
					<Button
						size="sm"
						variant="subtle"
						leftSection={<ListMagnifyingGlass size={16} weight="light" />}
						onClick={() => setManifestOpen(true)}
					>
						<Trans>Inspect public manifest</Trans>
					</Button>
				}
				primaryAction={
					<Button
						size="sm"
						variant="filled"
						leftSection={<Plus size={16} weight="light" />}
						onClick={() => setCreateOpen(true)}
					>
						<Trans>New resource</Trans>
					</Button>
				}
			/>

			<StatStrip ariaLabel={t`Resource counts`} items={stats} />

			{query.isError && (
				<Alert color="red">
					<Trans>Could not load resources.</Trans>
				</Alert>
			)}

			<StaffDataView
				objectKey="resource"
				rows={resources}
				columns={columns}
				getRowId={(r) => r.id}
				presets={presets}
				enableRemoteViews={enableRemoteViews}
				enableCsvExport
				csvFilename="resources"
				searchPlaceholder={t`Search by title, slug, organisation, or audience`}
				isLoading={query.isLoading}
				emptyTitle={t`No resources yet`}
				emptyDescription={t`Create the first resource to publish legal, security, or commercial documents.`}
				onRowClick={openResource}
				onOpenPeek={openResource}
			/>

			<ResourceEditorDrawer
				resourceId={openId}
				onClose={() => setOpenId(null)}
			/>
			<PublicManifestModal
				opened={manifestOpen}
				onClose={() => setManifestOpen(false)}
			/>
			<CreateResourceModal
				opened={createOpen}
				onClose={() => setCreateOpen(false)}
				onCreated={(id) => {
					setCreateOpen(false);
					setOpenId(id);
				}}
			/>
		</Stack>
	);
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function CreateResourceModal({
	opened,
	onClose,
	onCreated,
}: {
	opened: boolean;
	onClose: () => void;
	onCreated: (id: string) => void;
}) {
	const [slug, setSlug] = useState("");
	const [type, setType] = useState<ResourceType>("legal");
	const [visibility, setVisibility] = useState<ResourceVisibility>("public");
	const [orgId, setOrgId] = useState("");
	const [audiences, setAudiences] = useState<string[]>(["all"]);
	const [section, setSection] = useState<PublicSection>("legal");
	const [trustPage, setTrustPage] = useState(true);
	const [signable, setSignable] = useState(false);
	const [locale, setLocale] = useState<ResourceLocale>("en");
	const [title, setTitle] = useState("");
	const [summary, setSummary] = useState("");
	const [markdown, setMarkdown] = useState("");

	const create = useResourceMutation((payload: CreateResourcePayload) =>
		createAdminResource(payload),
	);

	const slugValid = SLUG_RE.test(slug);
	const canSubmit =
		slugValid &&
		title.trim().length > 0 &&
		(visibility !== "org_specific" || orgId.trim().length > 0);

	const submit = async () => {
		const res = await create.mutateAsync({
			audiences,
			contract_signable: signable,
			initial_draft: {
				body_markdown: markdown,
				locale,
				summary: summary.trim(),
				title: title.trim(),
			},
			org_id: visibility === "org_specific" ? orgId.trim() : null,
			public_section: section,
			publish_to_trust_page: trustPage,
			resource_type: type,
			slug,
			visibility,
		});
		onCreated(res.resource.id);
	};

	return (
		<Modal opened={opened} onClose={onClose} title={t`New resource`} size="lg">
			<Stack gap="md">
				<TextInput
					label={t`Slug`}
					description={t`Lowercase words joined by hyphens, for example data-processing-agreement`}
					required
					value={slug}
					error={
						slug && !slugValid
							? t`Use lowercase letters, digits and hyphens`
							: undefined
					}
					onChange={(e) => setSlug(e.currentTarget.value.trim())}
				/>
				<SimpleGrid cols={2} spacing="sm">
					<Select
						label={t`Type`}
						data={RESOURCE_TYPES.map((v) => ({
							label: resourceTypeLabel(v),
							value: v,
						}))}
						value={type}
						allowDeselect={false}
						onChange={(v) => {
							const next = RESOURCE_TYPES.find((x) => x === v);
							if (next) setType(next);
						}}
					/>
					<Select
						label={t`Visibility`}
						data={RESOURCE_VISIBILITIES.map((v) => ({
							label: visibilityLabel(v),
							value: v,
						}))}
						value={visibility}
						allowDeselect={false}
						onChange={(v) => {
							const next = RESOURCE_VISIBILITIES.find((x) => x === v);
							if (next) setVisibility(next);
						}}
					/>
				</SimpleGrid>
				{visibility === "org_specific" && (
					<TextInput
						label={t`Organisation ID`}
						required
						value={orgId}
						onChange={(e) => setOrgId(e.currentTarget.value)}
					/>
				)}
				<MultiSelect
					label={t`Audience`}
					data={[...ROOM_LABELS, "all"].map((l) => ({
						label: personaLabel(l),
						value: l,
					}))}
					value={audiences}
					onChange={setAudiences}
				/>
				<SimpleGrid cols={2} spacing="sm">
					<Select
						label={t`Public section`}
						data={PUBLIC_SECTIONS.map((s) => ({ label: s, value: s }))}
						value={section}
						allowDeselect={false}
						onChange={(v) => {
							const next = PUBLIC_SECTIONS.find((x) => x === v);
							if (next) setSection(next);
						}}
					/>
					<Select
						label={t`First language`}
						data={RESOURCE_LOCALES.map((l) => ({
							label: l.toUpperCase(),
							value: l,
						}))}
						value={locale}
						allowDeselect={false}
						onChange={(v) => {
							const next = RESOURCE_LOCALES.find((x) => x === v);
							if (next) setLocale(next);
						}}
					/>
				</SimpleGrid>
				<Checkbox
					label={t`Show on the trust page`}
					checked={trustPage}
					onChange={(e) => setTrustPage(e.currentTarget.checked)}
				/>
				<Checkbox
					label={t`Add a signature block`}
					checked={signable}
					onChange={(e) => setSignable(e.currentTarget.checked)}
				/>
				<TextInput
					label={t`Title`}
					required
					value={title}
					onChange={(e) => setTitle(e.currentTarget.value)}
				/>
				<TextInput
					label={t`Summary`}
					value={summary}
					onChange={(e) => setSummary(e.currentTarget.value)}
				/>
				<Textarea
					label={t`Text (Markdown)`}
					autosize
					minRows={6}
					maxRows={16}
					styles={{ input: { fontFamily: "monospace" } }}
					value={markdown}
					onChange={(e) => setMarkdown(e.currentTarget.value)}
				/>
				{create.isError && (
					<Alert color="red">
						{create.error instanceof Error
							? create.error.message
							: t`Could not create the resource.`}
					</Alert>
				)}
				<Group gap="sm" justify="flex-start">
					<Button
						variant="filled"
						disabled={!canSubmit}
						loading={create.isPending}
						onClick={() => void submit()}
					>
						<Trans>Create draft</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={onClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
