import type { ReactNode } from "react";
import classes from "./support.module.css";

/** A card in a page's side column: its title over what it holds. */
export function SideCard({
	title,
	testId,
	children,
}: {
	title: ReactNode;
	testId?: string;
	children: ReactNode;
}) {
	return (
		<section className={classes.sideCard} data-testid={testId}>
			<h3 className={classes.sideHead}>{title}</h3>
			{children}
		</section>
	);
}
