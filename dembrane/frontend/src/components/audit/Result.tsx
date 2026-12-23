import { Badge } from "@mantine/core";
import type { AuditLogEntry } from "@/components/settings/hooks";
import { resultLabel } from "./format";

/** Categories, with colour only where something did not go through. */
const RESULT_COLORS = { denied: "orange", failed: "red", ok: "gray" } as const;

export const Result = ({ entry }: { entry: AuditLogEntry }) => (
	<Badge color={RESULT_COLORS[entry.result]} miw="max-content">
		{resultLabel(entry.result)}
	</Badge>
);
