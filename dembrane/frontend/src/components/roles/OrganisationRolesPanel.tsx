import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Accordion,
	Button,
	Checkbox,
	Group,
	List,
	Modal,
	SimpleGrid,
	Skeleton,
	Stack,
	Text,
	TextInput,
	Title,
	Tooltip,
} from "@mantine/core";
import { PlusIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { openConfirm } from "@/lib/openConfirm";
import {
	type CustomRole,
	deleteRole,
	type RoleList,
	rolesKey,
	saveRole,
	useOrgRoles,
} from "./api";
import { useRolesCatalog } from "./i18n";
import {
	builtInRoleName,
	permissionGroups,
	withoutPermission,
	withPermission,
} from "./permissions";

/** What a role allows, group by group. */
const PermissionList = ({ policies }: { policies: string[] }) => {
	const held = new Set(policies);
	return (
		<SimpleGrid cols={{ base: 1, md: 3, sm: 2 }} spacing="md">
			{permissionGroups()
				.map((g) => ({
					...g,
					permissions: g.permissions.filter((p) => held.has(p.key)),
				}))
				.filter((g) => g.permissions.length > 0)
				.map((g) => (
					<Stack key={g.key} gap="xs">
						<Text size="sm" c="dimmed">
							{g.title}
						</Text>
						<List size="sm" listStyleType="none">
							{g.permissions.map((p) => (
								<List.Item key={p.key}>{p.label}</List.Item>
							))}
						</List>
					</Stack>
				))}
		</SimpleGrid>
	);
};

const RoleEditor = ({
	orgId,
	list,
	role,
	onClose,
}: {
	orgId: string;
	list: RoleList;
	/** Null for a new role. */
	role: CustomRole | null;
	onClose: () => void;
}) => {
	const queryClient = useQueryClient();
	const [name, setName] = useState(role?.name ?? "");
	const [description, setDescription] = useState(role?.description ?? "");
	const [selected, setSelected] = useState<string[]>(role?.policies ?? []);
	const grantable = new Set(list.grantable);
	// A permission is offered only when it, and all it depends on, can be given.
	const offered = (key: string) =>
		withPermission([], key, list.requires).every((p) => grantable.has(p));
	const someWithheld = list.permissions.some((p) => !offered(p));

	const save = useMutation({
		mutationFn: () =>
			saveRole(orgId, role?.id ?? null, {
				description,
				name,
				policies: selected,
			}),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: rolesKey(orgId) });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspace-settings"] });
			toast.success(t`Role saved`);
			onClose();
		},
	});

	return (
		<Modal
			opened
			onClose={onClose}
			size="lg"
			title={role ? t`Edit role` : t`New role`}
		>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					save.mutate();
				}}
			>
				<Stack gap="md">
					<TextInput
						label={t`Name`}
						value={name}
						onChange={(e) => setName(e.currentTarget.value)}
						maxLength={80}
						required
						data-autofocus
					/>
					<TextInput
						label={t`Description`}
						value={description}
						onChange={(e) => setDescription(e.currentTarget.value)}
						maxLength={500}
					/>
					{permissionGroups().map((group) => (
						<Stack key={group.key} gap="xs">
							<Text size="sm" c="dimmed">
								{group.title}
							</Text>
							<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
								{group.permissions.map((p) => (
									<Checkbox
										key={p.key}
										label={p.label}
										checked={selected.includes(p.key)}
										disabled={!selected.includes(p.key) && !offered(p.key)}
										onChange={(e) => {
											const on = e.currentTarget.checked;
											setSelected((now) =>
												on
													? withPermission(now, p.key, list.requires)
													: withoutPermission(now, p.key, list.requires),
											);
										}}
									/>
								))}
							</SimpleGrid>
						</Stack>
					))}
					{someWithheld && (
						<Text size="sm" c="dimmed">
							<Trans>You can only give permissions you have yourself.</Trans>
						</Text>
					)}
					{role && role.member_count > 0 && (
						<Text size="sm">
							{plural(role.member_count, {
								one: "Saving changes access for # member right away.",
								other: "Saving changes access for # members right away.",
							})}
						</Text>
					)}
					<Group gap="sm">
						<Button
							type="submit"
							loading={save.isPending}
							disabled={!name.trim() || selected.length === 0}
						>
							<Trans>Save role</Trans>
						</Button>
						<Button variant="subtle" color="gray" onClick={onClose}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
};

