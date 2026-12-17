import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Box, Button, Group, Stack, Text, Title } from "@mantine/core";
import {
	ArrowLeft,
	CaretDown,
	CaretUp,
	SidebarSimple,
} from "@phosphor-icons/react";
import type { ComponentType } from "react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link, type LinkProps, useSearchParams } from "react-router";
import { PageContainer } from "./PageContainer";
import styles from "./recordLayout.module.css";

export interface RecordBreadcrumb {
	readonly label: ReactNode;
	readonly to?: string;
}

export interface RecordPageTab {
	readonly hideAside?: boolean;
	readonly count?: number;
	readonly label: ReactNode;
	readonly panel?: ReactNode;
	readonly value: string;
}

export interface RecordPageProps {
	readonly breadcrumbLink?: ComponentType<LinkProps>;
	readonly actions?: ReactNode;
	readonly activeTab?: string;
	readonly aside?: ReactNode;
	readonly asideTitle?: ReactNode;
	readonly backLabel?: ReactNode;
	readonly backTo?: string;
	readonly badges?: ReactNode;
	readonly breadcrumbs?: readonly RecordBreadcrumb[];
	readonly children?: ReactNode;
	readonly defaultAsideCollapsed?: boolean;
	readonly defaultTab?: string;
	readonly healthStrip?: ReactNode;
	readonly summaryLabel?: ReactNode;
	readonly notice?: ReactNode;
	readonly onTabChange?: (value: string) => void;
	readonly primaryAction?: ReactNode;
	readonly secondaryActions?: ReactNode;
	readonly statusBadges?: ReactNode;
	readonly subtitle?: ReactNode;
	readonly syncTabToUrl?: boolean | string;
	readonly tabs?: readonly RecordPageTab[];
	readonly title: ReactNode;
	readonly width?: "sm" | "md" | "lg" | "xl" | "full";
}

