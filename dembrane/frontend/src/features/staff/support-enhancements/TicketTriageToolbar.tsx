import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Menu,
	Popover,
	Select,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { Clock, Moon, Plus, Tag, X } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import {
	type SupportLabel,
	type TicketPriority,
	useCreateSupportLabel,
	usePatchTicketTriage,
	useSupportLabels,
	useTicketMeta,
} from "./api";
import { SlaCountdownBadge } from "./SlaCountdownBadge";

export interface TicketTriageToolbarProps {
	ticketId: string;
	status?: string | null;
}

const PRIORITY_OPTIONS: { value: TicketPriority; label: () => string }[] = [
	{ label: () => t`Urgent`, value: "urgent" },
	{ label: () => t`High`, value: "high" },
	{ label: () => t`Normal`, value: "normal" },
	{ label: () => t`Low`, value: "low" },
];

const LABEL_COLOR_OPTIONS: { value: string; label: () => string }[] = [
	{ label: () => t`Neutral`, value: "gray" },
	{ label: () => t`Primary`, value: "primary" },
	{ label: () => t`Green`, value: "green" },
	{ label: () => t`Red`, value: "red" },
	{ label: () => t`Lime`, value: "limeYellow" },
];

const SEMANTIC_COLORS = new Set([
	"gray",
	"primary",
	"green",
	"red",
	"limeYellow",
]);

function semanticLabelColor(color: string | null | undefined): string {
	if (color && SEMANTIC_COLORS.has(color)) return color;
	return "gray";
}

