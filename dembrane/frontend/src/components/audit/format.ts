import { t } from "@lingui/core/macro";
import type { AuditLogEntry } from "@/components/settings/hooks";

export const resultLabel = (result: AuditLogEntry["result"]) =>
	result === "ok" ? t`Succeeded` : result === "denied" ? t`Refused` : t`Failed`;

/** Who acted: the address or name given, otherwise what kind of caller it was. */
export const actorLabel = ({ actor }: AuditLogEntry) => {
	if (actor.email) return actor.email;
	if (actor.name) return actor.name;
	if (actor.kind === "participant") return t`Participant`;
	if (actor.kind === "system") return t`System`;
	return t`Unknown`;
};
