import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Loader,
	MultiSelect,
	Select,
	SimpleGrid,
	Stack,
	Switch,
	Tabs,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	CalendarBlank,
	Phone,
	Trash,
	UserPlus,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import {
	isValidHttpsUrl,
	type StaffMemberRecord,
	useStaffMembers,
} from "@/features/staff/staff-members";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { withoutTrailingSlashes } from "@/lib/text";
import {
	addOrgRoomPerson,
	type CatalogResource,
	type EngagementRow,
	type OrgDataRoomCatalog,
	type ResourceOverride,
	ROOM_LABELS,
	type RoomConfig,
	type RoomPerson,
	removeOrgRoomPerson,
	updateOrgRoomConfig,
	updateOrgRoomPerson,
	upsertOrgResourceOverride,
	useCatalogMutation,
	useOrgDataRoomCatalog,
} from "./api";
import {
	formatDate,
	formatDwell,
	personaLabel,
	ResourceTypeBadge,
	VisibilityBadge,
} from "./labels";

const HAIRLINE = { borderTop: "1px solid var(--app-quiet)" } as const;
const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;
const personaOptions = () =>
	ROOM_LABELS.map((l) => ({
		label: personaLabel(l),
		value: l,
	}));

/** Per-organisation curation of the sales data room over the resources SSOT. */
export function OrgRoomCuration({ orgId }: { orgId: string }) {
	const query = useOrgDataRoomCatalog(orgId);

	return (
		<Box p="md" style={{ border: "1px solid var(--app-quiet)", minWidth: 0 }}>
			<Stack gap="md">
				<Group justify="space-between" align="center" gap="sm">
					<Stack gap={0}>
						<Title order={5}>
							<Trans>Room curation</Trans>
						</Title>
						<Text size="xs" c="dimmed">
							<Trans>
								Which resources this organisation sees, who sits on its buyer
								committee, and what they have read.
							</Trans>
						</Text>
					</Stack>
					<Button
						component="a"
						href={`/o/${orgId}/room`}
						target="_blank"
						rel="noreferrer"
						size="xs"
						variant="subtle"
						rightSection={<ArrowSquareOut size={16} weight="light" />}
					>
						<Trans>Preview client sales data room</Trans>
					</Button>
				</Group>

				{query.isLoading ? (
					<Group gap="sm">
						<Loader size="xs" />
						<Text size="sm" c="dimmed">
							<Trans>Loading room curation...</Trans>
						</Text>
					</Group>
				) : query.isError || !query.data ? (
					<Text size="sm" c="dimmed">
						<Trans>Room curation is not available for this organisation.</Trans>
					</Text>
				) : (
					<Tabs defaultValue="catalog" keepMounted={false}>
						<Tabs.List style={{ flexWrap: "wrap", overflowX: "visible" }}>
							<Tabs.Tab value="catalog">
								<Trans>Catalog and overrides</Trans>
							</Tabs.Tab>
							<Tabs.Tab value="committee">
								<Trans>Buyer committee</Trans>
							</Tabs.Tab>
							<Tabs.Tab value="welcome">
								<Trans>Room welcome</Trans>
							</Tabs.Tab>
							<Tabs.Tab value="seen">
								<Trans>Seen by</Trans>
							</Tabs.Tab>
						</Tabs.List>
						<Tabs.Panel value="catalog" pt="md">
							<CatalogTab orgId={orgId} catalog={query.data} />
						</Tabs.Panel>
						<Tabs.Panel value="committee" pt="md">
							<CommitteeTab orgId={orgId} people={query.data.people} />
						</Tabs.Panel>
						<Tabs.Panel value="welcome" pt="md">
							<WelcomeTab orgId={orgId} config={query.data.config} />
						</Tabs.Panel>
						<Tabs.Panel value="seen" pt="md">
							<SeenByTab catalog={query.data} />
						</Tabs.Panel>
					</Tabs>
				)}
			</Stack>
		</Box>
	);
}