function slugifyLabel(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

function laterTodayIso(now: Date): string {
	return new Date(now.getTime() + 4 * 60 * 60_000).toISOString();
}

function tomorrowNineIso(now: Date): string {
	const d = new Date(now);
	d.setDate(d.getDate() + 1);
	d.setHours(9, 0, 0, 0);
	return d.toISOString();
}

function nextWeekNineIso(now: Date): string {
	const d = new Date(now);
	const day = d.getDay();
	const daysUntilMonday = day === 0 ? 1 : 8 - day;
	d.setDate(d.getDate() + daysUntilMonday);
	d.setHours(9, 0, 0, 0);
	return d.toISOString();
}

export function TicketTriageToolbar({
	ticketId,
	status,
}: TicketTriageToolbarProps) {
	const metaQuery = useTicketMeta(ticketId);
	const labelsQuery = useSupportLabels();
	const patchTriage = usePatchTicketTriage(ticketId);
	const createLabel = useCreateSupportLabel();

	const [labelsOpen, setLabelsOpen] = useState(false);
	const [labelSearch, setLabelSearch] = useState("");
	const [newLabelName, setNewLabelName] = useState("");
	const [newLabelColor, setNewLabelColor] = useState("gray");
	const [creatingOpen, setCreatingOpen] = useState(false);

	const meta = metaQuery.data;
	const priority: TicketPriority = meta?.priority ?? "normal";
	const allLabels = labelsQuery.data ?? [];
	const attachedLabels: SupportLabel[] = meta?.labels ?? [];

	const attachedIds = useMemo(
		() => new Set(attachedLabels.map((label) => label.id)),
		[attachedLabels],
	);

	const filteredLabels = useMemo(() => {
		const q = labelSearch.trim().toLowerCase();
		if (!q) return allLabels;
		return allLabels.filter(
			(label) =>
				label.name.toLowerCase().includes(q) ||
				label.slug.toLowerCase().includes(q),
		);
	}, [allLabels, labelSearch]);

	const isSnoozed = useMemo(() => {
		if (!meta?.snoozed_until) return false;
		const parsed = new Date(meta.snoozed_until);
		return !Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now();
	}, [meta?.snoozed_until]);

	const handlePriorityChange = (next: string | null) => {
		if (
			next !== "urgent" &&
			next !== "high" &&
			next !== "normal" &&
			next !== "low"
		) {
			return;
		}
		patchTriage.mutate({ priority: next });
	};

	const handleToggleLabel = (labelId: string) => {
		const next = new Set(attachedIds);
		if (next.has(labelId)) {
			next.delete(labelId);
		} else {
			next.add(labelId);
		}
		patchTriage.mutate({ label_ids: Array.from(next) });
	};

	const handleCreateLabel = async () => {
		const trimmed = newLabelName.trim();
		if (!trimmed) return;
		const created = await createLabel.mutateAsync({
			color: newLabelColor,
			name: trimmed,
			slug: slugifyLabel(trimmed) || undefined,
		});
		const next = new Set(attachedIds);
		next.add(created.id);
		patchTriage.mutate({ label_ids: Array.from(next) });
		setNewLabelName("");
		setNewLabelColor("gray");
		setCreatingOpen(false);
	};

	const handleSnooze = (iso: string | null) => {
		patchTriage.mutate({ snoozed_until: iso });
	};

	return (
		<Box
			py="xs"
			data-testid="ticket-triage-toolbar"
			style={{
				borderBottom: "1px solid var(--border-subtle)",
				borderTop: "1px solid var(--border-subtle)",
			}}
		>
			<Group gap="sm" align="center" wrap="wrap">
				<Select
					size="xs"
					w={128}
					aria-label={t`Ticket priority`}
					data={PRIORITY_OPTIONS.map((o) => ({
						label: o.label(),
						value: o.value,
					}))}
					value={priority}
					onChange={handlePriorityChange}
					disabled={patchTriage.isPending}
					allowDeselect={false}
					data-testid="triage-priority-select"
				/>

				<Popover
					opened={labelsOpen}
					onChange={setLabelsOpen}
					position="bottom-start"
					width={260}
					shadow="md"
				>
					<Popover.Target>
						<Button
							size="xs"
							variant="default"
							leftSection={<Tag size={16} weight="light" aria-hidden="true" />}
							onClick={() => setLabelsOpen((open) => !open)}
							data-testid="triage-labels-trigger"
						>
							{attachedLabels.length > 0 ? (
								<Trans>Labels ({attachedLabels.length})</Trans>
							) : (
								<Trans>Labels</Trans>
							)}
						</Button>
					</Popover.Target>
					<Popover.Dropdown p="sm">
						<Stack gap="xs">
							<TextInput
								size="xs"
								placeholder={t`Filter labels`}
								aria-label={t`Filter labels`}
								value={labelSearch}
								onChange={(e) => setLabelSearch(e.currentTarget.value)}
							/>
							<Stack gap={4} mah={180} style={{ overflowY: "auto" }}>
								{filteredLabels.length === 0 ? (
									<Text size="xs" c="dimmed">
										<Trans>No matching labels.</Trans>
									</Text>
								) : (
									filteredLabels.map((label) => (
										<Checkbox
											key={label.id}
											size="xs"
											label={label.name}
											checked={attachedIds.has(label.id)}
											onChange={() => handleToggleLabel(label.id)}
											data-testid={`triage-label-option-${label.slug}`}
										/>
									))
								)}
							</Stack>
							<Box
								pt="xs"
								style={{ borderTop: "1px solid var(--border-subtle)" }}
							>
								{creatingOpen ? (
									<Stack gap="xs">
										<TextInput
											size="xs"
											placeholder={t`Label name`}
											aria-label={t`New label name`}
											value={newLabelName}
											onChange={(e) => setNewLabelName(e.currentTarget.value)}
											data-testid="triage-new-label-input"
										/>
										<Select
											size="xs"
											aria-label={t`New label colour`}
											data={LABEL_COLOR_OPTIONS.map((o) => ({
												label: o.label(),
												value: o.value,
											}))}
											value={newLabelColor}
											onChange={(v) => setNewLabelColor(v ?? "gray")}
											allowDeselect={false}
										/>
										<Group gap="xs" justify="flex-start">
											<Button
												size="xs"
												variant="filled"
												loading={createLabel.isPending}
												disabled={!newLabelName.trim()}
												onClick={() => void handleCreateLabel()}
												data-testid="triage-create-label-submit"
											>
												<Trans>Create label</Trans>
											</Button>
											<Button
												size="xs"
												variant="subtle"
												onClick={() => {
													setCreatingOpen(false);
													setNewLabelName("");
												}}
											>
												<Trans>Cancel</Trans>
											</Button>
										</Group>
									</Stack>
								) : (
									<Button
										size="xs"
										variant="subtle"
										leftSection={
											<Plus size={16} weight="light" aria-hidden="true" />
										}
										onClick={() => setCreatingOpen(true)}
										data-testid="triage-new-label-button"
									>
										<Trans>New label</Trans>
									</Button>
								)}
							</Box>
						</Stack>
					</Popover.Dropdown>
				</Popover>

				<Menu position="bottom-start" shadow="md">
					<Menu.Target>
						<Button
							size="xs"
							variant="default"
							leftSection={
								isSnoozed ? (
									<Moon size={16} weight="light" aria-hidden="true" />
								) : (
									<Clock size={16} weight="light" aria-hidden="true" />
								)
							}
							data-testid="triage-snooze-trigger"
						>
							{isSnoozed ? <Trans>Snoozed</Trans> : <Trans>Snooze</Trans>}
						</Button>
					</Menu.Target>
					<Menu.Dropdown>
						<Menu.Item
							onClick={() => handleSnooze(laterTodayIso(new Date()))}
							data-testid="snooze-later-today"
						>
							<Trans>Later today (+4h)</Trans>
						</Menu.Item>
						<Menu.Item
							onClick={() => handleSnooze(tomorrowNineIso(new Date()))}
							data-testid="snooze-tomorrow"
						>
							<Trans>Tomorrow 09:00</Trans>
						</Menu.Item>
						<Menu.Item
							onClick={() => handleSnooze(nextWeekNineIso(new Date()))}
							data-testid="snooze-next-week"
						>
							<Trans>Next week</Trans>
						</Menu.Item>
						{isSnoozed && (
							<>
								<Menu.Divider />
								<Menu.Item
									color="red"
									onClick={() => handleSnooze(null)}
									data-testid="snooze-clear"
								>
									<Trans>Clear snooze</Trans>
								</Menu.Item>
							</>
						)}
					</Menu.Dropdown>
				</Menu>

				<SlaCountdownBadge
					slaDueAt={meta?.sla_due_at}
					snoozedUntil={meta?.snoozed_until}
					status={status ?? meta?.status}
				/>

				{attachedLabels.length > 0 && (
					<Group gap={4} wrap="wrap">
						{attachedLabels.map((label) => (
							<Badge
								key={label.id}
								size="sm"
								variant="outline"
								color={semanticLabelColor(label.color)}
								rightSection={
									<ActionIcon
										size="xs"
										variant="subtle"
										color="gray"
										aria-label={t`Remove label ${label.name}`}
										onClick={() => handleToggleLabel(label.id)}
									>
										<X size={16} weight="light" />
									</ActionIcon>
								}
							>
								{label.name}
							</Badge>
						))}
					</Group>
				)}
			</Group>
		</Box>
	);
}
