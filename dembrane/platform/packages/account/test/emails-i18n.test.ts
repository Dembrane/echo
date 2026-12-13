import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { assetPath } from "@dembrane/core";
import { catalogEntries, LOCALES } from "@dembrane/i18n";
import { render, subjectOf } from "../src/emails";

const invite = {
  template: "account_invite",
  data: { org_name: "Acme", sign_in_url: "https://d/login?next=%2Fo%2F1" },
} as const;

test("an email in nl-NL is worded from the Dutch catalog", () => {
  expect(subjectOf(invite, "nl-NL")).toBe("Je dembrane-account voor Acme");
  const { html, text } = render(invite, "nl");
  expect(text).toStartWith(
    "Je account staat klaar\n\nWe hebben Acme op dembrane gezet, met een demo die we voor jullie organisatie hebben gemaakt.\n\n",
  );
  expect(text).toContain("Inloggen:\nhttps://d/login?next=%2Fo%2F1\n\n");
  expect(text).toEndWith("\n\nHet dembrane-team\n");
  expect(html).toContain('<html lang="nl-NL">');
  expect(html).toContain("Je account staat klaar");
  expect(html).toContain("Inloggen");
});

test("a text the locale has not translated yet renders in English", () => {
  // Read what nl-NL holds today, so the test stays true once the translator fills it.
  const nl = catalogEntries(readFileSync(assetPath("i18n", "locales", "nl-NL.po"), "utf8"));
  const expected = nl.get("email.common.fallback") ?? "Or open this link:";
  expect(render(invite, "nl-NL").html).toContain(`${expected}<br>`);
});

test("English is the default for subject lines", () => {
  expect(subjectOf(invite)).toBe("Your dembrane account for Acme");
  expect(
    subjectOf({
      template: "org_invite",
      data: { inviter_name: "Ann", org_name: "Org", role: "admin", invite_url: "u" },
    }),
  ).toBe("Invitation to join an organisation on dembrane");
  expect(subjectOf({ template: "plain", data: { text: "x" } })).toBeNull();
});

test("the password reset email carries the link and speaks the recipient's language", () => {
  const reset = {
    template: "reset_password",
    data: { reset_url: "https://d/password-reset?token=abc&x=1" },
  } as const;
  expect(subjectOf(reset)).toBe("Reset your dembrane password");
  const { html, text } = render(reset);
  expect(html).toContain('href="https://d/password-reset?token=abc&amp;x=1"');
  expect(text).toContain("https://d/password-reset?token=abc&x=1");
  expect(subjectOf(reset, "nl-NL")).toBe("Stel je dembrane-wachtwoord opnieuw in");
});

test("the report published email links the report and the unsubscribe page in the recipient's locale", () => {
  const published = {
    template: "report_published",
    data: {
      portal_url: "https://portal.example",
      project_id: "p1",
      token: "t-1",
      conversation_name: "Resident 1",
    },
  } as const;
  expect(subjectOf(published)).toBe("A report featuring your input is ready");
  const { html, text } = render(published, "nl");
  expect(html).toContain("Je rapport over &#34;Resident 1&#34; is klaar.");
  expect(html).toContain('href="https://portal.example/nl-NL/p1/report"');
  expect(html).toContain(
    'href="https://portal.example/nl-NL/p1/unsubscribe?token=t-1&amp;project_id=p1"',
  );
  expect(text).toContain("https://portal.example/nl-NL/p1/report");
  expect(text).toContain("https://portal.example/nl-NL/p1/unsubscribe?token=t-1&project_id=p1");

  const anonymous = { ...published, data: { ...published.data, conversation_name: "" } };
  expect(render(anonymous).html).toContain("Your report is ready.");
  expect(render(anonymous).html).toContain('href="https://portal.example/en-US/p1/report"');
});

