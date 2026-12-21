import { t } from "@lingui/core/macro";
import { Button, Popover } from "@mantine/core";
import { ListIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { Logo } from "@/components/common/Logo";
import type { ViewSpec } from "../contract/contract.gen";
import { useReportV2Catalog } from "../i18n";
import type { ViewId } from "../types";
import { MapViewSwitcher } from "./MapViewSwitcher";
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
	const renderViewSwitcher = (inMenu = false) => (
		<MapViewSwitcher
			views={views}
			viewId={viewId}
			inMenu={inMenu}
			onViewChange={(id) => {
				onViewChange(id);
				setMenuOpen(false);
			}}
		/>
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
							onClick={(event) => {
								// In WebKit a tap may leave focus on the page. Give Mantine
								// a trigger to restore when the menu closes.
								event.currentTarget.focus({ preventScroll: true });
								setMenuOpen((o) => !o);
							}}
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
