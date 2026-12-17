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
	// A receipt may come from a newer server with more kinds.
	return t`Popcorn`;
};

/** The distinctions used on the project settings page and the participant's card. */
export function kindDescription(kind: ReceiptKind): string {
	switch (kind) {
		case "need":
			return t`Something a person needs to be able to do or count on.`;
		case "observation":
			return t`Something someone noticed or experienced.`;
		case "distinction":
			return t`A difference between two things that are easy to confuse.`;
		case "practice":
			return t`A way of doing something that someone has already tried.`;
		case "idea":
			return t`A suggestion that no one has committed to yet.`;
		case "objection":
			return t`A reason to challenge a proposal or assumption.`;
		case "question":
			return t`Something someone asked that still needs an answer.`;
		case "decision":
			return t`A choice someone explicitly made or agreed to.`;
		case "todo":
			return t`A specific next step someone agreed to take.`;
	}
	return "";
}
