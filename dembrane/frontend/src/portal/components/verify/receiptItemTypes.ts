import type {
	ReceiptItemStatus,
	ReceiptItemView,
	ReceiptKind,
} from "@/lib/api";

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

/** One receipt item, as a line of the receipt page. */
export interface ReceiptItemProps {
	item: ReceiptItemView;
	kinds?: readonly ReceiptKind[];
	/** A write for this item is under way. */
	busy?: boolean;
	/** Keep, Leave out, Put back. */
	onDecide: (status: ReceiptItemStatus) => Promise<void>;
	/** Save of an inline edit. */
	onSave: (edit: ReceiptItemEdit) => Promise<boolean>;
}
