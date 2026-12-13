import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	CopyButton,
	Drawer,
	Group,
	Loader,
	MultiSelect,
	ScrollArea,
	SegmentedControl,
	Select,
	SimpleGrid,
	Stack,
	Switch,
	Tabs,
	TagsInput,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	Check,
	Copy,
	FloppyDisk,
	GitCommit,
	SealCheck,
} from "@phosphor-icons/react";
import { useState } from "react";
import { Markdown } from "@/components/common/Markdown";
import { withoutTrailingSlashes } from "@/lib/text";
import {
	type AdminResourceDetail,
	type AdminResourceDetailResponse,
	type DraftPayload,
	isForbidden,
	PUBLIC_SECTIONS,
	type PublishPayload,
	type PublishResult,
	publishResourceVersion,
	RESOURCE_LOCALES,
	RESOURCE_TYPES,
	RESOURCE_VISIBILITIES,
	type ResourceLocale,
	type ResourceMetadataPatch,
	ROOM_LABELS,
	saveResourceDraft,
	updateAdminResource,
	useAdminResource,
	useResourceMutation,
} from "./api";
import {
	formatDate,
	personaLabel,
	ResourceTypeBadge,
	resourceTypeLabel,
	VisibilityBadge,
	visibilityLabel,
} from "./labels";
import { ResourceDiffViewer } from "./ResourceDiffViewer";

const MONO = { fontFamily: "monospace" } as const;
const HAIRLINE = { borderTop: "1px solid var(--app-quiet)" } as const;

export function ResourceEditorDrawer({
	resourceId,
	onClose,
}: {
	resourceId: string | null;
	onClose: () => void;
}) {
	const query = useAdminResource(resourceId);
	const data = query.data;

	return (
		<Drawer
			opened={resourceId !== null}
			onClose={onClose}
			position="right"
			size="85%"
			title={
				data ? (
					<Group gap="sm" wrap="wrap">
						<Title order={4}>{data.resource.slug}</Title>
						<ResourceTypeBadge type={data.resource.resource_type} />
						<VisibilityBadge
							visibility={data.resource.visibility}
							orgName={data.resource.org_name}
						/>
					</Group>
				) : (
					t`Resource`
				)
			}
		>
			{query.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading resource...</Trans>
					</Text>
				</Group>
			) : query.isError || !data ? (
				<Alert color="red">
					<Trans>Could not load this resource.</Trans>
				</Alert>
			) : (
				<Tabs defaultValue="draft" keepMounted={false}>
					<Tabs.List>
						<Tabs.Tab value="draft">
							<Trans>Draft and metadata</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="versions">
							<Trans>Versions and Git mirror</Trans>
						</Tabs.Tab>
						<Tabs.Tab value="diff">
							<Trans>Compare versions</Trans>
						</Tabs.Tab>
					</Tabs.List>
					<Tabs.Panel value="draft" pt="md">
						<DraftTab detail={data} />
					</Tabs.Panel>
					<Tabs.Panel value="versions" pt="md">
						<VersionHistory detail={data} />
					</Tabs.Panel>
					<Tabs.Panel value="diff" pt="md">
						<ResourceDiffViewer resource={data.resource} />
					</Tabs.Panel>
				</Tabs>
			)}
		</Drawer>
	);
}

function DraftTab({ detail }: { detail: AdminResourceDetailResponse }) {
	const resource = detail.resource;
	const locales = RESOURCE_LOCALES.filter(
		(l) =>
			l === "en" || l === "nl" || resource.locales.some((x) => x.locale === l),
	);
	const [locale, setLocale] = useState<ResourceLocale>("en");
	// Held here, not in the editor: a publish refreshes the draft, which remounts the editor.
	const [published, setPublished] = useState<PublishResult | null>(null);
	const draft = resource.drafts[locale];

	return (
		<Stack gap="lg">
			<SegmentedControl
				data={locales.map((l) => ({ label: l.toUpperCase(), value: l }))}
				value={locale}
				onChange={(v) => {
					const next = RESOURCE_LOCALES.find((x) => x === v);
					if (next) setLocale(next);
				}}
				w="fit-content"
			/>
			<DraftEditor
				key={`${resource.id}-${locale}-${draft?.updated_at ?? "none"}`}
				resource={resource}
				locale={locale}
				onPublished={setPublished}
			/>
			{published && <PublishedNotice result={published} />}
			<Box pt="md" style={HAIRLINE}>
				<MetadataEditor
					key={`${resource.id}-${resource.updated_at}`}
					resource={resource}
				/>
			</Box>
		</Stack>
	);
}

