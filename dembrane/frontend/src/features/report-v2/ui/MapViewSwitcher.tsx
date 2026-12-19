import { t } from "@lingui/core/macro";
import { UnstyledButton } from "@mantine/core";
import { type ReactNode, useEffect, useRef } from "react";
import type { ViewId, ViewSpec } from "../types";
import { viewLabel } from "./labels";
import classes from "./TopBar.module.css";

interface Props {
	views: readonly ViewSpec[];
	viewId: ViewId;
	onViewChange: (id: ViewId) => void;
	inMenu?: boolean;
	pills?: boolean;
	labelFor?: (view: ViewSpec) => string;
	iconFor?: (view: ViewSpec) => ReactNode;
	testIdFor?: (view: ViewSpec) => string;
}

export function MapViewSwitcher({
	views,
	viewId,
	onViewChange,
	inMenu = false,
	pills = false,
	labelFor = viewLabel,
	iconFor,
	testIdFor,
}: Props) {
	const viewListRef = useRef<HTMLElement | null>(null);

	// The open view stays in sight when the row of views scrolls.
	useEffect(() => {
		const active = viewListRef.current?.querySelector<HTMLElement>(
			`[data-view-id="${viewId}"]`,
		);
		active?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	}, [viewId]);

	return (
		<nav
			aria-label={t`Views`}
			className={classes.layoutList}
			data-pills={pills || undefined}
			ref={inMenu ? undefined : viewListRef}
		>
			{views.map((view) => {
				const label = labelFor(view);
				return (
					<UnstyledButton
						aria-pressed={viewId === view.id}
						className={classes.layoutButton}
						data-active={viewId === view.id}
						data-autofocus={inMenu && viewId === view.id ? true : undefined}
						data-testid={testIdFor?.(view) ?? `report-v2-layout-${view.id}`}
						data-view-id={view.id}
						key={view.id}
						onClick={() => onViewChange(view.id)}
						title={label}
						type="button"
					>
						{iconFor?.(view)}
						<span className={classes.layoutButtonLabel}>{label}</span>
					</UnstyledButton>
				);
			})}
		</nav>
	);
}
