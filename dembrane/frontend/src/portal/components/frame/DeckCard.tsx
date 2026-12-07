import clsx from "clsx";
import { type ComponentProps, type ReactNode, useState } from "react";
import classes from "./DeckCard.module.css";

/**
 * One card of a deck (Talk and Verify): a surface that lifts off the stage. With `hasNext`
 * the edge of the next card shows under it. `footer` holds the card's own buttons, under a
 * rule at the foot of the card. `enter` is how the card comes in when it mounts: "next" lifts
 * it off the card under it, "prev" brings it back from the left; it is read once, on mount.
 * Every other prop goes to the card itself, so a drag's transform and data-intent move and
 * tint the whole card.
 */
export const DeckCard = ({
	hasNext = false,
	footer,
	enter,
	className,
	children,
	...props
}: ComponentProps<"div"> & {
	hasNext?: boolean;
	footer?: ReactNode;
	enter?: "next" | "prev";
}) => {
	const [entered] = useState(enter);
	return (
		<div className={classes.stack} data-has-next={hasNext ? "" : undefined}>
			{hasNext && <div aria-hidden className={classes.next} />}
			<div
				className={clsx(classes.card, className)}
				data-enter={entered}
				{...props}
			>
				{children}
				{footer && (
					<div data-card-footer className={classes.footer}>
						{footer}
					</div>
				)}
			</div>
		</div>
	);
};