test("the offer sent email names the organisation and the offer and links where it is signed, in English and Dutch", () => {
  const sent = {
    template: "account_offer_sent",
    data: {
      org_name: "Acme & Co",
      document_title: "Acme x dembrane",
      sign_url: "https://d/o/1/account/documents/2/sign",
      total_cents: "100000",
      currency: "EUR",
    },
  } as const;
  expect(subjectOf(sent)).toBe("Your offer from dembrane is ready to sign");
  const en = render(sent);
  expect(en.text).toBe(
    "Your offer is ready to sign\n\nWe've prepared an offer for Acme & Co. Open it to see who can sign.\n\nOffer: Acme x dembrane\nTotal incl. VAT: €1,000.00\n\nOnly the named signer can sign. If no one is named, any owner, admin or Billing member of Acme & Co can sign. Owners and admins can change the signer.\n\nOpen the offer\nhttps://d/o/1/account/documents/2/sign\n\nThe dembrane team\n",
  );
  expect(en.html).toContain("We've prepared an offer for Acme &amp; Co.");
  expect(en.html).toContain(">Acme x dembrane</td>");
  expect(en.html).toContain('href="https://d/o/1/account/documents/2/sign"');
  expect(en.html).toContain("Open the offer");
  expect(en.html).toContain("Or open this link:<br>");
  // Without a manager, the team signs and nobody is offered as a reply address.
  expect(en.html).not.toContain("Reply to this email");

  expect(subjectOf(sent, "nl-NL")).toBe("Je offerte van dembrane staat klaar om te ondertekenen");
  const nl = render(sent, "nl");
  expect(nl.text).toStartWith(
    "Je offerte staat klaar om te ondertekenen\n\nWe hebben een offerte voor Acme & Co klaargezet.",
  );
  expect(nl.text).toEndWith("\n\nHet dembrane-team\n");
  expect(nl.html).toContain('href="https://d/o/1/account/documents/2/sign"');
  expect(nl.html).toContain("Offerte openen");
  expect(nl.text).toContain("Alleen de aangewezen ondertekenaar kan tekenen.");
});

test("the offer sent email shows the offer's facts in the reader's language and is signed by the manager", () => {
  const sent = {
    template: "account_offer_sent",
    data: {
      org_name: "Gemeente Utrecht",
      document_title: "Gemeente Utrecht x dembrane",
      sign_url: "https://d/sign",
      reference: "OFF-2026-014",
      total_cents: "1210000",
      currency: "EUR",
      valid_until: "2026-12-01",
      manager_name: "Anna de Vries",
    },
  } as const;
  const en = render(sent);
  expect(en.text).toContain(
    "Offer: Gemeente Utrecht x dembrane\nReference: OFF-2026-014\nValid until: 1 December 2026\nTotal incl. VAT: €12,100.00",
  );
  expect(en.text).toContain(
    "Questions about it? Reply to this email and it reaches Anna de Vries.",
  );
  expect(en.text).toEndWith("Anna de Vries\ndembrane\n");
  const nl = render(sent, "nl-NL");
  expect(nl.text).toContain("Geldig tot: 1 december 2026");
  expect(nl.text).toMatch(/Totaal incl\. btw: €\s?12\.100,00/);
});

