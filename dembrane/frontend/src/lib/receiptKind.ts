import { t } from "@lingui/core/macro";
import type { ReceiptKind } from "@/lib/api";

export const kindLabel = (kind: ReceiptKind): string => {
	switch (kind) {
		case "need":
			return t`Need`;
		case "observation":
			return t`Observation`;
		case "distinction":
			return t`Distinction`;
		case "practice":
			return t`Practice`;
		case "idea":
			return t`Idea`;
		case "objection":
			return t`Objection`;
		case "question":
			return t`Question`;
		case "decision":
			return t`Decision`;
		case "todo":
			return t`To do`;
	}
};
