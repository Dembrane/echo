import {
	ActionIcon,
	Alert,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Modal,
	NativeSelect,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import {
	ChartBar,
	Copy,
	DownloadSimple,
	FloppyDisk,
	Kanban,
	Rows,
	Trash,
	UploadSimple,
	Users,
} from "@phosphor-icons/react";
import { type DragEvent, useMemo, useRef, useState } from "react";
import {
	useCreateSavedView,
	useDeleteSavedView,
	useImportCustomFields,
	useSavedViews,
} from "./api";
import { parseNotionAttioCsv } from "./csvImport";
import { serializeViewStateForSave } from "./evaluate";
import type {
	SavedViewPreset,
	SavedViewRecord,
	ViewLayout,
	ViewState,
} from "./types";

export interface SavedViewTabsProps {
	objectKey: string;
	presets: readonly SavedViewPreset[];
	savedViews?: readonly SavedViewRecord[];
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
	state: ViewState;
	availableLayouts?: readonly ViewLayout[];
	onSelectPreset: (preset: SavedViewPreset) => void;
	onSelectSavedView: (view: SavedViewRecord) => void;
	onLayoutChange: (layout: ViewLayout) => void;
	onExportCsv?: () => void;
}

export const LAYOUT_LABELS: Record<ViewLayout, string> = {
	board: "Board",
	summary: "Summary",
	table: "Table",
};

export function LayoutIcon({ layout }: { layout: ViewLayout }) {
	if (layout === "board") return <Kanban size={16} weight="light" />;
	if (layout === "summary") return <ChartBar size={16} weight="light" />;
	return <Rows size={16} weight="light" />;
}

export interface CsvImportModalProps {
	objectKey: string;
	opened: boolean;
	onClose: () => void;
}

export function CsvImportModal({
	objectKey,
	opened,
	onClose,
}: CsvImportModalProps) {
	const importCustomFields = useImportCustomFields(objectKey);
	const [csvText, setCsvText] = useState("");
	const [importSource, setImportSource] = useState<"notion" | "attio">(
		"notion",
	);
	const [sourceTouched, setSourceTouched] = useState(false);
	const [autoCreateFields, setAutoCreateFields] = useState(true);
	const [importError, setImportError] = useState<string | null>(null);
	const [isDragging, setIsDragging] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const parsedCsv = useMemo(() => parseNotionAttioCsv(csvText), [csvText]);
	const canImportCsv =
		parsedCsv.rows.length > 0 &&
		parsedCsv.entityIdColumn !== null &&
		!importCustomFields.isPending;

	const applyCsvText = (nextText: string) => {
		setCsvText(nextText);
		setImportError(null);
		if (!sourceTouched) {
			const nextParsed = parseNotionAttioCsv(nextText);
			if (nextParsed.inferredSource) {
				setImportSource(nextParsed.inferredSource);
			}
		}
	};

	const handleCsvFile = async (file: File | undefined) => {
		if (!file) return;
		const text = await file.text();
		applyCsvText(text);
	};

	const handleDropCsv = (event: DragEvent<HTMLDivElement>) => {
		event.preventDefault();
		setIsDragging(false);
		const file = event.dataTransfer.files[0];
		void handleCsvFile(file);
	};

	const handleImportCsv = async () => {
		if (!canImportCsv) return;
		setImportError(null);
		try {
			await importCustomFields.mutateAsync({
				auto_create_fields: autoCreateFields,
				object_key: objectKey,
				rows: parsedCsv.rows,
				source: importSource,
			});
			setCsvText("");
			setSourceTouched(false);
			onClose();
		} catch (err) {
			setImportError(
				err instanceof Error ? err.message : "Failed to import CSV rows.",
			);
		}
	};

	return (
		<Modal opened={opened} onClose={onClose} title="Import CSV" size="lg">
			<Stack gap="md">
				<Text size="xs" c="dimmed">
					Drop or paste an RFC 4180 CSV export from Notion or Attio. Matching
					records update custom fields for {objectKey}.
				</Text>

				<Box
					p="md"
					onDragOver={(event) => {
						event.preventDefault();
						setIsDragging(true);
					}}
					onDragLeave={() => setIsDragging(false)}
					onDrop={handleDropCsv}
					style={{
						border: isDragging
							? "1px solid var(--mantine-color-primary-filled)"
							: "1px solid var(--border-subtle)",
					}}
				>
					<input
						ref={fileInputRef}
						type="file"
						accept=".csv,text/csv"
						style={{ display: "none" }}
						onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							void handleCsvFile(file);
							event.currentTarget.value = "";
						}}
					/>
					<Group gap="sm" align="center" wrap="wrap">
						<Button
							size="xs"
							variant="outline"
							leftSection={<UploadSimple size={16} weight="light" />}
							onClick={() => fileInputRef.current?.click()}
						>
							Choose CSV file
						</Button>
						<Text size="xs" c="dimmed">
							or drop a CSV file here
						</Text>
					</Group>
				</Box>

				<Textarea
					label="CSV data"
					placeholder="entity_id,notion_id,procurement_portal"
					minRows={5}
					size="sm"
					value={csvText}
					onChange={(e) => applyCsvText(e.currentTarget.value)}
				/>

				<NativeSelect
					label="Source"
					size="sm"
					value={importSource}
					onChange={(e) => {
						setSourceTouched(true);
						setImportSource(e.currentTarget.value as "notion" | "attio");
					}}
					data={[
						{ label: "Notion", value: "notion" },
						{ label: "Attio", value: "attio" },
					]}
				/>

				<Checkbox
					checked={autoCreateFields}
					label="Auto-create missing custom fields"
					size="sm"
					onChange={(e) => setAutoCreateFields(e.currentTarget.checked)}
				/>

				{csvText.trim().length > 0 && (
					<Box
						p="sm"
						style={{
							border: "1px solid var(--border-subtle)",
						}}
					>
						<Stack gap="xs">
							<Group gap="sm" wrap="wrap">
								<Text size="xs">
									<b>
										{`${parsedCsv.rows.length} ${parsedCsv.rows.length === 1 ? "row" : "rows"}`}
									</b>
								</Text>
								<Text size="xs" c="dimmed">
									·
								</Text>
								<Text size="xs">
									<b>
										{`${parsedCsv.fieldSlugs.length} ${parsedCsv.fieldSlugs.length === 1 ? "field" : "fields"}`}
									</b>
								</Text>
								{parsedCsv.entityIdColumn && (
									<Text size="xs" c="dimmed">
										{`· ID: ${parsedCsv.entityIdColumn}`}
									</Text>
								)}
								{parsedCsv.externalIdColumn && (
									<Text size="xs" c="dimmed">
										{`· External ID: ${parsedCsv.externalIdColumn}`}
									</Text>
								)}
								{parsedCsv.skippedRows > 0 && (
									<Text size="xs" c="dimmed">
										{`· ${parsedCsv.skippedRows} skipped`}
									</Text>
								)}
							</Group>

							{!parsedCsv.entityIdColumn && (
								<Text size="xs" c="red">
									No ID column detected. Include id, entity_id, org_id,
									record_id, notion_id, or attio_id.
								</Text>
							)}

							{parsedCsv.fieldSlugs.length > 0 && (
								<Group gap="xs" wrap="wrap">
									{parsedCsv.fieldSlugs.slice(0, 12).map((slug) => (
										<Badge key={slug} size="xs" color="gray" variant="outline">
											{slug}
										</Badge>
									))}
									{parsedCsv.fieldSlugs.length > 12 && (
										<Text size="xs" c="dimmed">
											+{parsedCsv.fieldSlugs.length - 12} more
										</Text>
									)}
								</Group>
							)}
						</Stack>
					</Box>
				)}

				{importError && (
					<Alert color="red" variant="outline">
						{importError}
					</Alert>
				)}

				<Group gap="sm">
					<Button
						disabled={!canImportCsv}
						loading={importCustomFields.isPending}
						size="sm"
						variant="filled"
						onClick={() => void handleImportCsv()}
					>
						Import rows
					</Button>
					<Button color="gray" size="sm" variant="subtle" onClick={onClose}>
						Cancel
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

export function SavedViewTabs({
	objectKey,
	presets,
	savedViews: externalSavedViews,
	enableRemoteViews = true,
	enableCustomFields = false,
	state,
	availableLayouts = ["table", "board", "summary"],
	onSelectPreset,
	onSelectSavedView,
	onLayoutChange,
	onExportCsv,
}: SavedViewTabsProps) {
	const viewsQuery = useSavedViews(
		objectKey,
		enableRemoteViews && externalSavedViews === undefined,
	);
	const createView = useCreateSavedView(objectKey);
	const deleteView = useDeleteSavedView(objectKey);

	const savedViews = externalSavedViews ?? viewsQuery.data ?? [];

	const [saveModalOpen, setSaveModalOpen] = useState(false);
	const [viewName, setViewName] = useState("");
	const [isShared, setIsShared] = useState(false);
	const [isDefault, setIsDefault] = useState(false);
	const [mutationError, setMutationError] = useState<string | null>(null);
	const [importModalOpen, setImportModalOpen] = useState(false);

	const defaultPresetId = presets[0]?.id ?? null;
	const activeId = state.activeViewId ?? defaultPresetId;

	const canSave = viewName.trim().length > 0 && !createView.isPending;

	const handleDuplicateView = async (saved: SavedViewRecord) => {
		setMutationError(null);
		try {
			const created = await createView.mutateAsync({
				is_default: false,
				is_shared: false,
				layout: saved.layout || "table",
				name: `${saved.name} (copy)`,
				object_key: objectKey,
				position: savedViews.length * 10,
				state: saved.state ?? {},
			});
			onSelectSavedView(created);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not duplicate view.",
			);
		}
	};

	const handleDeleteView = async (viewId: string) => {
		setMutationError(null);
		try {
			await deleteView.mutateAsync(viewId);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not delete view.",
			);
		}
	};

	const handleSaveView = async () => {
		const trimmed = viewName.trim();
		if (!trimmed) return;
		setMutationError(null);
		try {
			const created = await createView.mutateAsync({
				is_default: isDefault,
				is_shared: isShared,
				layout: state.layout,
				name: trimmed,
				object_key: objectKey,
				position: savedViews.length * 10,
				state: serializeViewStateForSave(state),
			});
			setViewName("");
			setIsShared(false);
			setIsDefault(false);
			setSaveModalOpen(false);
			onSelectSavedView(created);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not save view.",
			);
		}
	};

	return (
		<>
			<Box
				pb="sm"
				style={{
					borderBottom: "1px solid var(--border-subtle)",
				}}
			>
				<Group gap="sm" justify="space-between" wrap="wrap">
					<Group gap="xs" wrap="wrap">
						{presets.length > 0 && (
							<Group
								gap={0}
								className="app-joined"
								data-joined
								role="group"
								aria-label="Preset views"
							>
								{presets.map((preset) => {
									const isActive = activeId === preset.id;
									return (
										<Button
											key={preset.id}
											aria-pressed={isActive}
											color={isActive ? "primary" : undefined}
											data-active={isActive || undefined}
											size="xs"
											onClick={() => onSelectPreset(preset)}
											rightSection={
												preset.badgeCount !== undefined ? (
													<Badge
														color={isActive ? "primary" : "gray"}
														size="xs"
													>
														{preset.badgeCount}
													</Badge>
												) : undefined
											}
										>
											{preset.name}
										</Button>
									);
								})}
							</Group>
						)}

						{savedViews.length > 0 && (
							<Group gap="xs" wrap="wrap">
								{savedViews.map((saved) => {
									const isActive = activeId === saved.id;
									return (
										<Group
											key={saved.id}
											gap={0}
											className="app-joined"
											data-joined
										>
											<Button
												aria-pressed={isActive}
												color={isActive ? "primary" : undefined}
												data-active={isActive || undefined}
												size="xs"
												leftSection={
													saved.is_shared ? (
														<Users size={16} weight="light" />
													) : undefined
												}
												onClick={() => onSelectSavedView(saved)}
											>
												{saved.name}
											</Button>
											<ActionIcon
												aria-label={`Duplicate view ${saved.name}`}
												title="Duplicate view"
												color="gray"
												disabled={createView.isPending}
												size="sm"
												variant="subtle"
												onClick={() => void handleDuplicateView(saved)}
											>
												<Copy size={16} weight="light" />
											</ActionIcon>
											<ActionIcon
												aria-label={`Delete view ${saved.name}`}
												color="gray"
												size="sm"
												variant="subtle"
												onClick={() => void handleDeleteView(saved.id)}
											>
												<Trash size={16} weight="light" />
											</ActionIcon>
										</Group>
									);
								})}
							</Group>
						)}

						<Button
							size="xs"
							variant="subtle"
							leftSection={<FloppyDisk size={16} weight="light" />}
							onClick={() => {
								setMutationError(null);
								setSaveModalOpen(true);
							}}
						>
							Save view
						</Button>
					</Group>

					<Group gap="sm" wrap="wrap">
						{availableLayouts.length > 1 && (
							<Group
								gap={0}
								className="app-joined"
								data-joined
								role="group"
								aria-label="View layout"
							>
								{availableLayouts.map((layout) => {
									const isActive = state.layout === layout;
									return (
										<Button
											key={layout}
											aria-pressed={isActive}
											color={isActive ? "primary" : undefined}
											data-active={isActive || undefined}
											size="xs"
											leftSection={<LayoutIcon layout={layout} />}
											onClick={() => onLayoutChange(layout)}
										>
											{LAYOUT_LABELS[layout]}
										</Button>
									);
								})}
							</Group>
						)}

						{enableCustomFields && (
							<Button
								size="xs"
								leftSection={<UploadSimple size={16} weight="light" />}
								onClick={() => setImportModalOpen(true)}
							>
								Import CSV
							</Button>
						)}

						{onExportCsv && (
							<Button
								size="xs"
								leftSection={<DownloadSimple size={16} weight="light" />}
								onClick={onExportCsv}
							>
								Export CSV
							</Button>
						)}
					</Group>
				</Group>
				{mutationError && (
					<Text size="xs" c="red" mt="xs">
						{mutationError}
					</Text>
				)}
			</Box>

			<Modal
				opened={saveModalOpen}
				onClose={() => setSaveModalOpen(false)}
				title="Save view"
			>
				<Stack gap="md">
					<Text size="xs" c="dimmed">
						Saves the active filters, sort order, grouping, and visible columns
						for this view.
					</Text>
					<TextInput
						label="View name"
						placeholder="For example: Renewals this quarter"
						size="sm"
						value={viewName}
						onChange={(e) => setViewName(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && canSave) {
								void handleSaveView();
							}
						}}
					/>
					<Checkbox
						checked={isShared}
						label="Share with all staff"
						size="sm"
						onChange={(e) => setIsShared(e.currentTarget.checked)}
					/>
					<Checkbox
						checked={isDefault}
						label="Set as default view"
						size="sm"
						onChange={(e) => setIsDefault(e.currentTarget.checked)}
					/>
					{mutationError && (
						<Text size="xs" c="red">
							{mutationError}
						</Text>
					)}
					<Group gap="sm">
						<Button
							disabled={!canSave}
							loading={createView.isPending}
							size="sm"
							variant="filled"
							onClick={() => void handleSaveView()}
						>
							Save view
						</Button>
						<Button
							color="gray"
							size="sm"
							variant="subtle"
							onClick={() => setSaveModalOpen(false)}
						>
							Cancel
						</Button>
					</Group>
				</Stack>
			</Modal>

			<CsvImportModal
				objectKey={objectKey}
				opened={importModalOpen}
				onClose={() => setImportModalOpen(false)}
			/>
		</>
	);
}
