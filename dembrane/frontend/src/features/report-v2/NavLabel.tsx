import { Trans } from "@lingui/react/macro";
import { useReportV2Catalog } from "./i18n";

export function ReportV2NavLabel() {
	useReportV2Catalog();
	return <Trans>Report map</Trans>;
}
