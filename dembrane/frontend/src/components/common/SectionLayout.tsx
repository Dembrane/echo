import { Text, Title } from "@mantine/core";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import classes from "./SectionLayout.module.css";

export const sectionClasses = classes;

interface SectionProps
	extends Omit<ComponentPropsWithoutRef<"section">, "title"> {
	title?: ReactNode;
	description?: ReactNode;
	/** Across the whole width, with `action` at the end of the heading's line. */
	wide?: boolean;
	action?: ReactNode;
	/** In place of the title and description, where the head is more than words. */
	head?: ReactNode;
}

export const Section = ({
	title,
	description,
	wide,
	action,
	head,
	children,
	className,
	...rest
}: SectionProps) => (
	<section
		{...rest}
		className={[classes.section, wide && classes.wide, className]
			.filter(Boolean)
			.join(" ")}
	>
		{(title || head || action) && (
			<div className={classes.head}>
				{head ?? (
					<div>
						{title && (
							<Title order={2} size="h3">
								{title}
							</Title>
						)}
						{description && (
							<Text component="div" size="sm" c="dimmed" mt={8}>
								{description}
							</Text>
						)}
					</div>
				)}
				{action}
			</div>
		)}
		<div className={classes.body}>{children}</div>
	</section>
);
