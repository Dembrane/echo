import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	NativeSelect,
	Paper,
	SegmentedControl,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useId, useState } from "react";
import {
	organisationLabel,
	useCrmOrganisations,
} from "@/features/staff/sales-crm/api";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type DomainReviewState,
	type GtmDomainDecision,
	type GtmPendingDomain,
	useDecideGtmDomain,
	useGtmDomains,
} from "./api";

export function DomainReviewPanel({
	standalone = false,
}: {
	standalone?: boolean;
}) {
	const grant = useStaffGrant("staff:gtm_match");
	const [open, setOpen] = useState(standalone);
	const id = useId();
	if (!grant.viewerId) return null;
	return (
		<Paper p="md" withBorder>
			<Stack gap="sm">
				<Group justify="space-between">
					<Title order={5}>
						<Trans>Domain review</Trans>
					</Title>
					{!standalone && (
						<Button
							size="xs"
							variant="default"
							aria-controls={id}
							aria-expanded={open}
							onClick={() => setOpen(!open)}
						>
							{open ? t`Close review` : t`Review domains`}
						</Button>
					)}
				</Group>
				{open && (
					<div id={id}>
						<ReviewQueue
							key={grant.viewerId}
							viewerId={grant.viewerId}
							canWrite={grant.write}
						/>
					</div>
				)}
			</Stack>
		</Paper>
	);
}

function ReviewQueue({
	viewerId,
	canWrite,
}: {
	viewerId: string;
	canWrite: boolean;
}) {
	const [state, setState] = useState<DomainReviewState>("pending");
	const [history, setHistory] = useState<string[]>([""]);
	const [selected, setSelected] = useState<string>("");
	const query = useGtmDomains(viewerId, state, history.at(-1) ?? "");
	const decide = useDecideGtmDomain();
	const domains = query.data?.domains ?? [];
	const current = domains.find((d) => d.id === selected) ?? domains[0];
	const next = query.data?.next;
	const busy = decide.isPending || query.isFetching;
	const changePage = (stack: string[]) => {
		setHistory(stack);
		setSelected("");
		decide.reset();
	};
	return (
		<Stack gap="sm">
			<Text size="sm" c="dimmed">
				<Trans>
					Only reviewers can see these domains. Unreviewed entries expire after
					30 days. Check the organisation before adding it to the map.
				</Trans>
			</Text>
			<Group justify="space-between" gap="xs">
				<SegmentedControl
					size="xs"
					value={state}
					disabled={busy}
					onChange={(value) => {
						setState(value === "prospect" ? "prospect" : "pending");
						changePage([""]);
					}}
					data={[
						{ label: t`New domains`, value: "pending" },
						{ label: t`Named prospects`, value: "prospect" },
					]}
				/>
				<Group gap="xs">
					{history.length > 1 && (
						<Button
							size="xs"
							variant="subtle"
							disabled={busy}
							onClick={() => changePage(history.slice(0, -1))}
						>
							<Trans>Previous</Trans>
						</Button>
					)}
					{next && (
						<Button
							size="xs"
							variant="subtle"
							disabled={busy}
							onClick={() => changePage([...history, next])}
						>
							<Trans>Next</Trans>
						</Button>
					)}
				</Group>
			</Group>
			{decide.isError && (
				<Alert color="red">
					<Trans>
						Could not save this decision. Check the name and the latest review
						status.
					</Trans>
				</Alert>
			)}
			{decide.isSuccess && (
				<Text role="status" size="sm">
					<Trans>Decision saved.</Trans>
				</Text>
			)}
			{query.isError ? (
				<Alert color="red">
					<Trans>Could not load domain reviews.</Trans>
				</Alert>
			) : query.isLoading ? (
				<Text size="sm">
					<Trans>Loading domains...</Trans>
				</Text>
			) : !current ? (
				<Text size="sm">
					{state === "pending"
						? t`No domains to review.`
						: t`No named prospects on this page.`}
				</Text>
			) : (
				<>
					<NativeSelect
						label={t`Domain`}
						disabled={busy}
						value={current.id}
						data={domains.map((d) => ({
							label: d.prospect_name
								? `${d.prospect_name} (${d.name})`
								: d.name,
							value: d.id,
						}))}
						onChange={(event) => {
							setSelected(event.currentTarget.value);
							decide.reset();
						}}
					/>
					{canWrite ? (
						<ReviewForm
							key={current.id}
							item={current}
							state={state}
							busy={busy}
							submit={(decision) => decide.mutate({ decision, id: current.id })}
						/>
					) : (
						<Text size="sm">
							<Trans>
								You can view this queue. A reviewer with write access can make a
								decision.
							</Trans>
						</Text>
					)}
				</>
			)}
		</Stack>
	);
}

