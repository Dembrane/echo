import { expect, test } from "bun:test";
import { ticketSlackLine, ticketWebhookTicket } from "../src/notice";

test("pointer notice carries no customer text", () => {
  const w = ticketWebhookTicket(
    "pointer",
    { id: "t1", number: 1042, subject: "Jan de Vries data" },
    "Jan said X",
    "https://d/x",
  );
  expect(JSON.stringify(w)).not.toContain("Jan");
  expect(w).toMatchObject({ number: 1042, subject: "Ticket #1042", read_link: "https://d/x" });
  const s = ticketSlackLine("pointer", {
    orgName: "Acme",
    number: 1042,
    subject: "Jan de Vries data",
    email: "a@acme.eu",
    link: "https://d/x",
  });
  expect(s).not.toContain("Jan");
  expect(s).not.toContain("a@acme.eu");
  expect(s).toContain("#1042");
});
test("full notice keeps subject and message", () =>
  expect(
    ticketWebhookTicket("full", { id: "t1", number: 7, subject: "S" }, "B", "https://d/x"),
  ).toMatchObject({ subject: "S", message: "B" }));
test("full slack line matches the legacy line", () =>
  expect(
    ticketSlackLine("full", { orgName: "Acme", number: 1, subject: "S", email: null, link: "l" }),
  ).toBe(":speech_balloon: New question from Acme (a member): S"));
