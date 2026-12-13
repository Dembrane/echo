import {
	ActionIcon,
	Box,
	Button,
	Checkbox,
	Group,
	NativeSelect,
	Popover,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import {
	ArrowsDownUp,
	CalendarBlank,
	CheckSquare,
	Columns,
	CurrencyEur,
	EnvelopeSimple,
	Funnel,
	Hash,
	LinkSimple,
	MagnifyingGlass,
	Plus,
	Rows,
	Tag,
	TextT,
	Trash,
	X,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
	FieldKind,
	FilterClause,
	FilterOperator,
	SortRule,
	StaffColumnDef,
	ViewState,
} from "./types";
import {
	isNumericKind,
	isValuelessOperator,
	normalizeSelectOptions,
	OPERATOR_LABELS,
	OPERATORS_BY_KIND,
} from "./types";

export interface FilterBarProps<T> {
	columns: readonly StaffColumnDef<T>[];
	state: ViewState;
	onChange: (
		updater:
			| Partial<ViewState>
			| ((current: ViewState) => Partial<ViewState> | ViewState),
	) => void;
	searchPlaceholder?: string;
	enableGroupBy?: boolean;
	enableSearchShortcut?: boolean;
}

export function ColumnKindIcon({ kind }: { kind: FieldKind }) {
	switch (kind) {
		case "currency":
		case "currency_eur":
			return <CurrencyEur size={16} weight="light" />;
		case "number":
			return <Hash size={16} weight="light" />;
		case "select":
		case "multiselect":
		case "multi_select":
			return <Tag size={16} weight="light" />;
		case "boolean":
			return <CheckSquare size={16} weight="light" />;
		case "date":
			return <CalendarBlank size={16} weight="light" />;
		case "url":
			return <LinkSimple size={16} weight="light" />;
		case "email":
			return <EnvelopeSimple size={16} weight="light" />;
		default:
			return <TextT size={16} weight="light" />;
	}
}

export function isDayCountOperator(operator: FilterOperator): boolean {
	return operator === "in_next_days" || operator === "in_last_days";
}

export function formatFilterClauseValue<T>(
	col: StaffColumnDef<T> | undefined,
	clause: FilterClause,
): string {
	if (isValuelessOperator(clause.operator)) return "";
	const { value } = clause;
	if (value === null || value === undefined || value === "") return "";
	if (isDayCountOperator(clause.operator)) {
		return `${String(value)}d`;
	}
	if (typeof value === "boolean") return value ? "Yes" : "No";
	const optionLabel = (raw: unknown): string => {
		const str = String(raw);
		const match = col?.options?.find((opt) => opt.value === str);
		return match ? match.label : str;
	};
	if (Array.isArray(value)) {
		return value.map(optionLabel).join(", ");
	}
	return optionLabel(value);
}

export function defaultFilterValueForColumn<T>(
	col: StaffColumnDef<T> | undefined,
	operator: FilterOperator,
): unknown {
	if (!col || isValuelessOperator(operator)) return undefined;
	if (isDayCountOperator(operator)) return 30;
	if (col.kind === "boolean") return true;
	if (operator === "in") return [];
	if (col.kind === "select") {
		const opts = col.options ?? normalizeSelectOptions(undefined);
		return opts[0]?.value ?? "";
	}
	return "";
}

function defaultDraftStringForColumn<T>(
	col: StaffColumnDef<T> | undefined,
	operator: FilterOperator,
): string {
	const value = defaultFilterValueForColumn(col, operator);
	if (value === undefined || value === null) return "";
	if (Array.isArray(value)) return value.join(", ");
	return String(value);
}

export interface FilterClauseEditorProps<T> {
	clause: FilterClause;
	column: StaffColumnDef<T> | undefined;
	onUpdate: (patch: Partial<FilterClause>) => void;
	onRemove: () => void;
}

export function FilterClauseEditor<T>({
	clause,
	column,
	onUpdate,
	onRemove,
}: FilterClauseEditorProps<T>) {
	const kind: FieldKind = column?.kind ?? "text";
	const validOperators = OPERATORS_BY_KIND[kind] ?? OPERATORS_BY_KIND.text;
	const selectOptions = column?.options ?? [];
	const valueless = isValuelessOperator(clause.operator);
	const dayCount = isDayCountOperator(clause.operator);

	const handleOperatorChange = (nextOp: FilterOperator) => {
		if (isValuelessOperator(nextOp)) {
			onUpdate({ operator: nextOp, value: undefined });
			return;
		}
		if (isDayCountOperator(nextOp)) {
			const currentNum = Number(clause.value);
			const nextVal =
				clause.value !== undefined &&
				clause.value !== "" &&
				Number.isFinite(currentNum)
					? currentNum
					: 30;
			onUpdate({ operator: nextOp, value: nextVal });
			return;
		}
		if (nextOp === "in") {
			const nextVal = Array.isArray(clause.value)
				? clause.value
				: clause.value
					? [String(clause.value)]
					: [];
			onUpdate({ operator: nextOp, value: nextVal });
			return;
		}
		if (Array.isArray(clause.value)) {
			onUpdate({
				operator: nextOp,
				value: clause.value[0] ?? defaultFilterValueForColumn(column, nextOp),
			});
			return;
		}
		if (
			clause.value === undefined ||
			clause.value === null ||
			clause.value === ""
		) {
			onUpdate({
				operator: nextOp,
				value: defaultFilterValueForColumn(column, nextOp),
			});
			return;
		}
		onUpdate({ operator: nextOp });
	};

	const selectedValues = Array.isArray(clause.value)
		? clause.value.map(String)
		: clause.value !== undefined && clause.value !== null && clause.value !== ""
			? [String(clause.value)]
			: [];

	const toggleMultiValue = (optionValue: string, checked: boolean) => {
		const next = checked
			? [...new Set([...selectedValues, optionValue])]
			: selectedValues.filter((v) => v !== optionValue);
		onUpdate({ value: next });
	};

	return (
		<Stack gap="sm">
			<Group gap="xs" justify="space-between" wrap="nowrap">
				<Text size="xs">
					<b>{column?.label ?? clause.field}</b>
				</Text>
				<ActionIcon
					aria-label={`Remove filter ${column?.label ?? clause.field}`}
					color="gray"
					size="xs"
					variant="subtle"
					onClick={onRemove}
				>
					<Trash size={16} weight="light" />
				</ActionIcon>
			</Group>

			<NativeSelect
				aria-label="Filter operator"
				size="xs"
				value={clause.operator}
				onChange={(e) =>
					handleOperatorChange(e.currentTarget.value as FilterOperator)
				}
				data={validOperators.map((op) => ({
					label: OPERATOR_LABELS[op],
					value: op,
				}))}
			/>

			{!valueless &&
				(dayCount ? (
					<TextInput
						aria-label="Number of days"
						min={0}
						placeholder="Days"
						size="xs"
						step={1}
						type="number"
						value={
							clause.value === undefined || clause.value === null
								? ""
								: String(clause.value)
						}
						onChange={(e) => {
							const raw = e.currentTarget.value;
							if (raw === "") {
								onUpdate({ value: "" });
								return;
							}
							const parsed = Number(raw);
							onUpdate({ value: Number.isFinite(parsed) ? parsed : raw });
						}}
					/>
				) : kind === "boolean" ? (
					<NativeSelect
						aria-label="Filter value"
						size="xs"
						value={
							clause.value === false || clause.value === "false"
								? "false"
								: "true"
						}
						onChange={(e) =>
							onUpdate({ value: e.currentTarget.value === "true" })
						}
						data={[
							{ label: "Yes", value: "true" },
							{ label: "No", value: "false" },
						]}
					/>
				) : clause.operator === "in" && selectOptions.length > 0 ? (
					<Stack gap="xs">
						{selectOptions.map((opt) => (
							<Checkbox
								key={opt.value}
								checked={selectedValues.includes(opt.value)}
								label={opt.label}
								size="xs"
								onChange={(e) =>
									toggleMultiValue(opt.value, e.currentTarget.checked)
								}
							/>
						))}
					</Stack>
				) : (kind === "select" ||
						kind === "multiselect" ||
						kind === "multi_select") &&
					(clause.operator === "eq" || clause.operator === "neq") &&
					selectOptions.length > 0 ? (
					<NativeSelect
						aria-label="Filter value"
						size="xs"
						value={
							clause.value !== undefined && clause.value !== null
								? String(clause.value)
								: (selectOptions[0]?.value ?? "")
						}
						onChange={(e) => onUpdate({ value: e.currentTarget.value })}
						data={selectOptions.map((opt) => ({
							label: opt.label,
							value: opt.value,
						}))}
					/>
				) : kind === "date" ? (
					<TextInput
						aria-label="Filter value"
						size="xs"
						type="date"
						value={
							clause.value === undefined || clause.value === null
								? ""
								: String(clause.value)
						}
						onChange={(e) => onUpdate({ value: e.currentTarget.value })}
					/>
				) : isNumericKind(kind) ? (
					<TextInput
						aria-label="Filter value"
						placeholder="0"
						size="xs"
						type="number"
						value={
							clause.value === undefined || clause.value === null
								? ""
								: String(clause.value)
						}
						onChange={(e) => {
							const raw = e.currentTarget.value;
							if (raw === "") {
								onUpdate({ value: "" });
								return;
							}
							const parsed = Number(raw);
							onUpdate({ value: Number.isFinite(parsed) ? parsed : raw });
						}}
					/>
				) : (
					<TextInput
						aria-label="Filter value"
						placeholder={
							clause.operator === "in"
								? "Comma-separated values"
								: "Enter value"
						}
						size="xs"
						value={
							Array.isArray(clause.value)
								? clause.value.map(String).join(", ")
								: clause.value === undefined || clause.value === null
									? ""
									: String(clause.value)
						}
						onChange={(e) => {
							const raw = e.currentTarget.value;
							if (clause.operator === "in") {
								onUpdate({
									value: raw
										.split(",")
										.map((part) => part.trim())
										.filter(Boolean),
								});
								return;
							}
							onUpdate({ value: raw });
						}}
					/>
				))}
		</Stack>
	);
}

export function FilterBar<T>({
	columns,
	state,
	onChange,
	searchPlaceholder = "Search records...",
	enableGroupBy = true,
	enableSearchShortcut = true,
}: FilterBarProps<T>) {
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!enableSearchShortcut) return;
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
			input.focus();
		};
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [enableSearchShortcut]);

	const filterableColumns = useMemo(
		() => columns.filter((col) => col.filterable !== false),
		[columns],
	);
	const sortableColumns = useMemo(
		() => columns.filter((col) => col.sortable !== false),
		[columns],
	);
	const hideableColumns = useMemo(
		() => columns.filter((col) => col.hideable !== false),
		[columns],
	);
	const groupableColumns = useMemo(
		() => columns.filter((col) => col.groupable === true),
		[columns],
	);

	const colMap = useMemo(() => {
		const m = new Map<string, StaffColumnDef<T>>();
		for (const col of columns) m.set(col.id, col);
		return m;
	}, [columns]);

	const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
	const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
	const [columnsPopoverOpen, setColumnsPopoverOpen] = useState(false);

	const initialField = filterableColumns[0]?.id ?? "";
	const initialKind = filterableColumns[0]?.kind ?? "text";
	const initialOperator = OPERATORS_BY_KIND[initialKind][0] ?? "contains";

	const [draftField, setDraftField] = useState<string>(initialField);
	const [draftOperator, setDraftOperator] =
		useState<FilterOperator>(initialOperator);
	const [draftValue, setDraftValue] = useState<string>(() =>
		defaultDraftStringForColumn(filterableColumns[0], initialOperator),
	);

	const selectedColumn =
		colMap.get(draftField) ?? filterableColumns[0] ?? undefined;
	const validOperators = selectedColumn
		? OPERATORS_BY_KIND[selectedColumn.kind]
		: OPERATORS_BY_KIND.text;
	const activeOperator = validOperators.includes(draftOperator)
		? draftOperator
		: (validOperators[0] ?? "contains");

	const handleFieldChange = (nextFieldId: string) => {
		const nextCol = colMap.get(nextFieldId);
		const nextOps = nextCol
			? OPERATORS_BY_KIND[nextCol.kind]
			: OPERATORS_BY_KIND.text;
		const nextOp = nextOps[0] ?? "contains";
		setDraftField(nextFieldId);
		setDraftOperator(nextOp);
		setDraftValue(defaultDraftStringForColumn(nextCol, nextOp));
	};

	const handleOperatorChange = (nextOp: FilterOperator) => {
		setDraftOperator(nextOp);
		if (isValuelessOperator(nextOp)) {
			setDraftValue("");
		} else if (!draftValue && selectedColumn) {
			setDraftValue(defaultDraftStringForColumn(selectedColumn, nextOp));
		}
	};

	const handleApplyFilter = () => {
		if (!selectedColumn) return;
		const valueless = isValuelessOperator(activeOperator);
		if (!valueless && draftValue.trim().length === 0) return;

		let parsedValue: unknown = draftValue.trim();
		if (valueless) {
			parsedValue = undefined;
		} else if (isDayCountOperator(activeOperator)) {
			const num = Number(draftValue);
			parsedValue = Number.isFinite(num) ? num : draftValue.trim();
		} else if (selectedColumn.kind === "boolean") {
			parsedValue = draftValue === "true";
		} else if (isNumericKind(selectedColumn.kind)) {
			const num = Number(draftValue);
			parsedValue = Number.isFinite(num) ? num : draftValue.trim();
		} else if (activeOperator === "in") {
			parsedValue = draftValue
				.split(",")
				.map((part) => part.trim())
				.filter(Boolean);
		}

		const nextClause: FilterClause = {
			field: selectedColumn.id,
			id: `${selectedColumn.id}-${Date.now()}`,
			operator: activeOperator,
			...(valueless ? {} : { value: parsedValue }),
		};

		onChange((curr) => ({
			filters: [...curr.filters, nextClause],
		}));
		setDraftValue(defaultDraftStringForColumn(selectedColumn, activeOperator));
		setFilterPopoverOpen(false);
	};

	const handleRemoveFilter = (index: number) => {
		onChange((curr) => ({
			filters: curr.filters.filter((_, idx) => idx !== index),
		}));
	};

	const handleAddSortRule = () => {
		const used = new Set(state.sorts.map((s) => s.field));
		const candidate =
			sortableColumns.find((col) => !used.has(col.id)) ?? sortableColumns[0];
		if (!candidate) return;
		onChange((curr) => ({
			sorts: [...curr.sorts, { direction: "asc", field: candidate.id }],
		}));
	};

	const handleUpdateSort = (index: number, patch: Partial<SortRule>) => {
		onChange((curr) => ({
			sorts: curr.sorts.map((rule, idx) =>
				idx === index ? { ...rule, ...patch } : rule,
			),
		}));
	};

	const handleRemoveSort = (index: number) => {
		onChange((curr) => ({
			sorts: curr.sorts.filter((_, idx) => idx !== index),
		}));
	};

	const handleToggleColumn = (columnId: string, visible: boolean) => {
		onChange((curr) => {
			const nextHidden = new Set(curr.hiddenColumns);
			if (visible) {
				nextHidden.delete(columnId);
			} else {
				nextHidden.add(columnId);
			}
			return { hiddenColumns: [...nextHidden] };
		});
	};

	const hasActiveCriteria =
		state.q.trim().length > 0 ||
		state.filters.length > 0 ||
		state.sorts.length > 0 ||
		Boolean(state.groupBy);

	const handleClearAll = () => {
		onChange({
			filters: [],
			groupBy: null,
			q: "",
			sorts: [],
		});
	};

	const selectOptions = selectedColumn?.options ?? [];

	return (
		<Stack gap="sm">
			<Group gap="sm" justify="space-between" wrap="wrap">
				<Group gap="sm" wrap="wrap" style={{ flex: 1 }}>
					<TextInput
						ref={searchInputRef}
						aria-keyshortcuts={enableSearchShortcut ? "/" : undefined}
						aria-label={searchPlaceholder}
						placeholder={searchPlaceholder}
						size="xs"
						value={state.q}
						onChange={(event) => onChange({ q: event.currentTarget.value })}
						leftSection={<MagnifyingGlass size={16} weight="light" />}
						rightSection={
							state.q ? (
								<ActionIcon
									aria-label="Clear search"
									color="gray"
									size="xs"
									variant="subtle"
									onClick={() => onChange({ q: "" })}
								>
									<X size={16} weight="light" />
								</ActionIcon>
							) : null
						}
						style={{ minWidth: 220 }}
					/>

					<Group gap={0} className="app-joined" data-joined>
						{filterableColumns.length > 0 && (
							<Popover
								opened={filterPopoverOpen}
								onChange={setFilterPopoverOpen}
								position="bottom-start"
								width={300}
							>
								<Popover.Target>
									<Button
										size="xs"
										leftSection={<Funnel size={16} weight="light" />}
										onClick={() => setFilterPopoverOpen((o) => !o)}
									>
										+ Filter
									</Button>
								</Popover.Target>
								<Popover.Dropdown p="md">
									<Stack gap="sm">
										<NativeSelect
											label="Field"
											size="xs"
											value={selectedColumn?.id ?? ""}
											onChange={(e) => handleFieldChange(e.currentTarget.value)}
											data={filterableColumns.map((col) => ({
												label: col.label,
												value: col.id,
											}))}
										/>
										<NativeSelect
											label="Operator"
											size="xs"
											value={activeOperator}
											onChange={(e) =>
												handleOperatorChange(
													e.currentTarget.value as FilterOperator,
												)
											}
											data={validOperators.map((op) => ({
												label: OPERATOR_LABELS[op],
												value: op,
											}))}
										/>
										{!isValuelessOperator(activeOperator) &&
											selectedColumn &&
											(isDayCountOperator(activeOperator) ? (
												<TextInput
													label="Days"
													min={0}
													placeholder="30"
													size="xs"
													step={1}
													type="number"
													value={draftValue}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
													onKeyDown={(e) => {
														if (e.key === "Enter") handleApplyFilter();
													}}
												/>
											) : selectedColumn.kind === "boolean" ? (
												<NativeSelect
													label="Value"
													size="xs"
													value={draftValue || "true"}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
													data={[
														{ label: "Yes", value: "true" },
														{ label: "No", value: "false" },
													]}
												/>
											) : selectedColumn.kind === "select" &&
												activeOperator !== "in" &&
												selectOptions.length > 0 ? (
												<NativeSelect
													label="Value"
													size="xs"
													value={draftValue || (selectOptions[0]?.value ?? "")}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
													data={selectOptions.map((opt) => ({
														label: opt.label,
														value: opt.value,
													}))}
												/>
											) : selectedColumn.kind === "date" ? (
												<TextInput
													label="Value"
													size="xs"
													type="date"
													value={draftValue}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
												/>
											) : isNumericKind(selectedColumn.kind) ? (
												<TextInput
													label="Value"
													placeholder="0"
													size="xs"
													type="number"
													value={draftValue}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
													onKeyDown={(e) => {
														if (e.key === "Enter") handleApplyFilter();
													}}
												/>
											) : (
												<TextInput
													label="Value"
													placeholder={
														activeOperator === "in"
															? "Comma-separated values"
															: "Enter value"
													}
													size="xs"
													value={draftValue}
													onChange={(e) => setDraftValue(e.currentTarget.value)}
													onKeyDown={(e) => {
														if (e.key === "Enter") handleApplyFilter();
													}}
												/>
											))}
										<Group gap="sm">
											<Button
												size="xs"
												variant="filled"
												onClick={handleApplyFilter}
											>
												Apply filter
											</Button>
											<Button
												color="gray"
												size="xs"
												variant="subtle"
												onClick={() => setFilterPopoverOpen(false)}
											>
												Cancel
											</Button>
										</Group>
									</Stack>
								</Popover.Dropdown>
							</Popover>
						)}

						{sortableColumns.length > 0 && (
							<Popover
								opened={sortPopoverOpen}
								onChange={setSortPopoverOpen}
								position="bottom-start"
								width={320}
							>
								<Popover.Target>
									<Button
										size="xs"
										color={state.sorts.length > 0 ? "primary" : undefined}
										leftSection={<ArrowsDownUp size={16} weight="light" />}
										onClick={() => setSortPopoverOpen((o) => !o)}
									>
										{state.sorts.length > 0
											? `Sort (${state.sorts.length})`
											: "Sort"}
									</Button>
								</Popover.Target>
								<Popover.Dropdown p="md">
									<Stack gap="sm">
										<Text size="xs" c="dimmed">
											Sort order (first rule takes priority)
										</Text>
										{state.sorts.length === 0 && (
											<Text size="xs" c="dimmed">
												No active sort rules.
											</Text>
										)}
										{state.sorts.map((rule, index) => (
											<Group
												key={`${rule.field}-${index}`}
												gap="xs"
												wrap="nowrap"
											>
												<NativeSelect
													aria-label={`Sort field ${index + 1}`}
													size="xs"
													style={{ flex: 1 }}
													value={rule.field}
													onChange={(e) =>
														handleUpdateSort(index, {
															field: e.currentTarget.value,
														})
													}
													data={sortableColumns.map((col) => ({
														label: col.label,
														value: col.id,
													}))}
												/>
												<NativeSelect
													aria-label={`Sort direction ${index + 1}`}
													size="xs"
													value={rule.direction}
													onChange={(e) =>
														handleUpdateSort(index, {
															direction: e.currentTarget.value as
																| "asc"
																| "desc",
														})
													}
													data={[
														{ label: "Asc", value: "asc" },
														{ label: "Desc", value: "desc" },
													]}
												/>
												<ActionIcon
													aria-label="Remove sort rule"
													color="gray"
													size="sm"
													variant="subtle"
													onClick={() => handleRemoveSort(index)}
												>
													<X size={16} weight="light" />
												</ActionIcon>
											</Group>
										))}
										<Group gap="sm">
											<Button
												size="xs"
												variant="subtle"
												leftSection={<Plus size={16} weight="light" />}
												onClick={handleAddSortRule}
											>
												Add sort
											</Button>
											{state.sorts.length > 0 && (
												<Button
													color="gray"
													size="xs"
													variant="subtle"
													onClick={() => onChange({ sorts: [] })}
												>
													Clear sorts
												</Button>
											)}
										</Group>
									</Stack>
								</Popover.Dropdown>
							</Popover>
						)}

						{hideableColumns.length > 0 && (
							<Popover
								opened={columnsPopoverOpen}
								onChange={setColumnsPopoverOpen}
								position="bottom-start"
								width={240}
							>
								<Popover.Target>
									<Button
										size="xs"
										color={
											state.hiddenColumns.length > 0 ? "primary" : undefined
										}
										leftSection={<Columns size={16} weight="light" />}
										onClick={() => setColumnsPopoverOpen((o) => !o)}
									>
										Columns
									</Button>
								</Popover.Target>
								<Popover.Dropdown p="md">
									<Stack gap="sm">
										<Text size="xs" c="dimmed">
											Visible columns
										</Text>
										{hideableColumns.map((col) => {
											const isVisible = !state.hiddenColumns.includes(col.id);
											return (
												<Checkbox
													key={col.id}
													checked={isVisible}
													label={col.label}
													size="xs"
													onChange={(e) =>
														handleToggleColumn(col.id, e.currentTarget.checked)
													}
												/>
											);
										})}
									</Stack>
								</Popover.Dropdown>
							</Popover>
						)}
					</Group>

					{enableGroupBy && groupableColumns.length > 0 && (
						<NativeSelect
							aria-label="Group by"
							leftSection={<Rows size={16} weight="light" />}
							size="xs"
							value={state.groupBy ?? ""}
							onChange={(e) =>
								onChange({ groupBy: e.currentTarget.value || null })
							}
							data={[
								{ label: "No grouping", value: "" },
								...groupableColumns.map((col) => ({
									label: `Group: ${col.label}`,
									value: col.id,
								})),
							]}
						/>
					)}

					{hasActiveCriteria && (
						<Button
							color="gray"
							size="xs"
							variant="subtle"
							onClick={handleClearAll}
						>
							Clear
						</Button>
					)}
				</Group>
			</Group>

			{state.filters.length > 0 && (
				<Group gap="xs" wrap="wrap">
					{state.filters.map((clause, index) => {
						const col = colMap.get(clause.field);
						const fieldLabel = col?.label ?? clause.field;
						const opLabel = OPERATOR_LABELS[clause.operator] ?? clause.operator;
						const valText = formatFilterClauseValue(col, clause);
						return (
							<Box
								key={clause.id ?? `${clause.field}-${clause.operator}-${index}`}
								px="sm"
								py={4}
								style={{
									background: "var(--mantine-color-body)",
									border: "1px solid var(--border-subtle)",
								}}
							>
								<Group gap="xs" wrap="nowrap">
									<Text size="xs">
										<b>{fieldLabel}</b>
										{" · "}
										<Text component="span" size="xs" c="dimmed">
											{opLabel}
										</Text>
										{valText ? ` · ${valText}` : ""}
									</Text>
									<ActionIcon
										aria-label={`Remove filter ${fieldLabel}`}
										color="gray"
										size="xs"
										variant="subtle"
										onClick={() => handleRemoveFilter(index)}
									>
										<X size={16} weight="light" />
									</ActionIcon>
								</Group>
							</Box>
						);
					})}
				</Group>
			)}
		</Stack>
	);
}
