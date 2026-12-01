import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	SegmentedControl,
	Skeleton,
	Stack,
	Table,
	Text,
	TextInput,
	Title,
	Tooltip,
	VisuallyHidden,
} from "@mantine/core";
import { CheckIcon, DownloadSimpleIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ScrollTable } from "@/components/common/ScrollTable";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import {
	type AccessReport,
	type AccessRow,
	downloadReportCsv,
	useAccessReport,
} from "./api";
import { useRolesCatalog } from "./i18n";
import {
	builtInRoleName,
	organisationPermissions,
	type PermissionGroup,
	permissionGroups,
} from "./permissions";

/** Rows drawn at once; a large organisation has thousands and the CSV holds them all. */
const PAGE = 100;

const accessLabel = (access: AccessRow["access"]) =>
	({
		direct: t`Direct membership`,
		inherited: t`Organisation role`,
		organisation: t`Organisation membership`,
		project_share: t`Project share`,
		support: t`dembrane support visit`,
	})[access];

/** A name or address on one line, cut with an ellipsis where it does not fit; hover or tap shows it whole. */
const Clipped = ({ value, dimmed }: { value: string; dimmed?: boolean }) => {
	// Held here: the tooltip's own events do not open it on a tap.
	const [shown, setShown] = useState(false);
	return (
		<Tooltip
			label={value}
			opened={shown}
			multiline
			maw="min(20rem, 90vw)"
			classNames={{ tooltip: "break-all" }}
		>
			<Text
				size="sm"
				c={dimmed ? "dimmed" : undefined}
				truncate
				tabIndex={0}
				// A touch leaves as the finger lifts, so only a mouse leaving closes it.
				onPointerEnter={(e) => e.pointerType === "mouse" && setShown(true)}
				onPointerLeave={(e) => e.pointerType === "mouse" && setShown(false)}
				onFocus={() => setShown(true)}
				onBlur={() => setShown(false)}
				onClick={() => setShown(true)}
			>
				{value}
			</Text>
		</Tooltip>
	);
};

const PeopleTable = ({ rows }: { rows: AccessRow[] }) => {
	const { i18n } = useLingui();
	const [search, setSearch] = useState("");
	const [shown, setShown] = useState(PAGE);
	const date = (v: string | null) =>
		v ? i18n.date(new Date(v), { dateStyle: "medium" }) : "";
	const found = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return rows;
		return rows.filter((r) =>
			[
				r.name,
				r.email,
				r.dembrane_support ? "dembrane support" : null,
				r.workspace_name,
				r.project_name,
				r.custom_role,
			].some((v) => v?.toLowerCase().includes(q)),
		);
	}, [rows, search]);

	return (
		<Stack gap="sm">
			<TextInput
				aria-label={t`Search people, workspaces or projects`}
				placeholder={t`Search people, workspaces or projects`}
				value={search}
				onChange={(e) => {
					setSearch(e.currentTarget.value);
					setShown(PAGE);
				}}
				maw={400}
			/>
			<ScrollTable minWidth={960} narrowFirst>
				<Table verticalSpacing="xs" data-testid="access-people-table">
					<Table.Thead>
						<Table.Tr>
							<Table.Th>
								<Trans>Person</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Workspace and project</Trans>
							</Table.Th>
							<Table.Th>
								<Trans context="access role">Role</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Access through</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Since</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Last sign-in</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Two-step sign-in</Trans>
							</Table.Th>
						</Table.Tr>
					</Table.Thead>
					<Table.Tbody>
						{found.slice(0, shown).map((r) => {
							const accepted = date(r.invitation_accepted_at);
							const inviter = r.invited_by;
							const giver = r.granted_by;
							const ends = date(r.expires_at);
							// Under the name: the address, or who the person is with. Those
							// two words wrap rather than being cut.
							const detail = r.dembrane_support ? (
								<Text size="sm" c={r.name ? "dimmed" : undefined}>
									<Trans>dembrane support</Trans>
								</Text>
							) : (
								<Clipped value={r.email} dimmed={!!r.name} />
							);
							return (
								<Table.Tr
									key={`${r.user_id}:${r.workspace_id}:${r.project_id}`}
								>
									<Table.Td>
										{r.name && <Clipped value={r.name} />}
										{detail}
									</Table.Td>
									<Table.Td>
										<Text size="sm">
											{r.workspace_name ?? t`Whole organisation`}
										</Text>
										{r.project_name !== null && (
											<Text size="sm" c="dimmed">
												{r.project_name}
											</Text>
										)}
										{r.covers_open_projects && (
											<Text size="sm" c="dimmed">
												<Trans>All projects that are not private</Trans>
											</Text>
										)}
									</Table.Td>
									<Table.Td>
										<Text size="sm">
											{r.custom_role ?? builtInRoleName(r.role)}
										</Text>
									</Table.Td>
									<Table.Td>
										<Text size="sm">{accessLabel(r.access)}</Text>
										{accepted ? (
											<Text size="sm" c="dimmed">
												{inviter ? (
													<Trans>
														Invited by {inviter}, accepted {accepted}
													</Trans>
												) : (
													<Trans>Invitation accepted {accepted}</Trans>
												)}
											</Text>
										) : (
											giver && (
												<Text size="sm" c="dimmed">
													<Trans>Given by {giver}</Trans>
												</Text>
											)
										)}
										{ends && (
											<Text size="sm" c="dimmed">
												<Trans>Ends {ends}</Trans>
											</Text>
										)}
									</Table.Td>
									<Table.Td>
										<Text size="sm">{date(r.since)}</Text>
									</Table.Td>
									<Table.Td>
										<Text size="sm">{date(r.last_sign_in_at)}</Text>
									</Table.Td>
									<Table.Td>
										<Text size="sm">
											{r.two_step_sign_in === null
												? ""
												: r.two_step_sign_in
													? t`On`
													: t`Off`}
										</Text>
									</Table.Td>
								</Table.Tr>
							);
						})}
					</Table.Tbody>
				</Table>
			</ScrollTable>
			{found.length === 0 && (
				<Text size="sm" c="dimmed">
					<Trans>No one matches that search.</Trans>
				</Text>
			)}
			{found.length > shown && (
				<Group>
					<Button variant="subtle" onClick={() => setShown((n) => n + PAGE)}>
						<Trans>Show more</Trans>
					</Button>
				</Group>
			)}
		</Stack>
	);
};

