import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Modal,
	MultiSelect,
	NumberInput,
	Select,
	Stack,
	Text,
	TextInput,
	Tooltip,
} from "@mantine/core";
import {
	Check,
	Copy,
	Key,
	Plus,
	Prohibit,
	ShieldCheck,
	Warning,
} from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import { useAccessMatrix } from "@/features/staff/access-matrix/api";
import { useStaffRoster } from "@/features/staff/governance/api";
import { STAFF_POLICIES, StaffPageHeader } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	DateCell,
	EmptyCell,
	type SavedViewPreset,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { getPolicyDescription } from "./policyMeta";
import {
	FORBIDDEN_API_KEY_SCOPES,
	normalizeLegacyStaffKey,
	type StaffApiKeyRow,
	type StaffApiKeyStatus,
	useMintStaffApiKey,
	useRevokeStaffApiKey,
	useStaffApiKeys,
} from "./staffKeysApi";

export interface StaffApiKeysObjectPageProps {
	readonly embedded?: boolean;
}

const CLI_MINT_COMMAND =
	"bun run accounts:staff-key mint <staff-email> <label> 30 staff:accounts";

const STATUS_OPTIONS: SelectOption[] = [
	{ color: "green", label: "Active", value: "active" },
	{ color: "red", label: "Revoked", value: "revoked" },
	{ color: "gray", label: "Expired", value: "expired" },
];

function StatusBadge({ status }: { status: StaffApiKeyStatus }) {
	if (status === "revoked") {
		return (
			<Badge
				size="sm"
				color="red"
				variant="outline"
				style={{ flexShrink: 0, whiteSpace: "nowrap" }}
			>
				<Trans>Revoked</Trans>
			</Badge>
		);
	}
	if (status === "expired") {
		return (
			<Badge
				size="sm"
				color="gray"
				variant="outline"
				style={{ flexShrink: 0, whiteSpace: "nowrap" }}
			>
				<Trans>Expired</Trans>
			</Badge>
		);
	}
	return (
		<Badge
			size="sm"
			color="green"
			variant="outline"
			style={{ flexShrink: 0, whiteSpace: "nowrap" }}
		>
			<Trans>Active</Trans>
		</Badge>
	);
}

