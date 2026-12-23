import { Trans } from "@lingui/react/macro";
import { Alert } from "@mantine/core";
import { useDeletionNotices } from "./api";
import { useDeletionCatalog } from "./i18n";

/**
 * Beside a report, or beside the analysis and map when no report is given: says that what is
 * shown was built partly on data destroyed since.
 */
export const DeletedDataNotice = ({
	projectId,
	reportId,
}: {
	projectId: string | undefined;
	reportId?: number | string;
}) => {
	const { data } = useDeletionNotices(projectId);
	const marked =
		reportId === undefined
			? data?.analysis
			: data?.report_ids?.includes(Number(reportId));
	return marked ? <Words /> : null;
};

/** The catalog is loaded only where there is something to say. */
const Words = () => {
	if (!useDeletionCatalog()) return null;
	return (
		<Alert color="gray" data-testid="deleted-data-notice">
			<Trans>Partly built on data that has since been deleted.</Trans>
		</Alert>
	);
};