function DraftEditor({
	resource,
	locale,
	onPublished,
}: {
	resource: AdminResourceDetail;
	locale: ResourceLocale;
	onPublished: (result: PublishResult) => void;
}) {
	const draft = resource.drafts[locale];
	const current = resource.versions.find(
		(v) => v.locale === locale && v.is_current,
	);
	const [title, setTitle] = useState(draft?.title ?? current?.title ?? "");
	const [summary, setSummary] = useState(
		draft?.summary ?? current?.summary ?? "",
	);
	const [body, setBody] = useState(
		draft?.body_markdown ?? current?.body_markdown ?? "",
	);
	const [version, setVersion] = useState(draft?.planned_version ?? "");
	const [effective, setEffective] = useState(
		draft?.planned_effective_date ?? "",
	);
	const [notes, setNotes] = useState(draft?.release_notes ?? "");

	const payload: DraftPayload = {
		body_markdown: body,
		planned_effective_date: effective || null,
		planned_version: version.trim(),
		release_notes: notes,
		summary,
		title: title.trim(),
	};

	const save = useResourceMutation(() =>
		saveResourceDraft(resource.id, locale, payload),
	);
	// The draft is saved first so the version is cut from exactly what is on screen.
	const publish = useResourceMutation(async (body: PublishPayload) => {
		await saveResourceDraft(resource.id, locale, payload);
		return publishResourceVersion(resource.id, body);
	});

	const canSave = payload.title.length > 0 && body.trim().length > 0;

	return (
		<Stack gap="md">
			<SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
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
			</SimpleGrid>
			<SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
				<Textarea
					label={t`Text (Markdown)`}
					autosize
					minRows={16}
					maxRows={32}
					styles={{ input: MONO }}
					value={body}
					onChange={(e) => setBody(e.currentTarget.value)}
				/>
				<Stack gap={4}>
					<Text size="sm">
						<Trans>Preview</Trans>
					</Text>
					<ScrollArea.Autosize
						mah={640}
						p="md"
						style={{
							background: "var(--app-surface)",
							border: "1px solid var(--app-quiet)",
						}}
					>
						{body.trim() ? (
							<Markdown content={body} />
						) : (
							<Text size="sm" c="dimmed">
								<Trans>Nothing to preview yet.</Trans>
							</Text>
						)}
					</ScrollArea.Autosize>
				</Stack>
			</SimpleGrid>
			<SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
				<TextInput
					label={t`Planned version`}
					placeholder={current ? t`After ${current.version}` : "1.0"}
					value={version}
					onChange={(e) => setVersion(e.currentTarget.value)}
				/>
				<TextInput
					label={t`Planned effective date`}
					type="date"
					value={effective}
					onChange={(e) => setEffective(e.currentTarget.value)}
				/>
				<TextInput
					label={t`Release notes`}
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
				/>
			</SimpleGrid>

			<Group gap="sm" justify="flex-start">
				<Button
					variant="filled"
					leftSection={<SealCheck size={16} weight="light" />}
					disabled={!canSave || version.trim().length === 0}
					loading={publish.isPending}
					onClick={() =>
						void publish
							.mutateAsync({
								effective_date: effective || null,
								locale,
								release_notes: notes,
								version: version.trim(),
							})
							.then(onPublished)
					}
				>
					<Trans>Publish immutable version</Trans>
				</Button>
				<Button
					variant="subtle"
					leftSection={<FloppyDisk size={16} weight="light" />}
					disabled={!canSave}
					loading={save.isPending}
					onClick={() => save.mutate(undefined)}
				>
					<Trans>Save draft</Trans>
				</Button>
				{save.isSuccess && (
					<Text size="xs" c="dimmed">
						<Trans>Draft saved</Trans>
					</Text>
				)}
			</Group>

			{publish.isError &&
				(isForbidden(publish.error) ? (
					<Alert color="red">
						<Trans>
							Publishing needs the staff:resources_publish permission. Your
							draft is saved; ask a staff admin to publish it.
						</Trans>
					</Alert>
				) : (
					<Alert color="red">
						{publish.error instanceof Error
							? publish.error.message
							: t`Could not publish.`}
					</Alert>
				))}
			{save.isError && (
				<Alert color="red">
					<Trans>Could not save the draft.</Trans>
				</Alert>
			)}
		</Stack>
	);
}

