import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Skeleton } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Facts } from "@/components/common/Facts";
import { KeyValue, KeyValues } from "@/components/common/KeyValues";
import { sectionClasses } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { deletionApi, deletionKey } from "./api";
import { useDeletionCatalog } from "./i18n";
import { RestoreItem } from "./RestoreItem";
import { NO_LOG_FILTERS, useDeletionLog } from "./useDeletionLog";
import { useRecentlyDeleted } from "./useRecentlyDeleted";

/** Items drawn under the counts; the Deleted data tab lists them all. */
const LISTED = 3;

/** The overview's Deleted data area: what can come back, what is gone, and the setting. */
export const DeletionSummary = ({ orgId }: { orgId: string }) => {
	const ready = useDeletionCatalog();
	const recent = useRecentlyDeleted({ orgId });
	const log = useDeletionLog({ orgId }, NO_LOG_FILTERS, 1);
	const settings = useQuery({
		queryFn: () => deletionApi.orgSettings(orgId),
		queryKey: deletionKey({ orgId }, "settings"),
	});

	if (!ready || recent.isLoading || log.isLoading || settings.isLoading)
		return <Skeleton height={120} />;

	const days = settings.data?.grace_days;
	const facts = [
		recent.data && {
			key: "recently-deleted",
			label: <Trans>Recently deleted</Trans>,
			value: recent.data.total,
		},
		log.data && {
			key: "deleted-permanently",
			label: <Trans>Deleted permanently</Trans>,
			value: log.data.total,
		},
	].filter((fact) => fact !== undefined);

	return (
		<>
			{recent.error && (
				<ErrorNotice
					error={recent.error}
					title={t`Could not load deleted items`}
					onRetry={() => recent.refetch()}
				/>
			)}
			{log.error && (
				<ErrorNotice
					error={log.error}
					title={t`Could not load the deletion log`}
					onRetry={() => log.refetch()}
				/>
			)}
			{settings.error && (
				<ErrorNotice
					error={settings.error}
					onRetry={() => settings.refetch()}
				/>
			)}
			<Facts items={facts} />
			{days !== undefined && (
				<KeyValues keyWidth={196}>
					<KeyValue label={t`Time to restore`}>
						{settings.data?.mode === "report"
							? t`No limit until permanent deletion is switched on`
							: plural(days, { one: "# day", other: "# days" })}
					</KeyValue>
				</KeyValues>
			)}
			{recent.data && recent.data.items.length > 0 && (
				<div className={sectionClasses.rows}>
					{recent.data.items.slice(0, LISTED).map((item) => (
						<RestoreItem key={item.id} item={item} />
					))}
				</div>
			)}
		</>
	);
};