/** One table of permissions down the side and roles across the top. */
const Matrix = ({
	groups,
	roles,
	plans,
}: {
	groups: PermissionGroup[];
	roles: AccessReport["matrix"]["roles"];
	plans: Map<string, string | null>;
}) => (
	<ScrollTable minWidth={240 + roles.length * 112} narrowFirst>
		<Table verticalSpacing="xs" data-testid="access-matrix">
			<Table.Thead>
				<Table.Tr>
					<Table.Th>
						<Trans>Permission</Trans>
					</Table.Th>
					{roles.map((r) => (
						<Table.Th key={`${r.kind}:${r.name}`} ta="center">
							{r.kind === "custom" ? r.name : builtInRoleName(r.name)}
						</Table.Th>
					))}
				</Table.Tr>
			</Table.Thead>
			{groups.map((group) => (
				<Table.Tbody key={group.key}>
					<Table.Tr>
						<Table.Th>{group.title}</Table.Th>
						<Table.Td colSpan={roles.length} />
					</Table.Tr>
					{group.permissions.map((p) => {
						const plan = plans.get(p.key);
						return (
							<Table.Tr key={p.key}>
								<Table.Td>
									<Text size="sm">{p.label}</Text>
									{plan && (
										<Text size="sm" c="dimmed">
											<Trans>Needs the {plan} plan</Trans>
										</Text>
									)}
								</Table.Td>
								{roles.map((r) => {
									const has = r.permissions.includes(p.key);
									return (
										<Table.Td key={`${r.kind}:${r.name}`} ta="center">
											{/* An icon is a block: centred here, or it sits at the cell's edge. */}
											{has && (
												<CheckIcon size={16} className="mx-auto" aria-hidden />
											)}
											<VisuallyHidden>{has ? t`Yes` : t`No`}</VisuallyHidden>
										</Table.Td>
									);
								})}
							</Table.Tr>
						);
					})}
				</Table.Tbody>
			))}
		</Table>
	</ScrollTable>
);

/** Organisation settings > Access report. Owners and admins only; the route gates it. */
export const AccessReportPanel = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const ready = useRolesCatalog();
	const { data, isLoading, error, refetch } = useAccessReport(orgId);
	const [view, setView] = useState<"people" | "permissions">("people");
	const download = useMutation({
		mutationFn: () => downloadReportCsv(orgId, view, i18n.locale),
		onError: (e: Error) => void notifyError(e),
	});

	if (!ready || isLoading)
		return (
			<Stack gap="xs">
				<Skeleton height={32} />
				<Skeleton height={32} />
			</Stack>
		);
	if (!data)
		return <ErrorNotice error={error} onRetry={() => void refetch()} />;

	const plans = new Map(
		data.matrix.permissions.map((p) => [p.key, p.needs_plan]),
	);

	return (
		<Stack gap="lg">
			<Stack gap="xs">
				<Title order={4}>
					<Trans>Access report</Trans>
				</Title>
				<Text size="sm">
					<Trans>Blank fields were not recorded at the time.</Trans>
				</Text>
			</Stack>
			<Group justify="space-between" gap="sm">
				<SegmentedControl
					value={view}
					onChange={(v) => setView(v as typeof view)}
					data={[
						{ label: t`People`, value: "people" },
						{ label: t`Roles and permissions`, value: "permissions" },
					]}
				/>
				<Button
					leftSection={<DownloadSimpleIcon size={16} />}
					loading={download.isPending}
					onClick={() => download.mutate()}
				>
					<Trans>Download CSV</Trans>
				</Button>
			</Group>
			{view === "people" ? (
				<PeopleTable rows={data.people} />
			) : (
				<Stack gap="xl">
					<Matrix
						groups={permissionGroups()}
						roles={data.matrix.roles.filter((r) => r.kind !== "organisation")}
						plans={plans}
					/>
					<Matrix
						groups={[organisationPermissions()]}
						roles={data.matrix.roles.filter((r) => r.kind === "organisation")}
						plans={plans}
					/>
				</Stack>
			)}
		</Stack>
	);
};
