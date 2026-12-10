import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Group,
	Popover,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowLeft,
	Lightning,
	PencilSimple,
	Plus,
	Trash,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import {
	type MacroVisibility,
	type SupportMacro,
	type TicketPriority,
	useCreateSupportMacro,
	useDeleteSupportMacro,
	useSupportMacros,
	useUpdateSupportMacro,
} from "./api";

export interface AppliedMacro {
	body: string;
	visibility: MacroVisibility;
	set_category?: string | null;
	set_priority?: string | null;
	set_status?: string | null;
}

export interface MacroSlashBarProps {
	requesterName?: string | null;
	orgName?: string | null;
	workspaceName?: string | null;
	onApplyMacro: (macro: AppliedMacro) => void;
}

export interface MacroVariables {
	requesterName?: string | null;
	orgName?: string | null;
	workspaceName?: string | null;
}

const RESPONSE_VARIABLES_HINT =
	"{{requester_name}}, {{org_name}}, {{workspace_name}}";

/** Replaces {{requester_name}}, {{org_name}}, and {{workspace_name}} placeholders in a response body. */
export function interpolateMacroBody(
	template: string,
	vars: MacroVariables,
): string {
	const requester = vars.requesterName?.trim() ?? "";
	const org = vars.orgName?.trim() ?? "";
	const workspace = vars.workspaceName?.trim() ?? "";
	return template
		.replace(/\{\{\s*requester_name\s*\}\}/g, requester)
		.replace(/\{\{\s*org_name\s*\}\}/g, org)
		.replace(/\{\{\s*workspace_name\s*\}\}/g, workspace);
}

const VISIBILITY_OPTIONS: { value: string; label: () => string }[] = [
	{ label: () => t`Public reply`, value: "public" },
	{ label: () => t`Internal note`, value: "internal_note" },
];

const PRIORITY_OPTIONS: { value: string; label: () => string }[] = [
	{ label: () => t`Leave unchanged`, value: "" },
	{ label: () => t`Urgent`, value: "urgent" },
	{ label: () => t`High`, value: "high" },
	{ label: () => t`Normal`, value: "normal" },
	{ label: () => t`Low`, value: "low" },
];

const CATEGORY_OPTIONS: { value: string; label: () => string }[] = [
	{ label: () => t`Leave unchanged`, value: "" },
	{ label: () => t`Problem`, value: "problem" },
	{ label: () => t`Question`, value: "question" },
	{ label: () => t`Billing`, value: "billing" },
	{ label: () => t`Account access`, value: "account_access" },
	{ label: () => t`Idea`, value: "idea" },
];

const STATUS_OPTIONS: { value: string; label: () => string }[] = [
	{ label: () => t`Leave unchanged`, value: "" },
	{ label: () => t`Waiting on dembrane`, value: "waiting_on_dembrane" },
	{ label: () => t`Waiting on customer`, value: "waiting_on_customer" },
	{ label: () => t`Resolved`, value: "resolved" },
];

interface ResponseFormDraft {
	id?: string;
	shortcut: string;
	title: string;
	body: string;
	visibility: MacroVisibility;
	set_category: string;
	set_priority: string;
	set_status: string;
}

const EMPTY_DRAFT: ResponseFormDraft = {
	body: "",
	set_category: "",
	set_priority: "",
	set_status: "",
	shortcut: "",
	title: "",
	visibility: "public",
};

type PopoverMode = "pick" | "manage" | "form";

function normalizeShortcut(raw: string): string {
	const trimmed = raw.trim().replace(/^\/+/, "");
	return trimmed ? `/${trimmed}` : "";
}

