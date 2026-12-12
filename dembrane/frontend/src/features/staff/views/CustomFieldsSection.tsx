import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	NativeSelect,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { Check, Plus } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { useStaffTableAccess } from "@/features/staff/shell/useStaffGrant";
import {
	useCustomFields,
	useCustomFieldValues,
	useSeedLegacyFields,
	useUpsertCustomFieldValue,
} from "./api";
import type { CustomFieldDef, CustomFieldValueRecord } from "./types";
import { isNumericKind, normalizeSelectOptions } from "./types";

export interface CustomFieldsSectionProps {
	objectKey: string;
	entityId: string;
	title?: string;
	fields?: readonly CustomFieldDef[];
	values?: readonly CustomFieldValueRecord[];
	onSaveValue?: (fieldId: string, value: unknown) => Promise<void> | void;
	allowSeedLegacy?: boolean;
}

function resolveProvenanceBadge(
	field: CustomFieldDef,
	valueRow: CustomFieldValueRecord | undefined,
): { label: string; externalRef: string } | null {
	const ref = valueRow?.external_ref?.trim();
	if (!ref) return null;
	const lowerRef = ref.toLowerCase();
	const lowerSource = (field.legacy_source ?? "").toLowerCase();
	if (lowerRef.includes("notion") || lowerSource === "notion") {
		return { externalRef: ref, label: "Notion" };
	}
	if (lowerRef.includes("attio") || lowerSource === "attio") {
		return { externalRef: ref, label: "Attio" };
	}
	return { externalRef: ref, label: "Legacy" };
}

function serializeDraftValue(
	value: unknown,
	kind: CustomFieldDef["field_type"],
): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) return value.map(String).join(", ");
	if (kind === "date" && typeof value === "string") return value.slice(0, 10);
	return String(value);
}

function parseDraftValue(
	draft: string,
	kind: CustomFieldDef["field_type"],
): unknown {
	const trimmed = draft.trim();
	if (trimmed.length === 0) return null;
	if (isNumericKind(kind)) {
		const num = Number(trimmed);
		return Number.isFinite(num) ? num : null;
	}
	if (kind === "multiselect" || kind === "multi_select") {
		return trimmed
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
	}
	return trimmed;
}

interface InlineFieldRowProps {
	field: CustomFieldDef;
	valueRow: CustomFieldValueRecord | undefined;
	isSaving: boolean;
	onCommit: (fieldId: string, nextValue: unknown) => void;
}

function InlineFieldRow({
	field,
	valueRow,
	isSaving,
	onCommit,
}: InlineFieldRowProps) {
	const rawValue = valueRow?.value;
	const provenance = resolveProvenanceBadge(field, valueRow);
	const options = useMemo(
		() => normalizeSelectOptions(field.options),
		[field.options],
	);

	const canonicalText = serializeDraftValue(rawValue, field.field_type);
	const [draft, setDraft] = useState<string>(canonicalText);

	useEffect(() => {
		setDraft(canonicalText);
	}, [canonicalText]);

	const isDirty = draft !== canonicalText;

	const commitTextDraft = () => {
		if (!isDirty) return;
		onCommit(field.id, parseDraftValue(draft, field.field_type));
	};

	return (
		<Box
			py="xs"
			style={{
				borderTop: "1px solid var(--border-subtle)",
				boxSizing: "border-box",
				minWidth: 0,
				width: "100%",
			}}
		>
			{field.field_type === "boolean" ? (
				<Group
					gap="sm"
					justify="space-between"
					align="center"
					wrap="nowrap"
					style={{ minWidth: 0, width: "100%" }}
				>
					<Group gap="xs" wrap="wrap" style={{ flex: 1, minWidth: 0 }}>
						<Text
							size="xs"
							c="dimmed"
							style={{ minWidth: 0, overflowWrap: "anywhere" }}
						>
							{field.label}
						</Text>
						{provenance && (
							<Badge
								color="limeYellow"
								size="xs"
								title={provenance.externalRef}
							>
								{provenance.label}
							</Badge>
						)}
					</Group>
					<Checkbox
						aria-label={field.label}
						checked={rawValue === true || rawValue === "true" || rawValue === 1}
						disabled={isSaving}
						size="xs"
						style={{ flexShrink: 0 }}
						onChange={(e) => onCommit(field.id, e.currentTarget.checked)}
					/>
				</Group>
			) : (
				<Stack gap={4} style={{ minWidth: 0, width: "100%" }}>
					<Group gap="xs" wrap="wrap" style={{ minWidth: 0 }}>
						<Text
							size="xs"
							c="dimmed"
							style={{ minWidth: 0, overflowWrap: "anywhere" }}
						>
							{field.label}
						</Text>
						{provenance && (
							<Badge
								color="limeYellow"
								size="xs"
								title={provenance.externalRef}
							>
								{provenance.label}
							</Badge>
						)}
					</Group>

					<Box style={{ minWidth: 0, width: "100%" }}>
						{field.field_type === "select" && options.length > 0 ? (
							<NativeSelect
								aria-label={field.label}
								disabled={isSaving}
								size="xs"
								w="100%"
								style={{ minWidth: 0 }}
								value={rawValue == null ? "" : String(rawValue)}
								onChange={(e) => {
									const next = e.currentTarget.value;
									onCommit(field.id, next === "" ? null : next);
								}}
								data={[
									{ label: "Unset", value: "" },
									...options.map((opt) => ({
										label: opt.label,
										value: opt.value,
									})),
								]}
							/>
						) : (
							<Group
								gap="xs"
								wrap="nowrap"
								style={{ minWidth: 0, width: "100%" }}
							>
								<TextInput
									aria-label={field.label}
									disabled={isSaving}
									placeholder={
										field.field_type === "multiselect" ||
										field.field_type === "multi_select"
											? "Comma-separated values"
											: "Empty"
									}
									size="xs"
									w="100%"
									style={{ flex: 1, minWidth: 0 }}
									type={
										field.field_type === "date"
											? "date"
											: isNumericKind(field.field_type)
												? "number"
												: field.field_type === "url"
													? "url"
													: field.field_type === "email"
														? "email"
														: "text"
									}
									value={draft}
									onBlur={commitTextDraft}
									onChange={(e) => setDraft(e.currentTarget.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") {
											e.preventDefault();
											commitTextDraft();
										} else if (e.key === "Escape") {
											setDraft(canonicalText);
										}
									}}
								/>
								{isDirty && (
									<ActionIcon
										aria-label={`Save ${field.label}`}
										color="primary"
										size="sm"
										variant="subtle"
										style={{ flexShrink: 0 }}
										onClick={commitTextDraft}
									>
										<Check size={16} weight="light" />
									</ActionIcon>
								)}
							</Group>
						)}
					</Box>
				</Stack>
			)}
		</Box>
	);
}

