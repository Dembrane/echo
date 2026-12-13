import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Modal,
	SegmentedControl,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import {
	ClipboardText,
	DownloadSimple,
	FileText,
	Lock,
	ShieldCheck,
	UserSwitch,
	Warning,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { notifyError } from "@/components/error/notifyError";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	EmptyCell,
	type SavedViewPreset,
	SelectCell,
	type SelectOption,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { downloadStaffFile } from "@/lib/staffFetch";
import {
	type AccessMatrixGrant,
	type AccessMatrixPolicy,
	type AccessMatrixPrincipal,
	describeAccessMutationError,
	getAccessMatrixExportUrl,
	type StaffAccessLevel,
	type StaffRoleBundle,
	useAccessMatrix,
	useApplyStaffRole,
	useCompleteAccessReview,
	useGrantStaffPolicy,
	useRevokeStaffPolicy,
} from "./api";

const DOMAIN_OPTIONS: SelectOption[] = [
	{ color: "primary", label: "Accounts & CRM", value: "Accounts & CRM" },
	{ color: "limeYellow", label: "Billing", value: "Billing" },
	{ color: "primary", label: "Support", value: "Support" },
	{ color: "green", label: "Communications", value: "Communications" },
	{ color: "primary", label: "Automations", value: "Automations" },
	{ color: "gray", label: "Content", value: "Content" },
	{ color: "red", label: "Governance & trust", value: "Governance & trust" },
];

const MIN_REASON_LENGTH = 8;

const EMPTY_GRANT: AccessMatrixGrant = {
	access: null,
	expires_at: null,
	granted: false,
	granted_at: null,
	granted_by_email: null,
	reason: null,
};

interface SelectedCell {
	readonly principal: AccessMatrixPrincipal;
	readonly policy: AccessMatrixPolicy;
	readonly grant: AccessMatrixGrant;
}

function defaultQuarterLabel(): string {
	const now = new Date();
	const quarter = Math.floor(now.getMonth() / 3) + 1;
	return `${now.getFullYear()}-Q${quarter}`;
}

function formatShortDate(iso: string | null | undefined): string {
	if (!iso) return "";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	}).format(parsed);
}

function grantSummary(
	principal: AccessMatrixPrincipal,
	bundles: readonly StaffRoleBundle[],
) {
	const active = Object.entries(principal.grants).filter(
		([, grant]) => grant.granted,
	);
	const read = active.filter(([, grant]) => grant.access === "read").length;
	const write = active.filter(([, grant]) => grant.access === "write").length;
	const temporary = active.filter(
		([, grant]) => grant.expires_at !== null,
	).length;

	if (
		read + write !== principal.active_policy_count ||
		read + write !== active.length
	) {
		return {
			color: "orange",
			exact: false,
			label: t`Check grant details`,
			tooltip: t`The grant details are incomplete. Refresh the matrix before reviewing access.`,
		};
	}
	if (!active.length) {
		return {
			color: "gray",
			exact: false,
			label: t`No active grants`,
			tooltip: t`No active staff policies granted`,
		};
	}

	// The server compares policy names only. A matching set can still be
	// read-only or time limited, even after applying the role.
	const match = principal.role_match;
	const role =
		match?.exact_match && !read && !temporary
			? bundles.find(
					(bundle) =>
						bundle.key === match.best_role_key &&
						bundle.policies.length === active.length &&
						active.every(([policy]) => bundle.policies.includes(policy)),
				)
			: undefined;
	const levels = [
		read ? t`${read} read only` : null,
		write ? t`${write} write` : null,
	]
		.filter(Boolean)
		.join(" · ");
	return {
		color: role ? "green" : "primary",
		exact: Boolean(role),
		label:
			role?.label ??
			(temporary ? t`${levels} (${temporary} temporary)` : levels),
		tooltip: role ? levels : active.map(([policy]) => policy).join(", "),
	};
}

