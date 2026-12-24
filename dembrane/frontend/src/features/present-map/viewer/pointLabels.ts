import { plural, t } from "@lingui/core/macro";
import {
	RECEIPT_KINDS,
	type ReceiptKind,
} from "@/features/report-v2/contract/contract.gen";
import type { MapCanvasProps } from "@/features/report-v2/types";
import { kindLabel } from "@/lib/receiptKind";

export const pointKind = (kind: ReceiptKind) =>
	RECEIPT_KINDS.includes(kind) ? kindLabel(kind) : t`Key point`;

export const pointLabels: MapCanvasProps["pointLabels"] = {
	counts: (points, conversations) =>
		[
			plural(points, { one: "# key point", other: "# key points" }),
			plural(conversations, {
				one: "# conversation",
				other: "# conversations",
			}),
		].join(" · "),
	kind: pointKind,
};
