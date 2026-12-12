import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";

export interface StaffMemberManagedOrg {
	id: string;
	name: string;
	stage: string | null;
}

export interface StaffMemberRecord {
	app_user_id: string;
	directus_user_id: string | null;
	display_name: string;
	email: string;
	job_title: string | null;
	phone_number: string | null;
	cal_booking_url: string | null;
	bio: string | null;
	active_account_manager: boolean;
	policies: string[];
	managed_orgs: StaffMemberManagedOrg[];
	updated_at: string | null;
}

export interface StaffMembersListResponse {
	staff_members: StaffMemberRecord[];
}

export interface UpdateStaffMemberPayload {
	job_title?: string | null;
	phone_number?: string | null;
	cal_booking_url?: string | null;
	bio?: string | null;
	active_account_manager?: boolean;
}

export interface UpdateStaffMemberResponse {
	staff_member: StaffMemberRecord;
}

export const staffMemberKeys = {
	all: ["v2", "admin", "staff-members"] as const,
};

/** Validates that a booking URL is an https:// URL with a non-empty hostname. */
export function isValidHttpsUrl(value: string | null | undefined): boolean {
	const trimmed = value?.trim();
	if (!trimmed) return false;
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === "https:" && parsed.hostname.length > 0;
	} catch {
		return false;
	}
}

/** Normalises a phone number for use in a tel: URI while keeping display formatting intact. */
export function toTelHref(phone: string): string {
	return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

export function fetchStaffMembers(): Promise<StaffMembersListResponse> {
	return apiJson<StaffMembersListResponse>("/v2/admin/staff-members");
}

export function updateStaffMember(
	appUserId: string,
	payload: UpdateStaffMemberPayload,
): Promise<UpdateStaffMemberResponse> {
	return apiJson<UpdateStaffMemberResponse>(
		`/v2/admin/staff-members/${encodeURIComponent(appUserId)}`,
		{
			body: payload,
			method: "PATCH",
		},
	);
}

export function useStaffMembers(enabled = true) {
	return useQuery({
		enabled,
		queryFn: fetchStaffMembers,
		queryKey: staffMemberKeys.all,
		staleTime: 30_000,
	});
}

export function useUpdateStaffMember() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			appUserId,
			payload,
		}: {
			appUserId: string;
			payload: UpdateStaffMemberPayload;
		}) => updateStaffMember(appUserId, payload),
		onSuccess: (response) => {
			queryClient.setQueryData<StaffMembersListResponse>(
				staffMemberKeys.all,
				(current) => {
					if (!current) return current;
					return {
						staff_members: current.staff_members.map((member) =>
							member.app_user_id === response.staff_member.app_user_id
								? response.staff_member
								: member,
						),
					};
				},
			);
			void queryClient.invalidateQueries({ queryKey: staffMemberKeys.all });
		},
	});
}