export function MacroSlashBar({
	requesterName,
	orgName,
	workspaceName,
	onApplyMacro,
}: MacroSlashBarProps) {
	const { data: responses = [], isLoading } = useSupportMacros();
	const createResponse = useCreateSupportMacro();
	const updateResponse = useUpdateSupportMacro();
	const deleteResponse = useDeleteSupportMacro();

	const [popoverOpen, setPopoverOpen] = useState(false);
	const [mode, setMode] = useState<PopoverMode>("pick");
	const [query, setQuery] = useState("");
	const [draft, setDraft] = useState<ResponseFormDraft>(EMPTY_DRAFT);
	const [formError, setFormError] = useState<string | null>(null);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase().replace(/^\/+/, "");
		if (!q) return responses;
		return responses.filter(
			(item) =>
				item.shortcut.toLowerCase().includes(q) ||
				item.title.toLowerCase().includes(q) ||
				item.body.toLowerCase().includes(q),
		);
	}, [responses, query]);

	const handleSelect = (item: SupportMacro) => {
		const body = interpolateMacroBody(item.body, {
			orgName,
			requesterName,
			workspaceName,
		});
		onApplyMacro({
			body,
			set_category: item.set_category,
			set_priority: item.set_priority,
			set_status: item.set_status,
			visibility: item.visibility,
		});
		setPopoverOpen(false);
		setMode("pick");
		setQuery("");
	};

	const openCreateForm = () => {
		setDraft(EMPTY_DRAFT);
		setFormError(null);
		setMode("form");
	};

	const openEditForm = (item: SupportMacro) => {
		setDraft({
			body: item.body,
			id: item.id,
			set_category: item.set_category ?? "",
			set_priority: item.set_priority ?? "",
			set_status: item.set_status ?? "",
			shortcut: item.shortcut,
			title: item.title,
			visibility: item.visibility,
		});
		setFormError(null);
		setMode("form");
	};

	const handleClose = () => {
		setPopoverOpen(false);
		setMode("pick");
		setDraft(EMPTY_DRAFT);
		setFormError(null);
	};

	const handleSave = () => {
		const shortcut = normalizeShortcut(draft.shortcut);
		const title = draft.title.trim();
		const body = draft.body.trim();
		if (!shortcut || !title || !body) {
			setFormError(t`Shortcut, title, and response text are required.`);
			return;
		}
		setFormError(null);

		const payload = {
			body,
			set_category: draft.set_category || null,
			set_priority: (draft.set_priority || null) as TicketPriority | null,
			set_status: draft.set_status || null,
			shortcut,
			title,
			visibility: draft.visibility,
		};

		if (draft.id) {
			updateResponse.mutate(
				{ id: draft.id, ...payload },
				{
					onError: (err) => {
						setFormError(
							err instanceof Error
								? err.message
								: t`Could not save canned response.`,
						);
					},
					onSuccess: () => {
						setDraft(EMPTY_DRAFT);
						setMode("manage");
					},
				},
			);
		} else {
			createResponse.mutate(payload, {
				onError: (err) => {
					setFormError(
						err instanceof Error
							? err.message
							: t`Could not create canned response.`,
					);
				},
				onSuccess: () => {
					setDraft(EMPTY_DRAFT);
					setMode("manage");
				},
			});
		}
	};

	const isSaving = createResponse.isPending || updateResponse.isPending;

	return (
		<Popover
			opened={popoverOpen}
			onChange={(open) => {
				if (open) setPopoverOpen(true);
				else handleClose();
			}}
			position="top-start"
			width={mode === "pick" ? 360 : 420}
			shadow="md"
		>
			<Popover.Target>
				<Button
					size="xs"
					variant="subtle"
					color="gray"
					leftSection={
						<Lightning size={16} weight="light" aria-hidden="true" />
					}
					onClick={() => {
						if (popoverOpen) handleClose();
						else setPopoverOpen(true);
					}}
					data-testid="macro-picker-trigger"
				>
					<Trans>Canned responses</Trans>
				</Button>
			</Popover.Target>

			<Popover.Dropdown p="sm">
				<Stack gap="xs">
					<Group justify="space-between" align="center" gap="xs" wrap="nowrap">
						<Group gap={6} wrap="nowrap">
							{mode === "form" && (
								<ActionIcon
									size="xs"
									variant="subtle"
									color="gray"
									aria-label={t`Back to list`}
									onClick={() => {
										setDraft(EMPTY_DRAFT);
										setFormError(null);
										setMode("manage");
									}}
								>
									<ArrowLeft size={14} />
								</ActionIcon>
							)}
							<Text size="xs" fw={600}>
								{mode === "pick" ? (
									<Trans>Canned responses</Trans>
								) : mode === "manage" ? (
									<Trans>Edit canned responses</Trans>
								) : draft.id ? (
									<Trans>Edit canned response</Trans>
								) : (
									<Trans>New canned response</Trans>
								)}
							</Text>
						</Group>
						<Group gap={4} wrap="nowrap">
							{mode === "manage" && (
								<Button
									size="compact-xs"
									variant="filled"
									leftSection={
										<Plus size={14} weight="light" aria-hidden="true" />
									}
									onClick={openCreateForm}
									data-testid="macro-new-button"
								>
									<Trans>New</Trans>
								</Button>
							)}
							{mode !== "form" && (
								<Button
									size="compact-xs"
									variant="subtle"
									color="gray"
									onClick={() => setMode(mode === "pick" ? "manage" : "pick")}
									data-testid="canned-responses-edit-toggle"
								>
									{mode === "pick" ? <Trans>Edit</Trans> : <Trans>Done</Trans>}
								</Button>
							)}
						</Group>
					</Group>

					{mode === "pick" && (
						<>
							<TextInput
								size="xs"
								placeholder={t`Filter canned responses...`}
								value={query}
								onChange={(e) => setQuery(e.currentTarget.value)}
								data-testid="macro-search-input"
							/>
							{isLoading ? (
								<Text size="xs" c="dimmed">
									<Trans>Loading canned responses...</Trans>
								</Text>
							) : filtered.length === 0 ? (
								<Text size="xs" c="dimmed">
									<Trans>No matching canned responses.</Trans>
								</Text>
							) : (
								<Stack gap={4} style={{ maxHeight: 280, overflowY: "auto" }}>
									{filtered.map((item) => (
										<UnstyledButton
											key={item.id}
											onClick={() => handleSelect(item)}
											data-testid={`macro-option-${item.shortcut}`}
											style={{
												borderRadius: "var(--mantine-radius-sm)",
												padding: "8px 10px",
												textAlign: "left",
											}}
											styles={{
												root: {
													"&:hover": {
														background: "var(--surface-hover, #f5f5f5)",
													},
												},
											}}
										>
											<Group justify="space-between" gap="xs" wrap="nowrap">
												<Text size="xs" truncate>
													<b>{item.shortcut}</b> · {item.title}
												</Text>
												<Badge
													size="xs"
													variant="outline"
													color={
														item.visibility === "internal_note"
															? "limeYellow"
															: "gray"
													}
												>
													{item.visibility === "internal_note" ? (
														<Trans>Note</Trans>
													) : (
														<Trans>Reply</Trans>
													)}
												</Badge>
											</Group>
											<Text size="xs" c="dimmed" lineClamp={1} mt={2}>
												{item.body}
											</Text>
										</UnstyledButton>
									))}
								</Stack>
							)}
						</>
					)}

					{mode === "manage" &&
						(responses.length === 0 ? (
							<Text size="xs" c="dimmed">
								<Trans>No canned responses created yet.</Trans>
							</Text>
						) : (
							<Stack gap={0} style={{ maxHeight: 300, overflowY: "auto" }}>
								{responses.map((item) => (
									<Box
										key={item.id}
										py="xs"
										style={{
											borderTop: "1px solid var(--border-subtle)",
										}}
									>
										<Group
											gap="sm"
											justify="space-between"
											align="flex-start"
											wrap="nowrap"
										>
											<Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
												<Group gap="xs" wrap="wrap">
													<Text size="xs">
														<b>{item.shortcut}</b> · {item.title}
													</Text>
													<Badge
														size="xs"
														variant="outline"
														color={
															item.visibility === "internal_note"
																? "limeYellow"
																: "gray"
														}
													>
														{item.visibility === "internal_note" ? (
															<Trans>Internal note</Trans>
														) : (
															<Trans>Public</Trans>
														)}
													</Badge>
												</Group>
												<Text size="xs" c="dimmed" lineClamp={2}>
													{item.body}
												</Text>
											</Stack>
											<Group gap={4} wrap="nowrap">
												<ActionIcon
													size="sm"
													variant="subtle"
													color="gray"
													aria-label={t`Edit ${item.title}`}
													onClick={() => openEditForm(item)}
													data-testid={`macro-edit-${item.id}`}
												>
													<PencilSimple size={15} weight="light" />
												</ActionIcon>
												<ActionIcon
													size="sm"
													variant="subtle"
													color="red"
													aria-label={t`Delete ${item.title}`}
													loading={deleteResponse.isPending}
													onClick={() => deleteResponse.mutate(item.id)}
													data-testid={`macro-delete-${item.id}`}
												>
													<Trash size={15} weight="light" />
												</ActionIcon>
											</Group>
										</Group>
									</Box>
								))}
							</Stack>
						))}

					{mode === "form" && (
						<Stack gap="xs">
							<Group grow align="flex-start">
								<TextInput
									size="xs"
									label={t`Shortcut`}
									placeholder="/ack"
									value={draft.shortcut}
									onChange={(e) =>
										setDraft({
											...draft,
											shortcut: e.currentTarget.value,
										})
									}
									data-testid="macro-shortcut-input"
								/>
								<TextInput
									size="xs"
									label={t`Title`}
									placeholder={t`Acknowledge request`}
									value={draft.title}
									onChange={(e) =>
										setDraft({ ...draft, title: e.currentTarget.value })
									}
									data-testid="macro-title-input"
								/>
							</Group>

							<Select
								size="xs"
								label={t`Visibility`}
								data={VISIBILITY_OPTIONS.map((o) => ({
									label: o.label(),
									value: o.value,
								}))}
								value={draft.visibility}
								onChange={(value) =>
									setDraft({
										...draft,
										visibility:
											value === "internal_note" ? "internal_note" : "public",
									})
								}
								allowDeselect={false}
								comboboxProps={{ withinPortal: false }}
								data-testid="macro-visibility-select"
							/>

							<Textarea
								size="xs"
								label={t`Response text`}
								description={t`Variables: ${RESPONSE_VARIABLES_HINT}`}
								minRows={3}
								autosize
								value={draft.body}
								onChange={(e) =>
									setDraft({ ...draft, body: e.currentTarget.value })
								}
								data-testid="macro-body-input"
							/>

							<Group grow align="flex-start">
								<Select
									size="xs"
									label={t`Category`}
									data={CATEGORY_OPTIONS.map((o) => ({
										label: o.label(),
										value: o.value,
									}))}
									value={draft.set_category}
									onChange={(value) =>
										setDraft({ ...draft, set_category: value ?? "" })
									}
									allowDeselect={false}
									comboboxProps={{ withinPortal: false }}
								/>
								<Select
									size="xs"
									label={t`Priority`}
									data={PRIORITY_OPTIONS.map((o) => ({
										label: o.label(),
										value: o.value,
									}))}
									value={draft.set_priority}
									onChange={(value) =>
										setDraft({ ...draft, set_priority: value ?? "" })
									}
									allowDeselect={false}
									comboboxProps={{ withinPortal: false }}
								/>
								<Select
									size="xs"
									label={t`Status`}
									data={STATUS_OPTIONS.map((o) => ({
										label: o.label(),
										value: o.value,
									}))}
									value={draft.set_status}
									onChange={(value) =>
										setDraft({ ...draft, set_status: value ?? "" })
									}
									allowDeselect={false}
									comboboxProps={{ withinPortal: false }}
								/>
							</Group>

							{formError && (
								<Text size="xs" c="red" data-testid="macro-form-error">
									{formError}
								</Text>
							)}

							<Group justify="flex-end" gap="xs">
								<Button
									size="xs"
									variant="default"
									onClick={() => {
										setDraft(EMPTY_DRAFT);
										setFormError(null);
										setMode("manage");
									}}
								>
									<Trans>Cancel</Trans>
								</Button>
								<Button
									size="xs"
									variant="filled"
									loading={isSaving}
									onClick={handleSave}
									data-testid="macro-save-button"
								>
									<Trans>Save</Trans>
								</Button>
							</Group>
						</Stack>
					)}
				</Stack>
			</Popover.Dropdown>
		</Popover>
	);
}
