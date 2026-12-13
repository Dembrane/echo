import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Grid,
	Group,
	Loader,
	Modal,
	Paper,
	Progress,
	SimpleGrid,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
	ArrowSquareOutIcon,
	ChatCircleTextIcon,
	SealCheckIcon,
} from "@phosphor-icons/react";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { PageContainer } from "@/components/layout/PageContainer";
import { AccountsApiError } from "../../api/client";
import { AccountsI18n } from "../../i18n";
import { AskQuestionDrawer } from "./AskQuestionDrawer";
import {
	type DataRoom,
	type DataRoomResource,
	fetchOrgDataRoom,
	type Persona,
	type ResourceLocale,
	type ResourceType,
} from "./api";
import { PersonaLensBar } from "./PersonaLensBar";
import {
	complianceFrameworkLabel,
	formatDate,
	humanise,
	initials,
	isDone,
	isPersona,
	partitionResourcesForPersona,
	personaShortLabel,
	RESOURCE_TYPES,
	statusChip,
} from "./personas";
import { ResourceReaderModal } from "./ResourceReaderModal";
import { Monogram, RoomHeroBanner } from "./RoomHeroBanner";
import { RoomResourceCard, SeenByStrip } from "./RoomResourceCard";
import { ShareLinkModal } from "./ShareLinkModal";

const initialLocale = (): ResourceLocale =>
	i18n.locale?.toLowerCase().startsWith("nl") ? "nl" : "en";

/** /o/:organisationId/room: the organisation's sales data room. */
export const SalesDataRoomPage = () => {
	const { organisationId = "" } = useParams<{ organisationId: string }>();
	const [locale, setLocale] = useState<ResourceLocale>(initialLocale);
	const query = useQuery({
		enabled: Boolean(organisationId),
		queryFn: () => fetchOrgDataRoom(organisationId, locale),
		queryKey: ["accounts", "data-room", organisationId, locale] as const,
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 60_000,
	});
	return (
		<AccountsI18n>
			<SalesDataRoom
				organisationId={organisationId}
				locale={locale}
				onLocaleChange={setLocale}
				query={query}
			/>
		</AccountsI18n>
	);
};

function SalesDataRoom({
	organisationId,
	locale,
	onLocaleChange,
	query,
}: {
	organisationId: string;
	locale: ResourceLocale;
	onLocaleChange: (locale: ResourceLocale) => void;
	query: UseQueryResult<DataRoom>;
}) {
	const { data, isLoading, error } = query;
	useDocumentTitle(
		data ? t`Data room · ${data.org.name} | dembrane` : t`Data room | dembrane`,
	);

	if (isLoading) {
		return (
			<Stack align="center" pt="15vh">
				<Loader />
			</Stack>
		);
	}
	if (error || !data) {
		const denied = error instanceof AccountsApiError && error.status === 403;
		return (
			<PageContainer>
				<Alert color={denied ? "gray" : "red"}>
					{denied ? (
						<Trans>
							Organisation owners, admins, billing staff and invited members
							have access to this room.
						</Trans>
					) : (
						<Trans>This room could not be loaded. Try again in a moment.</Trans>
					)}
				</Alert>
			</PageContainer>
		);
	}
	return (
		<RoomView
			orgId={organisationId}
			room={data}
			locale={locale}
			onLocaleChange={onLocaleChange}
		/>
	);
}

