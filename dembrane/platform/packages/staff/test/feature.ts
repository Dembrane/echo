export interface Scenario {
  readonly name: string;
  readonly steps: readonly { readonly phase: "Given" | "When" | "Then"; readonly text: string }[];
}

/** Allow an introduction, then Given / When / Then with And and repeated When / Then pairs. */
export function parseFeature(content: string): Scenario[] {
  const scenarios: { name: string; steps: Scenario["steps"][number][] }[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("Scenario:")) {
      const name = line.slice("Scenario:".length).trim();
      if (!name || scenarios.some((s) => s.name === name))
        throw new Error(`Invalid scenario: ${line}`);
      scenarios.push({ name, steps: [] });
      continue;
    }
    const scenario = scenarios.at(-1);
    if (!scenario) continue;
    const match = /^(Given|When|Then|And)\s+(.+)$/.exec(line);
    const previous = scenario.steps.at(-1)?.phase;
    const next = !previous ? "Given" : previous === "When" ? "Then" : "When";
    if (!match || (match[1] !== next && !(previous && match[1] === "And"))) {
      throw new Error(`${scenario.name}: unexpected step "${line}"`);
    }
    scenario.steps.push({ phase: match[1] === "And" ? previous! : next, text: match[2]! });
  }
  if (!scenarios.length) throw new Error("Missing scenarios");
  for (const s of scenarios) {
    if (s.steps.at(-1)?.phase !== "Then") throw new Error(`${s.name}: missing outcome`);
  }
  return scenarios;
}
