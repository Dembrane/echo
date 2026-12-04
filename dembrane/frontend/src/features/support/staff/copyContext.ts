import { t } from "@lingui/core/macro";
import { categoryLabel } from "../labels";
import type { StaffTicket } from "./api";
import {
	appPath,
	requesterLabel,
	staffAuthorLabel,
	staffSourceLabel,
	staffStatusLabel,
} from "./labels";
import { pinErrors, placeLinks, trailRuns, visitLabel } from "./trail";

type Input = {
	ticket: StaffTicket;
	link: string;
	attachment: (url: string) => string;
	when: (iso: string) => string;
};

const fact = (label: string, value: string | null | undefined) =>
	value ? [`- ${label}: ${value}`] : [];

/** The whole ticket as one markdown document for an assistant: facts only, no instruction. */
export function ticketContext({
	ticket,
	link,
	attachment,
	when,
}: Input): string {
	const internal = ticket.scope === "internal";
	const out: string[] = [
		`# ${t`Ticket`} #${ticket.number}: ${ticket.subject}`,
		"",
		...fact(t`Status`, staffStatusLabel(ticket)),
		...fact(
			t`Category`,
			ticket.category ? categoryLabel(ticket.category) : t`Not set`,
		),
		...fact(t`Assignee`, ticket.assignee_name ?? t`Unassigned`),
		...fact(t`Source`, staffSourceLabel(ticket.source)),
		...fact(t`Opened`, when(ticket.created_at)),
		...fact(t`Link`, link),
		"",
		`## ${t`Customer`}`,
		"",
		...(internal
			? [t`Internal ticket, no customer sees it.`]
			: [
					...fact(t`Name`, requesterLabel(ticket)),
					...fact(t`Email`, ticket.requester_email),
					...fact(t`Organisation`, ticket.org_name),
					...fact(t`Workspace`, ticket.workspace_name),
				]),
		"",
		`## ${t`Conversation`}`,
	];
	for (const m of ticket.messages) {
		const note = m.visibility === "internal_note";
		out.push(
			"",
			`### ${staffAuthorLabel(m)}, ${when(m.created_at)}`,
			"",
			note ? `[${t`Internal note`}] ${m.body}` : m.body,
			...m.attachments.map((a) => `[${a.filename}](${attachment(a.url)})`),
		);
	}
	out.push("", `## ${t`Context`}`, "", ...contextLines(ticket, when));
	return `${out.join("\n")}\n`;
}

function contextLines(
	ticket: StaffTicket,
	when: (iso: string) => string,
): string[] {
	const lines: string[] = [];
	const errorText = (e: { code: string; at: string }) => {
		const code = e.code;
		const time = when(e.at);
		return t`${code} at ${time}`;
	};
	if (ticket.about) {
		const about = placeLinks(ticket.about.crumbs, ticket.about.path)
			.map((l) => l.label)
			.join(" › ");
		lines.push(...fact(t`About`, about || ticket.about.path));
	}
	const trail = ticket.trail;
	if (trail?.pages.length || trail?.errors.length) {
		const { pinned, loose } = pinErrors(trail.pages, trail.errors);
		lines.push(`- ${t`Trail`}:`);
		for (const r of trailRuns(trail.pages)) {
			const place = visitLabel(r.page);
			const time = when(r.page.at);
			const count = r.count;
			lines.push(
				r.count > 1
					? `  - ${t`${place} ×${count}, first at ${time}`}`
					: `  - ${t`${place}, at ${time}`}`,
			);
			for (const e of pinned.slice(r.first, r.last + 1).flat())
				lines.push(`    - ${t`Error`} ${errorText(e)}`);
		}
		for (const e of loose)
			lines.push(
				`  - ${appPath(e.path) ?? e.path}: ${t`Error`} ${errorText(e)}`,
			);
		const raised = when(ticket.created_at);
		lines.push(`  - ${t`Raised this ticket at ${raised}`}`);
	} else {
		const came = placeLinks(ticket.came_from, ticket.page_url)
			.map((l) => l.label)
			.join(" › ");
		lines.push(...fact(t`Came from`, came));
	}
	const c = ticket.client;
	lines.push(
		...fact(t`Browser`, c?.browser),
		...fact(t`Language`, c?.locale),
		...fact(t`Screen`, c?.viewport),
	);
	// The trail pins its own errors; the single last error is the fallback.
	if (c?.last_error && !trail?.errors.length)
		lines.push(...fact(t`Last error`, errorText(c.last_error)));
	lines.push(
		...fact(t`MCP client`, ticket.mcp_client),
		...fact(t`Assistant's note`, ticket.page_context),
	);
	return lines.length ? lines : [t`Nothing recorded for this ticket.`];
}
