import { i18n } from "@lingui/core";
import { Trans } from "@lingui/react/macro";
import type { ObjectType } from "./api";

/** A moment in the interface language. */
export const formatDate = (iso: string) =>
	new Intl.DateTimeFormat(i18n.locale || undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(iso));

export const TypeName = ({ type }: { type: ObjectType }) =>
	type === "conversation" ? (
		<Trans>Conversation</Trans>
	) : type === "project" ? (
		<Trans>Project</Trans>
	) : (
		<Trans>Workspace</Trans>
	);
