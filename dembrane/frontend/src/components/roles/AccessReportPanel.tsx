import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	Group,
	Skeleton,
	Stack,
	Table,
	Text,
	TextInput,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { DownloadSimpleIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { formatDay } from "@/lib/formatDate";
import { AccessConnections } from "./AccessConnections";
import { AccessFacts } from "./AccessFacts";
import classes from "./AccessReportPanel.module.css";
import {
	type AccessReport,
	type AccessRow,
	downloadReportCsv,
	markReviewed,
	useAccessReport,
} from "./api";
import { useRolesCatalog } from "./i18n";
import { accessSummary, type ReportPerson } from "./people";
import { builtInRoleName } from "./permissions";

/** Rows drawn at once; a large organisation has thousands and the CSV holds them all. */
const PAGE = 100;

/** Where five columns no longer fit and each person is a block of their own. */
const PHONE = "(max-width: 47.99em)";

const accessLabel = (access: AccessRow["access"]) =>
	({
		direct: t`Direct membership`,
		inherited: t`Organisation role`,
		organisation: t`Organisation membership`,
		project_share: t`Project share`,
		support: t`dembrane support visit`,
	})[access];

const rowKey = (r: AccessRow) =>
	`${r.user_id}:${r.workspace_id}:${r.project_id}`;

const day = (v: string | null) => (v ? formatDay(v) : "");

/** How the grant came about and when it ends, a line each. */
const useGrantDetails = () => {
	return (r: AccessRow) => {
		const accepted = day(r.invitation_accepted_at);
		const inviter = r.invited_by;
		const giver = r.granted_by;
		const ends = day(r.expires_at);
		return [
			accepted
				? inviter
					? t`Invited by ${inviter}, accepted ${accepted}`
					: t`Invitation accepted ${accepted}`
				: giver
					? t`Given by ${giver}`
					: null,
			ends ? t`Ends ${ends}` : null,
		].filter((line) => line !== null);
	};
};

/** The same standing the Sign-in page shows, as a line of its own. */
const TwoStepLine = ({ row }: { row: AccessRow }) => {
	if (row.two_step_sign_in === "app") return <Trans>Two-step sign-in on</Trans>;
	if (row.two_step_sign_in === "provider")
		return <Trans>Two-step sign-in set up with Microsoft</Trans>;
	if (row.two_step_sign_in === "skipping")
		return (
			<Plural
				value={row.two_step_skips_left ?? 0}
				one="Two-step sign-in not set up, # skip left"
				other="Two-step sign-in not set up, # skips left"
			/>
		);
	return <Trans>Two-step sign-in not set up</Trans>;
};

/** Beside the name, once: when they last signed in and how. */
const SignInFacts = ({ person }: { person: ReportPerson }) => {
	const date = day(person.lastSignIn);
	if (!date && !person.twoStep) return null;
	return (
		<Text size="xs" mt={8}>
			{date && (
				<span className="block">
					<Trans>Last sign-in {date}</Trans>
				</span>
			)}
			{person.twoStep && (
				<span className="block">
					<TwoStepLine row={person.twoStep} />
				</span>
			)}
		</Text>
	);
};

const ExternalTag = () => (
	<Badge color="gray" className="shrink-0">
		<Trans>External</Trans>
	</Badge>
);

/** Under the name: the address, or who the person is with. */
const Under = ({ person }: { person: ReportPerson }) => (
	<Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
		{person.support ? <Trans>dembrane support</Trans> : person.email}
	</Text>
);

const PeopleTable = ({ people }: { people: ReportPerson[] }) => {
	const details = useGrantDetails();
	return (
		<Table.ScrollContainer minWidth={760} scrollAreaProps={{ type: "auto" }}>
			<Table
				className={classes.people}
				horizontalSpacing={12}
				data-testid="access-people-table"
			>
				<colgroup>
					<col style={{ width: "30%" }} />
					<col style={{ width: "22%" }} />
					<col style={{ width: "16%" }} />
					<col style={{ width: "20%" }} />
					<col style={{ width: "12%" }} />
				</colgroup>
				<Table.Thead>
					<Table.Tr>
						<Table.Th className={classes.who}>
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
					</Table.Tr>
				</Table.Thead>
				{people.map((person) => (
					<Table.Tbody key={person.id} data-testid="access-person">
						{person.rows.map((r, i) => (
							<Table.Tr key={rowKey(r)}>
								{i === 0 && (
									<Table.Td
										className={classes.who}
										rowSpan={person.rows.length}
									>
										<Group gap="xs">
											{person.name && <span>{person.name}</span>}
											{person.external && <ExternalTag />}
										</Group>
										<Under person={person} />
										<SignInFacts person={person} />
									</Table.Td>
								)}
								<Table.Td>
									<Text size="sm">
										{r.workspace_name ?? t`Whole organisation`}
									</Text>
									{r.project_name !== null && (
										<Text size="xs" c="dimmed">
											{r.project_name}
										</Text>
									)}
									{r.covers_open_projects && (
										<Text size="xs" c="dimmed">
											<Trans>All projects that are not private</Trans>
										</Text>
									)}
								</Table.Td>
								<Table.Td>{r.custom_role ?? builtInRoleName(r.role)}</Table.Td>
								<Table.Td>
									<Text size="sm">{accessLabel(r.access)}</Text>
									{details(r).map((line) => (
										<Text key={line} size="xs" c="dimmed">
											{line}
										</Text>
									))}
								</Table.Td>
								<Table.Td className="whitespace-nowrap">
									{day(r.since)}
								</Table.Td>
							</Table.Tr>
						))}
					</Table.Tbody>
				))}
			</Table>
		</Table.ScrollContainer>
	);
};

/** The line under a place on a phone: how it was reached, by whom and since when. */
const usePlaceLine = () => {
	const { i18n } = useLingui();
	const details = useGrantDetails();
	return (r: AccessRow) => {
		const accessThrough = accessLabel(r.access);
		const giver = r.granted_by;
		const date = day(r.since);
		const lines = details(r);
		if (giver && date && !r.invitation_accepted_at && !r.expires_at)
			return t`${accessThrough}, given by ${giver}. Since ${date}`;
		// The same words as the table's lines, run on after how it was reached.
		const runOn = lines.map(
			(line) => line.charAt(0).toLocaleLowerCase(i18n.locale) + line.slice(1),
		);
		const how = [accessThrough, ...runOn].join(", ");
		return date ? `${how}. ${t`Since`} ${date}` : how;
	};
};

const PeopleList = ({ people }: { people: ReportPerson[] }) => {
	const line = usePlaceLine();
	return (
		<div className={classes.stack} data-testid="access-people-list">
			{people.map((person) => (
				<div key={person.id} data-testid="access-person">
					<Group justify="space-between" align="baseline" wrap="nowrap">
						<Text size="md">
							{person.name || <Trans>dembrane support</Trans>}
						</Text>
						{person.external && <ExternalTag />}
					</Group>
					{(person.name || !person.support) && <Under person={person} />}
					<SignInFacts person={person} />
					<div className={classes.places}>
						{person.rows.map((r) => (
							<div key={rowKey(r)}>
								<Text size="sm">
									{r.workspace_name ?? t`Whole organisation`}
									{" · "}
									{r.custom_role ?? builtInRoleName(r.role)}
								</Text>
								{r.project_name !== null && (
									<Text size="xs">{r.project_name}</Text>
								)}
								<Text size="xs" c="dimmed">
									{line(r)}
								</Text>
							</div>
						))}
					</div>
				</div>
			))}
		</div>
	);
};

const People = ({
	rows,
	action,
}: {
	rows: AccessRow[];
	/** Beside the search. */
	action: ReactNode;
}) => {
	const [search, setSearch] = useState("");
	const [shown, setShown] = useState(PAGE);
	const phone = useMediaQuery(PHONE) ?? false;
	const everyone = useMemo(() => accessSummary(rows).people, [rows]);
	const found = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return everyone;
		return everyone.flatMap((person) => {
			const matching = person.rows.filter((r) =>
				[
					r.name,
					r.email,
					r.dembrane_support ? "dembrane support" : null,
					r.workspace_name,
					r.project_name,
					r.custom_role,
				].some((v) => v?.toLowerCase().includes(q)),
			);
			return matching.length ? [{ ...person, rows: matching }] : [];
		});
	}, [everyone, search]);
	// A person is never cut in two: whole people until the page is full.
	const page: ReportPerson[] = [];
	let drawn = 0;
	for (const person of found) {
		if (drawn >= shown) break;
		page.push(person);
		drawn += person.rows.length;
	}
	const List = phone ? PeopleList : PeopleTable;

	return (
		<>
			<div className={classes.toolbar}>
				<TextInput
					className={classes.search}
					aria-label={t`Search people, workspaces or projects`}
					placeholder={t`Search people, workspaces or projects`}
					rightSection={<MagnifyingGlassIcon size={16} />}
					value={search}
					onChange={(e) => {
						setSearch(e.currentTarget.value);
						setShown(PAGE);
					}}
				/>
				{action}
			</div>
			<Stack gap="sm">
				{found.length > 0 && <List people={page} />}
				{found.length === 0 && (
					<Text size="sm" c="dimmed">
						<Trans>No one matches that search.</Trans>
					</Text>
				)}
				{page.length < found.length && (
					<Group>
						<Button variant="subtle" onClick={() => setShown((n) => n + PAGE)}>
							<Trans>Show more</Trans>
						</Button>
					</Group>
				)}
				<Text size="xs" c="dimmed">
					<Trans>Blank fields were not recorded at the time.</Trans>
				</Text>
			</Stack>
		</>
	);
};

