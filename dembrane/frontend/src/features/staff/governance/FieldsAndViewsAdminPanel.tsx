import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	Checkbox,
	Group,
	Modal,
	NumberInput,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	Archive,
	PencilSimple,
	Plus,
	Sparkle,
	Trash,
	UploadSimple,
} from "@phosphor-icons/react";
import { type ChangeEvent, useCallback, useMemo, useState } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import {
	type CustomFieldDef,
	type FieldKind,
	type SavedViewRecord,
	type StaffColumnDef,
	StaffDataView,
	useCreateCustomField,
	useCustomFields,
	useDeleteSavedView,
	useSavedViews,
	useSeedLegacyFields,
	useUpdateCustomField,
	useUpdateSavedView,
} from "@/features/staff/views";
import { type LegacyImportRow, useImportLegacyFieldRows } from "./api";

export const ADMIN_OBJECT_KEYS = [
	{ label: "Organisation", value: "organisation" },
	{ label: "Person", value: "person" },
	{ label: "Deal", value: "deal" },
	{ label: "Quote", value: "quote" },
	{ label: "Partner", value: "partner" },
	{ label: "Training", value: "training" },
	{ label: "Practitioner", value: "practitioner" },
	{ label: "Invoice", value: "invoice" },
	{ label: "Subscription", value: "subscription" },
	{ label: "Ticket", value: "ticket" },
] as const;

export type AdminObjectKey = (typeof ADMIN_OBJECT_KEYS)[number]["value"];

function getObjectKeyLabel(key: AdminObjectKey): string {
	switch (key) {
		case "organisation":
			return t`Organisation`;
		case "person":
			return t`Person`;
		case "deal":
			return t`Deal`;
		case "quote":
			return t`Quote`;
		case "partner":
			return t`Partner`;
		case "training":
			return t`Training`;
		case "practitioner":
			return t`Practitioner`;
		case "invoice":
			return t`Invoice`;
		case "subscription":
			return t`Subscription`;
		case "ticket":
			return t`Ticket`;
	}
}

const IMPORT_EXAMPLE_JSON = JSON.stringify(
	[
		{
			entity_id: "org-uuid-1",
			external_id: "notion-page-42",
			values: {
				icp_segment: "Gemeente",
				procurement_portal: "TenderNed",
			},
		},
	],
	null,
	2,
);

function slugifyLabel(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.replace(/_+/g, "_")
		.slice(0, 64);
}

function parseImportRows(rawJson: string): LegacyImportRow[] {
	const parsed: unknown = JSON.parse(rawJson);
	if (!Array.isArray(parsed)) {
		throw new Error(
			"JSON payload must be an array of { entity_id, external_id, values } rows.",
		);
	}
	return parsed.map((entry, idx) => {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			throw new Error(`Row ${idx + 1} must be an object.`);
		}
		const rec = entry as Record<string, unknown>;
		const entityId =
			typeof rec.entity_id === "string" ? rec.entity_id.trim() : "";
		if (!entityId) {
			throw new Error(`Row ${idx + 1} is missing a non-empty entity_id.`);
		}
		const externalId =
			typeof rec.external_id === "string" && rec.external_id.trim()
				? rec.external_id.trim()
				: undefined;
		const values =
			rec.values && typeof rec.values === "object" && !Array.isArray(rec.values)
				? (rec.values as Record<string, unknown>)
				: null;
		if (!values) {
			throw new Error(`Row ${idx + 1} must include a values object.`);
		}
		return {
			entity_id: entityId,
			...(externalId ? { external_id: externalId } : {}),
			values,
		};
	});
}

