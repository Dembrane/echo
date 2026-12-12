import {
	Box,
	Button,
	Checkbox,
	Group,
	Menu,
	Popover,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import {
	ArrowsDownUp,
	Copy,
	DotsThree,
	Funnel,
	MagnifyingGlass,
	PencilSimple,
	Plus,
	Trash,
	Users,
	X,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	useCreateSavedView,
	useDeleteSavedView,
	useSavedViews,
	useUpdateSavedView,
} from "./api";
import {
	defaultOperatorForKind,
	isQuickFilterActive,
	serializeViewStateForSave,
	toggleQuickFilter,
} from "./evaluate";
import {
	ColumnKindIcon,
	defaultFilterValueForColumn,
	FilterClauseEditor,
	formatFilterClauseValue,
} from "./FilterBar";
import { CsvImportModal, LayoutIcon } from "./SavedViewTabs";
import type {
	FilterClause,
	SavedViewRecord,
	StaffColumnDef,
	ViewToolbarProps,
} from "./types";
import { OPERATOR_LABELS } from "./types";
import { ViewOptionsPopover } from "./ViewOptionsPopover";
import styles from "./viewToolbar.module.css";

function errorMessage(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

interface PropertyPickerDropdownProps<T> {
	columns: readonly StaffColumnDef<T>[];
	placeholder: string;
	onPick: (col: StaffColumnDef<T>) => void;
}

function PropertyPickerDropdown<T>({
	columns,
	placeholder,
	onPick,
}: PropertyPickerDropdownProps<T>) {
	const [query, setQuery] = useState("");
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return columns;
		return columns.filter((col) => col.label.toLowerCase().includes(q));
	}, [columns, query]);

	return (
		<Stack gap="xs">
			<TextInput
				aria-label={placeholder}
				autoFocus
				placeholder={placeholder}
				size="xs"
				value={query}
				onChange={(e) => setQuery(e.currentTarget.value)}
			/>
			<div className={styles.popoverList}>
				{filtered.map((col) => (
					<button
						key={col.id}
						type="button"
						className={styles.menuRow}
						onClick={() => onPick(col)}
					>
						<span className={styles.menuRowLeft}>
							<ColumnKindIcon kind={col.kind} />
							<span className={styles.menuRowLabel}>{col.label}</span>
						</span>
					</button>
				))}
				{filtered.length === 0 && (
					<Text size="xs" c="dimmed" p="xs">
						No matching properties.
					</Text>
				)}
			</div>
		</Stack>
	);
}