function CatalogTab({
	orgId,
	catalog,
}: {
	orgId: string;
	catalog: OrgDataRoomCatalog;
}) {
	const save = useCatalogMutation(
		orgId,
		(v: { resource: CatalogResource; patch: Partial<ResourceOverride> }) =>
			upsertOrgResourceOverride(orgId, v.resource.id, {
				...v.resource.override,
				...v.patch,
			}),
	);

	if (catalog.resources.length === 0) {
		return (
			<Text size="sm" c="dimmed">
				<Trans>No resources are eligible for this organisation yet.</Trans>
			</Text>
		);
	}

	return (
		<Stack gap={0}>
			{save.isError && (
				<Alert color="red" mb="sm">
					<Trans>Could not save the override.</Trans>
				</Alert>
			)}
			{catalog.resources.map((r) => (
				<Box key={r.id} py="sm" style={HAIRLINE}>
					<Stack gap="xs">
						<Group gap="xs" wrap="wrap">
							<Text size="sm">{r.title}</Text>
							<ResourceTypeBadge type={r.resource_type} />
							<VisibilityBadge visibility={r.visibility} />
							{r.current_version && (
								<Badge size="sm" variant="outline" color="gray">
									v{r.current_version}
								</Badge>
							)}
						</Group>
						<Group gap="lg" wrap="wrap" align="flex-end">
							<Switch
								label={t`Pin to top`}
								checked={r.override.pinned}
								onChange={(e) =>
									save.mutate({
										patch: { pinned: e.currentTarget.checked },
										resource: r,
									})
								}
							/>
							<Switch
								label={t`Hide from room`}
								checked={r.override.hidden}
								onChange={(e) =>
									save.mutate({
										patch: { hidden: e.currentTarget.checked },
										resource: r,
									})
								}
							/>
							<Select
								aria-label={t`Version shown in this room`}
								size="xs"
								w={{ base: "100%", sm: 200 }}
								data={[
									{ label: t`Always the current version`, value: "" },
									...r.versions.map((v) => ({
										label: `v${v.version} (${v.locale.toUpperCase()})`,
										value: v.id,
									})),
								]}
								value={r.override.pinned_version_id ?? ""}
								allowDeselect={false}
								onChange={(v) =>
									save.mutate({
										patch: { pinned_version_id: v || null },
										resource: r,
									})
								}
							/>
							<TextInput
								aria-label={t`Staff note for ${r.title}`}
								placeholder={t`Staff note`}
								size="xs"
								w={{ base: "100%", sm: 280 }}
								defaultValue={r.override.staff_note ?? ""}
								onBlur={(e) => {
									const note = e.currentTarget.value.trim() || null;
									if (note !== r.override.staff_note)
										save.mutate({ patch: { staff_note: note }, resource: r });
								}}
							/>
						</Group>
					</Stack>
				</Box>
			))}
		</Stack>
	);
}

