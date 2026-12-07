import clsx from "clsx";
import type { ComponentProps } from "react";
import classes from "./DeckCard.module.css";

/**
 * One card of a deck (Talk and Verify): a surface that lifts off the stage. With `hasNext`
 * the edge of the next card shows under it. Every prop but `hasNext` goes to the card
 * itself, so a drag's transform and data-intent move and tint the whole card.
 */
export const DeckCard = ({
	hasNext = false,
	className,
	...props
}: ComponentProps<"div"> & { hasNext?: boolean }) => (
	<div className={classes.stack} data-has-next={hasNext ? "" : undefined}>
		{hasNext && <div aria-hidden className={classes.next} />}
		<div className={clsx(classes.card, className)} {...props} />
	</div>
);
