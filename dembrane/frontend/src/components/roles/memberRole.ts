/**
 * A member's role as one picker value: a built-in role's name, or `custom:<id>` for one of
 * the organisation's own.
 */
const CUSTOM = "custom:";

export const customRoleValue = (id: string) => `${CUSTOM}${id}`;

export const memberRoleValue = (member: {
	role: string;
	custom_role?: { id: string } | null;
}) =>
	member.custom_role ? customRoleValue(member.custom_role.id) : member.role;

/** The body the member routes take for a picker value. */
export const roleChange = (value: string) =>
	value.startsWith(CUSTOM)
		? { custom_role_id: value.slice(CUSTOM.length) }
		: { role: value };