function CommitteeTab({
	orgId,
	people,
}: {
	orgId: string;
	people: RoomPerson[];
}) {
	const [email, setEmail] = useState("");
	const [name, setName] = useState("");
	const [labels, setLabels] = useState<string[]>([]);
	const [grant, setGrant] = useState(true);

	const add = useCatalogMutation(orgId, () =>
		addOrgRoomPerson(orgId, {
			email: email.trim(),
			grant_access: grant,
			labels,
			name: name.trim() || null,
		}),
	);
	const update = useCatalogMutation(
		orgId,
		(v: { id: string; labels: string[] }) =>
			updateOrgRoomPerson(orgId, v.id, { labels: v.labels }),
	);
	const remove = useCatalogMutation(orgId, (id: string) =>
		removeOrgRoomPerson(orgId, id),
	);

	const submit = async () => {
		await add.mutateAsync(undefined);
		setEmail("");
		setName("");
		setLabels([]);
	};

	return (
		<Stack gap="md">
			{people.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>Nobody on the buyer committee yet.</Trans>
				</Text>
			) : (
				<Stack gap={0}>
					{people.map((p) => (
						<Box key={p.id} py="sm" style={HAIRLINE}>
							<Group justify="space-between" wrap="nowrap" align="flex-start">
								<Stack gap={4} style={{ flex: 1 }}>
									<Group gap="xs" wrap="wrap">
										<Text size="sm">{p.name ?? p.email}</Text>
										{p.name && (
											<Text size="xs" c="dimmed">
												{p.email}
											</Text>
										)}
										<Badge
											size="xs"
											variant="outline"
											color={p.status === "active" ? "green" : "gray"}
										>
											{p.status}
										</Badge>
										<Text size="xs" c="dimmed" style={TABULAR}>
											{t`${p.opened_count} opened`}
										</Text>
									</Group>
									<MultiSelect
										aria-label={t`Roles of ${p.email}`}
										size="xs"
										data={personaOptions()}
										value={p.labels}
										onChange={(next) =>
											update.mutate({ id: p.id, labels: next })
										}
									/>
								</Stack>
								<ActionIcon
									variant="subtle"
									color="gray"
									aria-label={t`Take ${p.email} off the buyer committee`}
									loading={remove.isPending && remove.variables === p.id}
									onClick={() => remove.mutate(p.id)}
								>
									<Trash size={20} weight="light" />
								</ActionIcon>
							</Group>
						</Box>
					))}
				</Stack>
			)}

			<Box pt="md" style={HAIRLINE}>
				<Stack gap="sm">
					<SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
						<TextInput
							label={t`Email`}
							placeholder="name@organisation.nl"
							value={email}
							onChange={(e) => setEmail(e.currentTarget.value)}
						/>
						<TextInput
							label={t`Name`}
							value={name}
							onChange={(e) => setName(e.currentTarget.value)}
						/>
					</SimpleGrid>
					<MultiSelect
						label={t`Roles`}
						data={personaOptions()}
						value={labels}
						onChange={setLabels}
					/>
					<Checkbox
						label={t`Give access to the data room now`}
						checked={grant}
						onChange={(e) => setGrant(e.currentTarget.checked)}
					/>
					{(add.isError || update.isError || remove.isError) && (
						<Alert color="red">
							<Trans>Could not update the buyer committee.</Trans>
						</Alert>
					)}
					<Group gap="sm" justify="flex-start">
						<Button
							variant="filled"
							size="xs"
							leftSection={<UserPlus size={16} weight="light" />}
							disabled={!email.includes("@")}
							loading={add.isPending}
							onClick={() => void submit()}
						>
							<Trans>Add stakeholder</Trans>
						</Button>
					</Group>
				</Stack>
			</Box>
		</Stack>
	);
}

function formatStaffPickerLabel(member: StaffMemberRecord): string {
	const hasPhone = Boolean(member.phone_number?.trim());
	const hasCal = isValidHttpsUrl(member.cal_booking_url);
	const readiness =
		hasPhone && hasCal
			? t`phone & cal.com`
			: hasPhone
				? t`phone only`
				: hasCal
					? t`cal.com only`
					: t`no phone or cal.com`;
	const parts = [member.display_name, member.job_title?.trim() || null].filter(
		Boolean,
	);
	return `${parts.join(" · ")} (${readiness})`;
}

