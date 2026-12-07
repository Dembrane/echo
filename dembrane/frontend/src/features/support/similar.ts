import type { TicketStatus } from "./api";

/** One of the person's own tickets, as the new-ticket form compares a subject with them. */
export interface OwnSubject {
	id: string;
	number: number;
	subject: string;
	status: TicketStatus;
}

const MIN_SUBJECT = 4;
const MIN_WORD = 4;

const wordsOf = (s: string) =>
	new Set(
		s
			.toLowerCase()
			.split(/[^\p{L}]+/u)
			.filter((w) => w.length >= MIN_WORD),
	);

/** Tickets sharing a 4+ letter word with the subject: most shared words first, then newest. */
export function similarTickets(
	subject: string,
	tickets: readonly OwnSubject[],
	limit = 3,
): OwnSubject[] {
	if (subject.trim().length < MIN_SUBJECT) return [];
	const want = wordsOf(subject);
	if (!want.size) return [];
	return tickets
		.map((t) => ({
			shared: [...wordsOf(t.subject)].filter((w) => want.has(w)).length,
			t,
		}))
		.filter((x) => x.shared > 0)
		.sort((a, b) => b.shared - a.shared || b.t.number - a.t.number)
		.slice(0, limit)
		.map((x) => x.t);
}
