import type { Codes } from "./types";

export const share_gate = {
  "share_gate.needs_org_admin": {
    action: "none",
    detail: "Only an organisation admin or owner can confirm or change the host name.",
    description:
      "Unlocking a project whose organisation name is unconfirmed, or changing the organisation name in the share gate, requires an organisation admin or owner.",
  },
} as const satisfies Codes<"share_gate">;
