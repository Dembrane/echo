import { Trans } from "@lingui/react/macro";
import {
	ChartLineIcon,
	CreditCardIcon,
	GearIcon,
	ListChecksIcon,
	LockKeyIcon,
	PlugsConnectedIcon,
	ShieldCheckIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import { useParams } from "react-router";
import { useV2Me } from "@/hooks/useV2Me";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";

export const OrgSettingsView = () => {
	const { orgId: routeOrgId, organisationId } = useParams<{
		orgId?: string;
		organisationId?: string;
	}>();
	const orgId = routeOrgId ?? organisationId;
	const { data: me } = useV2Me();
	// Mirror OrganisationRoute's `canSeeFinancials`; others get bounced off
	// Usage/Billing to the Members panel, so don't offer those items.
	const role = me?.orgs.find((o) => o.id === orgId)?.role;
	const isAdmin = role === "owner" || role === "admin";
	const canSeeFinancials = isAdmin || role === "billing";
	if (!orgId) return null;

	return (
		<nav className="flex h-full flex-col gap-0.5 p-1.5">
			<BackButton
				to={`/o/${orgId}/overview`}
				label={<Trans>Settings</Trans>}
				center
			/>
			<NavItem
				to={`/o/${orgId}/settings/general`}
				label={<Trans>General</Trans>}
				icon={GearIcon}
			/>
			{isAdmin && (
				<NavItem
					to={`/o/${orgId}/settings/roles`}
					label={<Trans>Roles</Trans>}
					icon={ShieldCheckIcon}
				/>
			)}
			{isAdmin && (
				<NavItem
					to={`/o/${orgId}/settings/access-report`}
					label={<Trans>Access report</Trans>}
					icon={ListChecksIcon}
				/>
			)}
			{canSeeFinancials && (
				<NavItem
					to={`/o/${orgId}/settings/usage`}
					label={<Trans>Usage</Trans>}
					icon={ChartLineIcon}
				/>
			)}
			{canSeeFinancials && (
				<NavItem
					to={`/o/${orgId}/settings/billing`}
					label={<Trans>Billing</Trans>}
					icon={CreditCardIcon}
				/>
			)}
			{isAdmin && (
				<NavItem
					to={`/o/${orgId}/settings/agents`}
					label={<Trans>MCP access</Trans>}
					icon={PlugsConnectedIcon}
				/>
			)}
			{isAdmin && (
				<NavItem
					to={`/o/${orgId}/settings/deletion`}
					label={<Trans>Deleted data</Trans>}
					icon={TrashIcon}
				/>
			)}
			{isAdmin && (
				<NavItem
					to={`/o/${orgId}/settings/security`}
					label={<Trans>Sign-in and security</Trans>}
					icon={LockKeyIcon}
				/>
			)}
		</nav>
	);
};
