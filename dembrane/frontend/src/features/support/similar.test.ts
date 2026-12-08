import { describe, expect, it } from "vitest";
import { type OwnSubject, similarTickets } from "./similar";

const own = (
	number: number,
	subject: string,
	status: OwnSubject["status"] = "waiting_on_dembrane",
): OwnSubject => ({ id: `t-${number}`, number, status, subject });

describe("similarTickets", () => {
	it("ranks by shared words, newest on ties, three at most", () => {
		const tickets = [
			own(1, "Export of the survey fails"),
			own(2, "Survey export stops halfway"),
			own(3, "Export button greyed out"),
			own(4, "Export again"),
			own(5, "Invite a colleague"),
		];
		expect(
			similarTickets("Survey export fails", tickets).map((t) => t.number),
		).toEqual([1, 2, 4]);
	});

	it("nothing under 4 characters or without a shared 4+ letter word", () => {
		const tickets = [own(1, "PDF export fails"), own(2, "Map is off")];
		expect(similarTickets("pdf", tickets)).toEqual([]);
		expect(similarTickets("PDF map", tickets)).toEqual([]);
		expect(similarTickets("Seats and billing", tickets)).toEqual([]);
	});

	it("resolved ones are kept", () => {
		const done = own(7, "Export fails", "resolved");
		expect(similarTickets("export", [done])).toEqual([done]);
	});
});
