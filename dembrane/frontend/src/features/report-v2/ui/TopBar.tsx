import { t } from "@lingui/core/macro";
import { Button, Popover } from "@mantine/core";
import { ListIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Logo } from "@/components/common/Logo";
import type { ViewSpec } from "../contract/contract.gen";
import { useReportV2Catalog } from "../i18n";
import type { ViewId } from "../types";
import { viewLabel } from "./labels";
import classes from "./TopBar.module.css";

export interface TopBarProps {
	title: string;
	viewId: ViewId;
	views: readonly ViewSpec[];
	onViewChange: (viewId: ViewId) => void;
	portalHref?: string | null;
	topBarActions?: ReactNode;
}

export function TopBar({
	title,
	viewId,
	views,
	onViewChange,
	portalHref,
	topBarActions,
}: TopBarProps) {
	useReportV2Catalog();
	const [menuOpen, setMenuOpen] = useState(false);
	const viewListRef = useRef<HTMLElement | null>(null);

	// The open view stays in sight when the row of views scrolls.
	useEffect(() => {
		const active = viewListRef.current?.querySelector<HTMLElement>(
			`[data-view-id="${viewId}"]`,
		);
		active?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	}, [viewId]);

	const renderViewSwitcher = (inMenu = false) => (
		<nav
			aria-label={t`Views`}
			className={classes.layoutList}
			ref={inMenu ? undefined : viewListRef}
		>
			{views.map((view) => {
				const label = viewLabel(view);
				return (
					<button
						aria-pressed={viewId === view.id}
						className={classes.layoutButton}
						data-active={viewId === view.id}
						data-autofocus={inMenu && viewId === view.id ? true : undefined}
						data-testid={`report-v2-layout-${view.id}`}
						data-view-id={view.id}
						key={view.id}
						onClick={() => {
							onViewChange(view.id);
							setMenuOpen(false);
						}}
						title={label}
						type="button"
					>
						<span className={classes.layoutButtonLabel}>{label}</span>
					</button>
				);
			})}
		</nav>
	);

	const renderActions = () => (
		<div className={classes.actions}>
			{topBarActions}
			{portalHref ? (
				<Button
					component="a"
					data-testid="report-v2-add-voice"
					href={portalHref}
					target={window.self !== window.top ? "_blank" : undefined}
					rel="noopener noreferrer"
					size="sm"
					variant="filled"
				>
					{t`Add your voice`}
				</Button>
			) : null}
		</div>
	);

	return (
		<header className={classes.bar}>
			<div className={classes.left}>
				<span className={classes.brand} data-testid="report-v2-brand">
					<Logo alwaysDembrane h="24px" hideEnvBadge />
				</span>
				<span className={classes.title}>{title}</span>
			</div>

			<div className={classes.desktopOnly}>{renderActions()}</div>

			<div className={`${classes.controls} ${classes.desktopOnly}`}>
				{renderViewSwitcher()}
			</div>

			<div className={classes.mobileMenuTrigger}>
				<Popover
					onChange={setMenuOpen}
					opened={menuOpen}
					position="bottom-end"
					trapFocus
					returnFocus
				>
					<Popover.Target>
						<Button
							aria-expanded={menuOpen}
							data-testid="report-v2-mobile-menu"
							leftSection={<ListIcon size={16} />}
							onClick={() => setMenuOpen((o) => !o)}
							size="sm"
							variant="outline"
						>
							{t`Menu`}
						</Button>
					</Popover.Target>
					<Popover.Dropdown
						onKeyDown={(event) => {
							// Escape closes the menu without leaving the selected map item.
							if (event.key === "Escape") event.stopPropagation();
						}}
					>
						<div className={classes.mobileMenuBody}>
							<div className={classes.mobileSection}>
								<p className={classes.mobileLabel}>{t`View`}</p>
								{renderViewSwitcher(true)}
							</div>
							{topBarActions || portalHref ? (
								<div className={classes.mobileSection}>{renderActions()}</div>
							) : null}
						</div>
					</Popover.Dropdown>
				</Popover>
			</div>
		</header>
	);
}