test("the signer invite says who asked, for which organisation, and what to do if it is the wrong person", () => {
  const ask = {
    template: "account_signer_invite",
    data: {
      inviter_name: "Bram <B>",
      org_name: "Acme",
      document_title: "Acme x dembrane",
      sign_url: "https://d/sign",
    },
  } as const;
  expect(subjectOf(ask)).toBe("Request to sign a document");
  expect(subjectOf(ask, "nl-NL")).toBe("Verzoek om een document te ondertekenen");
  const { html, text } = render(ask);
  expect(html).toContain("Bram &lt;B&gt; named you as the person who signs");
  expect(html).not.toContain("<B>");
  expect(text).toContain("Not the right person to sign? Let Bram <B> know");
  expect(text).not.toContain("Billing");
  const until = "2026-09-10T12:15:00Z";
  for (const locale of ["en-US", "nl-NL"]) {
    const sign = render(
      { ...ask, data: { ...ask.data, billing_until: until, valid_until: "2026-10-15" } },
      locale,
    );
    const invitation = {
      template: "account_room_invite",
      data: { inviter_name: "Bram", org_name: "Acme", room_url: "https://d/room" },
    } as const;
    expect(subjectOf(invitation, locale)).not.toMatch(/Bram|Acme/);
    const join = render({ ...invitation, data: { ...invitation.data, expires_at: until } }, locale);
    const reminder = render({ ...ask, data: { ...ask.data, reminder: "yes" } }, locale);
    for (const body of [reminder.html, reminder.text]) {
      expect(body).toContain(locale === "en-US" ? "sent you a reminder" : "herinnert je");
      expect(body).not.toMatch(
        /named you|heeft jou aangewezen|Nothing will happen|Er gebeurt niets/,
      );
    }
    const direct = { ...invitation, data: { ...invitation.data, added: "yes" } } as const;
    expect(subjectOf(direct, locale)).toBe(
      locale === "en-US" ? "You have data room access" : "Je hebt toegang tot de dataroom",
    );
    const added = render(direct, locale);
    for (const body of [added.html, added.text]) {
      expect(body).toContain(locale === "en-US" ? "added you" : "heeft je toegevoegd");
      expect(body).toContain(locale === "en-US" ? "remove you" : "je te verwijderen");
      expect(body).not.toMatch(/Nothing will happen|Er gebeurt niets|UTC/);
    }
    for (const body of [sign.html, sign.text]) {
      expect(body).toContain("12:15 UTC");
      expect(body).toContain(locale === "en-US" ? "15 October 2026" : "15 oktober 2026");
      expect(body).toContain(
        locale === "en-US" ? "signing deadline" : "uiterste datum om te ondertekenen",
      );
      expect(body).not.toMatch(/Nothing will happen|Er gebeurt niets/);
      expect(body).toContain(locale === "en-US" ? "Billing" : "Facturering");
      expect(body).toContain(locale === "en-US" ? "invoices" : "facturen");
      expect(body).toContain(
        locale === "en-US" ? "without a named signer" : "zonder aangewezen ondertekenaar",
      );
      expect(body).toContain(
        locale === "en-US" ? "sign without joining" : "ondertekenen zonder lid te worden",
      );
    }
    for (const body of [join.html, join.text]) {
      expect(body).toContain("12:15 UTC");
      expect(body).toContain(locale === "en-US" ? "workspaces" : "werkruimtes");
      expect(body).toContain(locale === "en-US" ? "signed copies" : "ondertekende exemplaren");
      expect(body).toContain(locale === "en-US" ? "task replies" : "antwoorden op taken");
    }
    expect(render(invitation, locale).text).not.toContain("UTC");
  }
});

// Inbox previews can appear on a locked phone. A mail filter may also log a dropped subject.
test("room, membership and signing subjects and previews do not interpolate customer data", () => {
  for (const locale of LOCALES) {
    const words = catalogEntries(
      readFileSync(assetPath("i18n", "locales", `${locale}.po`), "utf8"),
    );
    for (const id of [
      "email.account_signer_invite.reminder_subject",
      "email.account_room_invite.added_subject",
    ]) {
      expect(words.get(id), `${locale} ${id}`).toBeTruthy();
      expect(words.get(id), `${locale} ${id}`).not.toContain("{");
    }
    for (const template of [
      "org_invite",
      "account_room_invite",
      "account_signer_invite",
      "account_offer_sent",
      "account_signed_copy",
      "account_task_reminder",
      "account_document_withdrawn",
    ]) {
      for (const field of ["subject", "preview"]) {
        const id = `email.${template}.${field}`;
        const text = words.get(id);
        expect(text, `${locale} ${id}`).toBeTruthy();
        expect(text, `${locale} ${id}`).not.toContain("{");
      }
    }
  }
});

