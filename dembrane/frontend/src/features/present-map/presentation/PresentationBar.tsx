import { t } from "@lingui/core/macro";
import { Button, Group } from "@mantine/core";
import { CardsIcon, MapTrifoldIcon, PopcornIcon } from "@phosphor-icons/react";

import type { ReactNode } from "react";
import styles from "./PresentationBar.module.css";

export type PresentationMode = "map" | "popcorn" | "slides";

export function PresentationBar({
	format,
	swap,
	allowSlides,
	allowPopcorn,
	children,
}: {
	format: PresentationMode;
	swap: (format: PresentationMode) => void;
	allowSlides: boolean;
	allowPopcorn: boolean;
	children: ReactNode;
}) {
	return (
		<header className={styles.bar}>
			<Group
				gap={0}
				className={styles.modes}
				wrap="nowrap"
				aria-label={t`Presentation mode`}
				role="group"
			>
				{(
					[
						["map", MapTrifoldIcon, t`Map`],
						["popcorn", PopcornIcon, t`Popcorn`],
						["slides", CardsIcon, t`Slides`],
					] as const
				).map(([id, Icon, label]) => (
					<Button
						key={id}
						aria-label={label}
						title={label}
						size="sm"
						color="gray"
						variant="subtle"
						aria-pressed={format === id}
						leftSection={<Icon size={17} aria-hidden />}
						data-testid={`presentation-${id}`}
						disabled={
							id === "slides" ? !allowSlides : id === "popcorn" && !allowPopcorn
						}
						onClick={() => {
							if (id !== format) swap(id);
						}}
					>
						{label}
					</Button>
				))}
			</Group>
			<Group className={styles.actions} gap={2} wrap="nowrap">
				{children}
			</Group>
		</header>
	);
}
