import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Skeleton, Text } from "@mantine/core";
import { KeyValue, KeyValues } from "@/components/common/KeyValues";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import {
	useAuditLogsQuery,
	useAuditRetention,
} from "@/components/settings/hooks";
import { formatTimestamp } from "@/lib/formatDate";
import classes from "./AuditSummary.module.css";
import { DEFAULT_PAGE_SIZE, NO_FILTERS } from "./defaults";
import { actorLabel } from "./format";
import { holdNote } from "./hold";
import { useAuditCatalog } from "./i18n";
import { Result } from "./Result";

const LATEST = 3;

/** The overview's Audit log area: how long entries are kept, and the latest ones. */
export const AuditSummary = ({ orgId }: { orgId: string }) => {
	const ready = useAuditCatalog();
	const retention = useAuditRetention(orgId);
	// The same page the Audit log tab opens on, so one read serves both.
	const log = useAuditLogsQuery({
		cursor: null,
		enabled: true,
		filters: { ...NO_FILTERS, orgId },
		pageSize: DEFAULT_PAGE_SIZE,
		sortDirection: "desc",
	});

	if (!ready || retention.isLoading || log.isLoading)
		return <Skeleton height={120} />;

	const entries = log.data?.items.slice(0, LATEST) ?? [];
	// `n`, as the setting itself names it, so the two share their words.
	const n = retention.data?.months;
	const hold = retention.data && holdNote(retention.data);

	return (
		<>
			{retention.error && (
				<ErrorNotice
					error={retention.error}
					onRetry={() => retention.refetch()}
				/>
			)}
			{log.error && (
				<ErrorNotice error={log.error} onRetry={() => log.refetch()} />
			)}
			{n !== undefined && (
				<KeyValues keyWidth={196}>
					<KeyValue label={t`Keep entries for`}>
						{t`${n} months`}
						{hold && <span className="w-full">{hold}</span>}
					</KeyValue>
				</KeyValues>
			)}
			{entries.length > 0 && (
				<div className={classes.feed} data-testid="audit-latest">
					{entries.map((entry) => (
						<div key={entry.id} className={classes.entry}>
							<Text size="xs" c="dimmed" className={classes.time}>
								{formatTimestamp(entry.timestamp, "short")}
							</Text>
							<div className={classes.what}>
								{entry.action_label}
								<Text component="span" size="xs" c="dimmed">
									{" · "}
									{actorLabel(entry)}
								</Text>
							</div>
							{entry.result === "ok" ? <span /> : <Result entry={entry} />}
						</div>
					))}
				</div>
			)}
			{log.data && entries.length === 0 && (
				<Text size="sm" c="dimmed">
					<Trans>No results</Trans>
				</Text>
			)}
		</>
	);
};
