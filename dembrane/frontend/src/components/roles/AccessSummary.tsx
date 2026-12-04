import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Skeleton, Text } from "@mantine/core";
import type { ReactNode } from "react";
import { KeyValue, KeyValues } from "@/components/common/KeyValues";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { AccessFacts } from "./AccessFacts";
import { useAccessReport, useOrgRoles } from "./api";
import { useRolesCatalog } from "./i18n";
import { accessSummary, type ReportPerson } from "./people";

/** Names listed under the counts; the counts above say how many there are in all. */
const LISTED = 3;

/** One person to a line, with what tells about them beside it. */
const Named = ({
	people,
	detail,
}: {
	people: ReportPerson[];
	detail: (person: ReportPerson) => ReactNode;
}) =>
	people.slice(0, LISTED).map((p) => (
		<span key={p.id} className="flex w-full flex-wrap items-baseline gap-x-3">
			<span>{p.name || p.email || <Trans>dembrane support</Trans>}</span>
			<Text component="span" size="xs" c="dimmed">
				{detail(p)}
			</Text>
		</span>
	));

/** The overview's Access report area: who has access now. */
export const AccessSummary = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const ready = useRolesCatalog();
	const report = useAccessReport(orgId);
	const roles = useOrgRoles(orgId);

	if (!ready || report.isLoading || roles.isLoading)
		return <Skeleton height={120} />;

	const summary = report.data ? accessSummary(report.data.people) : null;
	const date = (v: string) => i18n.date(new Date(v), { dateStyle: "medium" });
	const visitEnds = (person: ReportPerson) => {
		const last = person.rows
			.map((r) => (r.access === "support" ? r.expires_at : null))
			.filter((v) => v !== null)
			.sort()
			.at(-1);
		if (!last) return null;
		const ends = date(last);
		return <Trans>Ends {ends}</Trans>;
	};

	return (
		<>
			{report.error && (
				<ErrorNotice error={report.error} onRetry={() => report.refetch()} />
			)}
			{roles.error && (
				<ErrorNotice error={roles.error} onRetry={() => roles.refetch()} />
			)}
			{summary && <AccessFacts summary={summary} />}
			{(summary || roles.data) && (
				<KeyValues keyWidth={196}>
					{summary && summary.support.length > 0 && (
						<KeyValue label={t`dembrane support visit`}>
							<Named people={summary.support} detail={visitEnds} />
						</KeyValue>
					)}
					{summary && summary.external.length > 0 && (
						<KeyValue label={t`External`}>
							<Named
								people={summary.external}
								detail={(p) =>
									[...new Set(p.rows.map((r) => r.workspace_name))]
										.filter(Boolean)
										.join(", ")
								}
							/>
						</KeyValue>
					)}
					{roles.data && (
						<KeyValue label={t`Your roles`}>
							{roles.data.roles.length > 0 ? (
								roles.data.roles.map((r) => r.name).join(", ")
							) : (
								<Text size="sm" c="dimmed">
									<Trans>No roles of your own yet.</Trans>
								</Text>
							)}
						</KeyValue>
					)}
				</KeyValues>
			)}
		</>
	);
};