export function StaffPolicyMatrixTab() {
	const permissions = useStaffPermissions();
	const canGrant = permissions.write("staff:grant");
	const canReview = permissions.write("staff:grant", "staff:audit");
	const matrixQuery = useAccessMatrix();
	const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
	const [reviewModalOpen, setReviewModalOpen] = useState(false);
	const [applyRoleModalOpen, setApplyRoleModalOpen] = useState(false);
	const [applyRolePrincipalId, setApplyRolePrincipalId] = useState<
		string | null
	>(null);

	const data = matrixQuery.data;
	const policies = data?.policies ?? [];
	const principals = data?.principals ?? [];
	const lastReview = data?.last_review ?? null;
	// Only preview the roles the server will apply.
	const roleBundles = data?.role_bundles ?? [];

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "domain", operator: "eq", value: "Accounts & CRM" }],
				id: "accounts",
				name: t`Accounts & CRM`,
			},
			{
				filters: [{ field: "domain", operator: "eq", value: "Billing" }],
				id: "billing",
				name: t`Billing`,
			},
			{
				filters: [{ field: "domain", operator: "eq", value: "Support" }],
				id: "support",
				name: t`Support`,
			},
			{
				filters: [{ field: "domain", operator: "eq", value: "Communications" }],
				id: "communications",
				name: t`Communications`,
			},
			{
				filters: [{ field: "domain", operator: "eq", value: "Automations" }],
				id: "automations",
				name: t`Automations`,
			},
			{
				filters: [
					{ field: "domain", operator: "eq", value: "Governance & trust" },
				],
				id: "governance",
				name: t`Governance & trust`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<AccessMatrixPolicy>[]>(() => {
		const baseColumns: StaffColumnDef<AccessMatrixPolicy>[] = [
			{
				accessor: (row) => row.policy,
				id: "policy",
				isPrimary: true,
				kind: "text",
				label: t`Policy`,
				minWidth: 160,
				render: (row) => (
					<Text size="xs" ff="monospace" truncate title={row.policy}>
						<b>{row.policy}</b>
					</Text>
				),
				width: 180,
			},
			{
				accessor: (row) => row.domain,
				groupable: true,
				id: "domain",
				kind: "select",
				label: t`Domain`,
				minWidth: 120,
				options: DOMAIN_OPTIONS,
				render: (row) => (
					<SelectCell value={row.domain} options={DOMAIN_OPTIONS} />
				),
				width: 140,
			},
			{
				accessor: (row) => row.description,
				id: "capability",
				kind: "text",
				label: t`Capability`,
				minWidth: 200,
				render: (row) => (
					<Tooltip label={row.description} multiline maw={360} withArrow>
						<Text size="xs" truncate>
							{row.description}
						</Text>
					</Tooltip>
				),
				width: 280,
			},
		];

		const staffColumns: StaffColumnDef<AccessMatrixPolicy>[] = principals.map(
			(principal) => ({
				accessor: (row) => Boolean(principal.grants[row.policy]?.granted),
				csvValue: (row) =>
					principal.grants[row.policy]?.granted ? "Granted" : "None",
				id: `principal:${principal.app_user_id}`,
				kind: "boolean",
				label: principal.display_name,
				minWidth: 120,
				render: (row) => {
					const grant = principal.grants[row.policy] ?? EMPTY_GRANT;
					const isGranted = grant.granted;
					const readOnly = isGranted && grant.access === "read";
					if (!canGrant)
						return readOnly ? (
							<SelectPill label={t`Read only`} color="limeYellow" />
						) : isGranted ? (
							<SelectPill label={t`Granted`} color="green" />
						) : (
							<EmptyCell />
						);
					const cellLabel = isGranted
						? readOnly
							? t`Read only: ${row.policy} for ${principal.display_name}. Activate to inspect or revoke.`
							: t`Granted: ${row.policy} for ${principal.display_name}. Activate to inspect or revoke.`
						: t`Not granted: ${row.policy} for ${principal.display_name}. Activate to grant.`;
					const tooltipText = isGranted
						? readOnly
							? t`Read only: can view, cannot change`
							: grant.expires_at
								? t`Expires ${formatShortDate(grant.expires_at)}`
								: grant.granted_by_email
									? t`Granted by ${grant.granted_by_email}`
									: t`Granted`
						: t`Grant ${row.policy} to ${principal.display_name}`;

					return (
						<Tooltip label={tooltipText} withArrow>
							<UnstyledButton
								type="button"
								aria-label={cellLabel}
								data-testid={`matrix-cell-${principal.app_user_id}-${row.policy}`}
								onClick={(event) => {
									event.stopPropagation();
									setSelectedCell({ grant, policy: row, principal });
								}}
								style={{
									alignItems: "center",
									cursor: "pointer",
									display: "inline-flex",
									minHeight: 24,
									paddingInline: 4,
								}}
							>
								{readOnly ? (
									<SelectPill label={t`Read only`} color="limeYellow" />
								) : isGranted ? (
									<SelectPill label={t`Granted`} color="green" />
								) : (
									<EmptyCell />
								)}
							</UnstyledButton>
						</Tooltip>
					);
				},
				width: 140,
			}),
		);

		return [...baseColumns, ...staffColumns];
	}, [principals, canGrant]);

	const [downloading, setDownloading] = useState(false);
	async function download(format: "csv" | "md") {
		setDownloading(true);
		try {
			await downloadStaffFile(
				getAccessMatrixExportUrl(format),
				`dembrane-access-matrix-${new Date().toISOString().slice(0, 10)}.${format}`,
			);
		} catch (e) {
			void notifyError(e);
		} finally {
			setDownloading(false);
		}
	}

	return (
		<Stack gap="md" data-testid="staff-policy-matrix-tab">
			{/* Top review & export banner */}
			<Box
				p="md"
				style={{
					border: "1px solid var(--mantine-color-default-border)",
				}}
			>
				<Group justify="space-between" gap="md" wrap="wrap">
					<Group gap="sm" wrap="wrap">
						<ShieldCheck size={20} weight="light" />
						<Text size="sm">
							<b>
								<Trans>Quarterly access review</Trans>
							</b>
						</Text>
						{lastReview ? (
							<Tooltip
								label={t`Completed ${formatShortDate(lastReview.completed_at)} · Snapshot SHA-256: ${lastReview.snapshot_sha256}`}
								withArrow
							>
								<Badge
									size="md"
									color="green"
									variant="outline"
									data-testid="last-review-badge"
									style={{ flexShrink: 0, whiteSpace: "nowrap" }}
								>
									{t`Last review: ${lastReview.quarter_label} by ${lastReview.reviewer_email}`}
								</Badge>
							</Tooltip>
						) : (
							<Badge
								size="md"
								color="limeYellow"
								variant="outline"
								data-testid="last-review-badge"
								style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							>
								<Trans>No quarterly review signed off yet</Trans>
							</Badge>
						)}
					</Group>

					<Group gap="xs" wrap="wrap">
						{canReview && (
							<Button
								size="xs"
								variant="filled"
								leftSection={<ClipboardText size={16} weight="light" />}
								onClick={() => setReviewModalOpen(true)}
								data-testid="record-quarterly-review-btn"
							>
								<Trans>Record quarterly review</Trans>
							</Button>
						)}
						{canGrant && (
							<Button
								size="xs"
								variant="default"
								leftSection={<UserSwitch size={16} weight="light" />}
								onClick={() => {
									setApplyRolePrincipalId(null);
									setApplyRoleModalOpen(true);
								}}
								disabled={principals.length === 0 || !roleBundles.length}
								data-testid="apply-staff-type-btn"
							>
								<Trans>Apply staff type</Trans>
							</Button>
						)}
						<Button
							onClick={() => void download("csv")}
							disabled={downloading}
							size="xs"
							variant="default"
							leftSection={<DownloadSimple size={16} weight="light" />}
							data-testid="export-matrix-csv-btn"
						>
							<Trans>Export CSV</Trans>
						</Button>
						<Button
							onClick={() => void download("md")}
							disabled={downloading}
							size="xs"
							variant="default"
							leftSection={<FileText size={16} weight="light" />}
							data-testid="export-matrix-md-btn"
						>
							<Trans>Export Markdown</Trans>
						</Button>
					</Group>
				</Group>
			</Box>

			{matrixQuery.isError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					<Trans>
						Could not load the staff policy matrix. Check your permissions and
						try again.
					</Trans>
				</Alert>
			) : null}

			{principals.length > 0 ? (
				<Box
					p="md"
					data-testid="staff-types-summary-strip"
					style={{
						border: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Stack gap="sm">
						<Group gap="xs" wrap="wrap">
							<Text size="sm">
								<b>
									<Trans>Current grants</Trans>
								</b>
							</Text>
							<Text size="xs" c="dimmed">
								<Trans>
									Staff types appear only when all grants match and have write
									access with no expiry.
								</Trans>
							</Text>
						</Group>
						<Group gap="sm" wrap="wrap">
							{principals.map((principal) => {
								const badge = grantSummary(principal, roleBundles);
								return (
									<Box
										key={principal.app_user_id}
										px="sm"
										py="xs"
										data-testid={`staff-type-summary-${principal.app_user_id}`}
										style={{
											border: "1px solid var(--mantine-color-default-border)",
										}}
									>
										<Group gap="xs" wrap="wrap">
											<Text size="xs" style={{ overflowWrap: "anywhere" }}>
												<b>{principal.display_name}</b>
											</Text>
											<Tooltip
												label={badge.tooltip}
												multiline
												maw={360}
												withArrow
											>
												<Badge
													size="sm"
													color={badge.color}
													variant="outline"
													data-testid={`staff-type-badge-${principal.app_user_id}`}
													data-exact-match={String(badge.exact)}
													style={{ flexShrink: 0, whiteSpace: "nowrap" }}
												>
													{badge.label}
												</Badge>
											</Tooltip>
											{canGrant && roleBundles.length > 0 && (
												<Button
													size="xs"
													variant="subtle"
													color="primary"
													onClick={() => {
														setApplyRolePrincipalId(principal.app_user_id);
														setApplyRoleModalOpen(true);
													}}
													aria-label={t`Apply staff type to ${principal.display_name}`}
													data-testid={`change-staff-type-${principal.app_user_id}`}
												>
													<Trans>Apply staff type</Trans>
												</Button>
											)}
										</Group>
									</Box>
								);
							})}
						</Group>
					</Stack>
				</Box>
			) : null}

			<StaffDataView
				objectKey="access_matrix"
				urlNamespace="matrix"
				rows={policies}
				columns={columns}
				getRowId={(row) => row.policy}
				presets={presets}
				enableRemoteViews={false}
				enableCsvExport={false}
				searchPlaceholder={t`Search policies, domains, or capabilities`}
				isLoading={matrixQuery.isLoading}
				emptyTitle={t`No policies match this view`}
				emptyDescription={t`Try switching to All or clearing the search filter.`}
			/>

			<GrantRevokePolicyModal
				cell={canGrant ? selectedCell : null}
				onClose={() => setSelectedCell(null)}
			/>

			<ApplyStaffRoleModal
				opened={canGrant && applyRoleModalOpen}
				principals={principals}
				roleBundles={roleBundles}
				initialPrincipalId={applyRolePrincipalId}
				onClose={() => setApplyRoleModalOpen(false)}
			/>

			<QuarterlyReviewModal
				opened={canReview && reviewModalOpen}
				summary={data?.summary ?? null}
				onClose={() => setReviewModalOpen(false)}
			/>
		</Stack>
	);
}

function GrantRevokePolicyModal({
	cell,
	onClose,
}: {
	readonly cell: SelectedCell | null;
	readonly onClose: () => void;
}) {
	const grantMutation = useGrantStaffPolicy();
	const revokeMutation = useRevokeStaffPolicy();
	const [reason, setReason] = useState("");
	const [expiresAt, setExpiresAt] = useState("");
	const [access, setAccess] = useState<StaffAccessLevel>("read");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const isGranted = cell?.grant.granted ?? false;
	const isSubmitting = grantMutation.isPending || revokeMutation.isPending;
	const invalidExpiry =
		!isGranted &&
		Boolean(expiresAt) &&
		!(Date.parse(`${expiresAt}T23:59:59Z`) > Date.now());
	const trimmedReason = reason.trim();
	const isReasonValid = trimmedReason.length >= MIN_REASON_LENGTH;

	const handleClose = () => {
		setReason("");
		setExpiresAt("");
		setAccess("read");
		setErrorMsg(null);
		onClose();
	};

	const handleSubmit = async () => {
		if (!cell || !isReasonValid || invalidExpiry || isSubmitting) return;
		setErrorMsg(null);
		try {
			if (isGranted) {
				await revokeMutation.mutateAsync({
					app_user_id: cell.principal.app_user_id,
					policy: cell.policy.policy,
					reason: trimmedReason,
				});
			} else {
				await grantMutation.mutateAsync({
					access,
					app_user_id: cell.principal.app_user_id,
					expires_at: expiresAt.trim()
						? new Date(`${expiresAt.trim()}T23:59:59Z`).toISOString()
						: null,
					policy: cell.policy.policy,
					reason: trimmedReason,
				});
			}
			handleClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(
					err,
					isGranted
						? t`Could not revoke this policy.`
						: t`Could not grant this policy.`,
				),
			);
		}
	};

	return (
		<Modal
			opened={cell !== null}
			onClose={handleClose}
			title={isGranted ? t`Revoke staff policy` : t`Grant staff policy`}
			size="lg"
		>
			{cell ? (
				<Stack gap="md" data-testid="grant-revoke-modal">
					<Box
						p="md"
						style={{ border: "1px solid var(--mantine-color-default-border)" }}
					>
						<Stack gap="xs">
							<Group justify="space-between" gap="sm" wrap="wrap">
								<Stack gap={0}>
									<Text size="sm">
										<b>{cell.principal.display_name}</b>
									</Text>
									<Text size="xs" c="dimmed">
										{cell.principal.job_title
											? `${cell.principal.job_title} · ${cell.principal.email}`
											: cell.principal.email}
									</Text>
								</Stack>
								<Group gap="xs" wrap="nowrap">
									{!cell.policy.can_grant_via_api_key ? (
										<Badge
											size="sm"
											color="limeYellow"
											variant="outline"
											leftSection={<Lock size={16} weight="light" />}
											style={{ flexShrink: 0, whiteSpace: "nowrap" }}
										>
											<Trans>Human only</Trans>
										</Badge>
									) : null}
									<Badge
										size="sm"
										color={isGranted ? "green" : "gray"}
										variant="outline"
										ff="monospace"
									>
										{cell.policy.policy}
									</Badge>
								</Group>
							</Group>

							<Box
								pt="xs"
								style={{
									borderTop: "1px solid var(--mantine-color-default-border)",
								}}
							>
								<Stack gap={4}>
									<Text size="xs">
										<b>
											{isGranted ? (
												<Trans>Capabilities removed on revoke</Trans>
											) : (
												<Trans>Capabilities unlocked on grant</Trans>
											)}
										</b>
									</Text>
									<Text size="sm">{cell.policy.description}</Text>
									<Text size="xs" c="dimmed" ff="monospace">
										{cell.policy.endpoint_summary}
									</Text>
								</Stack>
							</Box>
						</Stack>
					</Box>

					{isGranted ? (
						<Box
							p="md"
							style={{
								background: "var(--app-tag-lime)",
								border: "1px solid var(--mantine-color-default-border)",
							}}
						>
							<Stack gap={4}>
								<Text size="xs">
									<b>
										<Trans>Current grant provenance</Trans>
									</b>
								</Text>
								<Text size="xs">
									{cell.grant.granted_by_email ? (
										<Trans>
											Granted by {cell.grant.granted_by_email}
											{cell.grant.granted_at
												? ` on ${formatShortDate(cell.grant.granted_at)}`
												: ""}
											{cell.grant.reason ? `: ${cell.grant.reason}` : ""}
										</Trans>
									) : (
										<Trans>
											Active grant recorded
											{cell.grant.reason ? `: ${cell.grant.reason}` : "."}
										</Trans>
									)}
								</Text>
								<Text size="xs">
									{cell.grant.access === "read" ? (
										<Trans>Level: read only. Can view, cannot change.</Trans>
									) : (
										<Trans>Level: can change.</Trans>
									)}
								</Text>
								{cell.grant.expires_at ? (
									<Text size="xs" c="dimmed">
										<Trans>
											Scheduled expiry: {formatShortDate(cell.grant.expires_at)}
										</Trans>
									</Text>
								) : null}
							</Stack>
						</Box>
					) : null}

					<Textarea
						label={t`CISO or approver rationale`}
						description={t`Required for the immutable audit log (minimum ${MIN_REASON_LENGTH} characters).`}
						placeholder={
							isGranted
								? t`Role changed to read-only support; billing access no longer required.`
								: t`Approved by CISO for Q4 customer onboarding operations.`
						}
						minRows={3}
						required
						value={reason}
						onChange={(e) => setReason(e.currentTarget.value)}
						data-testid="policy-rationale-input"
					/>

					{!isGranted ? (
						<Stack gap={4}>
							<Text size="sm">
								<Trans>Level</Trans>
							</Text>
							<SegmentedControl
								value={access}
								onChange={(value) => setAccess(value as StaffAccessLevel)}
								data={[
									{ label: t`Can change`, value: "write" },
									{ label: t`Read only`, value: "read" },
								]}
								data-testid="policy-access-input"
							/>
							<Text size="xs" c="dimmed">
								<Trans>
									Read only opens what this policy shows and refuses every
									change it would allow.
								</Trans>
							</Text>
						</Stack>
					) : null}

					{!isGranted ? (
						<TextInput
							type="date"
							label={t`Expiry date (optional)`}
							min={new Date().toISOString().slice(0, 10)}
							error={invalidExpiry ? t`Choose today or a later date.` : null}
							description={t`Access ends at 23:59 UTC on this date. Leave blank for an ongoing grant.`}
							value={expiresAt}
							onChange={(e) => setExpiresAt(e.currentTarget.value)}
							data-testid="policy-expiry-input"
						/>
					) : null}

					{errorMsg ? (
						<Alert
							color="red"
							variant="outline"
							icon={<Warning size={16} weight="light" />}
							data-testid="grant-revoke-error"
						>
							{errorMsg}
						</Alert>
					) : null}

					<Group gap="sm">
						<Button
							variant="filled"
							color={isGranted ? "red" : undefined}
							loading={isSubmitting}
							disabled={!isReasonValid || invalidExpiry}
							onClick={handleSubmit}
							data-testid="confirm-policy-mutation-btn"
						>
							{isGranted ? (
								<Trans>Revoke policy</Trans>
							) : (
								<Trans>Grant policy</Trans>
							)}
						</Button>
						<Button variant="subtle" color="gray" onClick={handleClose}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			) : null}
		</Modal>
	);
}

