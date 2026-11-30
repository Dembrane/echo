import type { AiHistoryLine, AiJob, AiProvider } from "./hooks";

/** One entry of the change log: what a job had before a change and after it. */
export interface LogEntry {
	at: string;
	job: AiJob;
	/** "default": the provider the job uses changed. "enabled": the ones it may use did. */
	kind: "default" | "enabled";
	from: AiProvider[];
	to: AiProvider[];
	request_at: string | null;
	by?: string | null;
}

/**
 * The history's lines as log entries, newest first. A line names the one provider a change
 * touched; what was there before is worked back from the account's current setting, change by
 * change. A default with nothing older than it replaced the deployment's own default.
 */
export const logEntries = (
	history: readonly AiHistoryLine[],
	now: {
		enabled: Record<AiJob, AiProvider[]>;
		environment_default?: AiProvider | undefined;
	},
): LogEntry[] => {
	const lines = [...history].sort((a, b) => b.at.localeCompare(a.at));
	const enabled: Record<AiJob, AiProvider[]> = {
		analysis: [...now.enabled.analysis],
		transcription: [...now.enabled.transcription],
	};
	const out: LogEntry[] = [];
	const done = new Set<string>();
	lines.forEach((line, i) => {
		const { at, job, request_at, by } = line;
		const base = { at, job, request_at, ...(by === undefined ? {} : { by }) };
		if (line.kind === "default") {
			const older = lines
				.slice(i + 1)
				.find((l) => l.kind === "default" && l.job === job);
			const was = older?.provider ?? now.environment_default;
			out.push({
				...base,
				from: was && was !== line.provider ? [was] : [],
				kind: "default",
				to: [line.provider],
			});
			return;
		}
		// One change can add and remove several providers of a job: they make one entry.
		const key = `${at}-${job}`;
		if (done.has(key)) return;
		done.add(key);
		const own = lines.filter(
			(l) => l.at === at && l.job === job && l.kind !== "default",
		);
		const added = own
			.filter((l) => l.kind === "enabled")
			.map((l) => l.provider);
		const removed = own
			.filter((l) => l.kind === "disabled")
			.map((l) => l.provider);
		const to = [...enabled[job]];
		const from = [...to.filter((p) => !added.includes(p)), ...removed];
		enabled[job] = from;
		out.push({ ...base, from, kind: "enabled", to });
	});
	return out;
};
