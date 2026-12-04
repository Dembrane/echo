import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Skeleton, Tabs, Text, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ShieldCheckIcon } from "@phosphor-icons/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { AuditLogsCard } from "@/components/audit/AuditLogsCard";
import { OrgDeletionPanel } from "@/components/deletion/DeletionPanels";
import { OrgSecurityPanel } from "@/components/organisation/OrgSecurityPanel";
import { AccessReportPanel } from "@/components/roles/AccessReportPanel";
import { OrganisationRolesPanel } from "@/components/roles/OrganisationRolesPanel";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useSecurityCatalog } from "./i18n";
import { SECURITY_TABS, type SecurityTab, securityPath } from "./paths";
import classes from "./Security.module.css";
import { SecurityOverview } from "./SecurityOverview";

/** The tab row scrolls on a narrow screen: the selected tab leads what is in view. */
const useSelectedTabInView = (tab: SecurityTab) => {
	const list = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const row = list.current;
		const first = row?.querySelector<HTMLElement>('[role="tab"]');
		const selected = row?.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
		if (row && first && selected)
			row.scrollLeft = selected.offsetLeft - first.offsetLeft;
	}, [tab]);
	return list;
};

const Page = ({
	orgId,
	orgName,
	tab,
}: {
	orgId: string;
	orgName: string;
	tab: SecurityTab;
}) => {
	const navigate = useI18nNavigate();
	const list = useSelectedTabInView(tab);
	useDocumentTitle(t`Security and privacy | dembrane`);
	const labels: Record<SecurityTab, string> = {
		access: t`Access report`,
		"audit-log": t`Audit log`,
		"deleted-data": t`Deleted data`,
		overview: t`Overview`,
		roles: t`Roles`,
		"sign-in": t`Sign-in`,
	};
	const panels: Record<SecurityTab, () => ReactNode> = {
		access: () => <AccessReportPanel orgId={orgId} />,
		"audit-log": () => <AuditLogsCard orgId={orgId} />,
		"deleted-data": () => <OrgDeletionPanel orgId={orgId} />,
		overview: () => <SecurityOverview orgId={orgId} />,
		roles: () => <OrganisationRolesPanel orgId={orgId} />,
		"sign-in": () => <OrgSecurityPanel orgId={orgId} />,
	};

	return (
		<div className={classes.page}>
			<Text size="sm" c="dimmed" data-testid="security-org">
				{orgName}
			</Text>
			<div className={classes.titleRow}>
				<span className={classes.tile} aria-hidden>
					<ShieldCheckIcon size={20} />
				</span>
				<Title order={1} size="h2" className={classes.title}>
					<Trans>Security and privacy</Trans>
				</Title>
			</div>
			<Tabs
				value={tab}
				onChange={(next) => {
					if (next) navigate(securityPath(orgId, next as SecurityTab));
				}}
				keepMounted={false}
				// Arrow keys move focus only; Enter or Space opens a tab, so arrowing
				// across the row does not push a history entry and load every tab.
				activateTabWithKeyboard={false}
			>
				<Tabs.List
					ref={list}
					className={classes.tabs}
					aria-label={t`Security and privacy`}
				>
					{SECURITY_TABS.map((key) => (
						<Tabs.Tab key={key} value={key} data-tab={key}>
							{labels[key]}
						</Tabs.Tab>
					))}
				</Tabs.List>
				{/* A panel for every tab, so each tab controls one that exists. Only the
				    selected one draws its content. */}
				{SECURITY_TABS.map((key) => (
					<Tabs.Panel key={key} value={key} className={classes.panel}>
						{key === tab && panels[key]()}
					</Tabs.Panel>
				))}
			</Tabs>
		</div>
	);
};

/**
 * Organisation settings > Security and privacy. Owners and admins only; the organisation
 * route gates it, names it and decides the tab from the address.
 */
export const OrgSecurityRoute = (props: {
	orgId: string;
	orgName: string;
	tab: SecurityTab;
}) =>
	useSecurityCatalog() ? (
		<Page {...props} />
	) : (
		<div className={classes.page}>
			<Skeleton height={120} />
		</div>
	);
