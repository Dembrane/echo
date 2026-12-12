import { Trans } from "@lingui/react/macro";
import { useReportV2Catalog } from "./i18n";

export function ReportV2NavLabel() {
	const ready = useReportV2Catalog();
	if (!ready) return null;
	return <Trans>Report map</Trans>;
}
