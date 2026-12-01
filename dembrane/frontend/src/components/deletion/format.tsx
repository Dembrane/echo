import { Trans } from "@lingui/react/macro";
import { format } from "date-fns";
import type { ObjectType } from "./api";

export const formatDate = (iso: string) => format(new Date(iso), "PPp");

export const TypeName = ({ type }: { type: ObjectType }) =>
	type === "conversation" ? (
		<Trans>Conversation</Trans>
	) : type === "project" ? (
		<Trans>Project</Trans>
	) : (
		<Trans>Workspace</Trans>
	);
