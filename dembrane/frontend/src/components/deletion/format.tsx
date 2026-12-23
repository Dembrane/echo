import { Trans } from "@lingui/react/macro";
import type { ObjectType } from "./api";

export const TypeName = ({ type }: { type: ObjectType }) =>
	type === "conversation" ? (
		<Trans>Conversation</Trans>
	) : type === "project" ? (
		<Trans>Project</Trans>
	) : (
		<Trans>Workspace</Trans>
	);
