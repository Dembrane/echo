import { t } from "@lingui/core/macro";
import {
	ArrowsSplitIcon,
	BinocularsIcon,
	CheckSquareIcon,
	FlagIcon,
	HandPalmIcon,
	HandshakeIcon,
	type Icon,
	LightbulbIcon,
	PopcornIcon,
	QuestionIcon,
	SignpostIcon,
} from "@phosphor-icons/react";
import type { ReceiptItemView, ReceiptKind, ReceiptPlanEntry } from "@/lib/api";
import { kindLabel } from "@/lib/receiptKind";

/**
 * The names of receipt cards and kinds. The deck, the receipt page and the shared receipt
 * read them; nothing in the first load does.
 */

/** The Popcorn room's icons for its eight kinds, plus todo. */
export const KIND_ICON: Record<ReceiptKind, Icon> = {
	decision: HandshakeIcon,
	distinction: ArrowsSplitIcon,
	idea: LightbulbIcon,
	need: FlagIcon,
	objection: HandPalmIcon,
	observation: BinocularsIcon,
	practice: SignpostIcon,
	question: QuestionIcon,
	todo: CheckSquareIcon,
};

export const popcornIcon = (kind: ReceiptKind): Icon =>
	Object.keys(KIND_ICON).includes(kind) ? KIND_ICON[kind] : PopcornIcon;

export { kindLabel } from "@/lib/receiptKind";

/**
 * A card's heading: Title; Summary for the composed summary, or a summary's own label on a
 * receipt created before v2; Who took part; or the popcorn's kind.
 */
export const receiptItemLabel = (item: ReceiptItemView): string => {
	switch (item.block) {
		case "title":
			return t`Title`;
		case "summary":
			return item.id === "summary" ? t`Summary` : item.label;
		case "demographics":
			return item.label ?? t`Who took part`;
		case "popcorn":
			return kindLabel(item.kind);
	}
};

/** A plan entry's name, for "<label> could not be written". */
export const planEntryLabel = (entry: ReceiptPlanEntry): string => {
	switch (entry.block) {
		case "title":
			return t`Title`;
		case "summary":
			return entry.label ?? entry.topic_key ?? t`Summary`;
		case "demographics":
			return entry.label ?? t`Who took part`;
		case "popcorns":
			return t`Popcorns`;
	}
};