test("customer verification keeps the single-use code out of the subject and preview", () => {
  const mail = { template: "account_confirmation_code", data: { code: "527893" } } as const;
  for (const locale of LOCALES) {
    const { html, text } = render(mail, locale);
    const subject = subjectOf(mail, locale);
    expect(subject).toBeTruthy();
    expect(subject).not.toContain("527893");
    expect(html.match(/527893/g)).toHaveLength(1);
    expect(html).toContain(">527893</p>");
    expect(text.match(/527893/g)).toHaveLength(1);
    expect(text).toContain("10");
    expect(text).not.toContain("email.account_confirmation");
    if (locale === "nl-NL") expect(text).toContain("Deel de code met niemand");
  }
});

test("the sign-in code stands on its own line", () => {
  const { html, text } = render({ template: "sign_in_code", data: { code: "482913" } });
  expect(html).toContain("letter-spacing:0.12em");
  expect(html).toContain(">482913</p>");
  expect(text).toContain("482913");
});

test("the offer sent email has its own words in every language", () => {
  const ids = ["subject", "preview", "heading", "body", "signer", "cta", "text_cta"].map(
    (k) => `email.account_offer_sent.${k}`,
  );
  const words = (locale: string) =>
    catalogEntries(readFileSync(assetPath("i18n", "locales", `${locale}.po`), "utf8"));
  const english = words("en-US");
  for (const locale of LOCALES.filter((l) => l !== "en-US"))
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toBe(english.get(id));
    }
});

const demoReady = {
  template: "account_demo_ready",
  data: {
    demo_name: "Brent <Council>",
    org_name: "Demos & Co",
    demo_url: "https://d/login?next=%2Fen-US%2Fw%2F1%2Fprojects%2F2%2Foverview",
  },
} as const;

test("the demo ready email names the demo and the organisation and opens the demo, never the account invitation", () => {
  expect(subjectOf(demoReady)).toBe("Your demo is ready: Brent <Council>");
  const { html, text } = render(demoReady);
  expect(text).toStartWith(
    "Your demo is ready\n\nWe made a demo about Brent <Council> for you. It is in Demos & Co on dembrane, in a workspace of its own.\n\nThe conversations in it are invented, so you can try everything freely.\n\n",
  );
  expect(text).toContain(`Open the demo:\n${demoReady.data.demo_url}\n\n`);
  expect(html).toContain("Brent &lt;Council&gt;");
  expect(html).toContain("Demos &amp; Co");
  expect(html).toContain(`href="${demoReady.data.demo_url}"`);
  expect(html).toContain("made a demo for you in Demos &amp; Co");
  expect(html).not.toContain("Your account is ready");
  expect(text).not.toContain("Sign in");
});

test("the demo ready email speaks Dutch informally", () => {
  expect(subjectOf(demoReady, "nl-NL")).toBe("Je demo staat klaar: Brent <Council>");
  const { html, text } = render(demoReady, "nl");
  expect(text).toStartWith(
    "Je demo staat klaar\n\nWe hebben een demo over Brent <Council> voor je gemaakt. Je vindt hem in Demos & Co op dembrane, in een eigen werkruimte.\n\n",
  );
  expect(text).toContain("Open de demo:\n");
  expect(html).toContain('<html lang="nl-NL">');
  expect(text).not.toMatch(/\b(u|uw)\b/i);
});

test("the demo ready email has its own words in every language", () => {
  const ids = [
    "subject",
    "preview",
    "heading",
    "body",
    "invented",
    "cta",
    "text_cta",
    "footer",
  ].map((k) => `email.account_demo_ready.${k}`);
  const words = (locale: string) =>
    catalogEntries(readFileSync(assetPath("i18n", "locales", `${locale}.po`), "utf8"));
  const english = words("en-US");
  for (const id of ids) expect(english.get(id), id).toBeTruthy();
  for (const locale of LOCALES.filter((l) => l !== "en-US"))
    for (const id of ids) {
      const text = words(locale).get(id);
      expect(text, `${locale} ${id}`).toBeTruthy();
      expect(text, `${locale} ${id}`).not.toBe(english.get(id));
      expect(text, `${locale} ${id}`).not.toContain("\u2014");
    }
});
