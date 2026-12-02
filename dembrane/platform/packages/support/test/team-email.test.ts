import { expect, test } from "bun:test";
import { warnUnsetTeamEmail } from "../src/reply-email";

test("on prod an unset team address is warned about at start; set, or off prod, nothing is said", () => {
  const lines: unknown[][] = [];
  const log = { warn: (...line: unknown[]) => void lines.push(line) };
  warnUnsetTeamEmail("prod", undefined, log);
  expect(lines).toEqual([
    [
      { signal: "support.team_email_unset" },
      expect.stringContaining("customer replies on unassigned support tickets email nobody"),
    ],
  ]);
  warnUnsetTeamEmail("prod", "team@dembrane.test", log);
  for (const env of ["staging", "preview", "local", "test"]) warnUnsetTeamEmail(env, null, log);
  expect(lines).toHaveLength(1);
});