function QuarterlyReviewModal({
	opened,
	summary,
	onClose,
}: {
	readonly opened: boolean;
	readonly summary: {
		total_staff: number;
		total_policies: number;
		total_systems: number;
		offboarding_alerts: number;
	} | null;
	readonly onClose: () => void;
}) {
	const reviewMutation = useCompleteAccessReview();
	const [quarterLabel, setQuarterLabel] = useState(defaultQuarterLabel);
	const [notes, setNotes] = useState("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const handleClose = () => {
		setQuarterLabel(defaultQuarterLabel());
		setNotes("");
		setErrorMsg(null);
		onClose();
	};

	const handleSubmit = async () => {
		setErrorMsg(null);
		const trimmedQuarter = quarterLabel.trim();
		if (!trimmedQuarter) {
			setErrorMsg(t`Enter a quarter label such as 2026-Q4.`);
			return;
		}
		try {
			await reviewMutation.mutateAsync({
				notes: notes.trim() || undefined,
				quarter_label: trimmedQuarter,
			});
			handleClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(
					err,
					t`Could not record the quarterly access review.`,
				),
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			title={t`Record quarterly access review`}
			size="md"
		>
			<Stack gap="md" data-testid="quarterly-review-modal">
				<Text size="sm" c="dimmed">
					<Trans>
						Captures an immutable SHA-256 snapshot of all echo staff grants,
						active API keys, and company system access for ISO 27001 A.5.18
						evidence.
					</Trans>
				</Text>

				{summary ? (
					<Box
						p="md"
						style={{ border: "1px solid var(--mantine-color-default-border)" }}
					>
						<Text size="xs">
							<Trans>
								Snapshot scope: {summary.total_staff} staff,{" "}
								{summary.total_policies} policies, {summary.total_systems}{" "}
								systems, {summary.offboarding_alerts} offboarding alerts.
							</Trans>
						</Text>
					</Box>
				) : null}

				<TextInput
					label={t`Quarter label`}
					placeholder="2026-Q4"
					required
					value={quarterLabel}
					onChange={(e) => setQuarterLabel(e.currentTarget.value)}
					data-testid="review-quarter-input"
				/>

				<Textarea
					label={t`Review notes`}
					placeholder={t`Verified least-privilege grants and resolved offboarding actions.`}
					minRows={3}
					value={notes}
					onChange={(e) => setNotes(e.currentTarget.value)}
					data-testid="review-notes-input"
				/>

				{errorMsg ? (
					<Alert
						color="red"
						variant="outline"
						icon={<Warning size={16} weight="light" />}
					>
						{errorMsg}
					</Alert>
				) : null}

				<Group gap="sm">
					<Button
						variant="filled"
						loading={reviewMutation.isPending}
						disabled={!quarterLabel.trim()}
						onClick={handleSubmit}
						data-testid="submit-quarterly-review-btn"
					>
						<Trans>Sign off review</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={handleClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}

function ApplyStaffRoleModal({
	opened,
	principals,
	roleBundles,
	initialPrincipalId,
	onClose,
}: {
	readonly opened: boolean;
	readonly principals: readonly AccessMatrixPrincipal[];
	readonly roleBundles: readonly StaffRoleBundle[];
	readonly initialPrincipalId: string | null;
	readonly onClose: () => void;
}) {
	const applyRoleMutation = useApplyStaffRole();
	const [selectedPrincipalId, setSelectedPrincipalId] = useState<string | null>(
		initialPrincipalId,
	);
	const [selectedRoleKey, setSelectedRoleKey] = useState<string | null>(null);
	const [reason, setReason] = useState("");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const wasOpenedRef = useRef(false);

	useEffect(() => {
		if (opened && !wasOpenedRef.current) {
			setSelectedPrincipalId(initialPrincipalId);
			setSelectedRoleKey(null);
			setReason("");
			setErrorMsg(null);
		}
		wasOpenedRef.current = opened;
	}, [opened, initialPrincipalId]);

	const selectedPrincipal = useMemo(
		() => principals.find((p) => p.app_user_id === selectedPrincipalId) ?? null,
		[principals, selectedPrincipalId],
	);

	const selectedBundle = useMemo(
		() => roleBundles.find((b) => b.key === selectedRoleKey) ?? null,
		[roleBundles, selectedRoleKey],
	);

	const principalOptions = useMemo(
		() =>
			principals.map((principal) => ({
				label: [principal.display_name, principal.email, principal.job_title]
					.filter(Boolean)
					.join(" · "),
				value: principal.app_user_id,
			})),
		[principals],
	);

	const roleOptions = useMemo(
		() =>
			roleBundles.map((bundle) => ({
				label: bundle.label,
				value: bundle.key,
			})),
		[roleBundles],
	);

	const diff = useMemo(() => {
		if (!selectedPrincipal || !selectedBundle) {
			return { added: [] as string[], removed: [] as string[], unchanged: 0 };
		}
		const currentPolicies = Object.entries(selectedPrincipal.grants)
			.filter(([, grant]) => grant.granted)
			.map(([policy]) => policy);
		const currentSet = new Set(currentPolicies);
		const targetSet = new Set(selectedBundle.policies);
		const added = selectedBundle.policies.filter(
			(policy) => !currentSet.has(policy),
		);
		const removed = currentPolicies.filter((policy) => !targetSet.has(policy));
		const unchanged = selectedBundle.policies.length - added.length;
		return { added, removed, unchanged };
	}, [selectedPrincipal, selectedBundle]);

	const trimmedReason = reason.trim();
	const isReasonValid = trimmedReason.length >= MIN_REASON_LENGTH;
	const hasChanges = diff.added.length > 0 || diff.removed.length > 0;
	const canSubmit = Boolean(
		selectedPrincipal &&
			selectedBundle &&
			isReasonValid &&
			hasChanges &&
			!applyRoleMutation.isPending,
	);

	const handleClose = () => {
		setReason("");
		setErrorMsg(null);
		onClose();
	};

	const handleSubmit = async () => {
		if (!canSubmit || !selectedPrincipal || !selectedBundle) return;
		setErrorMsg(null);
		try {
			await applyRoleMutation.mutateAsync({
				app_user_id: selectedPrincipal.app_user_id,
				reason: trimmedReason,
				role_key: selectedBundle.key,
			});
			handleClose();
		} catch (err) {
			setErrorMsg(
				describeAccessMutationError(err, t`Could not apply this staff type.`),
			);
		}
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			title={t`Apply staff type`}
			size="lg"
		>
			<Stack gap="md" data-testid="apply-staff-role-modal">
				<Text size="sm" c="dimmed">
					<Trans>
						Replace a staff member&apos;s active policy set with a default staff
						type bundle in one audited change.
					</Trans>
				</Text>

				<Select
					disabled={applyRoleMutation.isPending}
					label={t`Staff member`}
					placeholder={t`Select a staff member`}
					data={principalOptions}
					value={selectedPrincipalId}
					onChange={(value) => {
						setSelectedPrincipalId(value);
						setReason("");
						setSelectedRoleKey(null);
						setErrorMsg(null);
					}}
					allowDeselect={false}
					searchable
					comboboxProps={{ withinPortal: false }}
					data-testid="apply-role-principal-select"
				/>

				<Stack gap={4}>
					<Select
						disabled={!selectedPrincipal || applyRoleMutation.isPending}
						label={t`Staff type`}
						placeholder={t`Select a staff type`}
						data={roleOptions}
						value={selectedRoleKey}
						onChange={(value) => {
							setSelectedRoleKey(value);
							setReason("");
							setErrorMsg(null);
						}}
						allowDeselect={false}
						comboboxProps={{ withinPortal: false }}
						data-testid="apply-role-bundle-select"
					/>
					{selectedBundle ? (
						<Text size="xs" c="dimmed">
							{selectedBundle.description}
						</Text>
					) : null}
				</Stack>

				{selectedPrincipal && selectedBundle ? (
					<Box
						p="md"
						data-testid="apply-role-diff-preview"
						style={{
							border: "1px solid var(--mantine-color-default-border)",
						}}
					>
						<Stack gap="sm">
							<Text size="xs">
								<b>
									<Trans>Policy changes for {selectedPrincipal.email}</Trans>
								</b>
							</Text>

							{!hasChanges ? (
								<Text size="xs" c="dimmed" data-testid="apply-role-no-changes">
									<Trans>
										The policy names already match. Access levels and expiry
										dates stay the same.
									</Trans>
								</Text>
							) : (
								<Stack gap="sm">
									{diff.added.length > 0 ? (
										<Stack gap="xs" data-testid="apply-role-diff-added">
											<Text size="xs">
												<b>
													<Trans>
														Added with write access and no expiry (
														{diff.added.length})
													</Trans>
												</b>
											</Text>
											<Group gap="xs" wrap="wrap">
												{diff.added.map((policy) => (
													<Badge
														key={policy}
														size="sm"
														color="green"
														variant="outline"
														ff="monospace"
														data-testid={`diff-add-${policy}`}
														style={{ flexShrink: 0, whiteSpace: "nowrap" }}
													>
														{`+ ${policy}`}
													</Badge>
												))}
											</Group>
										</Stack>
									) : null}

									{diff.removed.length > 0 ? (
										<Stack gap="xs" data-testid="apply-role-diff-removed">
											<Text size="xs">
												<b>
													<Trans>Removed ({diff.removed.length})</Trans>
												</b>
											</Text>
											<Group gap="xs" wrap="wrap">
												{diff.removed.map((policy) => (
													<Badge
														key={policy}
														size="sm"
														color="red"
														variant="outline"
														ff="monospace"
														data-testid={`diff-remove-${policy}`}
														style={{ flexShrink: 0, whiteSpace: "nowrap" }}
													>
														{`- ${policy}`}
													</Badge>
												))}
											</Group>
										</Stack>
									) : null}

									{diff.unchanged > 0 ? (
										<Text size="xs" c="dimmed">
											<Trans>
												{diff.unchanged} existing policies keep their access
												levels and expiry dates.
											</Trans>
										</Text>
									) : null}
								</Stack>
							)}
						</Stack>
					</Box>
				) : null}

				<Textarea
					label={t`CISO or approver rationale`}
					description={t`Required for the immutable audit log (minimum ${MIN_REASON_LENGTH} characters).`}
					placeholder={t`Why does this person need the change?`}
					minRows={3}
					required
					value={reason}
					onChange={(e) => setReason(e.currentTarget.value)}
					disabled={!hasChanges || applyRoleMutation.isPending}
					data-testid="apply-role-rationale-input"
				/>

				{errorMsg ? (
					<Alert
						color="red"
						variant="outline"
						icon={<Warning size={16} weight="light" />}
						data-testid="apply-role-error"
					>
						{errorMsg}
					</Alert>
				) : null}

				<Group gap="sm">
					<Button
						variant="filled"
						loading={applyRoleMutation.isPending}
						disabled={!canSubmit}
						onClick={handleSubmit}
						data-testid="confirm-apply-role-btn"
					>
						<Trans>Apply staff type</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={handleClose}>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
