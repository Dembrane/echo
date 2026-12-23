import type { AccessRow } from "./api";

/** One person in the access report, with every place they reach. */
export interface ReportPerson {
	id: string;
	name: string;
	email: string;
	/** dembrane staff, named without an address. */
	support: boolean;
	/** In a workspace as an external, outside the organisation. */
	external: boolean;
	lastSignIn: string | null;
	/** The row that says how two-step stands; a support visit's rows say nothing. */
	twoStep: AccessRow | null;
	rows: AccessRow[];
}

/** The report's rows by person, in the order the server sorted them. */
export const groupByPerson = (rows: AccessRow[]): ReportPerson[] => {
	const byId = new Map<string, AccessRow[]>();
	for (const row of rows) {
		const own = byId.get(row.user_id);
		if (own) own.push(row);
		else byId.set(row.user_id, [row]);
	}
	return [...byId.values()].map((own) => ({
		email: own[0].email,
		external:
			!own.some((r) => r.access === "organisation") &&
			own.some((r) => r.access !== "support" && r.role === "external"),
		// A support visit's rows leave how the person signs in blank.
		id: own[0].user_id,
		lastSignIn: own.find((r) => r.last_sign_in_at)?.last_sign_in_at ?? null,
		name: own[0].name,
		rows: own,
		support: own.some((r) => r.dembrane_support),
		twoStep: own.find((r) => r.two_step_sign_in !== null) ?? null,
	}));
};

/** What the report counts: people, the workspaces they reach, externals and support visitors. */
export const accessSummary = (rows: AccessRow[]) => {
	const people = groupByPerson(rows);
	return {
		external: people.filter((p) => p.external),
		people,
		support: people.filter((p) => p.rows.some((r) => r.access === "support")),
		workspaces: new Set(rows.flatMap((r) => r.workspace_id ?? [])).size,
	};
};
