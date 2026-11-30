import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const share_gate = {
	"share_gate.needs_org_admin": msg({
		id: "error.share_gate.needs_org_admin",
		message:
			"Only an organisation admin or owner can set or change the host name.",
	}),
} satisfies Messages<"share_gate">;
