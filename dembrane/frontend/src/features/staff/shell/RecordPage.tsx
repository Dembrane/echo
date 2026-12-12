import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Badge, Box, Button, Group, Stack, Text, Title } from "@mantine/core";
import { ArrowLeft, SidebarSimple } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { PageContainer } from "@/components/layout/PageContainer";

export interface RecordBreadcrumb {
	readonly label: ReactNode;
	readonly to?: string;
}

export interface RecordPageTab {
	readonly count?: number;
	readonly label: ReactNode;
	readonly panel?: ReactNode;
	readonly value: string;
}

export interface RecordPageProps {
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
	actions,
	activeTab: controlledTab,
	aside,
	asideTitle,
	backLabel,
	backTo,
	badges,
	breadcrumbs,
	children,
	defaultAsideCollapsed = true,
	defaultTab,
	healthStrip,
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
	const mainContent =
		activeTabEntry?.panel !== undefined ? activeTabEntry.panel : children;

	const hasActions = Boolean(
		primaryAction || secondaryActions || actions || aside,
	);

	return (
		<PageContainer width={width} density="tight">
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
										<Group key={key} gap="xs" wrap="nowrap">
											{index > 0 && (
												<Text size="sm" c="dimmed" aria-hidden="true">
													/
												</Text>
											)}
											{crumb.to && !isLast ? (
												<I18nLink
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
												</I18nLink>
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
						<Stack gap="xs">
							<Group gap="sm" wrap="wrap">
								<Title order={2}>{title}</Title>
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
							<Group gap="xs" wrap="wrap">
								{primaryAction}
								{secondaryActions}
								{actions}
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

				{healthStrip ? (
					<Box data-testid="record-health-strip">{healthStrip}</Box>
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
						{tabs.map((tab) => {
							const isActive = tab.value === resolvedTab;
							return (
								<button
									key={tab.value}
									type="button"
									role="tab"
									aria-selected={isActive}
									onClick={() => handleSelectTab(tab.value)}
									className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm transition-colors hover:bg-[var(--app-quiet)] focus-visible:outline-none"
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
						<div className="min-w-0 flex-1 lg:pr-6">{mainContent}</div>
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
					<div className="min-w-0">{mainContent}</div>
				)}
			</Stack>
		</PageContainer>
	);
};
