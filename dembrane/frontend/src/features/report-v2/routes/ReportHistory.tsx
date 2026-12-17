import { t } from "@lingui/core/macro";
import { NativeSelect } from "@mantine/core";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import type { ReportV2Summary } from "../contract/contract.gen";

export function ReportHistory({
	reports,
	selected,
	language,
	onSelect,
}: {
	reports: readonly ReportV2Summary[];
	selected: number;
	language: string;
	onSelect: (reportId: number) => void;
}) {
	const labels: Record<ReportV2Summary["status"], string> = {
		archived: t`Private`,
		draft: t`Generating`,
		error: t`Failed`,
		published: t`Published`,
	};
	const when = new Intl.DateTimeFormat(language, {
		dateStyle: "medium",
		timeStyle: "short",
	});
	return (
		<NativeSelect
			aria-label={t`Version history`}
			title={t`Version history`}
			leftSection={<ClockCounterClockwiseIcon size={17} aria-hidden />}
			value={String(selected)}
			className="w-full max-w-[19rem]"
			data={reports.map((report) => {
				const date = report.date_created
					? Date.parse(report.date_created)
					: Number.NaN;
				return {
					label: [
						labels[report.status],
						Number.isFinite(date) ? when.format(date) : null,
						`#${report.id}`,
					]
						.filter(Boolean)
						.join(" · "),
					value: String(report.id),
				};
			})}
			onChange={(event) => onSelect(Number(event.currentTarget.value))}
			{...testId("report-v2-history")}
		/>
	);
}
