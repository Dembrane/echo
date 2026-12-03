import type { ReceiptItemStatus, ReceiptItemView } from "@/lib/api";

/** Why a card came back to the deck after a voice rewrite. */
export type ReceiptItemNote = "updated" | "no_feedback" | "error";

/** A typed change, in the item's own shape. */
export type ReceiptItemEdit =
	| { text: string }
	| { phrase: string }
	| { rows: { key: string; value: string }[] };

/** One receipt item, on the deck (one card) or on the receipt page (one line). */
export interface ReceiptItemProps {
	item: ReceiptItemView;
	variant: "deck" | "receipt";
	/** Deck: "Updated from what you said" with `item.previous` struck through, and the others. */
	note?: ReceiptItemNote | null;
	/** Deck: false disables Revise with "Recording is paused"; Edit still works. */
	canRevise?: boolean;
	/** Deck: the tap guard held Revise back; shows "Say out loud what should change, then tap Revise." */
	reviseHint?: boolean;
	/** A write for this item is under way. */
	busy?: boolean;
	/** Looks right / Keep, Leave out, Put back. */
	onDecide: (status: ReceiptItemStatus) => void;
	/** Save of an inline edit. */
	onSave: (edit: ReceiptItemEdit) => void;
	/** Deck only. */
	onRevise?: () => void;
}
