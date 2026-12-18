import { t } from "@lingui/core/macro";

export const exploreModeLabel = (mode: string) =>
	mode === "brainstorm"
		? t`Brainstorm ideas`
		: mode === "custom"
			? t`Custom`
			: t({ id: "dashboard.explore.mode.question", message: "One question" });
