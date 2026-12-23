import type { Codes } from "./types";

/** The limits an organisation sets on how long its people stay signed in. */
export const session = {
  "session.timed_out": {
    action: "sign_in",
    detail: "Signed out after a time-out",
    params: ["reason"],
    description:
      "The session passed a limit an organisation sets and was ended; reason is idle or absolute.",
  },
} as const satisfies Codes<"session">;
