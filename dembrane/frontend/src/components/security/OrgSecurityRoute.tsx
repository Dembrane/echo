import { t } from "@lingui/core/macro";
import { Skeleton, Text, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ShieldCheckIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { AuditLogsCard } from "@/components/audit/AuditLogsCard";
import { OrgDeletionPanel } from "@/components/deletion/DeletionPanels";
import { OrgSecurityPanel } from "@/components/organisation/OrgSecurityPanel";
import { AccessReportPanel } from "@/components/roles/AccessReportPanel";
import { OrganisationRolesPanel } from "@/components/roles/OrganisationRolesPanel";
import { useSecurityCatalog } from "./i18n";
import type { SecurityTab } from "./paths";
import classes from "./Security.module.css";
import { SecurityOverview } from "./SecurityOverview";

const Page = ({
	orgId,
	orgName,
	tab,
}: {
	orgId: string;
	orgName: string;
	tab: SecurityTab;
}) => {
	// Each page is named by what it is; the area's name is the overview's.
	const names: Record<SecurityTab, string> = {
		access: t`Access report`,
		"audit-log": t`Audit log`,
		"deleted-data": t`Deleted data`,
		overview: t`Security and privacy`,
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
	useDocumentTitle(`${names[tab]} | dembrane`);

	return (
		<div className={classes.page}>
			<Text size="sm" c="dimmed" data-testid="security-org">
				{orgName}
			</Text>
			<div className={classes.titleRow}>
				{tab === "overview" && (
					<span className={classes.tile} aria-hidden>
						<ShieldCheckIcon size={20} />
					</span>
				)}
				<Title order={1} size="h2" className={classes.title}>
					{names[tab]}
				</Title>
			</div>
			<div className={classes.panel}>{panels[tab]()}</div>
		</div>
	);
};

/**
 * Organisation settings > Security and privacy. Owners and admins only; the organisation
 * route gates it, names it and decides the page from the address. The pages are the
 * sidebar's rows (OrgSecurityView), so there is no tab row here.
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
