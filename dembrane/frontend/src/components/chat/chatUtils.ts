import { formatDate } from "date-fns";
import { contextNoteOf } from "./contextNote";

export const formatMessage = (
	message: ChatHistory[number],
	userName = "User",
	assistantName = "dembrane",
) => {
	let date = "Unknown";
	try {
		date = formatDate(
			new Date(message._original?.date_created ?? new Date()),
			"MMM d yy, h:mm:ss a",
		);
	} catch (e) {
		console.error(e);
	}

	if (!["user", "assistant", "dembrane"].includes(message.role)) {
		return "";
	}
	// A note about a cut reply is for the screen, not for a copied chat.
	if (contextNoteOf(message.content)) return "";

	return `*${message.role === "user" ? userName : assistantName} at ${date}:*\n\n${message.content}\n\n\n\n---`;
};

export function extractMessageMetadata(message: any) {
	if (!Array.isArray(message?.parts)) return [];

	return message.parts
		?.filter((part: any) => part.type === "source")
		.flatMap((part: any) => {
			const source = part.source?.[0] || {};
			const ratio = source.ratio ?? 0;

			const references = Array.isArray(source.references)
				? source.references.map((item: ProjectChatMessageMetadata) => ({
						...item,
						ratio: item.ratio ?? ratio,
						type: "reference",
					}))
				: [];

			const citations = Array.isArray(source.citations)
				? source.citations.map((item: ProjectChatMessageMetadata) => ({
						...item,
						ratio: item.ratio ?? ratio,
						type: "citation",
					}))
				: [];

			return [...references, ...citations];
		});
}
