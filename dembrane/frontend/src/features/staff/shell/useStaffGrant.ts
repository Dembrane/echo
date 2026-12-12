import { useV2Me } from "@/hooks/useV2Me";
import type { StaffPolicy } from "./navConfig";

/** Hides privileged controls when the viewer has a read-only grant. Every request
 * is still authorised against the current grants on the server. */
export function useStaffGrant(policy: StaffPolicy) {
	const { data: me } = useV2Me();
	const read =
		me?.is_staff === true && me.staff_policies?.includes(policy) === true;
	return {
		read,
		viewerId: read ? me?.directus_user_id : undefined,
		write: read && !me?.staff_read_only?.includes(policy),
	};
}
