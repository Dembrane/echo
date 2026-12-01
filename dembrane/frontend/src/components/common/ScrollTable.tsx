import { Table } from "@mantine/core";
import type { ReactNode } from "react";
import classes from "./ScrollTable.module.css";

/**
 * A table too wide for its place scrolls sideways inside its own box while the first
 * column stays put, so every row keeps its name on a narrow screen too. Rows must not
 * span the first column.
 */
export const ScrollTable = ({
	minWidth,
	children,
}: {
	minWidth: number;
	children: ReactNode;
}) => (
	<Table.ScrollContainer
		minWidth={minWidth}
		className={classes.scroll}
		// Shown whenever there is more to the side, not only on hover.
		scrollAreaProps={{ type: "auto" }}
	>
		{children}
	</Table.ScrollContainer>
);
