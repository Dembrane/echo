import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Box,
	Button,
	Group,
	Menu,
	Modal,
	SegmentedControl,
	Select,
	Skeleton,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	ArrowClockwise,
	ArrowSquareOut,
	Check,
	Clock,
	MagnifyingGlass,
	Plus,
	Prohibit,
	UserPlus,
	X,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	type CSSProperties,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { useStaffRoster } from "@/features/staff/governance/api";
import { useCrmOrganisations } from "@/features/staff/sales-crm/api";
import { SplitDrawer } from "@/features/staff/shell";
import { apiJson } from "@/lib/apiJson";
import {
	resolveTriageDeepLink,
	staffTriageKeys,
	type TriageItem,
	type TriageItemKind,
	type TriagePriority,
	type TriageQueueKey,
	useCreateProposal,
	useDecideProposal,
	useTriageAct,
	useTriageQueue,
} from "./api";
import classes from "./triage.module.css";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

type PriorityFilter = "all" | TriagePriority;

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	return target.isContentEditable;
}

function formatRelativeAge(iso: string): string {
	const ts = Date.parse(iso);
	if (Number.isNaN(ts)) return "";
	const diffMs = Math.max(0, Date.now() - ts);
	const minutes = Math.floor(diffMs / 60_000);
	if (minutes < 1) return t`now`;
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d`;
	const months = Math.floor(days / 30);
	return `${months}mo`;
}

function kindLabel(kind: TriageItemKind): string {
	switch (kind) {
		case "proposal":
			return t`sam proposal`;
		case "support":
			return t`Support`;
		case "task":
			return t`Customer task`;
		case "calculator":
		case "signup":
			return t`Calculator & sign-up`;
		case "feedback":
			return t`Response feedback`;
		case "training":
			return t`Training request`;
		default:
			return kind;
	}
}

function priorityColor(priority: TriagePriority): "red" | "primary" | "gray" {
	switch (priority) {
		case "urgent":
			return "red";
		case "high":
			return "primary";
		default:
			return "gray";
	}
}

function priorityDotClass(priority: TriagePriority): string {
	switch (priority) {
		case "urgent":
			return `${classes.priorityDot} ${classes.priorityDotUrgent}`;
		case "high":
			return `${classes.priorityDot} ${classes.priorityDotHigh}`;
		default:
			return `${classes.priorityDot} ${classes.priorityDotNormal}`;
	}
}

function priorityLabel(priority: TriagePriority): string {
	switch (priority) {
		case "urgent":
			return t`Urgent`;
		case "high":
			return t`High`;
		default:
			return t`Normal`;
	}
}

function sourceLabel(source: string): string {
	switch (source.trim().toLowerCase()) {
		case "sam":
			return "sam";
		case "staff":
			return t`Staff`;
		case "app":
			return t`App`;
		case "accounts":
			return t`Accounts`;
		case "support":
			return t`Support`;
		case "feedback":
			return t`Feedback`;
		case "assistant":
			return t`Assistant`;
		case "mcp":
			return "MCP";
		case "calculator":
			return t`Calculator`;
		case "signup":
		case "sign_up":
			return t`Sign-up`;
		case "email":
			return t`Email`;
		case "webhook":
			return t`Webhook`;
		case "automation":
			return t`Automation`;
		case "staff_support":
			return t`Staff support`;
		case "staff_triage":
			return t`Staff triage`;
		default: {
			const cleaned = source.replace(/[_-]+/g, " ").trim();
			return cleaned
				? cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
				: source;
		}
	}
}

function formatPayloadKey(key: string): string {
	const cleaned = key.replace(/[_-]+/g, " ").trim();
	return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : key;
}

function snoozeIso(hoursFromNow: number): string {
	return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
}

function formatPayloadValue(value: unknown): string {
	if (value == null) return "none";
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") {
		return String(value);
	}
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

function LogProposalModal({
	opened,
	onClose,
}: {
	onClose: () => void;
	opened: boolean;
}) {
	const createProposal = useCreateProposal();
	const orgsQuery = useCrmOrganisations(undefined, opened);
	const [title, setTitle] = useState("");
	const [kind, setKind] = useState<string>("task");
	const [summary, setSummary] = useState("");
	const [personEmail, setPersonEmail] = useState("");
	const [orgId, setOrgId] = useState("");
	const [useManualOrgId, setUseManualOrgId] = useState(false);

	const orgOptions = useMemo(() => {
		const list = orgsQuery.data ?? [];
		return list.map((org) => {
			const detail = [org.slug, org.primary_contact_email]
				.filter(Boolean)
				.join(" · ");
			return {
				label: detail ? `${org.name} (${detail})` : org.name,
				value: org.id,
			};
		});
	}, [orgsQuery.data]);

	const resetAndClose = () => {
		setTitle("");
		setKind("task");
		setSummary("");
		setPersonEmail("");
		setOrgId("");
		setUseManualOrgId(false);
		onClose();
	};

	const handleSubmit = async () => {
		if (!title.trim()) return;
		try {
			await createProposal.mutateAsync({
				kind,
				org_id: orgId.trim() || null,
				payload: { logged_from: "staff_triage" },
				person_email: personEmail.trim() || null,
				source: "staff",
				summary: summary.trim() || null,
				title: title.trim(),
			});
			toast.success(t`Proposal queued for review`);
			resetAndClose();
		} catch (error) {
			void notifyError(error);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={resetAndClose}
			title={t`Log proposal or task`}
			size="md"
		>
			<Stack gap="md">
				<Text size="xs" c="dimmed">
					<Trans>
						Queue a four-eyes proposal or follow-up task in the staff triage
						inbox.
					</Trans>
				</Text>
				<TextInput
					label={t`Title`}
					placeholder={t`e.g. Grant pilot extension for Gemeente Utrecht`}
					value={title}
					onChange={(e) => setTitle(e.currentTarget.value)}
					required
				/>
				<Select
					label={t`Kind`}
					value={kind}
					onChange={(value) => setKind(value ?? "task")}
					data={[
						{ label: t`Task`, value: "task" },
						{ label: t`Tier change`, value: "tier_change" },
						{ label: t`Outreach`, value: "outreach" },
						{ label: t`Billing adjustment`, value: "billing_adjustment" },
						{ label: t`Support escalation`, value: "support_escalation" },
					]}
				/>
				<Textarea
					label={t`Summary`}
					placeholder={t`Context, proposed action, and expected outcome`}
					value={summary}
					onChange={(e) => setSummary(e.currentTarget.value)}
					minRows={3}
				/>
				<TextInput
					label={t`Person email`}
					placeholder={t`contact@organisation.org`}
					value={personEmail}
					onChange={(e) => setPersonEmail(e.currentTarget.value)}
				/>
				{orgOptions.length > 0 && !useManualOrgId ? (
					<Stack gap={4}>
						<Select
							label={t`Organisation`}
							placeholder={t`Search organisation (optional)`}
							searchable
							clearable
							nothingFoundMessage={t`No organisations found`}
							value={orgId || null}
							onChange={(value) => setOrgId(value ?? "")}
							data={orgOptions}
							data-testid="proposal-org-select"
						/>
						<Button
							size="compact-xs"
							variant="subtle"
							color="gray"
							style={{ alignSelf: "flex-start" }}
							onClick={() => setUseManualOrgId(true)}
						>
							<Trans>Enter organisation ID manually</Trans>
						</Button>
					</Stack>
				) : (
					<Stack gap={4}>
						<TextInput
							label={t`Organisation ID (optional)`}
							placeholder={t`Paste organisation ID`}
							value={orgId}
							onChange={(e) => setOrgId(e.currentTarget.value)}
						/>
						{orgOptions.length > 0 && (
							<Button
								size="compact-xs"
								variant="subtle"
								color="gray"
								style={{ alignSelf: "flex-start" }}
								onClick={() => setUseManualOrgId(false)}
							>
								<Trans>Choose from organisation list</Trans>
							</Button>
						)}
					</Stack>
				)}
				<Group justify="flex-start" gap="sm">
					<Button
						variant="filled"
						disabled={!title.trim()}
						loading={createProposal.isPending}
						onClick={() => void handleSubmit()}
					>
						<Trans>Create proposal</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={resetAndClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

export function TriagePanel() {
	const qc = useQueryClient();
	const { data, isLoading, isError, refetch } = useTriageQueue();
	const actMutation = useTriageAct();
	const decideMutation = useDecideProposal();
	const rosterQuery = useStaffRoster();
	const assignMutation = useMutation({
		mutationFn: async ({
			assignedStaffUserId,
			itemId,
			itemKind,
		}: {
			assignedStaffUserId: string | null;
			itemId: string;
			itemKind: TriageItemKind;
		}) =>
			apiJson<unknown>(
				`/v2/admin/triage/${encodeURIComponent(itemKind)}/${encodeURIComponent(itemId)}/act`,
				{
					body: {
						action: "assign",
						assigned_staff_user_id: assignedStaffUserId,
					},
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffTriageKeys.all });
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "overview"] });
		},
	});
	const staffMembers = rosterQuery.data?.staff_principals ?? [];

	const [queueFilter, setQueueFilter] = useState<TriageQueueKey>("all");
	const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
	const [searchQuery, setSearchQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [drawerClosed, setDrawerClosed] = useState(false);
	const [
		proposalModalOpen,
		{ open: openProposalModal, close: closeProposalModal },
	] = useDisclosure(false);

	const detailActionsRef = useRef<HTMLDivElement | null>(null);

	const filteredItems = useMemo(() => {
		const items = data?.items ?? [];
		const q = searchQuery.trim().toLowerCase();

		return items.filter((item) => {
			if (item.state === "done" || item.state === "dismissed") return false;
			if (queueFilter === "snoozed") {
				if (item.state !== "snoozed") return false;
			} else {
				if (item.state === "snoozed") return false;
				if (queueFilter !== "all" && item.queue !== queueFilter) return false;
			}

			if (priorityFilter !== "all" && item.priority !== priorityFilter) {
				return false;
			}

			if (q) {
				const haystack = [
					item.title,
					item.summary ?? "",
					item.subtitle ?? "",
					item.orgName ?? "",
					item.personEmail ?? "",
					kindLabel(item.itemKind),
				]
					.join(" ")
					.toLowerCase();
				if (!haystack.includes(q)) return false;
			}

			return true;
		});
	}, [data?.items, priorityFilter, queueFilter, searchQuery]);

	const activeIndex = useMemo(() => {
		if (filteredItems.length === 0) return -1;
		if (!selectedId) return drawerClosed ? -1 : 0;
		const found = filteredItems.findIndex((item) => item.id === selectedId);
		if (found >= 0) return found;
		return drawerClosed ? -1 : 0;
	}, [drawerClosed, filteredItems, selectedId]);

	const activeItem: TriageItem | null =
		activeIndex >= 0 ? (filteredItems[activeIndex] ?? null) : null;

	const selectByIndex = (nextIndex: number) => {
		if (filteredItems.length === 0) return;
		const clamped = Math.max(0, Math.min(filteredItems.length - 1, nextIndex));
		const nextItem = filteredItems[clamped];
		if (!nextItem) return;
		setDrawerClosed(false);
		setSelectedId(nextItem.id);
	};

	const runAct = async (
		item: TriageItem,
		action: "done" | "snooze" | "dismiss",
		snoozedUntil?: string,
	) => {
		try {
			await actMutation.mutateAsync({
				action,
				itemId: item.itemId,
				itemKind: item.apiKind,
				snoozedUntil,
			});
			if (action === "done") toast.success(t`Marked done`);
			else if (action === "snooze") toast.success(t`Snoozed`);
			else toast.success(t`Dismissed`);
		} catch (error) {
			void notifyError(error);
		}
	};

	const runDecide = async (
		item: TriageItem,
		decision: "approve" | "decline",
	) => {
		try {
			await decideMutation.mutateAsync({
				decision,
				proposalId: item.itemId,
			});
			toast.success(
				decision === "approve" ? t`Proposal approved` : t`Proposal declined`,
			);
		} catch (error) {
			void notifyError(error);
		}
	};

	useEffect(() => {
		if (proposalModalOpen) return;

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			if (isEditableElement(event.target)) return;
			if (
				event.target instanceof Element &&
				event.target.closest('[role="dialog"], [role="menu"], [role="listbox"]')
			) {
				return;
			}

			const key = event.key;

			if (key === "j" || key === "J") {
				if (filteredItems.length === 0) return;
				event.preventDefault();
				const next = activeIndex < 0 ? 0 : activeIndex + 1;
				selectByIndex(next);
				return;
			}

			if (key === "k" || key === "K") {
				if (filteredItems.length === 0) return;
				event.preventDefault();
				const prev = activeIndex < 0 ? 0 : activeIndex - 1;
				selectByIndex(prev);
				return;
			}

			if (!activeItem) return;

			if (key === "e" || key === "E") {
				event.preventDefault();
				void runAct(activeItem, "done");
				return;
			}

			if (key === "h" || key === "H") {
				event.preventDefault();
				void runAct(activeItem, "snooze", snoozeIso(24));
				return;
			}

			if (key === "x" || key === "X") {
				event.preventDefault();
				void runAct(activeItem, "dismiss");
				return;
			}

			if (key === "Enter") {
				const target = event.target;
				if (
					target instanceof HTMLElement &&
					(target.tagName === "BUTTON" || target.tagName === "A") &&
					target.dataset.triageRow !== "true"
				) {
					return;
				}
				const container = detailActionsRef.current;
				if (!container) return;
				event.preventDefault();
				const firstButton =
					container.querySelector<HTMLElement>("button, a[href]");
				(firstButton ?? container).focus();
			}
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	});

	if (isLoading) {
		return (
			<Stack gap="md" data-testid="staff-triage-loading">
				<Skeleton h={80} />
				<Skeleton h={40} />
				<Skeleton h={420} />
			</Stack>
		);
	}

	if (isError || !data) {
		return (
			<Box className={classes.errorBox} data-testid="staff-triage-error">
				<Stack gap="sm" align="flex-start">
					<Text size="sm">
						<Trans>Could not load the triage inbox.</Trans>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>
							Check your connection and permissions, then try loading the queue
							again.
						</Trans>
					</Text>
					<Button
						size="xs"
						variant="outline"
						leftSection={<ArrowClockwise size={16} weight="light" />}
						onClick={() => void refetch()}
					>
						<Trans>Try again</Trans>
					</Button>
				</Stack>
			</Box>
		);
	}

	const counts = data.counts;
	const selectQueue = (next: TriageQueueKey) => {
		setQueueFilter(next);
		setDrawerClosed(false);
		setSelectedId(null);
	};

	const queueStripItems: StatStripItem[] = [
		{
			active: queueFilter === "all",
			id: "all",
			label: t`All open`,
			onClick: () => selectQueue("all"),
			tone: counts.all > 0 ? "primary" : "default",
			value: counts.all,
		},
		{
			active: queueFilter === "proposal",
			id: "proposal",
			label: t`sam proposals`,
			onClick: () => selectQueue("proposal"),
			value: counts.proposal,
		},
		{
			active: queueFilter === "support",
			id: "support",
			label: t`Support`,
			onClick: () => selectQueue("support"),
			tone: counts.support > 0 ? "danger" : "default",
			value: counts.support,
		},
		{
			active: queueFilter === "task",
			id: "task",
			label: t`Customer tasks`,
			onClick: () => selectQueue("task"),
			value: counts.task,
		},
		{
			active: queueFilter === "signup",
			id: "signup",
			label: t`Calculator & sign-ups`,
			onClick: () => selectQueue("signup"),
			value: counts.signup,
		},
		{
			active: queueFilter === "feedback",
			id: "feedback",
			label: t`Response feedback`,
			onClick: () => selectQueue("feedback"),
			value: counts.feedback,
		},
		{
			active: queueFilter === "training",
			id: "training",
			label: t`Training requests`,
			onClick: () => selectQueue("training"),
			value: counts.training,
		},
		{
			active: queueFilter === "snoozed",
			id: "snoozed",
			label: t`Snoozed`,
			onClick: () => selectQueue("snoozed"),
			value: counts.snoozed,
		},
	];

	const deepLink = activeItem ? resolveTriageDeepLink(activeItem) : null;
	const payloadEntries = activeItem
		? Object.entries(activeItem.payload).filter(
				([, value]) => value !== undefined && value !== null && value !== "",
			)
		: [];
	const actionBusy =
		actMutation.isPending ||
		decideMutation.isPending ||
		assignMutation.isPending;

	const runAssign = async (
		item: TriageItem,
		staffUserId: string | null,
		staffLabel: string,
	) => {
		try {
			await assignMutation.mutateAsync({
				assignedStaffUserId: staffUserId,
				itemId: item.itemId,
				itemKind: item.apiKind,
			});
			toast.success(
				staffUserId ? t`Assigned to ${staffLabel}` : t`Assignment cleared`,
			);
		} catch (error) {
			void notifyError(error);
		}
	};

	return (
		<Stack gap="md" data-testid="staff-triage-panel">
			<Stack gap="xs" data-testid="triage-kpi-grid">
				<StatStrip
					ariaLabel={t`Primary triage queues`}
					items={queueStripItems.slice(0, 4)}
				/>
				<StatStrip
					ariaLabel={t`Additional triage queues`}
					items={queueStripItems.slice(4)}
				/>
			</Stack>

			<Box className={classes.controlsBar}>
				<Group gap="sm" wrap="wrap" style={{ flex: 1 }}>
					<TextInput
						aria-label={t`Search triage items`}
						leftSection={<MagnifyingGlass size={16} weight="light" />}
						placeholder={t`Search queue, organisation, or email`}
						size="xs"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.currentTarget.value)}
						style={{ flex: 1, maxWidth: 320, minWidth: 200 }}
					/>
					<SegmentedControl
						aria-label={t`Priority filter`}
						size="xs"
						value={priorityFilter}
						onChange={(value) => setPriorityFilter(value as PriorityFilter)}
						data={[
							{ label: t`All`, value: "all" },
							{ label: t`Urgent`, value: "urgent" },
							{ label: t`High`, value: "high" },
							{ label: t`Normal`, value: "normal" },
						]}
					/>
				</Group>

				<Button
					size="xs"
					variant="filled"
					leftSection={<Plus size={16} weight="light" />}
					onClick={openProposalModal}
				>
					<Trans>Log proposal / task</Trans>
				</Button>
			</Box>

			<div className={classes.workbench}>
				<div className={classes.listPane}>
					{filteredItems.length === 0 ? (
						<Box className={classes.emptyPane} data-testid="triage-empty-state">
							<Stack gap="xs">
								<Text size="sm">
									<Trans>Nothing waiting in this queue.</Trans>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>
										Switch queues above or clear your search filter to see other
										items.
									</Trans>
								</Text>
							</Stack>
						</Box>
					) : (
						<ul
							className={classes.queueList}
							aria-label={t`Triage queue items`}
						>
							{filteredItems.map((item) => {
								const isSelected = activeItem?.id === item.id;
								return (
									<li key={item.id} className={classes.queueItem}>
										<button
											type="button"
											data-triage-row="true"
											data-selected={isSelected ? "" : undefined}
											aria-current={isSelected ? "true" : undefined}
											className={classes.queueRowButton}
											onClick={() => {
												setDrawerClosed(false);
												setSelectedId(item.id);
											}}
										>
											<span
												aria-hidden="true"
												className={priorityDotClass(item.priority)}
											/>
											<Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
												<Group gap="xs" wrap="wrap">
													<Badge size="xs" variant="outline" color="gray">
														{kindLabel(item.itemKind)}
													</Badge>
													{item.priority !== "normal" && (
														<Badge
															size="xs"
															variant="outline"
															color={priorityColor(item.priority)}
														>
															{priorityLabel(item.priority)}
														</Badge>
													)}
													{item.state === "snoozed" && (
														<Badge size="xs" variant="outline" color="gray">
															<Trans>Snoozed</Trans>
														</Badge>
													)}
												</Group>
												<Text size="sm" truncate>
													{item.title}
												</Text>
												{item.subtitle && (
													<Text size="xs" c="dimmed" truncate>
														{item.subtitle}
													</Text>
												)}
											</Stack>
											<Text
												size="xs"
												c="dimmed"
												style={{ ...TABULAR, flexShrink: 0 }}
											>
												{formatRelativeAge(item.createdAt)}
											</Text>
										</button>
									</li>
								);
							})}
						</ul>
					)}

					<Box className={classes.shortcutsFooter}>
						<Text size="xs" c="dimmed">
							<Trans>
								J / K navigate · E done · H snooze 24h · X dismiss · Enter
								actions
							</Trans>
						</Text>
					</Box>
				</div>

				<SplitDrawer
					opened={activeItem !== null}
					mode="split"
					enableKeyboardShortcuts={false}
					title={activeItem?.title ?? ""}
					subtitle={
						activeItem
							? [
									kindLabel(activeItem.itemKind),
									activeItem.subtitle,
									formatRelativeAge(activeItem.createdAt),
								]
									.filter(Boolean)
									.join(" · ")
							: undefined
					}
					hasPrevious={activeIndex > 0}
					hasNext={activeIndex >= 0 && activeIndex < filteredItems.length - 1}
					onPrevious={() => selectByIndex(activeIndex - 1)}
					onNext={() => selectByIndex(activeIndex + 1)}
					onClose={() => {
						setDrawerClosed(true);
						setSelectedId(null);
					}}
				>
					{activeItem && (
						<Stack gap="md" data-testid="triage-detail-pane">
							<Group gap="xs" wrap="wrap">
								<Badge
									size="xs"
									variant="outline"
									color={priorityColor(activeItem.priority)}
								>
									{priorityLabel(activeItem.priority)}
								</Badge>
								<Badge size="xs" variant="outline" color="gray">
									{kindLabel(activeItem.itemKind)}
								</Badge>
								{activeItem.source && (
									<Badge size="xs" variant="outline" color="limeYellow">
										{sourceLabel(activeItem.source)}
									</Badge>
								)}
							</Group>

							{activeItem.summary ? (
								<Text size="sm">{activeItem.summary}</Text>
							) : (
								<Text size="sm" c="dimmed">
									<Trans>No additional summary recorded for this item.</Trans>
								</Text>
							)}

							<Box
								ref={detailActionsRef}
								tabIndex={-1}
								className={classes.detailSection}
								data-testid="triage-detail-actions"
							>
								<Stack gap="sm">
									{activeItem.itemKind === "proposal" && (
										<Group gap="sm" justify="flex-start" wrap="wrap">
											<Button
												size="xs"
												variant="filled"
												loading={decideMutation.isPending}
												disabled={actionBusy}
												leftSection={<Check size={16} weight="light" />}
												onClick={() => void runDecide(activeItem, "approve")}
											>
												<Trans>Approve proposal</Trans>
											</Button>
											<Button
												size="xs"
												variant="outline"
												color="red"
												loading={decideMutation.isPending}
												disabled={actionBusy}
												leftSection={<X size={16} weight="light" />}
												onClick={() => void runDecide(activeItem, "decline")}
											>
												<Trans>Decline</Trans>
											</Button>
										</Group>
									)}

									<Group gap="sm" justify="flex-start" wrap="wrap">
										<Button
											size="xs"
											variant={
												activeItem.itemKind === "proposal"
													? "outline"
													: "filled"
											}
											loading={actMutation.isPending}
											disabled={actionBusy}
											leftSection={<Check size={16} weight="light" />}
											onClick={() => void runAct(activeItem, "done")}
										>
											<Trans>Mark done</Trans>
										</Button>

										<Menu position="bottom-start" withinPortal>
											<Menu.Target>
												<Button
													size="xs"
													variant="outline"
													disabled={actionBusy}
													leftSection={<Clock size={16} weight="light" />}
												>
													<Trans>Snooze</Trans>
												</Button>
											</Menu.Target>
											<Menu.Dropdown>
												<Menu.Item
													onClick={() =>
														void runAct(activeItem, "snooze", snoozeIso(4))
													}
												>
													<Trans>4 hours</Trans>
												</Menu.Item>
												<Menu.Item
													onClick={() =>
														void runAct(activeItem, "snooze", snoozeIso(24))
													}
												>
													<Trans>Tomorrow</Trans>
												</Menu.Item>
												<Menu.Item
													onClick={() =>
														void runAct(activeItem, "snooze", snoozeIso(168))
													}
												>
													<Trans>Next week</Trans>
												</Menu.Item>
											</Menu.Dropdown>
										</Menu>

										<Menu position="bottom-start" withinPortal>
											<Menu.Target>
												<Button
													size="xs"
													variant="outline"
													disabled={actionBusy}
													loading={assignMutation.isPending}
													leftSection={<UserPlus size={16} weight="light" />}
													data-testid="triage-assign-btn"
												>
													<Trans>Assign</Trans>
												</Button>
											</Menu.Target>
											<Menu.Dropdown>
												{staffMembers.length === 0 ? (
													<Menu.Item disabled>
														<Trans>No staff members available</Trans>
													</Menu.Item>
												) : (
													staffMembers.map((member) => {
														const label =
															member.name || member.email || member.id;
														return (
															<Menu.Item
																key={member.id}
																onClick={() =>
																	void runAssign(activeItem, member.id, label)
																}
															>
																{label}
															</Menu.Item>
														);
													})
												)}
												<Menu.Divider />
												<Menu.Item
													color="gray"
													onClick={() =>
														void runAssign(activeItem, null, t`Unassigned`)
													}
												>
													<Trans>Unassign</Trans>
												</Menu.Item>
											</Menu.Dropdown>
										</Menu>

										<Button
											size="xs"
											variant="subtle"
											color="gray"
											disabled={actionBusy}
											leftSection={<Prohibit size={16} weight="light" />}
											onClick={() => void runAct(activeItem, "dismiss")}
										>
											<Trans>Dismiss</Trans>
										</Button>

										{deepLink && (
											<Button
												component={I18nLink}
												to={deepLink.to}
												size="xs"
												variant="outline"
												rightSection={
													<ArrowSquareOut size={16} weight="light" />
												}
											>
												{deepLink.label}
											</Button>
										)}
									</Group>
								</Stack>
							</Box>

							{payloadEntries.length > 0 && (
								<Stack gap="xs" className={classes.detailSection}>
									<Text size="xs" c="dimmed">
										<Trans>Details</Trans>
									</Text>
									<dl className={classes.payloadList}>
										{payloadEntries.map(([key, value]) => (
											<div key={key} className={classes.payloadRow}>
												<Text component="dt" size="xs" c="dimmed">
													{formatPayloadKey(key)}
												</Text>
												<Text
													component="dd"
													size="xs"
													style={{ margin: 0, overflowWrap: "anywhere" }}
												>
													{formatPayloadValue(value)}
												</Text>
											</div>
										))}
									</dl>
								</Stack>
							)}
						</Stack>
					)}
				</SplitDrawer>
			</div>

			<LogProposalModal
				opened={proposalModalOpen}
				onClose={closeProposalModal}
			/>
		</Stack>
	);
}
