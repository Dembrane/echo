import { t } from "@lingui/core/macro";
import {
	CheckSquareIcon,
	EyeIcon,
	HandHeartIcon,
	type Icon,
	LightbulbIcon,
	QuestionIcon,
} from "@phosphor-icons/react";
import type { ReceiptItemView, ReceiptKind, ReceiptPlanEntry } from "@/lib/api";

/**
 * The names of receipt cards and kinds. The deck, the receipt page and the shared receipt
 * read them; nothing in the first load does.
 */

export const KIND_ICON: Record<ReceiptKind, Icon> = {
	idea: LightbulbIcon,
	need: HandHeartIcon,
	observation: EyeIcon,
	question: QuestionIcon,
	todo: CheckSquareIcon,
};

export const kindLabel = (kind: ReceiptKind): string => {
	switch (kind) {
		case "need":
			return t`Need`;
		case "observation":
			return t`Observation`;
		case "idea":
			return t`Idea`;
		case "question":
			return t`Question`;
		case "todo":
			return t`To do`;
	}
};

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
			return t`Who took part`;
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
			return t`Who took part`;
		case "popcorns":
			return t`Popcorns`;
	}
};
