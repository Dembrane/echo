import { t } from "@lingui/core/macro";
import type { AuditRetention } from "@/components/settings/hooks/useAuditLogsQuery";
import { formatDay } from "@/lib/formatDate";

/** Said while a hold keeps entries longer than the setting. */
export const holdNote = (retention: AuditRetention): string | null => {
	const today = new Date().toISOString().slice(0, 10);
	if (retention.hold_until === null || retention.hold_until < today)
		return null;
	const holdUntil = formatDay(retention.hold_until);
	const holdMonths = retention.hold_months;
	return t`On hold until ${holdUntil}: entries are kept for ${holdMonths} months.`;
};