function WelcomeTab({ orgId, config }: { orgId: string; config: RoomConfig }) {
	const [draft, setDraft] = useState<RoomConfig>(config);
	const set = (patch: Partial<RoomConfig>) =>
		setDraft((prev) => ({ ...prev, ...patch }));
	const save = useCatalogMutation(orgId, () =>
		updateOrgRoomConfig(orgId, draft),
	);
	const staffQuery = useStaffMembers();
	const staffMembers = staffQuery.data?.staff_members ?? [];

	const staffOptions = useMemo(() => {
		const eligible = staffMembers.filter(
			(member) =>
				member.active_account_manager ||
				member.app_user_id === draft.account_lead_user_id,
		);
		const list = eligible.length > 0 ? eligible : staffMembers;
		return [...list]
			.sort((a, b) => {
				if (a.active_account_manager !== b.active_account_manager) {
					return a.active_account_manager ? -1 : 1;
				}
				return a.display_name.localeCompare(b.display_name);
			})
			.map((member) => ({
				label: formatStaffPickerLabel(member),
				value: member.app_user_id,
			}));
	}, [staffMembers, draft.account_lead_user_id]);

	const selectedStaff = useMemo(
		() =>
			staffMembers.find(
				(member) => member.app_user_id === draft.account_lead_user_id,
			) ?? null,
		[staffMembers, draft.account_lead_user_id],
	);

	const normalizeBookingUrl = (url: string | null | undefined) =>
		withoutTrailingSlashes((url ?? "").trim());

	const handleSelectStaff = (value: string | null) => {
		const currentBooking = normalizeBookingUrl(draft.booking_url);
		const matchesStaffDefault =
			currentBooking.length > 0 &&
			(normalizeBookingUrl(selectedStaff?.cal_booking_url) === currentBooking ||
				staffMembers.some(
					(member) =>
						normalizeBookingUrl(member.cal_booking_url) === currentBooking,
				));

		if (!value) {
			set({
				account_lead_user_id: null,
				...(matchesStaffDefault ? { booking_url: null } : {}),
			});
			return;
		}
		const match = staffMembers.find((member) => member.app_user_id === value);
		const isSwitchingManager = value !== draft.account_lead_user_id;
		set({
			account_lead_email: match ? match.email : draft.account_lead_email,
			account_lead_name: match ? match.display_name : draft.account_lead_name,
			account_lead_user_id: value,
			...(isSwitchingManager && matchesStaffDefault
				? { booking_url: null }
				: {}),
		});
	};

	const effectiveBookingUrl =
		draft.booking_url?.trim() || selectedStaff?.cal_booking_url?.trim() || null;

	return (
		<Stack gap="sm">
			<TextInput
				label={t`Headline`}
				value={draft.headline ?? ""}
				onChange={(e) => set({ headline: e.currentTarget.value || null })}
			/>
			<Textarea
				label={t`Welcome note`}
				autosize
				minRows={3}
				value={draft.welcome_note ?? ""}
				onChange={(e) => set({ welcome_note: e.currentTarget.value || null })}
			/>
			<Select
				label={t`Account manager`}
				description={t`Select a dembrane staff member to show their title, direct phone number, bio, and cal.com booking link in the sales data room.`}
				placeholder={
					staffQuery.isLoading
						? t`Loading staff directory...`
						: t`Choose an account manager`
				}
				searchable
				clearable
				data={staffOptions}
				value={draft.account_lead_user_id}
				onChange={handleSelectStaff}
			/>
			{selectedStaff && (
				<Box
					p="sm"
					style={{
						background: "var(--app-surface)",
						border: "1px solid var(--app-quiet)",
					}}
					data-testid="selected-account-manager-preview"
				>
					<Stack gap="xs">
						<Group
							justify="space-between"
							align="flex-start"
							gap="xs"
							wrap="wrap"
						>
							<Stack gap={0} style={{ minWidth: 0 }}>
								<Text size="sm">{selectedStaff.display_name}</Text>
								{selectedStaff.job_title && (
									<Text size="xs" c="dimmed">
										{selectedStaff.job_title}
									</Text>
								)}
							</Stack>
							<Anchor component={I18nLink} to="/staff/staff-members" size="xs">
								<Trans>Edit in staff directory</Trans>
							</Anchor>
						</Group>
						<Group gap="sm" wrap="wrap">
							<Badge
								size="sm"
								variant="outline"
								color={selectedStaff.phone_number?.trim() ? "green" : "gray"}
								leftSection={<Phone size={16} weight="light" />}
							>
								{selectedStaff.phone_number?.trim() || t`No phone number`}
							</Badge>
							<Badge
								size="sm"
								variant="outline"
								color={isValidHttpsUrl(effectiveBookingUrl) ? "green" : "gray"}
								leftSection={<CalendarBlank size={16} weight="light" />}
								maw="100%"
							>
								{isValidHttpsUrl(effectiveBookingUrl)
									? effectiveBookingUrl
									: t`No cal.com link`}
							</Badge>
						</Group>
					</Stack>
				</Box>
			)}
			<SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
				<TextInput
					label={t`Account lead name`}
					value={draft.account_lead_name ?? ""}
					onChange={(e) =>
						set({ account_lead_name: e.currentTarget.value || null })
					}
				/>
				<TextInput
					label={t`Account lead email`}
					value={draft.account_lead_email ?? ""}
					onChange={(e) =>
						set({ account_lead_email: e.currentTarget.value || null })
					}
				/>
				<TextInput
					label={t`Override cal.com booking URL (optional)`}
					placeholder={
						selectedStaff?.cal_booking_url?.trim() || "https://cal.com/..."
					}
					value={draft.booking_url ?? ""}
					onChange={(e) => set({ booking_url: e.currentTarget.value || null })}
				/>
			</SimpleGrid>
			<Switch
				label={t`Show the compliance strip`}
				checked={draft.show_compliance_strip}
				onChange={(e) =>
					set({ show_compliance_strip: e.currentTarget.checked })
				}
			/>
			{save.isError && (
				<Alert color="red">
					<Trans>Could not save the room welcome.</Trans>
				</Alert>
			)}
			<Group gap="sm" justify="flex-start">
				<Button
					variant="filled"
					size="xs"
					loading={save.isPending}
					onClick={() => save.mutate(undefined)}
				>
					<Trans>Save welcome</Trans>
				</Button>
				{save.isSuccess && (
					<Text size="xs" c="dimmed">
						<Trans>Saved</Trans>
					</Text>
				)}
			</Group>
		</Stack>
	);
}

