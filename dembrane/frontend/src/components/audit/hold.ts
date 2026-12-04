import { t } from "@lingui/core/macro";
import type { AuditRetention } from "@/components/settings/hooks/useAuditLogsQuery";
import { dateLocale } from "./format";

/** Said while a hold keeps entries longer than the setting. */
export const holdNote = (retention: AuditRetention): string | null => {
	const today = new Date().toISOString().slice(0, 10);
	if (retention.hold_until === null || retention.hold_until < today)
		return null;
	// A calendar day, read as one in the reader's own time zone.
	const holdUntil = new Intl.DateTimeFormat(dateLocale(), {
		dateStyle: "medium",
	}).format(new Date(`${retention.hold_until}T00:00:00`));
	const holdMonths = retention.hold_months;
	return t`On hold until ${holdUntil}: entries are kept for ${holdMonths} months.`;
};