export function ViewToolbar<T>({
	objectKey,
	presets,
	savedViews: externalSavedViews,
	enableRemoteViews = true,
	enableCustomFields = false,
	columns,
	state,
	onChange,
	availableLayouts,
	onSelectPreset,
	onSelectSavedView,
	isDirty,
	onReset,
	quickFilters = [],
	onExportCsv,
	primaryAction,
	searchPlaceholder = "Search records...",
	hasBoard = false,
}: ViewToolbarProps<T>) {
	const viewsQuery = useSavedViews(
		objectKey,
		enableRemoteViews && externalSavedViews === undefined,
	);
	const createView = useCreateSavedView(objectKey);
	const updateView = useUpdateSavedView(objectKey);
	const deleteView = useDeleteSavedView(objectKey);

	const savedViews =
		externalSavedViews ?? (enableRemoteViews ? (viewsQuery.data ?? []) : []);

	const defaultPresetId = presets[0]?.id ?? null;
	const activeId = state.activeViewId ?? defaultPresetId;
	const activeSavedView = useMemo(
		() => savedViews.find((v) => v.id === activeId) ?? null,
		[savedViews, activeId],
	);

	// Popover and menu state.
	const [tabMenuViewId, setTabMenuViewId] = useState<string | null>(null);
	const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [renameError, setRenameError] = useState<string | null>(null);

	const [newViewOpen, setNewViewOpen] = useState(false);
	const [newViewName, setNewViewName] = useState("");
	const [newViewShared, setNewViewShared] = useState(false);
	const [newViewError, setNewViewError] = useState<string | null>(null);

	const [saveAsNewOpen, setSaveAsNewOpen] = useState(false);
	const [saveAsNewName, setSaveAsNewName] = useState("");
	const [saveAsNewShared, setSaveAsNewShared] = useState(false);
	const [saveAsNewError, setSaveAsNewError] = useState<string | null>(null);

	const [barMutationError, setBarMutationError] = useState<string | null>(null);

	const [filterPickerOpen, setFilterPickerOpen] = useState(false);
	const [stripFilterPickerOpen, setStripFilterPickerOpen] = useState(false);
	const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
	const [sortSearch, setSortSearch] = useState("");
	const [editingClauseKey, setEditingClauseKey] = useState<string | null>(null);

	const [importModalOpen, setImportModalOpen] = useState(false);

	// Collapsible inline search state.
	const [searchExpanded, setSearchExpanded] = useState(false);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const isSearchOpen = searchExpanded || state.q.length > 0;

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.key !== "/" ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey
			) {
				return;
			}
			const target = event.target as HTMLElement | null;
			if (target) {
				if (
					target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable ||
					target.closest('[contenteditable="true"]') ||
					target.closest('[role="dialog"]')
				) {
					return;
				}
			}
			const input = searchInputRef.current;
			if (!input) return;
			event.preventDefault();
			setSearchExpanded(true);
			input.focus();
		};
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, []);

	const colMap = useMemo(() => {
		const map = new Map<string, StaffColumnDef<T>>();
		for (const col of columns) map.set(col.id, col);
		return map;
	}, [columns]);

	const filterableColumns = useMemo(
		() => columns.filter((col) => col.filterable !== false),
		[columns],
	);

	const sortableColumns = useMemo(
		() => columns.filter((col) => col.sortable !== false),
		[columns],
	);

	const filteredSortableColumns = useMemo(() => {
		const q = sortSearch.trim().toLowerCase();
		if (!q) return sortableColumns;
		return sortableColumns.filter((col) => col.label.toLowerCase().includes(q));
	}, [sortableColumns, sortSearch]);

	// Track clause ids that belong to an active quick filter displayed in the strip.
	const activeQuickFilterClauseIds = useMemo(() => {
		const ids = new Set<string>();
		for (const qf of quickFilters) {
			if (!isQuickFilterActive(state.filters, qf)) continue;
			for (let i = 0; i < qf.clauses.length; i++) {
				ids.add(`qf:${qf.id}:${i}`);
			}
		}
		return ids;
	}, [quickFilters, state.filters]);

	const visibleFilterClauses = useMemo(
		() =>
			state.filters
				.map((clause, index) => ({ clause, index }))
				.filter(
					({ clause }) =>
						!(clause.id && activeQuickFilterClauseIds.has(clause.id)),
				),
		[state.filters, activeQuickFilterClauseIds],
	);

	const openSearch = () => {
		setSearchExpanded(true);
		searchInputRef.current?.focus();
	};

	const handleAddFilterForColumn = (col: StaffColumnDef<T>) => {
		const operator = defaultOperatorForKind(col.kind);
		const value = defaultFilterValueForColumn(col, operator);
		const clauseId = `${col.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const nextClause: FilterClause = {
			field: col.id,
			id: clauseId,
			operator,
			...(value !== undefined ? { value } : {}),
		};
		onChange((curr) => ({
			filters: [...curr.filters, nextClause],
		}));
		setFilterPickerOpen(false);
		setStripFilterPickerOpen(false);
		setEditingClauseKey(clauseId);
	};

	const handleUpdateClause = (index: number, patch: Partial<FilterClause>) => {
		onChange((curr) => ({
			filters: curr.filters.map((clause, idx) =>
				idx === index ? { ...clause, ...patch } : clause,
			),
		}));
	};

	const handleRemoveClause = (index: number) => {
		onChange((curr) => ({
			filters: curr.filters.filter((_, idx) => idx !== index),
		}));
		setEditingClauseKey(null);
	};

	const handleAddSort = (columnId: string) => {
		onChange((curr) => {
			const existingIdx = curr.sorts.findIndex((s) => s.field === columnId);
			if (existingIdx !== -1) {
				return {
					sorts: curr.sorts.map((s, idx) =>
						idx === existingIdx
							? { ...s, direction: s.direction === "asc" ? "desc" : "asc" }
							: s,
					),
				};
			}
			return {
				sorts: [...curr.sorts, { direction: "asc", field: columnId }],
			};
		});
		setSortPopoverOpen(false);
		setSortSearch("");
	};

	const handleFlipSort = (index: number) => {
		onChange((curr) => ({
			sorts: curr.sorts.map((rule, idx) =>
				idx === index
					? { ...rule, direction: rule.direction === "asc" ? "desc" : "asc" }
					: rule,
			),
		}));
	};

	const handleRemoveSort = (index: number) => {
		onChange((curr) => ({
			sorts: curr.sorts.filter((_, idx) => idx !== index),
		}));
	};

	// Saved view mutations.
	const handleCreateFromState = async (
		name: string,
		isShared: boolean,
		onSuccessClose: () => void,
		onError: (msg: string) => void,
	) => {
		const trimmed = name.trim();
		if (!trimmed || createView.isPending) return;
		setBarMutationError(null);
		try {
			const created = await createView.mutateAsync({
				is_default: false,
				is_shared: isShared,
				layout: state.layout,
				name: trimmed,
				object_key: objectKey,
				position: savedViews.length * 10,
				state: serializeViewStateForSave(state),
			});
			onSuccessClose();
			onSelectSavedView(created);
		} catch (err) {
			onError(errorMessage(err, "Could not save view."));
		}
	};

	const handleSaveActiveView = async () => {
		if (!activeSavedView || updateView.isPending) return;
		setBarMutationError(null);
		try {
			await updateView.mutateAsync({
				id: activeSavedView.id,
				layout: state.layout,
				state: serializeViewStateForSave(state),
			});
		} catch (err) {
			setBarMutationError(errorMessage(err, "Could not save view changes."));
		}
	};

	const handleStartRename = (saved: SavedViewRecord) => {
		setTabMenuViewId(null);
		setRenameError(null);
		setRenameDraft(saved.name);
		setRenamingViewId(saved.id);
	};

	const handleConfirmRename = async (saved: SavedViewRecord) => {
		const trimmed = renameDraft.trim();
		if (!trimmed || updateView.isPending) return;
		setRenameError(null);
		try {
			await updateView.mutateAsync({
				id: saved.id,
				name: trimmed,
			});
			setRenamingViewId(null);
		} catch (err) {
			setRenameError(errorMessage(err, "Could not rename view."));
		}
	};

	const handleDuplicateSavedView = async (saved: SavedViewRecord) => {
		setTabMenuViewId(null);
		setBarMutationError(null);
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
			setBarMutationError(errorMessage(err, "Could not duplicate view."));
		}
	};

	const handleDeleteSavedView = async (saved: SavedViewRecord) => {
		setTabMenuViewId(null);
		setBarMutationError(null);
		try {
			await deleteView.mutateAsync(saved.id);
			if (activeId === saved.id && presets[0]) {
				onSelectPreset(presets[0]);
			}
		} catch (err) {
			setBarMutationError(errorMessage(err, "Could not delete view."));
		}
	};

	const hasQuickFilters = quickFilters.length > 0;
	const showStrip =
		state.filters.length > 0 ||
		state.sorts.length > 0 ||
		hasQuickFilters ||
		isDirty;

	const showReset =
		isDirty ||
		state.filters.length > 0 ||
		state.sorts.length > 0 ||
		state.q.length > 0;

	return (
		<div className={styles.toolbar}>
			{/* Primary view bar: wraps cleanly on narrow viewports so tabs and + New view never clip */}
			<div className={styles.bar}>
				<div className={styles.tabsCluster}>
					<div className={styles.tabsZone}>
						<Box
							className={styles.tabGroup}
							role="group"
							aria-label="Preset views"
						>
							{presets.map((preset) => {
								const isActive = activeId === preset.id;
								return (
									<button
										key={preset.id}
										type="button"
										className={styles.tab}
										aria-pressed={isActive}
										data-active={isActive || undefined}
										data-dirty={isActive && isDirty ? true : undefined}
										onClick={() => onSelectPreset(preset)}
									>
										<LayoutIcon layout={preset.layout ?? "table"} />
										<span>{preset.name}</span>
										{preset.badgeCount !== undefined && (
											<span className={styles.tabBadge}>
												{preset.badgeCount}
											</span>
										)}
										{isActive && isDirty && (
											<span
												className={styles.dirtyDot}
												aria-hidden="true"
												title="Unsaved changes"
											/>
										)}
									</button>
								);
							})}

							{savedViews.map((saved) => {
								const isActive = activeId === saved.id;
								const menuOpen =
									enableRemoteViews && tabMenuViewId === saved.id;
								const renaming =
									enableRemoteViews && renamingViewId === saved.id;

								return (
									<Popover
										key={saved.id}
										opened={renaming}
										onChange={(open) => {
											if (!open) {
												setRenamingViewId(null);
												setRenameError(null);
											}
										}}
										position="bottom-start"
										width={260}
										withinPortal
									>
										<Popover.Target>
											<div className={styles.savedTabWrap}>
												<button
													type="button"
													className={`${styles.tab} ${styles.savedTabButton}`}
													aria-pressed={isActive}
													data-active={isActive || undefined}
													data-dirty={isActive && isDirty ? true : undefined}
													onClick={() => onSelectSavedView(saved)}
													onContextMenu={(event) => {
														if (!enableRemoteViews) return;
														event.preventDefault();
														setTabMenuViewId(saved.id);
													}}
												>
													<LayoutIcon layout={saved.layout || "table"} />
													{saved.is_shared && (
														<Users
															size={16}
															weight="light"
															aria-hidden="true"
														/>
													)}
													<span>{saved.name}</span>
													{isActive && isDirty && (
														<span
															className={styles.dirtyDot}
															aria-hidden="true"
															title="Unsaved changes"
														/>
													)}
												</button>

												{enableRemoteViews && (
													<Menu
														opened={menuOpen}
														onChange={(open) =>
															setTabMenuViewId(open ? saved.id : null)
														}
														position="bottom-start"
														withinPortal
													>
														<Menu.Target>
															<button
																type="button"
																className={styles.tabMenuTrigger}
																data-open={menuOpen || undefined}
																aria-label={`View actions for ${saved.name}`}
																onClick={(event) => {
																	event.stopPropagation();
																	setTabMenuViewId(menuOpen ? null : saved.id);
																}}
															>
																<DotsThree size={16} weight="light" />
															</button>
														</Menu.Target>
														<Menu.Dropdown>
															<Menu.Item
																leftSection={
																	<PencilSimple size={16} weight="light" />
																}
																onClick={() => handleStartRename(saved)}
															>
																Rename
															</Menu.Item>
															<Menu.Item
																leftSection={<Copy size={16} weight="light" />}
																disabled={createView.isPending}
																onClick={() =>
																	void handleDuplicateSavedView(saved)
																}
															>
																Duplicate
															</Menu.Item>
															<Menu.Item
																color="red"
																leftSection={<Trash size={16} weight="light" />}
																disabled={deleteView.isPending}
																onClick={() =>
																	void handleDeleteSavedView(saved)
																}
															>
																Delete
															</Menu.Item>
														</Menu.Dropdown>
													</Menu>
												)}
											</div>
										</Popover.Target>
										<Popover.Dropdown p="sm">
											<Stack gap="sm">
												<TextInput
													aria-label="Rename view"
													autoFocus
													label="View name"
													size="xs"
													value={renameDraft}
													onChange={(e) =>
														setRenameDraft(e.currentTarget.value)
													}
													onKeyDown={(e) => {
														if (e.key === "Enter" && renameDraft.trim()) {
															void handleConfirmRename(saved);
														}
														if (e.key === "Escape") {
															setRenamingViewId(null);
															setRenameError(null);
														}
													}}
												/>
												{renameError && (
													<span className={styles.mutationErrorInline}>
														{renameError}
													</span>
												)}
												<Group gap="sm">
													<Button
														disabled={
															renameDraft.trim().length === 0 ||
															updateView.isPending
														}
														loading={updateView.isPending}
														size="xs"
														variant="filled"
														onClick={() => void handleConfirmRename(saved)}
													>
														Save
													</Button>
													<Button
														color="gray"
														size="xs"
														variant="subtle"
														onClick={() => {
															setRenamingViewId(null);
															setRenameError(null);
														}}
													>
														Cancel
													</Button>
												</Group>
											</Stack>
										</Popover.Dropdown>
									</Popover>
								);
							})}
						</Box>
					</div>

					{enableRemoteViews && (
						<Popover
							opened={newViewOpen}
							onChange={(open) => {
								setNewViewOpen(open);
								if (!open) setNewViewError(null);
							}}
							position="bottom-start"
							width={272}
							withinPortal
						>
							<Popover.Target>
								<button
									type="button"
									className={styles.newViewBtn}
									onClick={() => {
										setNewViewError(null);
										setNewViewOpen((o) => !o);
									}}
								>
									<Plus size={16} weight="light" />
									<span>New view</span>
								</button>
							</Popover.Target>
							<Popover.Dropdown p="sm">
								<Stack gap="sm">
									<TextInput
										autoFocus
										label="New view name"
										placeholder="For example: Renewals this quarter"
										size="xs"
										value={newViewName}
										onChange={(e) => setNewViewName(e.currentTarget.value)}
										onKeyDown={(e) => {
											if (e.key === "Enter" && newViewName.trim()) {
												void handleCreateFromState(
													newViewName,
													newViewShared,
													() => {
														setNewViewName("");
														setNewViewShared(false);
														setNewViewError(null);
														setNewViewOpen(false);
													},
													setNewViewError,
												);
											}
										}}
									/>
									<Checkbox
										checked={newViewShared}
										label="Share with staff who can access this table"
										size="xs"
										onChange={(e) => setNewViewShared(e.currentTarget.checked)}
									/>
									{newViewError && (
										<span className={styles.mutationErrorInline}>
											{newViewError}
										</span>
									)}
									<Group gap="sm">
										<Button
											disabled={
												newViewName.trim().length === 0 || createView.isPending
											}
											loading={createView.isPending}
											size="xs"
											variant="filled"
											onClick={() =>
												void handleCreateFromState(
													newViewName,
													newViewShared,
													() => {
														setNewViewName("");
														setNewViewShared(false);
														setNewViewError(null);
														setNewViewOpen(false);
													},
													setNewViewError,
												)
											}
										>
											Create view
										</Button>
										<Button
											color="gray"
											size="xs"
											variant="subtle"
											onClick={() => {
												setNewViewOpen(false);
												setNewViewError(null);
											}}
										>
											Cancel
										</Button>
									</Group>
								</Stack>
							</Popover.Dropdown>
						</Popover>
					)}
				</div>

				{/* Right action zone */}
				<div className={styles.actionsZone}>
					{filterableColumns.length > 0 && (
						<Popover
							opened={filterPickerOpen}
							onChange={setFilterPickerOpen}
							position="bottom-end"
							width={240}
							withinPortal
						>
							<Popover.Target>
								<button
									type="button"
									className={styles.toolBtn}
									data-active={
										state.filters.length > 0 || filterPickerOpen || undefined
									}
									onClick={() => setFilterPickerOpen((o) => !o)}
								>
									<Funnel size={16} weight="light" />
									<span>Filter</span>
									{state.filters.length > 0 && (
										<span className={styles.toolCount}>
											{state.filters.length}
										</span>
									)}
								</button>
							</Popover.Target>
							<Popover.Dropdown p="sm">
								<PropertyPickerDropdown
									columns={filterableColumns}
									placeholder="Filter by..."
									onPick={handleAddFilterForColumn}
								/>
							</Popover.Dropdown>
						</Popover>
					)}

					{sortableColumns.length > 0 && (
						<Popover
							opened={sortPopoverOpen}
							onChange={(open) => {
								setSortPopoverOpen(open);
								if (!open) setSortSearch("");
							}}
							position="bottom-end"
							width={256}
							withinPortal
						>
							<Popover.Target>
								<button
									type="button"
									className={styles.toolBtn}
									data-active={
										state.sorts.length > 0 || sortPopoverOpen || undefined
									}
									onClick={() => setSortPopoverOpen((o) => !o)}
								>
									<ArrowsDownUp size={16} weight="light" />
									<span>Sort</span>
									{state.sorts.length > 0 && (
										<span className={styles.toolCount}>
											{state.sorts.length}
										</span>
									)}
								</button>
							</Popover.Target>
							<Popover.Dropdown p="sm">
								<Stack gap="xs">
									<TextInput
										aria-label="Sort by"
										autoFocus
										placeholder="Sort by..."
										size="xs"
										value={sortSearch}
										onChange={(e) => setSortSearch(e.currentTarget.value)}
									/>
									<div className={styles.popoverList}>
										{filteredSortableColumns.map((col) => {
											const existing = state.sorts.find(
												(s) => s.field === col.id,
											);
											return (
												<button
													key={col.id}
													type="button"
													className={styles.menuRow}
													data-active={existing ? true : undefined}
													onClick={() => handleAddSort(col.id)}
												>
													<span className={styles.menuRowLeft}>
														<ColumnKindIcon kind={col.kind} />
														<span className={styles.menuRowLabel}>
															{col.label}
														</span>
													</span>
													{existing && (
														<span className={styles.menuRowRight}>
															{existing.direction === "asc" ? "↑" : "↓"}
														</span>
													)}
												</button>
											);
										})}
										{filteredSortableColumns.length === 0 && (
											<Text size="xs" c="dimmed" p="xs">
												No matching properties.
											</Text>
										)}
									</div>
									{state.sorts.length > 0 && (
										<>
											<hr className={styles.divider} />
											<button
												type="button"
												className={styles.menuRow}
												onClick={() => {
													onChange({ sorts: [] });
													setSortPopoverOpen(false);
												}}
											>
												<span>Clear sorts</span>
											</button>
										</>
									)}
								</Stack>
							</Popover.Dropdown>
						</Popover>
					)}

					<div
						className={styles.searchBox}
						data-expanded={isSearchOpen || undefined}
					>
						<button
							type="button"
							className={styles.searchIconBtn}
							aria-label="Search"
							title="Search (/)"
							onClick={openSearch}
						>
							<MagnifyingGlass size={16} weight="light" />
						</button>
						<input
							ref={searchInputRef}
							type="text"
							className={styles.searchInput}
							aria-hidden={!isSearchOpen}
							aria-keyshortcuts="/"
							aria-label={searchPlaceholder}
							placeholder={searchPlaceholder}
							tabIndex={isSearchOpen ? 0 : -1}
							value={state.q}
							onChange={(event) => onChange({ q: event.currentTarget.value })}
							onBlur={(event) => {
								if (event.currentTarget.value.length === 0) {
									setSearchExpanded(false);
								}
							}}
							onKeyDown={(event) => {
								if (event.key === "Escape") {
									event.preventDefault();
									event.stopPropagation();
									onChange({ q: "" });
									setSearchExpanded(false);
									event.currentTarget.blur();
								}
							}}
						/>
						{isSearchOpen && state.q.length > 0 && (
							<button
								type="button"
								className={styles.searchClearBtn}
								aria-label="Clear search"
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => {
									onChange({ q: "" });
									searchInputRef.current?.focus();
								}}
							>
								<X size={16} weight="light" />
							</button>
						)}
					</div>

					<ViewOptionsPopover
						columns={columns}
						state={state}
						onChange={onChange}
						availableLayouts={availableLayouts}
						hasBoard={hasBoard}
						enableCustomFields={enableCustomFields}
						onExportCsv={onExportCsv}
						onOpenImportCsv={
							enableCustomFields ? () => setImportModalOpen(true) : undefined
						}
					/>

					{primaryAction}
				</div>
			</div>

			{/* Inline error message for bar-level view mutations */}
			{barMutationError && (
				<div className={styles.mutationError} role="alert">
					<span>{barMutationError}</span>
					<button
						type="button"
						className={styles.searchClearBtn}
						aria-label="Dismiss error"
						onClick={() => setBarMutationError(null)}
					>
						<X size={16} weight="light" />
					</button>
				</div>
			)}

			{/* Conditional second strip: 0px when inactive */}
			{showStrip && (
				<div className={styles.strip}>
					<div className={styles.stripLeft}>
						{quickFilters.map((qf) => {
							const active = isQuickFilterActive(state.filters, qf);
							return (
								<button
									key={qf.id}
									type="button"
									className={styles.pill}
									aria-pressed={active}
									data-active={active || undefined}
									onClick={() =>
										onChange((curr) => ({
											filters: toggleQuickFilter(curr.filters, qf),
										}))
									}
								>
									{qf.label}
								</button>
							);
						})}

						{visibleFilterClauses.map(({ clause, index }) => {
							const col = colMap.get(clause.field);
							const fieldLabel = col?.label ?? clause.field;
							const opLabel =
								OPERATOR_LABELS[clause.operator] ?? clause.operator;
							const valText = formatFilterClauseValue(col, clause);
							const clauseKey =
								clause.id ?? `${clause.field}-${clause.operator}-${index}`;
							const isEditing = editingClauseKey === clauseKey;

							return (
								<Popover
									key={clauseKey}
									opened={isEditing}
									onChange={(open) =>
										setEditingClauseKey(open ? clauseKey : null)
									}
									position="bottom-start"
									width={256}
									withinPortal
								>
									<Popover.Target>
										<div
											className={styles.clausePill}
											data-active={isEditing || undefined}
										>
											<button
												type="button"
												className={styles.clausePillBody}
												onClick={() =>
													setEditingClauseKey(isEditing ? null : clauseKey)
												}
											>
												<b>{fieldLabel}</b>
												<span className={styles.clauseOp}>{opLabel}</span>
												{valText && <span>{valText}</span>}
											</button>
											<button
												type="button"
												className={styles.pillRemove}
												aria-label={`Remove filter ${fieldLabel}`}
												onClick={() => handleRemoveClause(index)}
											>
												<X size={16} weight="light" />
											</button>
										</div>
									</Popover.Target>
									<Popover.Dropdown p="sm">
										<FilterClauseEditor
											clause={clause}
											column={col}
											onUpdate={(patch) => handleUpdateClause(index, patch)}
											onRemove={() => handleRemoveClause(index)}
										/>
									</Popover.Dropdown>
								</Popover>
							);
						})}

						{state.sorts.map((rule, index) => {
							const col = colMap.get(rule.field);
							const fieldLabel = col?.label ?? rule.field;
							const arrow = rule.direction === "asc" ? "↑" : "↓";
							return (
								<div
									key={`${rule.field}-${index}`}
									className={styles.clausePill}
								>
									<button
										type="button"
										className={styles.clausePillBody}
										title="Flip sort direction"
										onClick={() => handleFlipSort(index)}
									>
										<span>{arrow}</span>
										<span>{fieldLabel}</span>
									</button>
									<button
										type="button"
										className={styles.pillRemove}
										aria-label={`Remove sort ${fieldLabel}`}
										onClick={() => handleRemoveSort(index)}
									>
										<X size={16} weight="light" />
									</button>
								</div>
							);
						})}

						{filterableColumns.length > 0 && (
							<Popover
								opened={stripFilterPickerOpen}
								onChange={setStripFilterPickerOpen}
								position="bottom-start"
								width={240}
								withinPortal
							>
								<Popover.Target>
									<button
										type="button"
										className={styles.addFilterBtn}
										onClick={() => setStripFilterPickerOpen((o) => !o)}
									>
										<Plus size={16} weight="light" />
										<span>Add filter</span>
									</button>
								</Popover.Target>
								<Popover.Dropdown p="sm">
									<PropertyPickerDropdown
										columns={filterableColumns}
										placeholder="Filter by..."
										onPick={handleAddFilterForColumn}
									/>
								</Popover.Dropdown>
							</Popover>
						)}
					</div>

					<div className={styles.stripRight}>
						{showReset && (
							<button
								type="button"
								className={styles.resetBtn}
								onClick={onReset}
							>
								Reset
							</button>
						)}

						{isDirty &&
							enableRemoteViews &&
							(activeSavedView ? (
								<button
									type="button"
									className={styles.saveActionBtn}
									disabled={updateView.isPending}
									onClick={() => void handleSaveActiveView()}
								>
									Save view
								</button>
							) : (
								<Popover
									opened={saveAsNewOpen}
									onChange={(open) => {
										setSaveAsNewOpen(open);
										if (!open) setSaveAsNewError(null);
									}}
									position="bottom-end"
									width={272}
									withinPortal
								>
									<Popover.Target>
										<button
											type="button"
											className={styles.saveActionBtn}
											onClick={() => {
												setSaveAsNewError(null);
												setSaveAsNewOpen((o) => !o);
											}}
										>
											Save as new
										</button>
									</Popover.Target>
									<Popover.Dropdown p="sm">
										<Stack gap="sm">
											<TextInput
												autoFocus
												label="View name"
												placeholder="For example: Renewals this quarter"
												size="xs"
												value={saveAsNewName}
												onChange={(e) =>
													setSaveAsNewName(e.currentTarget.value)
												}
												onKeyDown={(e) => {
													if (e.key === "Enter" && saveAsNewName.trim()) {
														void handleCreateFromState(
															saveAsNewName,
															saveAsNewShared,
															() => {
																setSaveAsNewName("");
																setSaveAsNewShared(false);
																setSaveAsNewError(null);
																setSaveAsNewOpen(false);
															},
															setSaveAsNewError,
														);
													}
												}}
											/>
											<Checkbox
												checked={saveAsNewShared}
												label="Share with staff who can access this table"
												size="xs"
												onChange={(e) =>
													setSaveAsNewShared(e.currentTarget.checked)
												}
											/>
											{saveAsNewError && (
												<span className={styles.mutationErrorInline}>
													{saveAsNewError}
												</span>
											)}
											<Group gap="sm">
												<Button
													disabled={
														saveAsNewName.trim().length === 0 ||
														createView.isPending
													}
													loading={createView.isPending}
													size="xs"
													variant="filled"
													onClick={() =>
														void handleCreateFromState(
															saveAsNewName,
															saveAsNewShared,
															() => {
																setSaveAsNewName("");
																setSaveAsNewShared(false);
																setSaveAsNewError(null);
																setSaveAsNewOpen(false);
															},
															setSaveAsNewError,
														)
													}
												>
													Save view
												</Button>
												<Button
													color="gray"
													size="xs"
													variant="subtle"
													onClick={() => {
														setSaveAsNewOpen(false);
														setSaveAsNewError(null);
													}}
												>
													Cancel
												</Button>
											</Group>
										</Stack>
									</Popover.Dropdown>
								</Popover>
							))}
					</div>
				</div>
			)}

			{enableCustomFields && (
				<CsvImportModal
					objectKey={objectKey}
					opened={importModalOpen}
					onClose={() => setImportModalOpen(false)}
				/>
			)}
		</div>
	);
}
