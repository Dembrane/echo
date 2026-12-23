import { plural } from "@lingui/core/macro";

/** A time-out length in the largest unit that says it exactly. */
export function sessionDuration(minutes: number): string {
	if (minutes >= 2880 && minutes % 1440 === 0) {
		const days = minutes / 1440;
		return plural(days, { one: "# day", other: "# days" });
	}
	if (minutes % 60 === 0) {
		const hours = minutes / 60;
		return plural(hours, { one: "# hour", other: "# hours" });
	}
	return plural(minutes, { one: "# minute", other: "# minutes" });
}