function SeenByTab({ catalog }: { catalog: OrgDataRoomCatalog }) {
	const rows = useMemo(
		() =>
			[...catalog.engagement]
				.sort((a, b) =>
					(b.last_opened_at ?? "").localeCompare(a.last_opened_at ?? ""),
				)
				.map((row, index) => ({
					...row,
					rowId: `${row.email}-${row.resource_id ?? index}`,
				})),
		[catalog.engagement],
	);

	const columns = useMemo<StaffColumnDef<EngagementRow & { rowId: string }>[]>(
		() => [
			{
				accessor: (r) => r.name ?? r.email,
				id: "person",
				isPrimary: true,
				kind: "text",
				label: t`Person`,
				render: (r) => <Text size="sm">{r.name ?? r.email}</Text>,
				width: 200,
			},
			{
				accessor: (r) => r.labels,
				id: "roles",
				kind: "multiselect",
				label: t`Roles`,
				options: ROOM_LABELS.map((l) => ({
					color: "gray",
					label: personaLabel(l),
					value: l,
				})),
				render: (r) => (
					<Group gap={4} wrap="wrap">
						{r.labels.map((l) => (
							<Badge key={l} size="xs" variant="outline" color="gray">
								{personaLabel(l)}
							</Badge>
						))}
					</Group>
				),
				width: 180,
			},
			{
				accessor: (r) => r.resource_title,
				id: "resource",
				kind: "text",
				label: t`Resource`,
				render: (r) => (
					<Text size="sm" c="dimmed">
						{r.resource_title}
					</Text>
				),
				width: 220,
			},
			{
				accessor: (r) => r.open_count,
				align: "right",
				id: "opens",
				kind: "number",
				label: t`Opens`,
				render: (r) => (
					<Text size="sm" style={TABULAR}>
						{r.open_count}
					</Text>
				),
				width: 90,
			},
			{
				accessor: (r) => r.dwell_seconds,
				align: "right",
				id: "time_spent",
				kind: "number",
				label: t`Time spent`,
				render: (r) => (
					<Text size="sm" style={TABULAR}>
						{formatDwell(r.dwell_seconds)}
					</Text>
				),
				width: 110,
			},
			{
				accessor: (r) => r.last_opened_at ?? null,
				id: "last_opened",
				kind: "date",
				label: t`Last opened`,
				render: (r) => (
					<Text size="sm" style={TABULAR}>
						{formatDate(r.last_opened_at)}
					</Text>
				),
				width: 140,
			},
		],
		[],
	);

	return (
		<Stack gap="md">
			{catalog.dwell_by_persona.length > 0 && (
				<Group gap="xs" wrap="wrap">
					{catalog.dwell_by_persona.map((p) => (
						<Badge key={p.label} size="md" variant="outline" color="gray">
							{personaLabel(p.label)}: {p.open_count} ·{" "}
							{formatDwell(p.dwell_seconds)}
						</Badge>
					))}
				</Group>
			)}
			{rows.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>Nobody has opened a resource in this room yet.</Trans>
				</Text>
			) : (
				<StaffDataView
					objectKey="org_room_engagement"
					urlNamespace="room_engagement"
					rows={rows}
					columns={columns}
					getRowId={(r) => r.rowId}
					enableRemoteViews={false}
					enableCsvExport
					searchPlaceholder={t`Search people or resources...`}
					emptyTitle={t`No engagement yet`}
					emptyDescription={t`Resource opens in this room will appear here.`}
				/>
			)}
		</Stack>
	);
}