function PublishedNotice({ result }: { result: PublishResult }) {
	const git = result.git_mirror_result;
	return (
		<Alert color="green">
			<Stack gap={4}>
				<Text size="sm">
					<Trans>
						Published v{result.version.version} (
						{result.version.locale.toUpperCase()}).
					</Trans>
				</Text>
				{git.mirrored ? (
					<Text size="sm">
						<Trans>
							Mirrored to dembrane-site at commit{" "}
							{(git.commit_sha ?? "").slice(0, 7)} ({git.path}).
						</Trans>
					</Text>
				) : (
					<Text size="sm">
						{git.error
							? t`Not mirrored to dembrane-site: ${git.error}`
							: t`Not mirrored to dembrane-site. Only public resources are mirrored.`}
					</Text>
				)}
			</Stack>
		</Alert>
	);
}

function MetadataEditor({ resource }: { resource: AdminResourceDetail }) {
	const [patch, setPatch] = useState<ResourceMetadataPatch>({});
	const value = { ...resource, ...patch };
	const set = (next: ResourceMetadataPatch) =>
		setPatch((prev) => ({ ...prev, ...next }));
	const save = useResourceMutation(() =>
		updateAdminResource(resource.id, patch),
	);

	return (
		<Stack gap="md">
			<Title order={5}>
				<Trans>Metadata</Trans>
			</Title>
			<SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
				<Select
					label={t`Type`}
					data={RESOURCE_TYPES.map((v) => ({
						label: resourceTypeLabel(v),
						value: v,
					}))}
					value={value.resource_type}
					allowDeselect={false}
					onChange={(v) => {
						const next = RESOURCE_TYPES.find((x) => x === v);
						if (next) set({ resource_type: next });
					}}
				/>
				<Select
					label={t`Visibility`}
					data={RESOURCE_VISIBILITIES.map((v) => ({
						label: visibilityLabel(v),
						value: v,
					}))}
					value={value.visibility}
					allowDeselect={false}
					onChange={(v) => {
						const next = RESOURCE_VISIBILITIES.find((x) => x === v);
						if (next) set({ visibility: next });
					}}
				/>
				<Select
					label={t`Public section`}
					data={PUBLIC_SECTIONS.map((s) => ({ label: s, value: s }))}
					value={value.public_section}
					allowDeselect={false}
					onChange={(v) => {
						const next = PUBLIC_SECTIONS.find((x) => x === v);
						if (next) set({ public_section: next });
					}}
				/>
			</SimpleGrid>
			{value.visibility === "org_specific" && (
				<TextInput
					label={t`Organisation ID`}
					value={value.org_id ?? ""}
					onChange={(e) => set({ org_id: e.currentTarget.value || null })}
				/>
			)}
			<SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
				<MultiSelect
					label={t`Buyer committee audience`}
					data={[...ROOM_LABELS, "all"].map((l) => ({
						label: personaLabel(l),
						value: l,
					}))}
					value={value.audiences}
					onChange={(audiences) => set({ audiences })}
				/>
				<TagsInput
					label={t`Compliance frameworks`}
					placeholder={t`For example ISO 27001, GDPR, EU AI Act`}
					value={value.compliance_frameworks}
					onChange={(compliance_frameworks) => set({ compliance_frameworks })}
				/>
			</SimpleGrid>
			<Group gap="lg" wrap="wrap">
				<Switch
					label={t`Show on the trust page`}
					checked={value.publish_to_trust_page}
					onChange={(e) =>
						set({ publish_to_trust_page: e.currentTarget.checked })
					}
				/>
				<Switch
					label={t`Signature block`}
					checked={value.contract_signable}
					onChange={(e) => set({ contract_signable: e.currentTarget.checked })}
				/>
				<Switch
					label={t`In every data room by default`}
					checked={value.default_in_room}
					onChange={(e) => set({ default_in_room: e.currentTarget.checked })}
				/>
			</Group>
			<Group gap="sm" justify="flex-start">
				<Button
					variant="subtle"
					disabled={Object.keys(patch).length === 0}
					loading={save.isPending}
					onClick={() => save.mutate(undefined)}
				>
					<Trans>Save metadata</Trans>
				</Button>
				{save.isError && (
					<Text size="xs" c="red">
						<Trans>Could not save the metadata.</Trans>
					</Text>
				)}
			</Group>
		</Stack>
	);
}

function previewUrl(
	base: string | null,
	resource: AdminResourceDetail,
): string | null {
	if (!base) return null;
	const section = resource.public_section === "legal" ? "legal" : "resources";
	return `${withoutTrailingSlashes(base)}/${section}/${resource.slug}`;
}

