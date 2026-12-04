import { Trans } from "@lingui/react/macro";
import { Title } from "@mantine/core";
import { CaretRightIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { AuditSummary } from "@/components/audit/AuditSummary";
import { I18nLink } from "@/components/common/i18nLink";
import { DeletionSummary } from "@/components/deletion/DeletionSummary";
import { SignInSummary } from "@/components/organisation/SignInSummary";
import { AccessSummary } from "@/components/roles/AccessSummary";
import { type SecurityTab, securityPath } from "./paths";
import classes from "./Security.module.css";

const Area = ({
	orgId,
	tab,
	title,
	children,
}: {
	orgId: string;
	tab: SecurityTab;
	title: ReactNode;
	children: ReactNode;
}) => (
	<section className={classes.area} data-testid={`security-area-${tab}`}>
		<I18nLink to={securityPath(orgId, tab)} className={classes.areaHead}>
			<Title order={2} size="h3">
				{title}
			</Title>
			<CaretRightIcon size={20} aria-hidden />
		</I18nLink>
		{children}
	</section>
);

/**
 * What is true now in each of the four areas, from the queries their tabs make. Each area
 * loads and fails on its own, so one that cannot be read leaves the others standing.
 */
export const SecurityOverview = ({ orgId }: { orgId: string }) => (
	<div className={classes.overview}>
		<Area orgId={orgId} tab="sign-in" title={<Trans>Sign-in</Trans>}>
			<SignInSummary orgId={orgId} />
		</Area>
		<Area orgId={orgId} tab="access" title={<Trans>Access report</Trans>}>
			<AccessSummary orgId={orgId} />
		</Area>
		<Area orgId={orgId} tab="audit-log" title={<Trans>Audit log</Trans>}>
			<AuditSummary orgId={orgId} />
		</Area>
		<Area orgId={orgId} tab="deleted-data" title={<Trans>Deleted data</Trans>}>
			<DeletionSummary orgId={orgId} />
		</Area>
	</div>
);
