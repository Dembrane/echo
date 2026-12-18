import clsx from "clsx";
import {
	type ComponentProps,
	type ReactNode,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import classes from "./DeckCard.module.css";

/** How a card leaves: sent off to a side, lifted off, or left under the card that lands on it. */
export type DeckExit = "left" | "right" | "up" | "under";

/**
 * Say how the open card leaves: call it in the handler that moves the deck on, before the
 * move. A card that then leaves is drawn leaving that way; one that stays forgets by the
 * next frame.
 */
export const dealOff = (card: HTMLElement | null, exit: DeckExit) => {
	if (!card) return;
	card.dataset.exit = exit;
	requestAnimationFrame(() => delete card.dataset.exit);
};

/**
 * Draws a card leaving: a still copy of it, put on the table (StageScroll) where the card
 * was. DeckCard.module.css moves it by its data-exit; it is gone in 600ms. The copy starts
 * from the pose a drag left the card in, and tells the next card how far the card under
 * this one had already come up.
 */
const leave = (stack: HTMLElement) => {
	const card = stack.lastElementChild as HTMLElement;
	const table = stack.closest<HTMLElement>("[data-deck-table]");
	// Nothing said it leaves, or it is not drawn: nothing to show.
	if (!card.dataset.exit || !table || !card.offsetWidth) return;
	table.style.setProperty(
		"--deck-from",
		stack.style.getPropertyValue("--deck-pull") || "0",
	);
	const copy = card.cloneNode(true) as HTMLElement;
	const at = stack.getBoundingClientRect();
	const origin = table.getBoundingClientRect();
	copy.classList.add(classes.copy);
	if ("dragging" in copy.dataset) copy.dataset.flung = "";
	delete copy.dataset.dragging;
	// A picture, not a card: nothing in it can be pressed, read out or found by a test.
	copy.inert = true;
	copy.setAttribute("aria-hidden", "true");
	for (const el of [copy, ...copy.querySelectorAll("[data-testid], [id]")]) {
		el.removeAttribute("data-testid");
		el.removeAttribute("id");
	}
	// The drag's pose (--deck-x, --deck-r, --deck-pull), then the card's place on the table.
	copy.style.cssText = stack.style.cssText;
	Object.assign(copy.style, {
		height: `${card.offsetHeight}px`,
		left: `${at.left - origin.left + table.scrollLeft}px`,
		top: `${at.top - origin.top + table.scrollTop}px`,
		width: `${card.offsetWidth}px`,
	});
	table.append(copy);
	setTimeout(() => copy.remove(), 600);
};

/**
 * One card of a deck (Talk and Verify): a surface that lifts off the stage. With `hasNext`
 * the edge of the next card shows under it. `footer` holds the card's own buttons, under a
 * rule at the foot of the card. `enter` is how the card comes in when it mounts: "next"
 * lifts it off the card under it; "left", "right" and "up" bring it back from there. It is
 * read once, on mount. `hint` shows the two swipes once, after the entrance; a touch ends
 * it. How the card leaves is said with dealOff. Every other prop goes to the card itself.
 */
export const DeckCard = ({
	hasNext = false,
	footer,
	enter,
	hint = false,
	className,
	children,
	...props
}: ComponentProps<"div"> & {
	hasNext?: boolean;
	footer?: ReactNode;
	enter?: "next" | "left" | "right" | "up";
	hint?: boolean;
}) => {
	const [entered] = useState(enter);
	const stack = useRef<HTMLDivElement>(null);
	// A layout effect: its cleanup runs while the card is still on the page.
	useLayoutEffect(() => {
		const el = stack.current;
		return () => {
			if (el) leave(el);
		};
	}, []);
	return (
		<div
			ref={stack}
			className={classes.stack}
			data-has-next={hasNext ? "" : undefined}
			data-enter={entered}
			data-hint={hint ? "" : undefined}
			onPointerDown={(e) => delete e.currentTarget.dataset.hint}
		>
			{hasNext && <div aria-hidden className={classes.next} />}
			<div className={clsx(classes.card, className)} {...props}>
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
