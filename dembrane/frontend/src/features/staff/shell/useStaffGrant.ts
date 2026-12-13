import { useV2Me } from "@/hooks/useV2Me";
import type { StaffPolicy } from "./navConfig";
import { tableForRecord } from "./workflowTables";

/** Navigation and controls reflect the current grants. The server independently
 * enforces access on every request. Ignore stale data if a refresh failed. */
export function useStaffPermissions(enabled = true) {
	const { data: me, isError } = useV2Me({ enabled });
	const active = me?.is_staff === true && !isError;
	const read = (...policies: StaffPolicy[]) =>
		active && policies.some((policy) => me.staff_policies?.includes(policy));
	const write = (...policies: StaffPolicy[]) =>
		active &&
		policies.some(
			(policy) =>
				me.staff_policies?.includes(policy) &&
				!me.staff_read_only?.includes(policy),
		);
	return {
		automations: read(
			"staff:automations",
			"staff:automations_run",
			"staff:audit",
		),
		canEditOwnProfile:
			active &&
			me.staff_policies?.some(
				(policy) => !me.staff_read_only?.includes(policy),
			) === true,
		read,
		viewerId: active ? me.directus_user_id : undefined,
		write,
	};
}

export function useStaffTableAccess(key: string, enabled = true) {
	const table = tableForRecord(key);
	const permissions = useStaffPermissions(enabled && Boolean(table));
	// Privacy and audit tools share a page with the compliance register, but
	// only account managers can read the register itself.
	const policies: readonly StaffPolicy[] =
		key === "compliance" ? ["staff:accounts"] : (table?.requiredPolicies ?? []);
	return {
		canSeed: permissions.write("staff:accounts"),
		read: permissions.read(...policies),
		write: permissions.write(...policies),
	};
}

export function useStaffGrant(policy: StaffPolicy) {
	const permissions = useStaffPermissions();
	const read = permissions.read(policy);
	return {
		read,
		viewerId: read ? permissions.viewerId : undefined,
		write: permissions.write(policy),
	};
}