function RoomView({
	orgId,
	room,
	locale,
	onLocaleChange,
}: {
	orgId: string;
	room: DataRoom;
	locale: ResourceLocale;
	onLocaleChange: (locale: ResourceLocale) => void;
}) {
	const [searchParams] = useSearchParams();
	const lens = searchParams.get("lens");
	const [persona, setPersona] = useState<Persona>(() =>
		isPersona(lens)
			? lens
			: isPersona(room.viewer.default_persona)
				? room.viewer.default_persona
				: "all",
	);
	const [typeFilter, setTypeFilter] = useState<ResourceType | "all">("all");
	const [search, setSearch] = useState("");
	const [reading, setReading] = useState<DataRoomResource | null>(null);
	const [inspectingItem, setInspectingItem] = useState<DataRoomResource | null>(
		null,
	);
	const [sharing, setSharing] = useState<DataRoomResource | null>(null);
	const [asking, setAsking] = useState<{
		resource: DataRoomResource | null;
	} | null>(null);

	const { prioritised, other } = partitionResourcesForPersona(
		room.resources,
		persona,
		typeFilter,
		search,
	);
	const card = (resource: DataRoomResource, quiet = false) => (
		<RoomResourceCard
			key={resource.id}
			orgId={orgId}
			resource={resource}
			locale={locale}
			quiet={quiet}
			onRead={setReading}
			onInspectDetails={setInspectingItem}
			onShare={setSharing}
			onAsk={(r) => setAsking({ resource: r })}
		/>
	);

	return (
		<PageContainer width="xl">
			<Stack gap="lg">
				<RoomHeroBanner
					room={room}
					locale={locale}
					onLocaleChange={onLocaleChange}
					persona={persona}
					onAsk={() => setAsking({ resource: null })}
				/>
				<PersonaLensBar
					resources={room.resources}
					persona={persona}
					onPersonaChange={setPersona}
					viewerLabels={room.viewer.labels}
					defaultPersona={room.viewer.default_persona}
					typeFilter={typeFilter}
					onTypeFilterChange={setTypeFilter}
					search={search}
					onSearchChange={setSearch}
				/>

				<Grid gutter="xl">
					<Grid.Col span={{ base: 12, lg: 8 }}>
						<Stack gap="xl">
							{persona !== "all" && (
								<ResourceSection
									title={t`Prioritised for ${personaShortLabel(persona)}`}
									count={prioritised.length}
									testId="section-prioritised"
								>
									{prioritised.map((r) => card(r))}
								</ResourceSection>
							)}
							<ResourceSection
								title={
									persona === "all"
										? t`All resources in this room`
										: t`Other resources in this room`
								}
								count={other.length}
								testId="section-other"
							>
								{other.map((r) => card(r, persona !== "all"))}
							</ResourceSection>
						</Stack>
					</Grid.Col>
					<Grid.Col span={{ base: 12, lg: 4 }}>
						<Stack gap="lg">
							<MutualActionPlan room={room} />
							{room.config.show_compliance_strip && (
								<ComplianceReadiness room={room} />
							)}
							<WorkspaceSpotlight room={room} />
							<BuyingCommittee room={room} />
						</Stack>
					</Grid.Col>
				</Grid>

				<Text
					size="xs"
					c="dimmed"
					pt="md"
					style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
				>
					<Trans>
						Room activity is retained for {room.retention_notice_months} months
						so your team can see who has reviewed each document.
					</Trans>
				</Text>
			</Stack>

			<ResourceReaderModal
				orgId={orgId}
				resource={reading}
				initialLocale={locale}
				onClose={() => setReading(null)}
				onShare={setSharing}
				onAsk={(r) => setAsking({ resource: r })}
			/>
			<RoomItemDetailsModal
				resource={inspectingItem}
				workspaceId={
					room.shared_workspace.provisioned
						? room.shared_workspace.workspace_id
						: null
				}
				onClose={() => setInspectingItem(null)}
				onAsk={(r) => {
					setInspectingItem(null);
					setAsking({ resource: r });
				}}
			/>
			<ShareLinkModal
				orgId={orgId}
				resource={sharing}
				locale={locale}
				onClose={() => setSharing(null)}
			/>
			<AskQuestionDrawer
				orgId={orgId}
				opened={asking !== null}
				resource={asking?.resource ?? null}
				accountLeadName={room.config.account_lead_name}
				onClose={() => setAsking(null)}
			/>
		</PageContainer>
	);
}

function ResourceSection({
	title,
	count,
	testId,
	children,
}: {
	title: string;
	count: number;
	testId: string;
	children: ReactNode;
}) {
	return (
		<Box component="section" data-testid={testId}>
			<Group gap="xs" align="baseline" pb="sm">
				<Title order={2} size="h5">
					{title}
				</Title>
				<Text span size="xs" c="dimmed">
					{count}
				</Text>
			</Group>
			{count === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>Nothing here matches your filters.</Trans>
				</Text>
			) : (
				<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
					{children}
				</SimpleGrid>
			)}
		</Box>
	);
}