export function StaffApiKeysObjectPage({
	embedded = false,
}: StaffApiKeysObjectPageProps) {
	const keysQuery = useStaffApiKeys();
	const permissions = useStaffPermissions();
	const canManage = permissions.write("staff:grant");
	const audit = permissions.read("staff:audit");
	const rosterQuery = useStaffRoster(audit);
	const matrix = useAccessMatrix(canManage && !audit);
	const revokeMutation = useRevokeStaffApiKey();

	const [mintModalOpen, setMintModalOpen] = useState(false);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [revokeError, setRevokeError] = useState<string | null>(null);
	const [cliCopied, setCliCopied] = useState(false);

	const rows = useMemo<StaffApiKeyRow[]>(() => {
		const directKeys = keysQuery.data ?? [];
		if (directKeys.length > 0) return directKeys;
		const legacyKeys = audit ? (rosterQuery.data?.staff_keys ?? []) : [];
		return legacyKeys.map(normalizeLegacyStaffKey);
	}, [audit, keysQuery.data, rosterQuery.data?.staff_keys]);

	const availableScopes = STAFF_POLICIES.filter(
		(scope) => permissions.write(scope) && !FORBIDDEN_API_KEY_SCOPES.has(scope),
	).sort();

	const principalOptions = audit
		? (rosterQuery.data?.staff_principals ?? [])
				.filter(
					(principal) => principal.is_staff && principal.status === "active",
				)
				.map((principal) => ({
					label: principal.name
						? `${principal.name} (${principal.email ?? principal.id})`
						: (principal.email ?? principal.id),
					policies: principal.policies,
					value: principal.id,
				}))
		: (matrix.data?.principals ?? []).map((principal) => ({
				label: `${principal.display_name} (${principal.email})`,
				policies: Object.entries(principal.grants)
					.filter(([, grant]) => grant.granted)
					.map(([policy]) => policy),
				value: principal.app_user_id,
			}));

	const handleRevoke = useCallback(
		async (keyId: string) => {
			setRevokeError(null);
			setRevokingId(keyId);
			try {
				await revokeMutation.mutateAsync(keyId);
			} catch (err) {
				setRevokeError(
					err instanceof Error
						? err.message
						: t`Could not revoke this staff API key.`,
				);
			} finally {
				setRevokingId(null);
			}
		},
		[revokeMutation],
	);

	const handleCopyCli = async () => {
		try {
			await navigator.clipboard?.writeText(CLI_MINT_COMMAND);
			setCliCopied(true);
			window.setTimeout(() => setCliCopied(false), 1800);
		} catch {
			// Clipboard API may be unavailable in restricted contexts.
		}
	};

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [{ field: "status", operator: "eq", value: "active" }],
				id: "active",
				name: t`Active`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "revoked" }],
				id: "revoked",
				name: t`Revoked`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "expired" }],
				id: "expired",
				name: t`Expired`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<StaffApiKeyRow>[]>(
		() => [
			{
				accessor: (row) => row.label,
				id: "label",
				isPrimary: true,
				kind: "text",
				label: t`Label`,
				minWidth: 180,
				render: (row) => (
					<Text size="sm" truncate>
						{row.label}
					</Text>
				),
				width: 210,
			},
			{
				accessor: (row) => row.token_prefix,
				id: "prefix",
				kind: "text",
				label: t`Prefix`,
				render: (row) =>
					row.token_prefix ? (
						<Text size="xs" ff="monospace" style={{ whiteSpace: "nowrap" }}>
							{row.token_prefix}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 140,
			},
			{
				accessor: (row) =>
					row.principal_name ??
					row.principal_email ??
					row.principal_app_user_id,
				id: "principal",
				kind: "text",
				label: t`Principal`,
				render: (row) => (
					<Text size="sm" truncate>
						{row.principal_name ??
							row.principal_email ??
							row.principal_app_user_id}
					</Text>
				),
				width: 200,
			},
			{
				accessor: (row) => row.scopes,
				id: "scopes",
				kind: "multiselect",
				label: t`Issued scopes`,
				minWidth: 200,
				render: (row) =>
					row.scopes.length === 0 ? (
						<EmptyCell />
					) : (
						<Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
							<Tooltip label={getPolicyDescription(row.scopes[0])} withArrow>
								<Badge
									size="xs"
									color="gray"
									variant="outline"
									style={{ flexShrink: 0, whiteSpace: "nowrap" }}
								>
									{row.scopes[0]}
								</Badge>
							</Tooltip>
							{row.scopes.length > 1 ? (
								<Tooltip label={row.scopes.join(", ")} withArrow>
									<Badge
										size="xs"
										color="gray"
										variant="outline"
										style={{ flexShrink: 0, whiteSpace: "nowrap" }}
									>
										+{row.scopes.length - 1}
									</Badge>
								</Tooltip>
							) : null}
						</Group>
					),
				width: 240,
			},
			{
				accessor: (row) => row.effective_scopes ?? [],
				id: "effective_scopes",
				kind: "multiselect",
				label: t`Active scopes`,
				minWidth: 180,
				render: (row) => {
					if (!row.effective_scopes) return <EmptyCell />;
					if (!row.effective_scopes.length)
						return (
							<Text size="sm" c="dimmed">
								<Trans>No active scopes</Trans>
							</Text>
						);
					const active = row.effective_scopes.join(", ");
					return (
						<Tooltip label={active} withArrow>
							<Text size="sm" truncate>
								{active}
							</Text>
						</Tooltip>
					);
				},
				width: 220,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) => <StatusBadge status={row.status} />,
				width: 110,
			},
			{
				accessor: (row) => row.last_used_at,
				id: "last_used_at",
				kind: "date",
				label: t`Last used`,
				render: (row) => <DateCell value={row.last_used_at} />,
				width: 130,
			},
			{
				accessor: (row) => row.expires_at,
				deadline: true,
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
				render: (row) => <DateCell value={row.expires_at} deadline />,
				width: 130,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (row) =>
					row.status === "active" ? (
						<Button
							size="compact-xs"
							variant="default"
							color="red"
							leftSection={<Prohibit size={16} weight="light" />}
							loading={revokingId === row.id}
							onClick={(event) => {
								event.stopPropagation();
								void handleRevoke(row.id);
							}}
						>
							<Trans>Revoke</Trans>
						</Button>
					) : (
						<EmptyCell />
					),
				sortable: false,
				width: 110,
			},
		],
		[revokingId, handleRevoke],
	);

	const mintButton = canManage && (
		<Button
			size="sm"
			variant="filled"
			leftSection={<Plus size={16} weight="light" />}
			onClick={() => setMintModalOpen(true)}
		>
			<Trans>Mint API key</Trans>
		</Button>
	);

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Staff API keys`}
					description={t`Scoped machine credentials minted from a human staff session and hashed with SHA-256 at rest.`}
					primaryAction={mintButton}
				/>
			) : null}

			{revokeError ? (
				<Alert
					color="red"
					variant="outline"
					icon={<Warning size={16} weight="light" />}
				>
					{revokeError}
				</Alert>
			) : null}

			<StaffDataView
				objectKey="staff_api_key"
				urlNamespace={embedded ? "staff_api_keys" : undefined}
				rows={rows}
				columns={
					canManage
						? columns
						: columns.filter((column) => column.id !== "actions")
				}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={keysQuery.isLoading && rosterQuery.isLoading}
				primaryAction={embedded ? mintButton : undefined}
				searchPlaceholder={t`Search keys by label, prefix, principal, or scope`}
				csvFilename="staff-api-keys.csv"
				emptyTitle={t`No staff API keys minted`}
				emptyDescription={t`Mint a scoped staff API key for scripts or automations.`}
			/>

			<Box
				p="md"
				style={{ border: "1px solid var(--mantine-color-default-border)" }}
			>
				<Stack gap="sm">
					<Group gap="xs">
						<Key size={16} weight="light" />
						<Text size="sm">
							<b>
								<Trans>CLI minting &amp; security boundary</Trans>
							</b>
						</Text>
					</Group>
					<Text size="xs" c="dimmed">
						<Trans>
							You need staff:grant to create a key here. You can also use the
							platform CLI.
						</Trans>
					</Text>
					<Group justify="space-between" align="center" wrap="wrap" gap="sm">
						<Text size="xs" ff="monospace">
							{CLI_MINT_COMMAND}
						</Text>
						<Button
							size="xs"
							variant="default"
							leftSection={
								cliCopied ? (
									<Check size={16} weight="light" />
								) : (
									<Copy size={16} weight="light" />
								)
							}
							onClick={handleCopyCli}
						>
							{cliCopied ? <Trans>Copied</Trans> : <Trans>Copy command</Trans>}
						</Button>
					</Group>
				</Stack>
			</Box>

			{canManage && mintModalOpen ? (
				<MintStaffApiKeyModal
					availableScopes={availableScopes}
					principalOptions={principalOptions}
					onClose={() => setMintModalOpen(false)}
				/>
			) : null}
		</Stack>
	);
}

function MintStaffApiKeyModal({
	availableScopes,
	principalOptions,
	onClose,
}: {
	readonly availableScopes: readonly string[];
	readonly principalOptions: readonly {
		label: string;
		value: string;
		policies: readonly string[];
	}[];
	readonly onClose: () => void;
}) {
	const mintMutation = useMintStaffApiKey();
	const [label, setLabel] = useState("");
	const [principalId, setPrincipalId] = useState<string | null>(null);
	const [scopes, setScopes] = useState<string[]>([]);
	const [expiresInDays, setExpiresInDays] = useState<number>(90);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [mintedToken, setMintedToken] = useState<string | null>(null);
	const [mintedLabel, setMintedLabel] = useState<string | null>(null);
	const [tokenCopied, setTokenCopied] = useState(false);

	const held = principalId
		? (principalOptions.find((option) => option.value === principalId)
				?.policies ?? [])
		: availableScopes;
	const scopeSelectData = useMemo(
		() =>
			availableScopes
				.filter((scope) => held.includes(scope))
				.map((scope) => ({
					disabled:
						scopes.length > 0 &&
						!scopes.includes(scope) &&
						(scope === "staff:gtm_ingest" ||
							scopes.includes("staff:gtm_ingest")),
					label: scope,
					value: scope,
				})),
		[availableScopes, held, scopes],
	);

	const handleMint = async () => {
		setErrorMsg(null);
		const trimmedLabel = label.trim();
		if (!trimmedLabel) {
			setErrorMsg(t`Provide a descriptive label for this API key.`);
			return;
		}
		if (scopes.length === 0) {
			setErrorMsg(t`Select at least one policy scope.`);
			return;
		}
		if (scopes.includes("staff:gtm_ingest") && scopes.length !== 1) {
			setErrorMsg(
				t`GTM delivery needs a separate key with only staff:gtm_ingest.`,
			);
			return;
		}
		const safeScopes = scopes.filter(
			(scope) =>
				availableScopes.includes(scope) &&
				held.includes(scope) &&
				!FORBIDDEN_API_KEY_SCOPES.has(scope),
		);
		if (safeScopes.length !== scopes.length) {
			setErrorMsg(t`Choose permissions you and the key holder both have.`);
			return;
		}

		try {
			const res = await mintMutation.mutateAsync({
				expires_in_days: expiresInDays,
				label: trimmedLabel,
				...(principalId ? { principal_app_user_id: principalId } : {}),
				scopes: safeScopes,
			});
			mintMutation.reset();
			setMintedToken(res.raw_token);
			setMintedLabel(res.key.label);
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : t`Could not mint staff API key.`,
			);
		}
	};

	const handleCopyToken = async () => {
		if (!mintedToken) return;
		try {
			await navigator.clipboard?.writeText(mintedToken);
			setTokenCopied(true);
			window.setTimeout(() => setTokenCopied(false), 2000);
		} catch {
			// Clipboard API may be unavailable in restricted contexts.
		}
	};

	return (
		<Modal
			opened
			onClose={onClose}
			title={mintedToken ? t`API key minted` : t`Mint staff API key`}
			size="lg"
		>
			{mintedToken ? (
				<Stack gap="md">
					<Alert
						color="orange"
						variant="outline"
						icon={<Warning size={16} weight="light" />}
					>
						<Text size="sm">
							<b>
								<Trans>Copy this API key now.</Trans>
							</b>{" "}
							<Trans>
								It is shown once and cannot be retrieved after you close this
								dialog. Store it in your password manager or secrets vault.
							</Trans>
						</Text>
					</Alert>

					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>Key label: {mintedLabel}</Trans>
						</Text>
						<Box
							p="md"
							style={{
								background: "var(--app-surface)",
								border: "1px solid var(--mantine-color-default-border)",
							}}
						>
							<Text
								size="sm"
								ff="monospace"
								className="ph-no-capture"
								data-testid="minted-raw-token"
								style={{ wordBreak: "break-all" }}
							>
								{mintedToken}
							</Text>
						</Box>
					</Stack>

					<Group gap="sm">
						<Button
							variant="filled"
							leftSection={
								tokenCopied ? (
									<Check size={16} weight="light" />
								) : (
									<Copy size={16} weight="light" />
								)
							}
							onClick={handleCopyToken}
						>
							{tokenCopied ? (
								<Trans>Copied token</Trans>
							) : (
								<Trans>Copy token</Trans>
							)}
						</Button>
						<Button variant="default" onClick={onClose}>
							<Trans>Done</Trans>
						</Button>
					</Group>
				</Stack>
			) : (
				<Stack gap="md">
					<Alert
						color="primary"
						variant="outline"
						icon={<ShieldCheck size={16} weight="light" />}
					>
						<Text size="xs">
							<Trans>
								Choose permissions you and the key holder both have. Revoking or
								replacing a grant permanently removes that permission from this
								key.
							</Trans>
						</Text>
					</Alert>

					<TextInput
						label={t`Key label`}
						placeholder={t`ci-billing-sync`}
						required
						value={label}
						onChange={(e) => setLabel(e.currentTarget.value)}
					/>

					{principalOptions.length > 0 ? (
						<Select
							label={t`Staff principal (optional)`}
							placeholder={t`Default: current signed-in staff user`}
							data={principalOptions.map(({ label, value }) => ({
								label,
								value,
							}))}
							value={principalId}
							onChange={(value) => {
								setPrincipalId(value);
								setScopes([]);
								setErrorMsg(null);
							}}
							clearable
							searchable
						/>
					) : null}

					<MultiSelect
						label={t`Policy scopes`}
						placeholder={t`Select one or more scopes`}
						required
						data={scopeSelectData}
						value={scopes}
						onChange={setScopes}
						searchable
					/>

					<NumberInput
						label={t`Expires in (days)`}
						min={1}
						max={365}
						value={expiresInDays}
						onChange={(value) => {
							const parsed = typeof value === "number" ? value : Number(value);
							if (Number.isFinite(parsed) && parsed >= 1) {
								setExpiresInDays(Math.min(365, Math.round(parsed)));
							}
						}}
					/>

					{errorMsg ? (
						<Alert color="red" variant="outline">
							{errorMsg}
						</Alert>
					) : null}

					<Group gap="sm">
						<Button
							variant="filled"
							loading={mintMutation.isPending}
							onClick={handleMint}
						>
							<Trans>Mint API key</Trans>
						</Button>
						<Button variant="default" onClick={onClose}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			)}
		</Modal>
	);
}