export function CustomFieldsSection({
	objectKey,
	entityId,
	title = "Custom properties",
	fields: externalFields,
	values: externalValues,
	onSaveValue,
	allowSeedLegacy = true,
}: CustomFieldsSectionProps) {
	const entityIds = useMemo(() => [entityId], [entityId]);
	const access = useStaffTableAccess(objectKey);

	const fieldsQuery = useCustomFields(objectKey, {
		enabled: access.read && externalFields === undefined,
	});
	const valuesQuery = useCustomFieldValues(
		objectKey,
		entityIds,
		access.read && externalValues === undefined,
	);
	const upsertMutation = useUpsertCustomFieldValue(objectKey);
	const seedMutation = useSeedLegacyFields(objectKey);

	const activeFields = useMemo(
		() =>
			(externalFields ?? fieldsQuery.data ?? []).filter((f) => !f.archived_at),
		[externalFields, fieldsQuery.data],
	);

	const valueByFieldId = useMemo(() => {
		const list = externalValues ?? valuesQuery.data ?? [];
		const map = new Map<string, CustomFieldValueRecord>();
		for (const row of list) {
			if (row.entity_id === entityId) {
				map.set(row.field_id, row);
			}
		}
		return map;
	}, [externalValues, valuesQuery.data, entityId]);

	if (!access.read && !externalFields) return null;
	const canChange = access.write || Boolean(onSaveValue);
	const handleCommit = (fieldId: string, nextValue: unknown) => {
		if (!canChange) return;
		if (onSaveValue) {
			void onSaveValue(fieldId, nextValue);
			return;
		}
		upsertMutation.mutate({
			entity_id: entityId,
			field_id: fieldId,
			value: nextValue,
		});
	};

	return (
		<Box
			p="md"
			style={{
				border: "1px solid var(--border-subtle)",
				boxSizing: "border-box",
				maxWidth: "100%",
				minWidth: 0,
				width: "100%",
			}}
		>
			<Stack gap="sm" style={{ minWidth: 0 }}>
				<Group gap="sm" justify="space-between" wrap="wrap">
					<Text size="sm">
						<b>{title}</b>
					</Text>
					{allowSeedLegacy &&
						access.canSeed &&
						canChange &&
						activeFields.length === 0 && (
							<Button
								loading={seedMutation.isPending}
								size="xs"
								leftSection={<Plus size={16} weight="light" />}
								onClick={() => seedMutation.mutate({ object_key: objectKey })}
							>
								Seed legacy fields
							</Button>
						)}
				</Group>

				{activeFields.length === 0 ? (
					<Text size="xs" c="dimmed">
						No custom properties configured for {objectKey} yet.
					</Text>
				) : (
					<Stack gap={0}>
						{activeFields.map((field) => (
							<InlineFieldRow
								key={field.id}
								field={field}
								valueRow={valueByFieldId.get(field.id)}
								isSaving={!canChange || upsertMutation.isPending}
								onCommit={handleCommit}
							/>
						))}
					</Stack>
				)}
			</Stack>
		</Box>
	);
}
