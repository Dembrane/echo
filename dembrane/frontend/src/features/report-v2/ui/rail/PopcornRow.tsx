import { popcornVerification } from "../../model/filters";
import type { PopcornNode, ReportIndex, Selection } from "../../types";
import {
	conversationTitle,
	formatReportDay,
	KIND_ICON,
	kindLabel,
	notVerifiedLabel,
} from "../labels";
import classes from "./Rail.module.css";

export interface PopcornRowProps {
	popcorn: PopcornNode;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	/** The conversation it came from, at the foot. Off inside that conversation. */
	showAttribution?: boolean;
}

/** One Popcorn in a rail list, laid out as its card on the map: kind and code, phrase, quote, then where it came from. */
export function PopcornRow({
	popcorn,
	index,
	onSelect,
	onHoverNode,
	showAttribution = true,
}: PopcornRowProps) {
	const Icon = KIND_ICON[popcorn.kind];
	const conversation = showAttribution
		? index.conversations.get(popcorn.conversationId)
		: undefined;
	return (
		<div className={classes.popcornListItem}>
			<button
				className={classes.listButton}
				onBlur={() => onHoverNode?.(null)}
				onClick={() => onSelect({ id: popcorn.id, type: "popcorn" })}
				onFocus={() => onHoverNode?.(popcorn.id)}
				onMouseEnter={() => onHoverNode?.(popcorn.id)}
				onMouseLeave={() => onHoverNode?.(null)}
				type="button"
			>
				<span className={classes.popcornMeta}>
					<Icon size={16} />
					<span>
						{popcorn.code} · {kindLabel(popcorn.kind)}
						{popcornVerification(index, popcorn) === "unverified"
							? ` · ${notVerifiedLabel()}`
							: null}
					</span>
				</span>
				<span className={classes.listRowTitle}>{popcorn.phrase}</span>
				{index.isHost && popcorn.quote ? (
					<span className={classes.popcornQuote}>“{popcorn.quote}”</span>
				) : null}
				{conversation ? (
					<span className={classes.popcornSource}>
						{conversationTitle(conversation)} ·{" "}
						{formatReportDay(conversation.createdAt)}
					</span>
				) : null}
			</button>
		</div>
	);
}