const RailCard = ({
	title,
	children,
	testId,
}: {
	title: ReactNode;
	children: ReactNode;
	testId: string;
}) => (
	<Paper p="md" bg="var(--app-surface)" data-testid={testId}>
		<Stack gap="sm">
			<Title order={4} size="h5">
				{title}
			</Title>
			{children}
		</Stack>
	</Paper>
);

const OwnerTag = ({ side, orgName }: { side: string; orgName: string }) => (
	<Badge
		color={side === "dembrane" ? "gray" : "blue"}
		style={{ flexShrink: 0 }}
	>
		{side === "dembrane" ? "dembrane" : orgName}
	</Badge>
);

function MutualActionPlan({ room }: { room: DataRoom }) {
	const { tasks } = room;
	if (tasks.length === 0) return null;
	const done = tasks.filter((task) => isDone(task.status)).length;
	const next = tasks.filter((task) => !isDone(task.status)).slice(0, 3);
	return (
		<RailCard
			title={<Trans>Mutual action plan</Trans>}
			testId="mutual-action-plan"
		>
			<Progress
				value={(done / tasks.length) * 100}
				size={4}
				radius={0}
				aria-label={t`${done} of ${tasks.length} steps done`}
			/>
			<Text size="sm" c="dimmed">
				<Trans>
					{done} of {tasks.length} steps done
				</Trans>
			</Text>
			{next.length > 0 && (
				<Stack gap={0}>
					<Text size="sm">
						<Trans>Next up</Trans>
					</Text>
					{next.map((task) => (
						<Group
							key={task.id}
							justify="space-between"
							wrap="nowrap"
							py="xs"
							gap="sm"
							style={{
								borderBottom: "var(--app-stroke) solid var(--app-quiet)",
							}}
						>
							<Stack gap="xs" style={{ minWidth: 0 }}>
								<Text size="sm">{task.title}</Text>
								{task.due_at && (
									<Text size="xs" c="dimmed">
										<Trans>Due {formatDate(task.due_at)}</Trans>
									</Text>
								)}
							</Stack>
							<OwnerTag side={task.owner_side} orgName={room.org.name} />
						</Group>
					))}
				</Stack>
			)}
		</RailCard>
	);
}

function ComplianceReadiness({ room }: { room: DataRoom }) {
	if (room.compliance.length === 0) return null;
	return (
		<RailCard
			title={<Trans>Compliance readiness</Trans>}
			testId="compliance-readiness"
		>
			<Stack gap={0}>
				{room.compliance.map((c) => (
					<Group
						key={c.framework}
						justify="space-between"
						wrap="nowrap"
						py="xs"
						gap="sm"
						style={{ borderBottom: "var(--app-stroke) solid var(--app-quiet)" }}
					>
						<Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
							{isDone(c.status) && (
								<SealCheckIcon
									size={16}
									weight="light"
									color="var(--app-success)"
									aria-hidden
								/>
							)}
							<Text size="sm" truncate>
								{complianceFrameworkLabel(c.framework)}
							</Text>
						</Group>
						<Group gap={4} wrap="nowrap">
							{c.pinned_version && (
								<Badge color="gray" title={c.pinned_sha256 ?? undefined}>
									v{c.pinned_version.replace(/^v/, "")}
								</Badge>
							)}
							<Badge color={isDone(c.status) ? "green" : "yellow"}>
								{humanise(c.status)}
							</Badge>
						</Group>
					</Group>
				))}
			</Stack>
		</RailCard>
	);
}

