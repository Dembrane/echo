import type { ReactNode } from "react";
import classes from "./Facts.module.css";

export const Facts = ({
	items,
}: {
	items: { key: string; label: ReactNode; value: number }[];
}) => (
	<dl className={classes.facts}>
		{items.map((item) => (
			<div key={item.key} data-testid={`fact-${item.key}`}>
				<dt>{item.label}</dt>
				<dd>{item.value}</dd>
			</div>
		))}
	</dl>
);
