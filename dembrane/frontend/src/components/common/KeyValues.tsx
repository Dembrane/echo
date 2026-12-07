import type { CSSProperties, ReactNode } from "react";
import classes from "./KeyValues.module.css";

export const KeyValues = ({
	children,
	keyWidth,
}: {
	children: ReactNode;
	keyWidth?: number;
}) => (
	<dl
		className={classes.list}
		style={
			keyWidth
				? ({ "--key-width": `${keyWidth}px` } as CSSProperties)
				: undefined
		}
	>
		{children}
	</dl>
);

export const KeyValue = ({
	label,
	children,
	...rest
}: {
	label: ReactNode;
	children: ReactNode;
	"data-testid"?: string;
}) => (
	<div {...rest}>
		<dt>{label}</dt>
		<dd>{children}</dd>
	</div>
);