function WorkspaceSpotlight({ room }: { room: DataRoom }) {
	const ws = room.shared_workspace;
	if (!ws.provisioned || !ws.workspace_id) return null;
	return (
		<RailCard
			title={<Trans>Live workspace</Trans>}
			testId="workspace-spotlight"
		>
			<Text size="sm">
				{ws.workspace_name ?? `dembrane × ${room.org.name}`}
			</Text>
			<Text size="xs" c="dimmed">
				<Trans>
					{ws.project_count} projects · {ws.conversation_count} conversations
				</Trans>
			</Text>
			<Group>
				<Button
					size="sm"
					component={I18nLink}
					to={`/w/${ws.workspace_id}`}
					rightSection={<ArrowSquareOutIcon size={16} weight="light" />}
				>
					<Trans>Open workspace</Trans>
				</Button>
			</Group>
		</RailCard>
	);
}

function BuyingCommittee({ room }: { room: DataRoom }) {
	if (room.people.length === 0) return null;
	return (
		<RailCard title={<Trans>Buying committee</Trans>} testId="buying-committee">
			<Stack gap={0}>
				{room.people.map((person) => (
					<Group
						key={person.id}
						gap="sm"
						wrap="nowrap"
						align="flex-start"
						py="xs"
						style={{ borderBottom: "var(--app-stroke) solid var(--app-quiet)" }}
					>
						<Monogram label={initials(person.name, person.email)} size={28} />
						<Stack gap={4} style={{ minWidth: 0 }}>
							<Text size="sm" truncate>
								{person.name || person.email}
								{person.status !== "active" && (
									<Text span size="xs" c="dimmed">
										{" · "}
										<Trans>Invited</Trans>
									</Text>
								)}
							</Text>
							{person.labels.length > 0 && (
								<Group gap={4}>
									{person.labels.map((label) => (
										<Badge key={label} color="gray">
											{personaShortLabel(label)}
										</Badge>
									))}
								</Group>
							)}
						</Stack>
					</Group>
				))}
			</Stack>
		</RailCard>
	);
}

function RoomItemDetailsModal({
	resource,
	workspaceId,
	onClose,
	onAsk,
}: {
	resource: DataRoomResource | null;
	workspaceId: string | null;
	onClose: () => void;
	onAsk: (resource: DataRoomResource) => void;
}) {
	if (!resource) {
		return <Modal opened={false} onClose={onClose} />;
	}
	const type =
		RESOURCE_TYPES[resource.resource_type] ?? RESOURCE_TYPES.template;
	const status = statusChip(resource.status);
	return (
		<Modal
			opened
			onClose={onClose}
			title={resource.title}
			size="lg"
			data-testid="room-item-details-modal"
		>
			<Stack gap="md">
				<Group gap="xs" wrap="wrap">
					<Badge color={type.badgeColor}>{type.label()}</Badge>
					<Badge color={status.color}>{status.label}</Badge>
					{resource.updated_at && (
						<Text size="xs" c="dimmed">
							<Trans>Updated {formatDate(resource.updated_at)}</Trans>
						</Text>
					)}
				</Group>
				{resource.summary ? (
					<Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
						{resource.summary}
					</Text>
				) : (
					<Text size="sm" c="dimmed">
						<Trans>
							No additional summary has been added to this item yet.
						</Trans>
					</Text>
				)}
				{resource.staff_note && (
					<Text
						size="sm"
						fs="italic"
						px="sm"
						py="sm"
						style={{ borderLeft: "var(--app-stroke) solid var(--app-action)" }}
					>
						{resource.staff_note}
					</Text>
				)}
				<SeenByStrip seenBy={resource.seen_by} />
				<Group
					gap="xs"
					pt="sm"
					justify="space-between"
					wrap="wrap"
					style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
				>
					<Group gap="xs">
						{workspaceId && (
							<Button
								size="xs"
								component={I18nLink}
								to={`/w/${workspaceId}`}
								rightSection={<ArrowSquareOutIcon size={16} weight="light" />}
							>
								<Trans>Open workspace</Trans>
							</Button>
						)}
						<Button
							size="xs"
							variant="subtle"
							onClick={() => onAsk(resource)}
							leftSection={<ChatCircleTextIcon size={16} weight="light" />}
						>
							<Trans>Ask a question</Trans>
						</Button>
					</Group>
					<Button size="xs" variant="subtle" color="gray" onClick={onClose}>
						<Trans>Close</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
