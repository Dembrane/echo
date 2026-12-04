import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import type { AuditLogEntry } from "@/components/settings/hooks";

/** Dates follow the interface language; English keeps the browser's own regional order. */
export const dateLocale = () =>
	i18n.locale.startsWith("en") ? undefined : i18n.locale;

/** When an entry happened, to the second unless a shorter time is asked for. */
export const formatTimestamp = (
	value: string,
	timeStyle: "medium" | "short" = "medium",
) => {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return new Intl.DateTimeFormat(dateLocale(), {
		dateStyle: "medium",
		timeStyle,
	}).format(date);
};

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
