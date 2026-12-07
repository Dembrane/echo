import { expect, test } from "bun:test";
import { AGENT_TOOL_ACTIONS, NAMED_ACTIONS } from "@dembrane/audit";
import { TOOLS } from "../src/registry";

test("every tool's audit entry has a name with words", () => {
  const unnamed = TOOLS.map(
    (t) => AGENT_TOOL_ACTIONS[t.name] ?? `agent.${t.name.replace(/^dembrane_/, "")}`,
  ).filter((action) => !NAMED_ACTIONS.has(action));
  expect(unnamed).toEqual([]);
});
