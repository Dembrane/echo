import { describe, it } from "vitest";

type Step = () => unknown | Promise<unknown>;
type Steps = Record<string, Step>;

// A small, strict subset of the Lunchbot feature format. Each scenario gets
// a fresh screen and its own API fixtures. An unrecognised line fails the run.
export function runFeature(source: string, steps: () => Steps) {
	const lines = source
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const title = lines.shift()?.match(/^Feature: (.+)$/)?.[1];
	if (!title || !lines.length) throw new Error("Missing feature or scenarios");
	const scenarios = new Map<string, string[]>();
	let current: string[] | undefined;
	let phase = "";
	for (const line of lines) {
		const name = line.match(/^Scenario: (.+)$/)?.[1];
		if (name) {
			if (scenarios.has(name)) throw new Error(`Duplicate scenario ${name}`);
			current = [];
			phase = "";
			scenarios.set(name, current);
			continue;
		}
		const step = /^(Given|When|Then|And) (.+)$/.exec(line);
		if (!current || !step) throw new Error(`Unknown line ${line}`);
		const verb = step[1] === "And" ? phase : step[1];
		if (
			!verb ||
			(!phase && verb !== "Given") ||
			(verb === "Given" && phase && phase !== "Given") ||
			(verb === "Then" && phase === "Given")
		)
			throw new Error(`Unexpected step ${line}`);
		phase = verb;
		current.push(`${verb} ${step[2]}`);
	}
	describe(title, () => {
		for (const [name, script] of scenarios) {
			if (!script.at(-1)?.startsWith("Then "))
				throw new Error(`Missing outcome for ${name}`);
			it(name, async () => {
				const actions = new Map(Object.entries(steps()));
				for (const step of script) {
					const action = actions.get(step);
					if (!action) throw new Error(`Undefined step ${step}`);
					try {
						await action();
					} catch (error) {
						if (error instanceof Error) {
							error.message = `${step}\n${error.message}`;
							throw error;
						}
						throw new Error(`${step}\n${String(error)}`);
					}
				}
			});
		}
	});
}