const CustomRoleRow = ({
	orgId,
	role,
	onEdit,
}: {
	orgId: string;
	role: CustomRole;
	onEdit: () => void;
}) => {
	const queryClient = useQueryClient();
	const remove = useMutation({
		mutationFn: () => deleteRole(orgId, role.id),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: rolesKey(orgId) });
			toast.success(t`Role deleted`);
		},
	});
	const members = plural(role.member_count, {
		one: "# member",
		other: "# members",
	});
	const permissions = plural(role.policies.length, {
		one: "# permission",
		other: "# permissions",
	});
	return (
		<Accordion.Item value={role.id}>
			<Accordion.Control>
				<Text>{role.name}</Text>
				<Text size="sm" c="dimmed">
					{[role.description, permissions, members].filter(Boolean).join(" · ")}
				</Text>
			</Accordion.Control>
			<Accordion.Panel>
				<Stack gap="md">
					<PermissionList policies={role.policies} />
					{role.can_manage ? (
						<Group gap="sm">
							<Button size="xs" onClick={onEdit}>
								<Trans>Edit</Trans>
							</Button>
							<Tooltip
								label={t`Give its members another role first.`}
								disabled={role.member_count === 0}
								// Above the button is the list of what the role allows.
								position="bottom"
							>
								<Button
									size="xs"
									variant="subtle"
									color="red"
									loading={remove.isPending}
									disabled={role.member_count > 0}
									onClick={() =>
										openConfirm({
											danger: true,
											labels: { confirm: t`Delete role` },
											onConfirm: () => remove.mutate(),
											title: t`Delete ${role.name}?`,
										})
									}
								>
									<Trans>Delete</Trans>
								</Button>
							</Tooltip>
						</Group>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>
								This role has permissions you don't have, so you can't change
								it.
							</Trans>
						</Text>
					)}
				</Stack>
			</Accordion.Panel>
		</Accordion.Item>
	);
};

/** Organisation settings > Roles. Owners and admins only; the route gates it. */
export const OrganisationRolesPanel = ({ orgId }: { orgId: string }) => {
	const ready = useRolesCatalog();
	const { data, isLoading, error, refetch } = useOrgRoles(orgId);
	// undefined: closed. null: a new role.
	const [editing, setEditing] = useState<CustomRole | null | undefined>();

	if (!ready || isLoading)
		return (
			<Stack gap="xs">
				<Skeleton height={32} />
				<Skeleton height={32} />
			</Stack>
		);
	if (!data)
		return <ErrorNotice error={error} onRetry={() => void refetch()} />;

	return (
		<Stack gap="xl">
			<Stack gap="xs">
				<Title order={4}>
					<Trans>Roles</Trans>
				</Title>
				<Text size="sm">
					<Trans>Give someone a role on the workspace's members page.</Trans>
				</Text>
				<Text size="sm" c="dimmed">
					<Trans>
						Private projects open only to admins, owners and the people they are
						shared with.
					</Trans>
				</Text>
			</Stack>
			<Stack gap="sm">
				<Group justify="space-between" gap="sm">
					<Title order={5}>
						<Trans>Your roles</Trans>
					</Title>
					<Button
						leftSection={<PlusIcon size={16} />}
						onClick={() => setEditing(null)}
					>
						<Trans>New role</Trans>
					</Button>
				</Group>
				{data.roles.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>No roles of your own yet.</Trans>
					</Text>
				) : (
					<Accordion>
						{data.roles.map((role) => (
							<CustomRoleRow
								key={role.id}
								orgId={orgId}
								role={role}
								onEdit={() => setEditing(role)}
							/>
						))}
					</Accordion>
				)}
			</Stack>
			<Stack gap="sm">
				<Title order={5}>
					<Trans>Built-in roles</Trans>
				</Title>
				<Accordion>
					{data.built_in.map((r) => (
						<Accordion.Item key={r.role} value={r.role}>
							<Accordion.Control>
								<Text>{builtInRoleName(r.role)}</Text>
							</Accordion.Control>
							<Accordion.Panel>
								<PermissionList policies={r.policies} />
							</Accordion.Panel>
						</Accordion.Item>
					))}
				</Accordion>
			</Stack>
			{editing !== undefined && (
				<RoleEditor
					orgId={orgId}
					list={data}
					role={editing}
					onClose={() => setEditing(undefined)}
				/>
			)}
		</Stack>
	);
};
