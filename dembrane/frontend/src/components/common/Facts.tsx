import type { ReactNode } from "react";
import classes from "./Facts.module.css";

export const Facts = ({
	items,
	oneRow,
}: {
	items: { key: string; label: ReactNode; value: number }[];
	/** From 1100px wide, a name wraps before a count moves to a second row. */
	oneRow?: boolean;
}) => (
	<dl className={oneRow ? `${classes.facts} ${classes.oneRow}` : classes.facts}>
		{items.map((item) => (
			<div key={item.key} data-testid={`fact-${item.key}`}>
				<dt>{item.label}</dt>
				<dd>{item.value}</dd>
			</div>
		))}
	</dl>
);