function ReviewForm({
	item,
	state,
	busy,
	submit,
}: {
	item: GtmPendingDomain;
	state: DomainReviewState;
	busy: boolean;
	submit: (value: GtmDomainDecision) => void;
}) {
	const [choice, setChoice] = useState("match");
	const [search, setSearch] = useState("");
	const [name, setName] = useState("");
	const [orgId, setOrgId] = useState("");
	const [q] = useDebouncedValue(search.trim(), 300);
	const accounts = useStaffGrant("staff:accounts");
	const lookup =
		accounts.read && choice === "match" && q.length >= 3 && q === search.trim();
	const orgs = useCrmOrganisations({ q }, lookup);
	const searching = accounts.read && Boolean(search.trim());
	const ready = lookup && orgs.isSuccess && !orgs.isFetching;
	const options = new Map<string, string>();
	if (!searching) {
		for (const match of item.suggestions)
			options.set(match.id, `${match.name} · ${match.id.slice(-8)}`);
	} else if (ready) {
		for (const row of orgs.data.slice(0, 20))
			options.set(row.id, organisationLabel(row));
	}
	const changes: GtmDomainDecision | null =
		choice === "ignore"
			? { action: "ignore", expected_state: state }
			: choice === "prospect" && state === "pending"
				? name.trim().length >= 2
					? { action: "prospect", name: name.trim() }
					: null
				: options.has(orgId)
					? { action: "match", expected_state: state, org_id: orgId }
					: null;
	return (
		<Stack gap="sm">
			<NativeSelect
				label={t`Decision`}
				value={choice}
				disabled={busy}
				onChange={(e) => {
					setChoice(e.currentTarget.value);
					setOrgId("");
				}}
				data={[
					{ label: t`Match an existing organisation`, value: "match" },
					...(state === "pending"
						? [{ label: t`Name a new prospect`, value: "prospect" }]
						: []),
					{ label: t`Ignore this domain`, value: "ignore" },
				]}
			/>
			{choice === "match" ? (
				<>
					{accounts.read && (
						<TextInput
							label={t`Search organisations`}
							description={t`Enter at least three characters.`}
							value={search}
							maxLength={100}
							onChange={(e) => {
								setSearch(e.currentTarget.value);
								setOrgId("");
							}}
						/>
					)}
					{lookup && orgs.isError && (
						<LoadFailure retry={() => void orgs.refetch()} />
					)}
					<NativeSelect
						label={t`Organisation`}
						disabled={busy || options.size === 0}
						value={options.has(orgId) ? orgId : ""}
						onChange={(e) => setOrgId(e.currentTarget.value)}
						data={[
							{
								label:
									lookup && orgs.isFetching
										? t`Searching…`
										: ready && !options.size
											? t`No matches found`
											: t`Select a verified match`,
								value: "",
							},
							...[...options].map(([value, label]) => ({ label, value })),
						]}
					/>
				</>
			) : choice === "prospect" ? (
				<TextInput
					label={t`Verified organisation name`}
					description={t`Only the name appears on the map. This creates no customer account. Leave out domains and email addresses.`}
					value={name}
					onChange={(e) => setName(e.currentTarget.value)}
					maxLength={100}
				/>
			) : (
				<Text size="sm">
					<Trans>
						This removes the stored counts for this domain and excludes it from
						future deliveries.
					</Trans>
				</Text>
			)}
			<Group>
				<Button
					size="xs"
					color={choice === "ignore" ? "red" : undefined}
					disabled={busy || !changes}
					onClick={() => {
						if (changes) submit(changes);
					}}
				>
					{choice === "ignore"
						? t`Ignore and remove counts`
						: choice === "match"
							? t`Confirm match`
							: t`Add to map`}
				</Button>
			</Group>
		</Stack>
	);
}