function CopyHash({ value }: { value: string }) {
	return (
		<CopyButton value={value}>
			{({ copied, copy }) => (
				<Group gap={4} wrap="nowrap">
					<Text size="xs" c="dimmed" style={MONO}>
						SHA-256 {value.slice(0, 12)}
					</Text>
					<ActionIcon
						variant="subtle"
						color="gray"
						size="sm"
						aria-label={copied ? t`Copied` : t`Copy SHA-256`}
						onClick={copy}
					>
						{copied ? (
							<Check size={16} weight="light" />
						) : (
							<Copy size={16} weight="light" />
						)}
					</ActionIcon>
				</Group>
			)}
		</CopyButton>
	);
}

function VersionHistory({ detail }: { detail: AdminResourceDetailResponse }) {
	const { resource, git_history, git_mirror } = detail;
	const versions = [...resource.versions].sort((a, b) =>
		b.published_at.localeCompare(a.published_at),
	);
	const preview = previewUrl(git_mirror.preview_base_url, resource);

	return (
		<SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
			<Stack gap="sm">
				<Title order={5}>
					<Trans>Published versions</Trans>
				</Title>
				{versions.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>Nothing published yet.</Trans>
					</Text>
				) : (
					<Stack gap={0}>
						{versions.map((v) => (
							<Box key={v.id} py="sm" style={HAIRLINE}>
								<Stack gap={4}>
									<Group gap="xs" wrap="wrap">
										<Badge size="sm" variant="outline" color="gray">
											v{v.version}
										</Badge>
										<Badge size="sm" variant="outline" color="gray">
											{v.locale.toUpperCase()}
										</Badge>
										{v.is_current && (
											<Badge size="sm" variant="outline" color="green">
												<Trans>Current</Trans>
											</Badge>
										)}
										<Text size="sm">{v.title}</Text>
									</Group>
									<Text size="xs" c="dimmed">
										{[
											v.effective_date
												? t`Effective ${formatDate(v.effective_date)}`
												: null,
											t`Published ${formatDate(v.published_at)}`,
											v.published_by_email,
										]
											.filter(Boolean)
											.join(" · ")}
									</Text>
									{v.release_notes && (
										<Text size="sm" c="dimmed">
											{v.release_notes}
										</Text>
									)}
									{v.git_commit_sha ? (
										<Group gap="xs" wrap="wrap">
											<GitCommit size={16} weight="light" />
											<Text size="xs" style={MONO}>
												{v.git_commit_sha.slice(0, 7)}
											</Text>
											<Text size="xs" c="dimmed">
												{v.git_commit_message}
											</Text>
											{v.is_current && preview && (
												<Anchor
													href={preview}
													target="_blank"
													rel="noreferrer"
													size="xs"
												>
													<Group gap={4} wrap="nowrap">
														<Trans>Live preview</Trans>
														<ArrowSquareOut size={16} weight="light" />
													</Group>
												</Anchor>
											)}
										</Group>
									) : (
										<Text size="xs" c="dimmed">
											<Trans>Not mirrored to Git</Trans>
										</Text>
									)}
									<details>
										<summary style={{ cursor: "pointer" }}>
											<Text component="span" size="xs" c="dimmed">
												<Trans>Technical verification</Trans>
											</Text>
										</summary>
										<Box pt="xs">
											<CopyHash value={v.sha256} />
										</Box>
									</details>
								</Stack>
							</Box>
						))}
					</Stack>
				)}
			</Stack>

			<Stack gap="sm">
				<Title order={5}>
					<Trans>dembrane-site Git log</Trans>
				</Title>
				<Text size="xs" c="dimmed">
					{git_mirror.enabled
						? [git_mirror.repo_dir, git_mirror.branch]
								.filter(Boolean)
								.join(" · ") || t`Git mirror enabled`
						: t`The Git mirror is off on this server.`}
				</Text>
				{git_history.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>No commits touch this resource yet.</Trans>
					</Text>
				) : (
					<Stack gap={0}>
						{git_history.map((c) => (
							<Box key={c.sha} py="xs" style={HAIRLINE}>
								<Group gap="xs" wrap="nowrap" align="flex-start">
									<Text size="xs" style={MONO}>
										{c.short_sha}
									</Text>
									<Stack gap={0}>
										<Text size="sm">{c.subject}</Text>
										<Text size="xs" c="dimmed">
											{c.author} · {formatDate(c.date)}
										</Text>
										{c.files.map((f) => (
											<Text key={f} size="xs" c="dimmed" style={MONO}>
												{f}
											</Text>
										))}
									</Stack>
								</Group>
							</Box>
						))}
					</Stack>
				)}
			</Stack>
		</SimpleGrid>
	);
}
