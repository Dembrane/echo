import { expect, test } from "bun:test";
import { NAMED_ACTIONS } from "@dembrane/audit";
import { ACTIVITY_ACTIONS, NOT_ACTIVITY_ACTIONS } from "../src/audio/activity";
import { addDays, amsterdamDay, idle } from "../src/audio/days";
import { renderNotice } from "../src/audio/email";

const PROJECT_WORK =
  /^(project|conversation|chat|report|tag|canvas|popcorn|presentation|analysis|map|verify|assistant)\./;

test("every audited action on a project is classed as activity or not", () => {
  const known = [...ACTIVITY_ACTIONS, ...NOT_ACTIVITY_ACTIONS];
  expect([...NAMED_ACTIONS].filter((a) => PROJECT_WORK.test(a) && !known.includes(a))).toEqual([]);
  expect(ACTIVITY_ACTIONS.filter((a) => NOT_ACTIVITY_ACTIONS.includes(a))).toEqual([]);
  expect(ACTIVITY_ACTIONS.filter((a) => !NAMED_ACTIONS.has(a))).toEqual([]);
});

test("30 days are calendar days in Amsterdam, summer and winter", () => {
  expect(amsterdamDay(new Date("2027-01-01T22:59:59Z"))).toBe("2027-01-01");
  expect(amsterdamDay(new Date("2027-01-01T23:00:00Z"))).toBe("2027-01-02");
  expect(amsterdamDay(new Date("2027-07-01T22:00:00Z"))).toBe("2027-07-02");
  expect(addDays("2027-03-27", 2)).toBe("2027-03-29");

  // Last active late on 1 January, Amsterdam: idle once 30 whole days have passed.
  const last = new Date("2027-01-01T22:30:00Z");
  expect(idle(last, new Date("2027-01-31T22:59:00Z"))).toBe(false);
  expect(idle(last, new Date("2027-01-31T23:00:00Z"))).toBe(true);
});

const projects = [
  {
    name: "Kade <noord>",
    url: "http://dashboard.test/w/w/projects/p/advanced",
    lastActive: new Date("2026-12-01T10:00:00Z"),
  },
];

test("the notice says the dates, what stays and how to keep the audio", () => {
  const m = renderNotice({ locale: "en-US", firstName: "Anne", deleteOn: "2027-02-04", projects });
  expect(m.subject).toBe(
    "We will delete the audio of your inactive dembrane projects on 4 February",
  );
  expect(m.text).toContain("have had no activity for 30 days");
  expect(m.text).toContain("Kade <noord>, last active on 1 December 2026");
  expect(m.text).toContain("We will delete the audio of these projects on 4 February 2027.");
  expect(m.text).toContain("Your transcripts, summaries and reports stay.");
  expect(m.text).toContain("Before 4 February, choose Keep audio");
  expect(m.text).not.toContain("Sorry");
  expect(m.html).toContain("Kade &lt;noord&gt;");
});

test("Dutch for Dutch readers, English for everyone else", () => {
  const of = (locale: string) =>
    renderNotice({ locale, firstName: "", deleteOn: "2027-02-04", projects });
  expect(of("nl-NL").subject).toBe(
    "We verwijderen de audio van je inactieve dembrane-projecten op 4 februari",
  );
  expect(of("nl-NL").text).toStartWith("Hoi,");
  expect(of("de-DE").text).toStartWith("Hi,");
});
