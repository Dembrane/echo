import { useLingui } from "@lingui/react";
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
	narrowFirst,
	children,
}: {
	minWidth: number;
	/** Holds the fixed column to about two fifths of a phone's table. */
	narrowFirst?: boolean;
	children: ReactNode;
}) => {
	const { i18n } = useLingui();
	return (
		<Table.ScrollContainer
			minWidth={minWidth}
			className={
				narrowFirst
					? `${classes.scroll} ${classes.narrowFirst}`
					: classes.scroll
			}
			// The words are in the interface language, which hyphenation goes by.
			lang={i18n.locale}
			// Shown whenever there is more to the side, not only on hover.
			scrollAreaProps={{ type: "auto" }}
		>
			{children}
		</Table.ScrollContainer>
	);
};