export function FieldsAndViewsAdminPanel() {
	const [objectKey, setObjectKey] = useState<AdminObjectKey>("organisation");
	const [bannerMessage, setBannerMessage] = useState<string | null>(null);

	// New custom field modal state
	const [newFieldOpen, setNewFieldOpen] = useState(false);
	const [fieldLabel, setFieldLabel] = useState("");
	const [fieldSlug, setFieldSlug] = useState("");
	const [slugTouched, setSlugTouched] = useState(false);
	const [fieldType, setFieldType] = useState<FieldKind>("text");
	const [fieldOptionsRaw, setFieldOptionsRaw] = useState("");
	const [legacySource, setLegacySource] = useState<string>("");
	const [newFieldError, setNewFieldError] = useState<string | null>(null);

	// Import JSON modal state
	const [editingField, setEditingField] = useState<CustomFieldDef | null>(null);
	const [editLabel, setEditLabel] = useState("");
	const [editOptionsRaw, setEditOptionsRaw] = useState("");
	const [editPosition, setEditPosition] = useState<number>(0);
	const [editError, setEditError] = useState<string | null>(null);

	const openEditField = useCallback((field: CustomFieldDef) => {
		setEditingField(field);
		setEditLabel(field.label);
		const labels = Array.isArray(field.options)
			? field.options
					.map((entry) => {
						if (typeof entry === "string") return entry;
						if (entry && typeof entry === "object") {
							const record = entry as Record<string, unknown>;
							if (typeof record.label === "string") return record.label;
							if (typeof record.value === "string") return record.value;
						}
						return "";
					})
					.filter(Boolean)
			: [];
		setEditOptionsRaw(labels.join(", "));
		setEditPosition(field.position);
		setEditError(null);
	}, []);

	const handleSaveEditField = async () => {
		if (!editingField) return;
		const trimmedLabel = editLabel.trim();
		if (!trimmedLabel) {
			setEditError(t`Provide a label for the custom field.`);
			return;
		}
		const options =
			editingField.field_type === "select" ||
			editingField.field_type === "multiselect"
				? editOptionsRaw
						.split(/[\n,]/)
						.map((item) => item.trim())
						.filter(Boolean)
						.map((label) => ({
							label,
							value: slugifyLabel(label) || label.toLowerCase(),
						}))
				: undefined;

		setEditError(null);
		try {
			await updateFieldMutation.mutateAsync({
				id: editingField.id,
				label: trimmedLabel,
				...(options !== undefined ? { options } : {}),
				position: editPosition,
			});
			setEditingField(null);
			setBannerMessage(t`Updated custom field "${trimmedLabel}".`);
		} catch (err) {
			setEditError(
				err instanceof Error ? err.message : t`Failed to update custom field.`,
			);
		}
	};

	const [importModalOpen, setImportModalOpen] = useState(false);
	const [importSource, setImportSource] = useState<"notion" | "attio">(
		"notion",
	);
	const [autoCreateFields, setAutoCreateFields] = useState(true);
	const [importJsonText, setImportJsonText] = useState(IMPORT_EXAMPLE_JSON);
	const [importError, setImportError] = useState<string | null>(null);

	const fieldsQuery = useCustomFields(objectKey, { includeArchived: true });
	const viewsQuery = useSavedViews(objectKey);
	const seedMutation = useSeedLegacyFields(objectKey);
	const createFieldMutation = useCreateCustomField(objectKey);
	const updateFieldMutation = useUpdateCustomField(objectKey);
	const importMutation = useImportLegacyFieldRows(objectKey);
	const deleteViewMutation = useDeleteSavedView(objectKey);
	const updateViewMutation = useUpdateSavedView(objectKey);

	const fields = fieldsQuery.data ?? [];
	const allViews = viewsQuery.data ?? [];
	const sharedViews = useMemo(
		() => allViews.filter((v) => v.is_shared),
		[allViews],
	);

	const statItems = useMemo<StatStripItem[]>(() => {
		const activeCount = fields.filter((f) => !f.archived_at).length;
		const legacyCount = fields.filter((f) => Boolean(f.legacy_source)).length;
		return [
			{
				id: "active-fields",
				label: t`Active custom fields`,
				value: activeCount,
			},
			{
				id: "legacy-mould",
				label: t`Legacy mould attributes`,
				tone: legacyCount > 0 ? "primary" : "default",
				value: legacyCount,
			},
			{
				id: "shared-views",
				label: t`Shared team views`,
				value: sharedViews.length,
			},
		];
	}, [fields, sharedViews.length]);

	const handleSeedLegacy = async () => {
		setBannerMessage(null);
		try {
			const res = await seedMutation.mutateAsync({});
			const createdCount = Array.isArray(res?.fields) ? res.fields.length : 0;
			setBannerMessage(
				createdCount > 0
					? `Seeded ${createdCount} legacy attributes across CRM objects.`
					: "All legacy mould attributes are already present.",
			);
		} catch (err) {
			setBannerMessage(
				err instanceof Error
					? err.message
					: "Could not seed legacy attributes.",
			);
		}
	};

	const resetNewFieldForm = () => {
		setFieldLabel("");
		setFieldSlug("");
		setSlugTouched(false);
		setFieldType("text");
		setFieldOptionsRaw("");
		setLegacySource("");
		setNewFieldError(null);
	};

	const handleCreateField = async () => {
		setNewFieldError(null);
		const trimmedLabel = fieldLabel.trim();
		const normalizedSlug = slugifyLabel(fieldSlug || trimmedLabel);
		if (!trimmedLabel || !normalizedSlug) {
			setNewFieldError("Both label and a valid snake_case slug are required.");
			return;
		}

		const needsOptions = fieldType === "select" || fieldType === "multiselect";
		const parsedOptions = needsOptions
			? fieldOptionsRaw
					.split(/[,\n]/)
					.map((s) => s.trim())
					.filter(Boolean)
					.map((opt) => ({ label: opt, value: slugifyLabel(opt) || opt }))
			: undefined;

		try {
			await createFieldMutation.mutateAsync({
				field_type: fieldType,
				label: trimmedLabel,
				legacy_source: legacySource || null,
				object_key: objectKey,
				...(parsedOptions && parsedOptions.length > 0
					? { options: parsedOptions }
					: {}),
				slug: normalizedSlug,
			});
			setNewFieldOpen(false);
			resetNewFieldForm();
			setBannerMessage(
				`Created custom field "${trimmedLabel}" (${normalizedSlug}).`,
			);
		} catch (err) {
			setNewFieldError(
				err instanceof Error ? err.message : "Could not create custom field.",
			);
		}
	};

	const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.currentTarget.files?.[0];
		if (!file) return;
		const text = await file.text();
		setImportJsonText(text);
		setImportError(null);
	};

	const handleRunImport = async () => {
		setImportError(null);
		try {
			const rows = parseImportRows(importJsonText);
			const result = await importMutation.mutateAsync({
				auto_create_fields: autoCreateFields,
				object_key: objectKey,
				rows,
				source: importSource,
			});
			setImportModalOpen(false);
			setBannerMessage(
				`Imported ${result.values_upserted} field values across ${result.rows_processed} ${objectKey} records (${result.fields_created.length} new fields created).`,
			);
		} catch (err) {
			setImportError(
				err instanceof Error ? err.message : "Could not import JSON payload.",
			);
		}
	};

	const notionName = "Notion";
	const attioName = "Attio";
	const jsonShapeExample = "{ entity_id, external_id, values }";

	const fieldTypeOptions: { label: string; value: FieldKind }[] = [
		{ label: t`Text`, value: "text" },
		{ label: t`Number`, value: "number" },
		{ label: t`Currency (EUR)`, value: "currency_eur" },
		{ label: t`Boolean`, value: "boolean" },
		{ label: t`Date`, value: "date" },
		{ label: t`Select`, value: "select" },
		{ label: t`Multi-select`, value: "multiselect" },
		{ label: t`URL`, value: "url" },
		{ label: t`Email`, value: "email" },
	];

	const legacySourceOptions = [
		{ label: t`Native (dembrane)`, value: "" },
		{ label: notionName, value: "notion" },
		{ label: attioName, value: "attio" },
	];

	const fieldColumns = useMemo<readonly StaffColumnDef<CustomFieldDef>[]>(
		() => [
			{
				accessor: (field) => field.label,
				id: "label",
				isPrimary: true,
				kind: "text",
				label: t`Label`,
				minWidth: 160,
				render: (field) => (
					<Text size="sm">
						<b>{field.label}</b>
					</Text>
				),
				width: 200,
			},
			{
				accessor: (field) => field.slug,
				id: "slug",
				kind: "text",
				label: t`Slug`,
				minWidth: 140,
				render: (field) => (
					<code className="font-mono text-xs">{field.slug}</code>
				),
				width: 180,
			},
			{
				accessor: (field) => field.field_type,
				id: "field_type",
				kind: "text",
				label: t`Type`,
				minWidth: 110,
				render: (field) => (
					<Badge size="xs" color="gray" variant="outline">
						{field.field_type}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (field) => field.legacy_source ?? "native",
				id: "provenance",
				kind: "text",
				label: t`Provenance`,
				minWidth: 130,
				render: (field) =>
					field.legacy_source ? (
						<Badge size="xs" color="primary" variant="outline">
							{field.legacy_source}
							{field.legacy_property_name
								? ` · ${field.legacy_property_name}`
								: ""}
						</Badge>
					) : (
						<Text size="xs" c="dimmed">
							<Trans>Native</Trans>
						</Text>
					),
				width: 160,
			},
			{
				accessor: (field) => (field.archived_at ? "archived" : "active"),
				id: "status",
				kind: "text",
				label: t`Status`,
				minWidth: 100,
				render: (field) => {
					const isArchived = Boolean(field.archived_at);
					return (
						<Badge
							size="xs"
							color={isArchived ? "gray" : "green"}
							variant="outline"
						>
							{isArchived ? <Trans>Archived</Trans> : <Trans>Active</Trans>}
						</Badge>
					);
				},
				width: 110,
			},
			{
				accessor: (field) => field.id,
				align: "right",
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Action`,
				minWidth: 220,
				render: (field) => {
					const isArchived = Boolean(field.archived_at);
					return (
						<Group gap="xs" justify="flex-end" wrap="nowrap">
							<Button
								size="xs"
								variant="subtle"
								leftSection={<PencilSimple size={16} weight="light" />}
								onClick={() => openEditField(field)}
							>
								<Trans>Edit</Trans>
							</Button>
							<Button
								size="xs"
								variant="subtle"
								leftSection={<Archive size={16} weight="light" />}
								onClick={() =>
									void updateFieldMutation.mutateAsync({
										archived_at: isArchived ? null : new Date().toISOString(),
										id: field.id,
									})
								}
							>
								{isArchived ? <Trans>Restore</Trans> : <Trans>Archive</Trans>}
							</Button>
						</Group>
					);
				},
				sortable: false,
				width: 220,
			},
		],
		[openEditField, updateFieldMutation],
	);

	const viewColumns = useMemo<readonly StaffColumnDef<SavedViewRecord>[]>(
		() => [
			{
				accessor: (view) => view.name,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`View name`,
				minWidth: 180,
				render: (view) => (
					<Text size="sm">
						<b>{view.name}</b>
					</Text>
				),
				width: 240,
			},
			{
				accessor: (view) => view.layout,
				id: "layout",
				kind: "text",
				label: t`Layout`,
				minWidth: 100,
				render: (view) => (
					<Badge size="xs" color="gray" variant="outline">
						{view.layout}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (view) => (view.is_default ? "default" : "optional"),
				id: "is_default",
				kind: "text",
				label: t`Default`,
				minWidth: 120,
				render: (view) => (
					<Badge
						size="xs"
						color={view.is_default ? "green" : "gray"}
						variant="outline"
					>
						{view.is_default ? (
							<Trans>Team default</Trans>
						) : (
							<Trans>Optional</Trans>
						)}
					</Badge>
				),
				width: 140,
			},
			{
				accessor: (view) => view.id,
				filterable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 260,
				render: (view) => (
					<Group gap="xs" wrap="nowrap">
						<Button
							size="xs"
							variant="subtle"
							onClick={() =>
								void updateViewMutation.mutateAsync({
									id: view.id,
									is_default: !view.is_default,
								})
							}
						>
							{view.is_default ? (
								<Trans>Unset default</Trans>
							) : (
								<Trans>Make default</Trans>
							)}
						</Button>
						<Button
							size="xs"
							variant="subtle"
							color="red"
							leftSection={<Trash size={16} weight="light" />}
							onClick={() => void deleteViewMutation.mutateAsync(view.id)}
						>
							<Trans>Delete view</Trans>
						</Button>
					</Group>
				),
				sortable: false,
				width: 260,
			},
		],
		[deleteViewMutation, updateViewMutation],
	);

	return (
		<Stack gap="lg">
			<StaffPageHeader
				title={t`Custom fields and saved views`}
				description={t`Schema workbench for dynamic staff columns, legacy CRM imports with provenance, and shared team views.`}
				primaryAction={
					<Button
						size="xs"
						variant="filled"
						leftSection={<Plus size={16} weight="light" />}
						onClick={() => {
							resetNewFieldForm();
							setNewFieldOpen(true);
						}}
					>
						<Trans>New custom field</Trans>
					</Button>
				}
				actions={
					<Group gap="xs">
						<Button
							size="xs"
							variant="outline"
							leftSection={<Sparkle size={16} weight="light" />}
							loading={seedMutation.isPending}
							onClick={() => void handleSeedLegacy()}
						>
							<Trans>
								Seed {notionName} &amp; {attioName} legacy fields
							</Trans>
						</Button>
						<Button
							size="xs"
							variant="outline"
							leftSection={<UploadSimple size={16} weight="light" />}
							onClick={() => {
								setImportError(null);
								setImportModalOpen(true);
							}}
						>
							<Trans>
								Import {notionName} / {attioName} JSON
							</Trans>
						</Button>
					</Group>
				}
			/>

			<StatStrip
				items={statItems}
				ariaLabel={t`Custom fields and views metrics`}
			/>

			{bannerMessage ? (
				<Alert color="primary" variant="outline">
					{bannerMessage}
				</Alert>
			) : null}

			<div
				role="tablist"
				aria-label={t`Object schema selector`}
				className="flex overflow-x-auto"
				style={{
					borderBottom: "1px solid var(--mantine-color-default-border)",
				}}
			>
				{ADMIN_OBJECT_KEYS.map((item) => {
					const isActive = item.value === objectKey;
					const itemLabel = getObjectKeyLabel(item.value);
					return (
						<button
							key={item.value}
							type="button"
							role="tab"
							aria-selected={isActive}
							onClick={() => setObjectKey(item.value)}
							className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-[var(--app-quiet)] focus-visible:outline-none"
							style={{
								borderBottom: isActive
									? "1px solid var(--mantine-color-primary-filled)"
									: "1px solid transparent",
								color: isActive
									? "var(--mantine-color-primary-filled)"
									: "var(--mantine-color-text)",
								marginBottom: "calc(-1 * var(--app-stroke, 1px))",
							}}
						>
							<span>{isActive ? <b>{itemLabel}</b> : itemLabel}</span>
						</button>
					);
				})}
			</div>

			<Stack gap="xs">
				<Text size="sm">
					<b>
						<Trans>Custom fields on {objectKey}</Trans>
					</b>
				</Text>
				<StaffDataView<CustomFieldDef>
					objectKey="admin_custom_fields"
					urlNamespace="admin_fields"
					enableRemoteViews={false}
					enableCsvExport={false}
					rows={fields}
					columns={fieldColumns}
					getRowId={(field) => field.id}
					isLoading={fieldsQuery.isLoading}
					searchPlaceholder={t`Search custom fields`}
					emptyTitle={t`No custom fields defined for ${objectKey} yet.`}
					emptyDescription={t`Create a custom field or seed legacy fields above.`}
				/>
			</Stack>

			<Stack gap="xs">
				<Text size="sm">
					<b>
						<Trans>Shared saved views on {objectKey}</Trans>
					</b>
				</Text>
				<StaffDataView<SavedViewRecord>
					objectKey="admin_shared_views"
					urlNamespace="admin_views"
					enableRemoteViews={false}
					enableCsvExport={false}
					rows={sharedViews}
					columns={viewColumns}
					getRowId={(view) => view.id}
					searchPlaceholder={t`Search shared views`}
					emptyTitle={t`No shared team views saved for ${objectKey}.`}
					emptyDescription={t`Save a shared view from any object list to manage it here.`}
				/>
			</Stack>

			<Modal
				opened={newFieldOpen}
				onClose={() => setNewFieldOpen(false)}
				title={t`New custom field on ${objectKey}`}
			>
				<Stack gap="md">
					{newFieldError ? (
						<Alert color="red" variant="outline">
							{newFieldError}
						</Alert>
					) : null}

					<TextInput
						label={t`Field label`}
						placeholder={t`e.g. Procurement portal`}
						value={fieldLabel}
						onChange={(e) => {
							const next = e.currentTarget.value;
							setFieldLabel(next);
							if (!slugTouched) {
								setFieldSlug(slugifyLabel(next));
							}
						}}
					/>

					<TextInput
						label={t`Field slug`}
						placeholder="procurement_portal"
						value={fieldSlug}
						onChange={(e) => {
							setSlugTouched(true);
							setFieldSlug(e.currentTarget.value);
						}}
					/>

					<Select
						label={t`Field type`}
						data={fieldTypeOptions}
						value={fieldType}
						onChange={(v) => {
							if (v) setFieldType(v as FieldKind);
						}}
					/>

					{(fieldType === "select" || fieldType === "multiselect") && (
						<Textarea
							label={t`Options (comma or newline separated)`}
							placeholder="Gemeente, Provincie, Waterschap"
							minRows={2}
							value={fieldOptionsRaw}
							onChange={(e) => setFieldOptionsRaw(e.currentTarget.value)}
						/>
					)}

					<Select
						label={t`Legacy source`}
						data={legacySourceOptions}
						value={legacySource}
						onChange={(v) => setLegacySource(v ?? "")}
					/>

					<Group gap="xs">
						<Button
							variant="filled"
							size="xs"
							loading={createFieldMutation.isPending}
							onClick={() => void handleCreateField()}
						>
							<Trans>Create field</Trans>
						</Button>
						<Button
							variant="outline"
							size="xs"
							onClick={() => setNewFieldOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>

			<Modal
				opened={importModalOpen}
				onClose={() => setImportModalOpen(false)}
				title={t`Import legacy JSON into ${objectKey}`}
				size="lg"
			>
				<Stack gap="md">
					{importError ? (
						<Alert color="red" variant="outline">
							{importError}
						</Alert>
					) : null}

					<Group grow gap="md">
						<Select
							label={t`Provenance source`}
							data={[
								{ label: notionName, value: "notion" },
								{ label: attioName, value: "attio" },
							]}
							value={importSource}
							onChange={(v) => {
								if (v === "notion" || v === "attio") setImportSource(v);
							}}
						/>
						<Stack gap={4}>
							<Text size="xs" c="dimmed">
								<Trans>Upload JSON file</Trans>
							</Text>
							<input
								type="file"
								accept="application/json,.json"
								aria-label={t`Upload JSON file`}
								onChange={(e) => void handleFileUpload(e)}
							/>
						</Stack>
					</Group>

					<Checkbox
						label={t`Automatically create missing custom field definitions from JSON keys`}
						checked={autoCreateFields}
						onChange={(e) => setAutoCreateFields(e.currentTarget.checked)}
					/>

					<Textarea
						label={t`JSON array of ${jsonShapeExample}`}
						minRows={8}
						styles={{ input: { fontFamily: "monospace" } }}
						value={importJsonText}
						onChange={(e) => setImportJsonText(e.currentTarget.value)}
					/>

					<Group gap="xs">
						<Button
							variant="filled"
							size="xs"
							loading={importMutation.isPending}
							onClick={() => void handleRunImport()}
						>
							<Trans>Import attributes</Trans>
						</Button>
						<Button
							variant="outline"
							size="xs"
							onClick={() => setImportModalOpen(false)}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>

			<SplitDrawer
				opened={editingField !== null}
				onClose={() => setEditingField(null)}
				title={
					editingField ? t`Edit field: ${editingField.label}` : t`Edit field`
				}
				subtitle={
					editingField
						? `${editingField.object_key} · ${editingField.slug} · ${editingField.field_type}`
						: undefined
				}
			>
				{editingField ? (
					<Stack gap="md" data-testid="edit-custom-field-drawer">
						{editError ? (
							<Alert color="red" variant="outline">
								{editError}
							</Alert>
						) : null}

						<TextInput
							label={t`Field label`}
							value={editLabel}
							onChange={(e) => setEditLabel(e.currentTarget.value)}
							required
						/>

						{(editingField.field_type === "select" ||
							editingField.field_type === "multiselect") && (
							<Textarea
								label={t`Options (comma or newline separated)`}
								placeholder="Gemeente, Provincie, Waterschap"
								minRows={3}
								value={editOptionsRaw}
								onChange={(e) => setEditOptionsRaw(e.currentTarget.value)}
							/>
						)}

						<NumberInput
							label={t`Display order`}
							description={t`Lower numbers appear earlier in tables and sidebars.`}
							min={0}
							max={10000}
							value={editPosition}
							onChange={(val) =>
								setEditPosition(typeof val === "number" ? val : 0)
							}
						/>

						<Group gap="xs">
							<Button
								variant="filled"
								size="xs"
								loading={updateFieldMutation.isPending}
								onClick={() => void handleSaveEditField()}
							>
								<Trans>Save field</Trans>
							</Button>
							<Button
								variant="outline"
								size="xs"
								onClick={() => setEditingField(null)}
							>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
					</Stack>
				) : null}
			</SplitDrawer>
		</Stack>
	);
}
