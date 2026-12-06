import { Trans } from "@lingui/react/macro";
import {
	ClockCounterClockwiseIcon,
	EyeIcon,
	type Icon,
	IdentificationBadgeIcon,
	ShieldCheckIcon,
	SignInIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import {
	SECURITY_TABS,
	type SecurityTab,
	securityPath,
} from "@/components/security/paths";
import { useV2Me } from "@/hooks/useV2Me";
import { BackButton } from "../../primitives/BackButton";
import { NavItem } from "../../primitives/NavItem";
import { OrgSettingsView } from "./OrgSettingsView";

const PAGES: Record<SecurityTab, { label: ReactNode; icon: Icon }> = {
	access: { icon: EyeIcon, label: <Trans>Access report</Trans> },
	"audit-log": {
		icon: ClockCounterClockwiseIcon,
		label: <Trans>Audit log</Trans>,
	},
	"deleted-data": { icon: TrashIcon, label: <Trans>Deleted data</Trans> },
	overview: { icon: ShieldCheckIcon, label: <Trans>Overview</Trans> },
	roles: { icon: IdentificationBadgeIcon, label: <Trans>Roles</Trans> },
	"sign-in": { icon: SignInIcon, label: <Trans>Sign-in</Trans> },
};

/**
 * Security and privacy's own menu, pushed from the organisation's settings like the
 * workspace's: the area's pages are its rows, so the page itself has no tabs.
 */
export const OrgSecurityView = () => {
	const { orgId: routeOrgId, organisationId } = useParams<{
		orgId?: string;
		organisationId?: string;
	}>();
	const orgId = routeOrgId ?? organisationId;
	const { data: me } = useV2Me();
	const role = me?.orgs.find((o) => o.id === orgId)?.role;
	if (!orgId) return null;
	// The area is for owners and admins; the route sends anyone else to Members, so
	// their sidebar stays the settings' one.
	if (role !== "owner" && role !== "admin") return <OrgSettingsView />;

	return (
		<nav className="flex h-full flex-col gap-0.5 p-1.5">
			<BackButton
				to={`/o/${orgId}/settings/general`}
				label={<Trans>Security and privacy</Trans>}
				center
			/>
			{SECURITY_TABS.map((section) => (
				<NavItem
					key={section}
					to={securityPath(orgId, section)}
					label={PAGES[section].label}
					icon={PAGES[section].icon}
				/>
			))}
		</nav>
	);
};
