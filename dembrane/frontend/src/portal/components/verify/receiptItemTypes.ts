import type { ReceiptKind } from "@/lib/api";

/** Why a card came back to the deck after a voice rewrite. */
export type ReceiptItemNote =
	| "updated"
	| "no_feedback"
	| "error"
	| "audio_pending";

/** A typed change, in the item's own shape. */
export type ReceiptItemEdit =
	| { text: string }
	| { phrase: string; kind?: ReceiptKind }
	| { rows: { key: string; value: string }[] };
