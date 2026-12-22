import { plural, t } from "@lingui/core/macro";
import { Text } from "@mantine/core";
import { permissionGroups } from "@/components/roles/permissions";
import type {
	AuditLogChange,
	AuditLogEntry,
} from "@/components/settings/hooks/useAuditLogsQuery";
import { sessionDuration } from "@/components/timeouts/sessionDuration";

type Value = AuditLogChange["from"];

const fieldName = (field: string) =>
	({
		absolute_minutes: t`Maximum session length`,
		audit_hold_until: t`Audit log held until`,
		audit_months: t`Audit log kept`,
		client_id: t`Application ID`,
		deletion_log_detail: t`What the deletion log keeps`,
		email_domain: t`Email domain`,
		grace_days: t`Restore window`,
		idle_minutes: t`Idle timeout`,
		microsoft_counts: t`Microsoft counts as the second step`,
		microsoft_required: t`Microsoft sign-in required`,
		owners_keep_password: t`Owners can use a password`,
		permissions: t`Permissions`,
		role: t`Role`,
		role_name: t`Role name`,
		tenant_id: t`Microsoft tenant`,
		two_step_required: t`Two-step sign-in required`,
		two_step_skips: t`Skips allowed`,
	})[field] ?? field;

/** The built-in roles by name; a custom role already goes by its own. */
const roleName = (role: string) =>
	({
		admin: t`Admin`,
		billing: t`Billing`,
		external: t`External`,
		member: t`Member`,
		observer: t`Observer`,
		owner: t`Owner`,
	})[role] ?? role;

const logDetail = (mode: string) =>
	({
		anonymise: t`Also creation date, length, language and project ID`,
		delete: t`Only ID, type, dates and who deleted it`,
		keep: t`Also the title, which can contain a name`,
	})[mode] ?? mode;

const text = (field: string, value: Value): string => {
	if (value === null)
		return field === "idle_minutes" || field === "absolute_minutes"
			? t`Off`
			: t`None`;
	if (typeof value === "boolean") return value ? t`Yes` : t`No`;
	if (typeof value === "number") {
		if (field === "idle_minutes" || field === "absolute_minutes")
			return sessionDuration(value);
		if (field === "grace_days")
			return plural(value, { one: "# day", other: "# days" });
		if (field === "audit_months")
			return plural(value, { one: "# month", other: "# months" });
		return String(value);
	}
	if (field === "role") return roleName(String(value));
	if (field === "deletion_log_detail") return logDetail(String(value));
	return String(value);
};

const permissions = (from: Value, to: Value): string[] => {
	const names = new Map(
		permissionGroups().flatMap((g) =>
			g.permissions.map((p) => [p.key, p.label] as const),
		),
	);
	const list = (v: Value) => (Array.isArray(v) ? (v as string[]) : []);
	const named = (keys: string[]) =>
		keys.map((k) => names.get(k) ?? k).join(", ");
	const added = list(to).filter((k) => !list(from).includes(k));
	const removed = list(from).filter((k) => !list(to).includes(k));
	return [
		...(added.length ? [t`Added: ${named(added)}`] : []),
		...(removed.length ? [t`Removed: ${named(removed)}`] : []),
	];
};

const lines = ({ field, from, to }: AuditLogChange): string[] => {
	if (field === "permissions") return permissions(from, to);
	const name = fieldName(field);
	// Something made or removed has one value to show.
	if (field === "role_name" || field === "email_domain")
		if (from === null || to === null)
			return [`${name}: ${text(field, from ?? to)}`];
	// In words: the arrow sign is missing from some phones' fonts.
	const before = text(field, from);
	const after = text(field, to);
	return [t`${name}: ${before} to ${after}`];
};

/** What a change of settings was and is, under the action that made it. */
export const Changes = ({ entry }: { entry: AuditLogEntry }) =>
	(entry.changes ?? []).flatMap(lines).map((line) => (
		<Text key={line} size="xs" c="dimmed" className="break-words">
			{line}
		</Text>
	));
