import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	Paper,
	SimpleGrid,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useId, useState } from "react";
import { MomentumLine } from "@/features/staff/charts/MomentumLine";
import {
	type GtmSignalKind,
	type OrgSignals,
	useGtmSignals,
} from "@/features/staff/gtm";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";

export function OrgSignalsPanel({
	orgId,
	initiallyOpen = false,
}: {
	orgId: string;
	initiallyOpen?: boolean;
}) {
	const { viewerId } = useStaffGrant("staff:gtm_signals");
	const [open, setOpen] = useState(initiallyOpen);
	const id = useId();
	if (!viewerId) return null;
	return (
		<Paper p="md" withBorder>
			<Stack gap="sm">
				<Group justify="space-between">
					<Title order={5}>
						<Trans>Email and meeting activity</Trans>
					</Title>
					<Button
						variant="default"
						size="xs"
						aria-expanded={open}
						aria-controls={id}
						onClick={() => setOpen(!open)}
					>
						{open ? t`Hide activity` : t`Show activity`}
					</Button>
				</Group>
				{open && (
					<div id={id}>
						<Signals orgId={orgId} viewerId={viewerId} />
					</div>
				)}
			</Stack>
		</Paper>
	);
}

function Signals({ orgId, viewerId }: { orgId: string; viewerId: string }) {
	const { data, isLoading, isError } = useGtmSignals(orgId, viewerId);
	if (isLoading)
		return (
			<Text size="sm">
				<Trans>Loading activity...</Trans>
			</Text>
		);
	if (isError || !data)
		return (
			<Alert color="red">
				<Trans>Could not load this organisation’s activity.</Trans>
			</Alert>
		);
	if (!data.days.length && !data.previous_total)
		return (
			<Text size="sm" c="dimmed">
				<Trans>No recorded activity in the last eight weeks.</Trans>
			</Text>
		);
	const totals: Partial<Record<GtmSignalKind, number>> = {};
	const series = Array<number>(28).fill(0);
	let total = 0;
	for (const { day, kind, n } of data.days) {
		totals[kind] = (totals[kind] ?? 0) + n;
		const index = (Date.parse(day) - Date.parse(data.from)) / 86_400_000;
		if (index >= 0 && index < 28) series[index] = (series[index] ?? 0) + n;
		total += n;
	}
	const previous = data.previous_total;
	return (
		<Stack gap="sm">
			<Group justify="space-between">
				<Text size="sm">
					<Trans>
						{total} signals in the last four weeks, {previous} in the previous
						four.
					</Trans>
				</Text>
				<MomentumLine values={series} />
			</Group>
			<Counts counts={totals} />
			<Text size="xs" c="dimmed">
				<Trans>
					Each meeting counts when booked and again on its scheduled day unless
					cancelled. Attendance is unknown. Dates use UTC.
				</Trans>
			</Text>
			{data.contacts.length > 0 && (
				<>
					<Title order={6}>
						<Trans>Known contacts</Trans>
					</Title>
					<Text size="xs" c="dimmed">
						<Trans>
							Up to 25 contacts from this organisation. An email to several
							people counts once for the organisation.
						</Trans>
					</Text>
					{data.contacts.map((person) => (
						<Stack key={person.id} gap={4}>
							<Group justify="space-between" gap="xs">
								<Text size="sm">{person.name ?? t`Unnamed contact`}</Text>
								<Text size="xs">
									<Trans>
										{person.total} this period, {person.previous_total}{" "}
										previously. Last active {person.last_day}.
									</Trans>
								</Text>
							</Group>
							<Counts counts={person.counts} />
						</Stack>
					))}
				</>
			)}
		</Stack>
	);
}

function Counts({
	counts,
}: {
	counts: OrgSignals["contacts"][number]["counts"];
}) {
	const labels: Record<GtmSignalKind, string> = {
		email_in: t`Received`,
		email_out: t`Sent`,
		email_unknown: t`Earlier email, direction unknown`,
		meeting_booked: t`Meetings booked`,
		meeting_held: t`Meetings scheduled`,
	};
	return (
		<SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
			{(Object.keys(labels) as GtmSignalKind[])
				.filter((key) => key !== "email_unknown" || counts[key])
				.map((key) => (
					<Group key={key} gap="xs" wrap="nowrap">
						<Text size="sm">{counts[key] ?? 0}</Text>
						<Text c="dimmed" size="xs">
							{labels[key]}
						</Text>
					</Group>
				))}
		</SimpleGrid>
	);
}