export const RecordPage = ({
	breadcrumbLink: BreadcrumbLink = Link,
	actions,
	activeTab: controlledTab,
	aside: recordAside,
	asideTitle,
	backLabel,
	backTo,
	badges,
	breadcrumbs,
	children,
	defaultAsideCollapsed = true,
	defaultTab,
	healthStrip,
	summaryLabel,
	notice,
	onTabChange,
	primaryAction,
	secondaryActions,
	statusBadges,
	subtitle,
	syncTabToUrl = true,
	tabs,
	title,
	width = "xl",
}: RecordPageProps) => {
	const [searchParams, setSearchParams] = useSearchParams();
	const urlParamKey =
		typeof syncTabToUrl === "string"
			? syncTabToUrl
			: syncTabToUrl
				? "tab"
				: null;

	const firstTabValue = tabs?.[0]?.value ?? "";
	const initialTab = defaultTab ?? firstTabValue;
	const [internalTab, setInternalTab] = useState(initialTab);
	const [summaryOpen, setSummaryOpen] = useState(false);
	const sectionId = useId();
	const activeTabRef = useRef<HTMLButtonElement>(null);
	const [mobileAsideOpen, setMobileAsideOpen] = useState(
		!defaultAsideCollapsed,
	);

	const urlTabValue = urlParamKey ? searchParams.get(urlParamKey) : null;
	const validTabValues = new Set((tabs ?? []).map((tab) => tab.value));

	const resolvedTab =
		controlledTab !== undefined
			? controlledTab
			: urlTabValue && validTabValues.has(urlTabValue)
				? urlTabValue
				: validTabValues.has(internalTab)
					? internalTab
					: initialTab;

	useEffect(() => {
		const active = activeTabRef.current;
		const list = active?.parentElement;
		if (!list || !active || !resolvedTab) return;
		const { left, right } = active.getBoundingClientRect();
		const bounds = list.getBoundingClientRect();
		if (left < bounds.left) list.scrollLeft -= bounds.left - left;
		else if (right > bounds.right) list.scrollLeft += right - bounds.right;
	}, [resolvedTab]);

	const handleSelectTab = (nextValue: string) => {
		if (controlledTab === undefined) {
			setInternalTab(nextValue);
			if (urlParamKey) {
				const nextParams = new URLSearchParams(searchParams);
				if (nextValue === firstTabValue) {
					nextParams.delete(urlParamKey);
				} else {
					nextParams.set(urlParamKey, nextValue);
				}
				setSearchParams(nextParams, { replace: true });
			}
		}
		onTabChange?.(nextValue);
	};

	const resolvedBreadcrumbs: readonly RecordBreadcrumb[] =
		breadcrumbs ??
		(backTo && backLabel
			? [{ label: backLabel, to: backTo }, { label: title }]
			: backTo
				? [{ label: t`Back`, to: backTo }, { label: title }]
				: []);

	const activeTabEntry = tabs?.find((tab) => tab.value === resolvedTab);
	const aside = activeTabEntry?.hideAside ? undefined : recordAside;
	const mainContent =
		activeTabEntry?.panel !== undefined ? activeTabEntry.panel : children;
	const panel = activeTabEntry ? (
		<div
			role="tabpanel"
			id={`${sectionId}-panel`}
			aria-labelledby={`${sectionId}-tab-${resolvedTab}`}
		>
			{mainContent}
		</div>
	) : (
		mainContent
	);

	const hasActions = Boolean(
		primaryAction || secondaryActions || actions || aside || healthStrip,
	);

	return (
		<PageContainer width={width} density="tight" className={styles.page}>
			<Stack gap="lg">
				<Stack gap="sm">
					{resolvedBreadcrumbs.length > 0 && (
						<nav aria-label={t`Breadcrumbs`}>
							<Group gap="xs" wrap="wrap">
								{resolvedBreadcrumbs.map((crumb, index) => {
									const isFirst = index === 0;
									const isLast = index === resolvedBreadcrumbs.length - 1;
									const key = `${index}-${typeof crumb.label === "string" ? crumb.label : "crumb"}`;
									return (
										<Group
											key={key}
											gap="xs"
											wrap="nowrap"
											className={
												isLast && !isFirst ? styles.currentCrumb : undefined
											}
										>
											{index > 0 && (
												<Text size="sm" c="dimmed" aria-hidden="true">
													/
												</Text>
											)}
											{crumb.to && !isLast ? (
												<BreadcrumbLink
													to={crumb.to}
													className="inline-flex items-center gap-1 text-sm hover:underline"
													style={{ color: "var(--mantine-color-dimmed)" }}
												>
													{isFirst && (
														<ArrowLeft
															size={16}
															weight="light"
															aria-hidden="true"
														/>
													)}
													<span>{crumb.label}</span>
												</BreadcrumbLink>
											) : (
												<Text
													size="sm"
													c={isLast ? undefined : "dimmed"}
													aria-current={isLast ? "page" : undefined}
												>
													{crumb.label}
												</Text>
											)}
										</Group>
									);
								})}
							</Group>
						</nav>
					)}

					<Group align="flex-start" justify="space-between" gap="md">
						<Stack gap="xs" miw={0}>
							<Group gap="sm" wrap="wrap">
								<Title order={2} className={styles.heading}>
									{title}
								</Title>
								{badges}
								{statusBadges}
							</Group>
							{subtitle && (
								<Text size="sm" c="dimmed">
									{subtitle}
								</Text>
							)}
						</Stack>

						{hasActions && (
							<Group gap="xs" wrap="wrap" className={styles.controls}>
								{primaryAction}
								{secondaryActions}
								{actions}
								{healthStrip && (
									<Button
										hiddenFrom="sm"
										variant="outline"
										size="xs"
										aria-expanded={summaryOpen}
										aria-controls={`${sectionId}-summary`}
										rightSection={
											summaryOpen ? (
												<CaretUp size={14} />
											) : (
												<CaretDown size={14} />
											)
										}
										onClick={() => setSummaryOpen((open) => !open)}
									>
										{summaryLabel ?? <Trans>Summary</Trans>}
									</Button>
								)}
								{aside && (
									<Box className="lg:hidden">
										<Button
											variant="outline"
											size="xs"
											leftSection={<SidebarSimple size={16} weight="light" />}
											onClick={() => setMobileAsideOpen((open) => !open)}
											aria-expanded={mobileAsideOpen}
										>
											{mobileAsideOpen ? (
												<Trans>Hide context</Trans>
											) : (
												<Trans>Show context</Trans>
											)}
										</Button>
									</Box>
								)}
							</Group>
						)}
					</Group>
				</Stack>

				{notice}
				{healthStrip ? (
					<Box
						data-testid="record-health-strip"
						id={`${sectionId}-summary`}
						className={summaryOpen ? undefined : styles.collapsed}
					>
						{healthStrip}
					</Box>
				) : null}

				{tabs && tabs.length > 0 && (
					<div
						role="tablist"
						aria-label={t`Record sections`}
						className="flex overflow-x-auto"
						style={{
							borderBottom: "1px solid var(--mantine-color-default-border)",
						}}
					>
						{tabs.map((tab, index) => {
							const isActive = tab.value === resolvedTab;
							return (
								<button
									key={tab.value}
									type="button"
									role="tab"
									ref={isActive ? activeTabRef : undefined}
									tabIndex={isActive ? 0 : -1}
									id={`${sectionId}-tab-${tab.value}`}
									aria-controls={`${sectionId}-panel`}
									aria-selected={isActive}
									onKeyDown={(event) => {
										if (event.altKey || event.metaKey || event.ctrlKey) return;
										let next: number;
										switch (event.key) {
											case "ArrowRight":
												next = (index + 1) % tabs.length;
												break;
											case "ArrowLeft":
												next = (index + tabs.length - 1) % tabs.length;
												break;
											case "Home":
												next = 0;
												break;
											case "End":
												next = tabs.length - 1;
												break;
											default:
												return;
										}
										event.preventDefault();
										event.currentTarget.parentElement
											?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
											[next]?.focus();
										handleSelectTab(tabs[next].value);
									}}
									onClick={() => handleSelectTab(tab.value)}
									className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-[var(--app-quiet)]"
									style={{
										borderBottom: isActive
											? "1px solid var(--mantine-color-primary-filled)"
											: "1px solid transparent",
										color: isActive
											? "var(--mantine-color-primary-filled)"
											: "var(--mantine-color-text)",
										marginBottom: "calc(-1 * var(--app-stroke, 1px))",
									}}
								>
									<span>{isActive ? <b>{tab.label}</b> : tab.label}</span>
									{tab.count !== undefined && (
										<Badge
											size="xs"
											color={isActive ? "primary" : "gray"}
											variant="outline"
										>
											{tab.count}
										</Badge>
									)}
								</button>
							);
						})}
					</div>
				)}

				{aside ? (
					<div className="flex flex-col lg:flex-row lg:items-start">
						<div className="min-w-0 flex-1 lg:pr-6">{panel}</div>
						<aside
							aria-label={
								typeof asideTitle === "string" ? asideTitle : t`Record details`
							}
							data-testid="record-aside"
							className={`${
								mobileAsideOpen ? "block" : "hidden"
							} mt-6 w-full shrink-0 pt-6 lg:mt-0 lg:block lg:w-80 lg:pt-0 lg:pl-6`}
							style={{
								borderColor: "var(--mantine-color-default-border)",
							}}
						>
							<div
								className="border-t pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6"
								style={{
									borderColor: "var(--mantine-color-default-border)",
								}}
							>
								{asideTitle ? (
									<Stack gap="md">
										<Title order={5}>{asideTitle}</Title>
										{aside}
									</Stack>
								) : (
									aside
								)}
							</div>
						</aside>
					</div>
				) : (
					<div className="min-w-0">{panel}</div>
				)}
			</Stack>
		</PageContainer>
	);
};
