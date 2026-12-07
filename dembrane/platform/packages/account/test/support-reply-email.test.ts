import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { assetPath } from "@dembrane/core";
import { catalogEntries, LOCALES } from "@dembrane/i18n";
import { render, subjectOf } from "../src/emails";

const URL = "https://dash.test/en-US/support/t-1";
const NO_REPLY = "Replies to this email are not read. Reply on dembrane instead.";
const reply = (data: Record<string, string> = {}) =>
  ({
    template: "support_reply",
    data: {
      content: "full",
      ticket_number: "12",
      ticket_url: URL,
      resolved: "no",
      subject: "Export fails",
      message: "Line one\n<b>two</b> & three",
      first_name: "Ada",
      author_name: "Sam",
      ...data,
    },
  }) as const;
const pointer = {
  template: "support_reply",
  data: {
    content: "pointer",
    ticket_number: "12",
    ticket_url: URL,
    resolved: "no",
    first_name: "Ada",
  },
} as const;
const opened = (data: Record<string, string> = {}) =>
  ({
    template: "support_opened",
    data: { ...reply().data, message: "We saw your export fail", ...data },
  }) as const;

test("a staff reply email quotes the reply, names who wrote it and links the thread", () => {
  expect(subjectOf(reply())).toBe("We replied to your ticket #12: Export fails");
  const { html, text } = render(reply());
  expect(text).toBe(
    `We replied to your ticket #12\n\nHi Ada,\n\nSam from dembrane replied:\n\nLine one\n<b>two</b> & three\n\nView and reply:\nhttps://dash.test/en-US/support/t-1\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(html).toContain("Line one<br>&lt;b&gt;two&lt;/b&gt; &amp; three");
  expect(html).not.toContain("<b>two</b>");
  expect(html).toContain('href="https://dash.test/en-US/support/t-1"');
  expect(html).toContain(">View and reply</a>");
  expect(html).toContain(NO_REPLY);
  expect(html).not.toContain("We marked this ticket as solved");
});

test("reply and resolve adds the solved line", () => {
  const { html, text } = render(reply({ resolved: "yes" }));
  const solved = "We marked this ticket as solved. Reply on dembrane if you still need help.";
  expect(html).toContain(solved);
  expect(text).toContain(`three\n\n${solved}\n\nView and reply:`);
});

test("without names the greeting stands alone and the team replies", () => {
  const { text } = render(reply({ first_name: "", author_name: "" }));
  expect(text).toStartWith(
    "We replied to your ticket #12\n\nHi,\n\nThe dembrane team replied:\n\n",
  );
  const { first_name: _, author_name: __, ...bare } = reply().data;
  expect(render({ template: "support_reply", data: bare }).text).toContain(
    "Hi,\n\nThe dembrane team replied:",
  );
});

test("a long reply is cut with a link to the rest, and a long subject is shortened", () => {
  const long = `${"word ".repeat(400)}TAIL`;
  const { html, text } = render(reply({ message: long }));
  expect(text).not.toContain("TAIL");
  expect(html).not.toContain("TAIL");
  const quoted = text.split("Sam from dembrane replied:\n\n")[1]?.split("\n\n")[0] ?? "";
  expect(quoted).toEndWith("word...");
  expect(quoted.length).toBeGreaterThan(1400);
  expect(quoted.length).toBeLessThanOrEqual(1503);
  expect(text).toContain("Read the rest on dembrane:\nhttps://dash.test/en-US/support/t-1");
  expect(html).toContain(`href="${URL}"`);
  expect(html).toContain(">Read the rest on dembrane</a>");

  const subject = subjectOf(reply({ subject: "S".repeat(200) })) ?? "";
  expect(subject).toStartWith("We replied to your ticket #12: SSS");
  expect(subject).toEndWith("S...");
  expect(subject.length).toBeLessThan(130);
});

test("a subject with line breaks or control characters reaches the Subject line as one line", () => {
  const messy = reply({ subject: "Export\r\nfails\u0007\tagain now " });
  expect(subjectOf(messy)).toBe("We replied to your ticket #12: Export fails again now");
  expect(render(messy).html).toContain(
    "<title>We replied to your ticket #12: Export fails again now</title>",
  );
});

test("the pointer email carries no ticket text", () => {
  expect(subjectOf(pointer)).toBe("You have a reply on your ticket #12");
  const { html, text } = render(pointer);
  expect(text).toBe(
    `We replied to your ticket #12\n\nHi Ada,\n\nYou have a new reply from dembrane on ticket #12.\n\nView and reply:\nhttps://dash.test/en-US/support/t-1\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(html).toContain('href="https://dash.test/en-US/support/t-1"');
  const solved = render({ ...pointer, data: { ...pointer.data, resolved: "yes" } }).text;
  expect(solved).toContain(
    "ticket #12.\n\nWe marked this ticket as solved. Reply on dembrane if you still need help.",
  );
});

test("a ticket staff open for a customer says so and quotes what staff wrote", () => {
  expect(subjectOf(opened())).toBe("We opened ticket #12 for you: Export fails");
  expect(render(opened()).text).toBe(
    `We opened a ticket for you: #12\n\nHi Ada,\n\nSam from dembrane wrote:\n\nWe saw your export fail\n\nView and reply:\nhttps://dash.test/en-US/support/t-1\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(render(opened({ author_name: "" })).text).toContain("The dembrane team wrote:");

  const hidden = { template: "support_opened", data: pointer.data } as const;
  expect(subjectOf(hidden)).toBe("dembrane opened a ticket for you: #12");
  expect(render(hidden).text).toBe(
    `dembrane opened a ticket for you: #12\n\nHi Ada,\n\nYou have a new message from dembrane on ticket #12.\n\nView and reply:\nhttps://dash.test/en-US/support/t-1\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
});

test("the reply email speaks Dutch from the Dutch catalog", () => {
  const nl = render(reply({ ticket_url: "https://dash.test/nl-NL/support/t-1" }), "nl");
  expect(nl.html).toContain('<html lang="nl-NL">');
  expect(nl.html).toContain('href="https://dash.test/nl-NL/support/t-1"');
  expect(nl.html).toContain("Line one<br>&lt;b&gt;two&lt;/b&gt; &amp; three");
  expect(nl.text).not.toContain("View and reply");
  expect(nl.text).toEndWith("\n\nHet dembrane-team\n");
});

const words = (locale: string) =>
  catalogEntries(readFileSync(assetPath("i18n", "locales", `${locale}.po`), "utf8"));
const replyId = (k: string) => `email.support_reply.${k}`;
const openedId = (k: string) => `email.support_opened.${k}`;

test("the support emails have their own words in every language, with no em dash", () => {
  const ids = [
    ...[
      "subject",
      "subject_pointer",
      "heading",
      "greeting",
      "greeting_anonymous",
      "replied",
      "team_replied",
      "pointer",
      "read_rest",
      "read_rest_text",
      "resolved",
      "cta",
      "text_cta",
      "no_reply",
    ].map(replyId),
    ...["subject", "subject_pointer", "heading", "wrote", "team_wrote", "pointer"].map(openedId),
  ];
  const english = words("en-US");
  const sentences = [
    ...["replied", "pointer", "resolved", "no_reply", "cta"].map(replyId),
    ...["heading", "wrote", "pointer"].map(openedId),
  ];
  const emDash = String.fromCharCode(0x2014);
  for (const locale of LOCALES)
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toContain(emDash);
      if (locale !== "en-US" && sentences.includes(id))
        expect(text, `${locale} ${id}`).not.toBe(english.get(id));
    }
});

test("the team that answers is named the way it signs, in every language", () => {
  for (const locale of LOCALES) {
    const w = words(locale);
    const signoff = w.get("email.common.signoff") as string;
    for (const id of [replyId("team_replied"), openedId("team_wrote")])
      expect(w.get(id), `${locale} ${id}`).toContain(signoff);
  }
});

const ADMIN_URL = "https://dash.test/en-US/admin/support/t-1";
const toAssignee = (data: Record<string, string> = {}) =>
  ({
    template: "support_requester_replied",
    data: {
      ...reply().data,
      ticket_url: ADMIN_URL,
      first_name: "Sam",
      author_name: "Ada",
      ...data,
    },
  }) as const;

test("a customer reply tells the assignee who wrote what, and links the staff thread", () => {
  expect(subjectOf(toAssignee())).toBe("Customer reply on ticket #12: Export fails");
  expect(render(toAssignee()).text).toBe(
    `The customer replied on ticket #12\n\nHi Sam,\n\nAda wrote:\n\nLine one\n<b>two</b> & three\n\nView and reply:\n${ADMIN_URL}\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(render(toAssignee({ author_name: "" })).text).toContain("The customer wrote:");
  const hidden = {
    template: "support_requester_replied",
    data: { ...pointer.data, ticket_url: ADMIN_URL, first_name: "Sam" },
  } as const;
  expect(subjectOf(hidden)).toBe("Customer reply on ticket #12");
  const { html, text } = render(hidden);
  expect(text).toContain("There is a new customer reply on ticket #12, which is assigned to you.");
  for (const part of [html, text]) expect(part).not.toContain("Export fails");
  expect(html).toContain(`href="${ADMIN_URL}"`);
});

test("the assignee email has its own words in every language, with no em dash", () => {
  const ids = ["subject", "subject_pointer", "heading", "wrote", "someone_wrote", "pointer"].map(
    (k) => `email.support_requester_replied.${k}`,
  );
  const english = words("en-US");
  for (const locale of LOCALES)
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toContain(String.fromCharCode(0x2014));
      if (locale !== "en-US" && !id.endsWith(".wrote"))
        expect(text, `${locale} ${id}`).not.toBe(english.get(id));
    }
});

const resolvedOnly = (content: "full" | "pointer") =>
  ({
    template: "support_resolved",
    data:
      content === "full"
        ? {
            content,
            ticket_number: "12",
            ticket_url: URL,
            subject: "Export fails",
            first_name: "Ada",
          }
        : { content, ticket_number: "12", ticket_url: URL, first_name: "Ada" },
  }) as const;

test("a resolve without a message tells the requester the ticket is solved and how to reopen it", () => {
  const solved = "We marked this ticket as solved. Reply on dembrane if you still need help.";
  expect(subjectOf(resolvedOnly("full"))).toBe("Your ticket #12 is solved: Export fails");
  expect(render(resolvedOnly("full")).text).toBe(
    `Your ticket #12 is solved\n\nHi Ada,\n\n${solved}\n\nView and reply:\n${URL}\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(subjectOf(resolvedOnly("pointer"))).toBe("Your ticket #12 is solved");
  const { html, text } = render(resolvedOnly("pointer"));
  for (const part of [html, text]) expect(part).not.toContain("Export fails");
  expect(html).toContain(solved);
  expect(html).toContain(`href="${URL}"`);
  const bare = render({
    template: "support_resolved",
    data: { ...resolvedOnly("pointer").data, first_name: "<b>" },
  });
  expect(bare.html).toContain("Hi &lt;b&gt;,");
});

test("the resolved email has its own words in every language, with no em dash", () => {
  const ids = ["email.support_resolved.subject", "email.support_resolved.subject_pointer"];
  const english = words("en-US");
  for (const locale of LOCALES)
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toContain(String.fromCharCode(0x2014));
      if (locale !== "en-US") expect(text, `${locale} ${id}`).not.toBe(english.get(id));
    }
});

const ADMIN = "https://dash.test/en-US/admin/support/t-1";

test("a raised ticket tells its requester it was received and quotes what they wrote; pointer has neither", () => {
  const got = { template: "support_received", data: reply({ author_name: "Ada" }).data } as const;
  expect(subjectOf(got)).toBe("We got your ticket #12: Export fails");
  expect(render(got).text).toBe(
    `We got your ticket #12\n\nHi Ada,\n\nYou wrote:\n\nLine one\n<b>two</b> & three\n\nView and reply:\n${URL}\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  const hidden = { template: "support_received", data: pointer.data } as const;
  expect(subjectOf(hidden)).toBe("We got your ticket #12");
  const { html, text } = render(hidden);
  expect(text).toContain("Hi Ada,\n\nWe got your ticket #12. We will reply on dembrane.");
  for (const part of [html, text])
    for (const w of ["Export fails", "Line one"]) expect(part).not.toContain(w);
});

test("a reply on a solved ticket tells the assignee it reopened; pointer has no subject or message", () => {
  const back = {
    template: "support_reopened",
    data: { ...reply({ first_name: "Kim", author_name: "Ada" }).data, ticket_url: ADMIN },
  } as const;
  expect(subjectOf(back)).toBe("Ticket #12 reopened: Export fails");
  expect(render(back).text).toBe(
    `The customer reopened ticket #12\n\nHi Kim,\n\nAda wrote:\n\nLine one\n<b>two</b> & three\n\nView and reply:\n${ADMIN}\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  const hidden = {
    template: "support_reopened",
    data: { ...pointer.data, first_name: "Kim", ticket_url: ADMIN },
  } as const;
  expect(subjectOf(hidden)).toBe("Ticket #12 reopened");
  const { html, text } = render(hidden);
  expect(text).toContain(
    "The customer replied on solved ticket #12, so it is open again. It is assigned to you.",
  );
  for (const part of [html, text])
    for (const w of ["Export fails", "Line one", "Ada"]) expect(part).not.toContain(w);
});

test("an assignment tells the new assignee and links the staff thread; pointer has no subject", () => {
  const full = {
    template: "support_assigned",
    data: {
      content: "full",
      ticket_number: "12",
      ticket_url: ADMIN,
      first_name: "Kim",
      subject: "Export <fails>",
    },
  } as const;
  expect(subjectOf(full)).toBe("Ticket #12 is assigned to you: Export <fails>");
  const shown = render(full);
  expect(shown.text).toBe(
    `Ticket #12 is assigned to you\n\nHi Kim,\n\nA colleague assigned ticket #12 to you.\n\nExport <fails>\n\nOpen the ticket:\n${ADMIN}\n\n${NO_REPLY}\n\nThe dembrane team\n`,
  );
  expect(shown.html).toContain("Export &lt;fails&gt;");
  expect(shown.html).toContain(`href="${ADMIN}"`);
  const hidden = {
    template: "support_assigned",
    data: { content: "pointer", ticket_number: "12", ticket_url: ADMIN },
  } as const;
  expect(subjectOf(hidden)).toBe("Ticket #12 is assigned to you");
  const { html, text } = render(hidden);
  expect(text).toContain("Hi,\n\nA colleague assigned ticket #12 to you.");
  for (const part of [html, text]) expect(part).not.toContain("Export");
});

test("the received, reopened and assigned emails have their own words in every language, with no em dash", () => {
  const ids = [
    ...["subject", "subject_pointer", "you_wrote", "pointer"].map(
      (k) => `email.support_received.${k}`,
    ),
    ...["subject", "subject_pointer", "heading", "pointer"].map(
      (k) => `email.support_reopened.${k}`,
    ),
    ...["subject", "subject_pointer", "body", "cta", "text_cta"].map(
      (k) => `email.support_assigned.${k}`,
    ),
  ];
  const english = words("en-US");
  for (const locale of LOCALES)
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toContain(String.fromCharCode(0x2014));
      if (locale !== "en-US") expect(text, `${locale} ${id}`).not.toBe(english.get(id));
    }
});