/** When someone last looked this over and said so. */
const Review = ({
	orgId,
	last,
}: {
	orgId: string;
	last: AccessReport["last_review"];
}) => {
	const queryClient = useQueryClient();
	const mark = useMutation({
		mutationFn: () => markReviewed(orgId),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: ["v2", "organisation", orgId, "access-report"],
			}),
	});
	const date = day(last?.at ?? null);
	const name = last?.by;
	return (
		<Group justify="space-between" gap="sm">
			<Text size="sm" data-testid="access-last-review">
				{last ? (
					<Trans>
						Last reviewed on {date} by {name}
					</Trans>
				) : (
					<Trans>Not reviewed yet</Trans>
				)}
			</Text>
			<Button
				variant="outline"
				loading={mark.isPending}
				onClick={() => mark.mutate()}
			>
				<Trans>Mark as reviewed</Trans>
			</Button>
		</Group>
	);
};

/** Security and privacy > Access report. Owners and admins only; the route gates it. */
export const AccessReportPanel = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const ready = useRolesCatalog();
	const { data, isLoading, error, refetch } = useAccessReport(orgId);
	const download = useMutation({
		mutationFn: () => downloadReportCsv(orgId, "people", i18n.locale),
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

	return (
		<>
			<Section wide>
				<Review orgId={orgId} last={data.last_review} />
				<AccessFacts summary={accessSummary(data.people)} />
			</Section>
			<Section wide>
				<People
					rows={data.people}
					action={
						<Button
							leftSection={<DownloadSimpleIcon size={16} />}
							loading={download.isPending}
							onClick={() => download.mutate()}
						>
							<Trans>Download CSV</Trans>
						</Button>
					}
				/>
			</Section>
			<AccessConnections orgId={orgId} report={data} />
		</>
	);
};
