import { Text, Title } from "@mantine/core";
import type { ReactNode } from "react";
import { Section } from "@/components/common/SectionLayout";
import classes from "./Setup.module.css";

/** `current` is the one to act on, `wait` is in someone else's hands, `todo` is not yet. */
export type StepState = "current" | "wait" | "done" | "todo";

export const Step = ({
	number,
	title,
	who,
	tag,
	state,
	collapsed,
	children,
}: {
	number: number;
	title: ReactNode;
	/** Who does this step. */
	who: ReactNode;
	tag?: ReactNode;
	state: StepState;
	collapsed?: boolean;
	children: ReactNode;
}) => (
	<Section
		className={classes.step}
		data-state={state}
		data-collapsed={collapsed || undefined}
		data-testid={`sso-step-${number}`}
		head={
			<div>
				<div className={classes.titleLine}>
					<Title order={2} size="h3" aria-hidden className={classes.number}>
						{number}
					</Title>
					<Title order={2} size="h3" className={classes.title}>
						{title}
					</Title>
				</div>
				<Text size="sm" c="dimmed" className={classes.who}>
					{who}
				</Text>
				{tag && <div className={classes.tag}>{tag}</div>}
			</div>
		}
	>
		{children}
	</Section>
);
