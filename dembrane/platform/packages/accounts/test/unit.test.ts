import { describe, expect, test } from "bun:test";
import { assetPath } from "@dembrane/core";
import { attribute, elements, readPage, referenceKind } from "@dembrane/html";
import { LOCALES } from "@dembrane/i18n";
import { PDFDocument } from "pdf-lib";
import { walkOrder } from "../src/documents";
import {
  addMonths,
  amsterdamDay,
  checkInvoicePlan,
  dueOn,
  invoiceParts,
} from "../src/invoice-plan";
import { runDeliverEvent, runNotifySlack } from "../src/jobs";
import { legalSha256, parseLegalDump, parseLegalPage } from "../src/legal/parse";
import { REFERENCE_DPA, REFERENCE_SLA, REFERENCE_TERMS } from "../src/legal/reference";
import {
  fitsVatTreatment,
  hundredthsOf,
  netOf,
  priceLines,
  requireAmounts,
  sectionsOf,
  vatOf,
} from "../src/money";
import {
  euro,
  layoutOffer,
  legalKinds,
  type OfferContent,
  offerText,
  quantityText,
} from "../src/offer";
import { ONBOARDING_CODES } from "../src/onboarding";
import { checkOptions, chosenOptions, optionsOf, signedTotals, withChoice } from "../src/options";
import { legalBlocks, offerPdf, signedPdf, textPdf } from "../src/pdf";
import { candidates, lookupPeppol } from "../src/peppol";
import { checkValues, pngBytes, signerFacts } from "../src/signing";
import type { FieldRow } from "../src/storage";
import { taskBody, taskTitle } from "../src/task-text";
import { confirmationText } from "../src/views";
import { fixtureHtml, png, silent } from "./helpers";

const offer = (over: Partial<OfferContent> = {}): OfferContent => ({
  template: "subscription",
  language: "en",
  offer_name: "Gemeente Voorbeeldstad",
  date: "2026-09-28",
  reference: "DMB-1",
  person_name: "Anna",
  attention: null,
  currency: "EUR",
  valid_days: 14,
  company: {
    name: "dembrane B.V.",
    address: "Sint Janssingel 88",
    vat: "NL864967433B01",
    kvk: "89391438",
    iban: "NL49 RABO 0318910535",
    bic: "RABONL2U",
  },
  legal: {
    terms: {
      version: "2.0",
      effective_on: "2026-06-21",
      url: "https://www.dembrane.com/legal/terms",
    },
    sla: { version: "1.1", effective_on: "2026-06-21", url: "https://www.dembrane.com/legal/sla" },
    dpa: {
      version: "3.0.1",
      effective_on: "2026-07-17",
      url: "https://www.dembrane.com/legal/dpa",
    },
  },
  items: [
    {
      description: "Changemaker",
      bullets: ["Unlimited recording hours"],
      quantity: 60,
      unit_price_cents: 8600,
      vat_rate_bps: 2100,
    },
    {
      description: "Workshop",
      bullets: [],
      quantity: 1,
      unit_price_cents: 125000,
      vat_rate_bps: 2100,
    },
  ],
  ...over,
});

describe("money", () => {
  test("VAT per line, half away from zero, in integer cents", () => {
    expect(vatOf(1, 2100)).toBe(0);
    expect(vatOf(3, 2100)).toBe(1); // 0.63 rounds up
    expect(vatOf(50, 900)).toBe(5); // 4.5 rounds away from zero
    expect(vatOf(-50, 900)).toBe(-5);
    const t = priceLines(offer().items);
    expect([t.subtotal_cents, t.vat_cents, t.total_cents]).toEqual([641000, 134610, 775610]);
  });
  test("refuses what cannot be invoiced", () => {
    expect(() => priceLines([])).toThrow(/at least one line/);
    expect(() =>
      priceLines([{ description: "x", quantity: 0, unit_price_cents: 1, vat_rate_bps: 0 }]),
    ).toThrow(/quantity/);
    expect(() =>
      priceLines([{ description: "x", quantity: 1, unit_price_cents: 1.5, vat_rate_bps: 0 }]),
    ).toThrow(/cents/);
    expect(() =>
      priceLines([{ description: "x", quantity: 1, unit_price_cents: 1, vat_rate_bps: 1900 }]),
    ).toThrow(/VAT rate/);
    expect(() =>
      priceLines([{ description: "x", quantity: 1, unit_price_cents: -100, vat_rate_bps: 0 }]),
    ).toThrow(/less than zero/);
    // A discount line is fine while the offer stays positive.
    expect(
      priceLines([
        { description: "Licence", quantity: 1, unit_price_cents: 10000, vat_rate_bps: 2100 },
        { description: "Scholarship", quantity: 1, unit_price_cents: -5000, vat_rate_bps: 2100 },
      ]).total_cents,
    ).toBe(6050);
  });
  test("an offer that is sent carries amounts", () => {
    const line = (unit_price_cents: number) => ({
      description: "x",
      quantity: 1,
      unit_price_cents,
      vat_rate_bps: 2100,
    });
    expect(() => requireAmounts([line(10000), line(0)])).toThrow(/Line 2: give a price/);
    expect(() => requireAmounts([line(10000), line(-10000)])).toThrow(/more than zero/);
    expect(requireAmounts([line(10000), line(-2500)]).total_cents).toBe(9075);
  });
  test("optional and included lines are shown, never counted", () => {
    const line = (unit_price_cents: number, kind?: "optional" | "included") => ({
      description: "x",
      quantity: 2,
      unit_price_cents,
      vat_rate_bps: 2100,
      ...(kind && { kind }),
    });
    const t = requireAmounts([line(10000), line(5000, "optional"), line(0, "included")]);
    expect([t.subtotal_cents, t.vat_cents, t.total_cents]).toEqual([20000, 4200, 24200]);
    // The optional line still carries its own amount, for the customer to read.
    expect(t.lines.map((l) => l.net_cents)).toEqual([20000, 10000, 0]);
    // A line included at no charge is accepted at 0, and refused with a price.
    expect(() => requireAmounts([line(10000), line(5000, "included")])).toThrow(
      /Line 2 is included at no charge/,
    );
    // Options alone, or only included lines, ask nothing.
    expect(() => requireAmounts([line(5000, "optional")])).toThrow(/more than zero/);
    expect(() => requireAmounts([line(0, "included")])).toThrow(/more than zero/);
    // An optional line without a price says nothing.
    expect(() => requireAmounts([line(10000), line(0, "optional")])).toThrow(
      /Line 2: give a price/,
    );
  });
  test("a quantity has up to two decimals, and a line rounds to the cent half up", () => {
    expect([hundredthsOf(1.5), hundredthsOf(0.25), hundredthsOf(0.29), hundredthsOf(12)]).toEqual([
      150, 25, 29, 1200,
    ]);
    for (const bad of [0, -1, 0.001, 1.255, Number.NaN, Number.POSITIVE_INFINITY])
      expect(hundredthsOf(bad)).toBeNull();
    // 0.5 x 499 cents is 249.5: half up to 250; 1.5 x 333 is 499.5: 500; 0.25 x 1 is 0.25: 0.
    expect([netOf(0.5, 499), netOf(1.5, 333), netOf(0.25, 1), netOf(0.75, 1)]).toEqual([
      250, 500, 0, 1,
    ]);
    // A discount rounds the same way, away from zero.
    expect(netOf(0.5, -499)).toBe(-250);
    // 0.29 is 28.999... as a float; counted in hundredths it is exactly 29.
    expect(netOf(0.29, 10000)).toBe(2900);
    const t = priceLines([
      { description: "Facilitation", quantity: 1.5, unit_price_cents: 99900, vat_rate_bps: 2100 },
      { description: "Analysis", quantity: 0.25, unit_price_cents: 12345, vat_rate_bps: 2100 },
    ]);
    // 1.5 x 999.00 = 1498.50; 0.25 x 123.45 = 30.8625, rounded to 30.86.
    expect(t.lines.map((l) => [l.net_cents, l.vat_cents])).toEqual([
      [149850, 31469],
      [3086, 648],
    ]);
    expect([t.subtotal_cents, t.vat_cents, t.total_cents]).toEqual([152936, 32117, 185053]);
    expect(() =>
      priceLines([{ description: "x", quantity: 1.234, unit_price_cents: 100, vat_rate_bps: 0 }]),
    ).toThrow(/at most two decimals/);
    expect([
      quantityText(1.5),
      quantityText(1.5, "nl"),
      quantityText(0.25),
      quantityText(3),
    ]).toEqual(["1.5", "1,5", "0.25", "3"]);
  });
  test("sections group lines, each with the subtotal of its charged lines", () => {
    const line = (section: string | undefined, cents: number, kind?: "optional" | "included") => ({
      description: "x",
      quantity: 1,
      unit_price_cents: cents,
      vat_rate_bps: 2100,
      ...(section && { section }),
      ...(kind && { kind }),
    });
    const t = requireAmounts([
      line("A", 10000),
      line("A", 0, "included"),
      line("A", 5000, "optional"),
      line("B", 2550),
      line("B", -550),
    ]);
    const sections = sectionsOf(t.lines);
    expect(sections.map((x) => [x.title, x.lines.length, x.subtotal_cents])).toEqual([
      ["A", 3, 10000],
      ["B", 2, 2000],
    ]);
    // The subtotals add up to the offer's subtotal exactly.
    expect(sections.reduce((s, x) => s + x.subtotal_cents, 0)).toBe(t.subtotal_cents);
    expect(() => requireAmounts([line("A", 100), line(undefined, 100)])).toThrow(
      /Line 2 has no section/,
    );
    expect(() => requireAmounts([line("A", 100), line("B", 100), line("A", 100)])).toThrow(
      /section A must sit together/,
    );
  });
  test("an offer of zero only on purpose, and then exactly zero", () => {
    const line = (cents: number) => ({
      description: "Pilot",
      quantity: 1,
      unit_price_cents: cents,
      vat_rate_bps: 2100,
    });
    expect(() => requireAmounts([line(0)])).toThrow(/give a price/);
    expect(() => requireAmounts([line(41500), line(-41500)])).toThrow(/choose No charge/);
    expect(requireAmounts([line(0)], true).total_cents).toBe(0);
    expect(requireAmounts([line(41500), line(-41500)], true).total_cents).toBe(0);
    expect(() => requireAmounts([line(100)], true)).toThrow(/no-charge offer totals zero/);
  });
  test("amounts as the templates write them", () => {
    expect(euro(8600)).toBe("€86.00");
    expect(euro(125000)).toBe("€1,250.00");
    expect(euro(123456, "EUR", "nl")).toBe("€ 1.234,56");
    expect(euro(-5000, "EUR", "nl")).toBe("-€ 50,00");
  });
});

describe("the offer", () => {
  test("a subscription billed per month names months, not seats", () => {
    const month = offerText(offer({ billing_unit: "month" }));
    expect(month).toContain("| Description | Price per month | Months | Amount |");
    expect(month).not.toContain("seat");
    expect(month).toContain("Subtotal (excl. VAT): €6,410.00");
    const nl = offerText(offer({ language: "nl", billing_unit: "month" }));
    expect(nl).toContain("| Omschrijving | Prijs per maand | Maanden | Bedrag |");
    expect(nl).not.toContain("seat");
    expect(nl).toContain("Subtotaal (excl. btw): €");
    // Price first, then the quantity, as for seats.
    expect(month).toContain(
      "| Changemaker<br>• Unlimited recording hours | €86.00 | 60 | €5,160.00 |",
    );
  });
  test("seats stay the default, and only subscriptions have a unit", () => {
    const seat = "| Description | Price per seat per month | Seats | Amount |";
    expect(offerText(offer())).toContain(seat);
    expect(offerText(offer({ billing_unit: "seat" }))).toContain(seat);
    const nl = offerText(offer({ language: "nl", billing_unit: "seat" }));
    expect(nl).toContain("| Omschrijving | Prijs per seat per maand | Seats | Bedrag |");
    expect(offerText(offer({ template: "event", billing_unit: "month" }))).toContain(
      "| Description | Quantity | Unit price | Amount |",
    );
  });
  test("follows the template: facts, columns, totals with VAT, acceptance, pinned versions", () => {
    const text = offerText(offer());
    expect(text).toContain("Yearly license offer\n# Gemeente Voorbeeldstad\n");
    expect(text).toContain("Reference: DMB-1");
    expect(text).toContain("Date: 28 September 2026");
    // Validity counts from the offer's own valid_days.
    expect(text).toContain("Valid until: 12 October 2026");
    expect(offerText(offer({ valid_days: 30 }))).toContain("Valid until: 28 October 2026");
    expect(text).toContain("| Description | Price per seat per month | Seats | Amount |");
    expect(text).toContain(
      "| Changemaker<br>• Unlimited recording hours | €86.00 | 60 | €5,160.00 |",
    );
    expect(text).toContain("Subtotal (excl. VAT): €6,410.00");
    expect(text).toContain("VAT 21%: €1,346.10");
    expect(text).toContain("Total (incl. VAT): €7,756.10");
    expect(text).toContain("IBAN NL49 RABO 0318910535");
    expect(text).toContain(
      "Annex B: Data Processing Agreement (version 3.0.1, 17-07-2026, https://www.dembrane.com/legal/dpa)",
    );
    const nl = offerText(offer({ language: "nl" }));
    expect(nl).toContain("Btw-nummer: ");
    expect(nl).toContain("Totaal (incl. btw): € 7.756,10");
    expect(nl).toContain("Bijlage B: Verwerkersovereenkomst (versie 3.0.1, 17-07-2026");
    const event = layoutOffer(offer({ template: "event", attention: "Anna" }));
    expect(event.columns).toEqual(["Description", "Quantity", "Unit price", "Amount"]);
    expect(event.rows[0]?.cells).toEqual(["60", "€86.00", "€5,160.00"]);
    expect(event.facts.at(-1)).toEqual(["For the attention of", "Anna"]);
    expect(
      layoutOffer(offer({ template: "event", language: "nl" })).acceptance.fields.some(
        (f) => f.key === "vat_number",
      ),
    ).toBe(false);
    // Mixed rates show one VAT line without a rate.
    const mixed = layoutOffer(
      offer({
        items: [
          {
            description: "A",
            bullets: [],
            quantity: 1,
            unit_price_cents: 10000,
            vat_rate_bps: 2100,
          },
          {
            description: "B",
            bullets: [],
            quantity: 1,
            unit_price_cents: 10000,
            vat_rate_bps: 900,
          },
        ],
      }),
    );
    expect(mixed.totals.map(([k]) => k)).toEqual([
      "Subtotal (excl. VAT)",
      "VAT",
      "Total (incl. VAT)",
    ]);
  });

  test("reverse charge and outside the EU say why there is no VAT, as the invoice does", () => {
    const zero = offer().items.map((i) => ({ ...i, vat_rate_bps: 0 }));
    const nl = layoutOffer(offer({ language: "nl", vat_treatment: "reverse_charge", items: zero }));
    expect(nl.totals[1]).toEqual(["Btw 0%", "€ 0,00"]);
    expect(nl.vatNote).toBe("Btw verlegd: artikel 196, Richtlijn 2006/112/EG.");
    const en = offerText(offer({ vat_treatment: "outside_eu", items: zero }));
    expect(en).toContain("No Dutch VAT: the service is supplied outside the EU");
    expect(layoutOffer(offer()).vatNote).toBeNull();
    expect(fitsVatTreatment("reverse_charge", zero)).toBe(true);
    expect(fitsVatTreatment("reverse_charge", offer().items)).toBe(false);
    expect(fitsVatTreatment("standard", zero)).toBe(true);
  });

  test("a customer reference prints beside ours, and the signer is asked for it, optionally", async () => {
    const en = layoutOffer(offer({ customer_reference: "PO 4500135224" }));
    expect(en.facts.at(-1)).toEqual(["Your reference", "PO 4500135224"]);
    expect(offerText(offer({ customer_reference: "PO 4500135224" }))).toContain(
      "Your reference: PO 4500135224",
    );
    const nl = layoutOffer(offer({ language: "nl", customer_reference: "B-2026-1" }));
    expect(nl.facts.at(-1)).toEqual(["Uw referentie", "B-2026-1"]);
    // Without one the facts are as before.
    expect(layoutOffer(offer()).facts.map(([k]) => k)).toEqual([
      "Reference",
      "Date",
      "Valid until",
    ]);
    const field = (await offerPdf(offer())).fields.find((f) => f.key === "po_number");
    expect([field?.kind, field?.required]).toEqual(["text", false]);
    // A long reference beside the attention line still fits the page.
    const long = await offerPdf(
      offer({
        template: "event",
        attention: "Afdeling Inkoop en Aanbesteding",
        customer_reference: "SAP1260013012-KOSTENPLAATS-4471-PROJECT-88",
      }),
    );
    expect(long.pageCount).toBeGreaterThan(0);
  });

  test("offer descriptions and bullets cannot add price columns or rows", () => {
    const item = {
      description: "West \\| East\nTeam",
      bullets: ["Support | training", "Label <br>"],
      quantity: 1,
      unit_price_cents: 5000,
      vat_rate_bps: 2100,
    };
    const text = offerText(offer({ items: [item], template: "custom" }));
    expect(text).toContain(
      "| West \\\\\\| East Team<br>• Support \\| training<br>• Label \\<br\\> | 1 | €50.00 | €50.00 |",
    );
  });

  test("optional lines print apart under the total; included ones in the table, without a price", async () => {
    const items = [
      {
        description: "Licence",
        bullets: [],
        quantity: 12,
        unit: "months",
        unit_price_cents: 20000,
        vat_rate_bps: 2100,
      },
      {
        description: "Onboarding",
        bullets: [],
        quantity: 1,
        unit_price_cents: 0,
        vat_rate_bps: 2100,
        kind: "included" as const,
      },
      {
        description: "Extra report",
        bullets: ["In print"],
        quantity: 1,
        unit_price_cents: 75000,
        vat_rate_bps: 2100,
        kind: "optional" as const,
      },
    ];
    const l = layoutOffer(offer({ items, template: "custom" }));
    expect(l.rows.map((r) => [r.description, ...r.cells])).toEqual([
      ["Licence", "12 months", "€200.00", "€2,400.00"],
      ["Onboarding", "1", "", "Included"],
    ]);
    expect(l.totals.at(-1)).toEqual(["Total (incl. VAT)", "€2,904.00"]);
    expect(l.optional?.title).toBe("Optional");
    expect(l.optional?.rows.map((r) => [r.description, ...r.cells])).toEqual([
      ["Extra report", "1", "€750.00", "€750.00"],
    ]);
    const text = offerText(offer({ items }));
    expect(text).toContain("## Optional\nNot in the total above.");
    expect(text.indexOf("## Optional")).toBeGreaterThan(text.indexOf("Total (incl. VAT)"));
    const nl = layoutOffer(offer({ items, language: "nl" }));
    expect([nl.optional?.title, nl.rows[1]?.cells[2]]).toEqual(["Optioneel", "Inbegrepen"]);
    // Without optional lines there is no block; the PDF draws one when there are.
    expect(layoutOffer(offer()).optional).toBeNull();
    const [plain, withOptions] = await Promise.all([
      offerPdf(offer({ items: items.slice(0, 2) })),
      offerPdf(offer({ items })),
    ]);
    expect(withOptions.bytes.length).toBeGreaterThan(plain.bytes.length);
  });

  test("sections print a heading over their lines and a subtotal under them", async () => {
    const item = (
      section: string,
      description: string,
      quantity: number,
      cents: number,
      extra: Record<string, unknown> = {},
    ) => ({
      section,
      description,
      bullets: [],
      quantity,
      unit_price_cents: cents,
      vat_rate_bps: 2100,
      ...extra,
    });
    const items = [
      item("Stewardship", "Hosting", 4, 25000, { unit: "months" }),
      item("Stewardship", "External workspaces", 2, 0, { kind: "included" }),
      item("Co-development", "Workshop", 0.5, 49900, { unit: "days" }),
      item("Co-development", "Report in print", 1, 30000, { kind: "optional" }),
    ];
    const l = layoutOffer(offer({ items, template: "custom" }));
    expect(
      l.groups.map((g) => [g.title, g.rows.map((r) => r.cells.join(" / ")), g.subtotal]),
    ).toEqual([
      [
        "Stewardship",
        ["4 months / €250.00 / €1,000.00", "2 /  / Included"],
        ["Subtotal Stewardship", "€1,000.00"],
      ],
      ["Co-development", ["0.5 days / €499.00 / €249.50"], ["Subtotal Co-development", "€249.50"]],
    ]);
    expect(l.totals[0]).toEqual(["Subtotal (excl. VAT)", "€1,249.50"]);
    expect(l.optional?.groups.map((g) => [g.title, g.rows.length, g.subtotal])).toEqual([
      ["Co-development", 1, null],
    ]);
    const text = offerText(offer({ items, template: "custom" }));
    expect(text).toContain("| **Stewardship** |  |  |  |");
    expect(text).toContain("| Subtotal Co-development |  |  | €249.50 |");
    const nl = layoutOffer(offer({ items, template: "custom", language: "nl" }));
    expect(nl.groups[1]?.rows[0]?.cells[0]).toBe("0,5 days");
    expect(nl.groups[1]?.subtotal?.[0]).toBe("Subtotaal Co-development");
    // One section prints its heading, not a subtotal that repeats the one below.
    const one = layoutOffer(offer({ items: items.slice(0, 1), template: "custom" }));
    expect([one.groups[0]?.title, one.groups[0]?.subtotal]).toEqual(["Stewardship", null]);
    const [flat, sectioned] = await Promise.all([
      offerPdf(offer({ items: items.map(({ section: _s, ...i }) => i) })),
      offerPdf(offer({ items })),
    ]);
    expect(sectioned.bytes.length).toBeGreaterThan(flat.bytes.length);
  });

  test("options picked at signing: one of two scenarios, each with its total", async () => {
    const line = (description: string, cents: number, option: string, extra = {}) => ({
      description,
      bullets: [],
      quantity: 1,
      unit_price_cents: cents,
      vat_rate_bps: 2100,
      kind: "optional" as const,
      option,
      ...extra,
    });
    const items = [
      line("Three workshops", 150000, "Scenario 1"),
      line("Report", 100000, "Scenario 1"),
      line("One workshop", 89500, "Scenario 2"),
    ];
    const l = layoutOffer(offer({ items, template: "custom", choose: "one" }));
    // Nothing is charged until one is picked; the table above is empty and totals zero.
    expect(l.rows).toEqual([]);
    expect(l.optional).toBeNull();
    expect(l.choices?.title).toBe("Choose one");
    expect(
      l.choices?.options.map((o) => [o.label, o.rows.length, o.amount[1], o.total?.[1]]),
    ).toEqual([
      ["Scenario 1", 2, "€2,500.00", "€3,025.00"],
      ["Scenario 2", 1, "€895.00", "€1,082.95"],
    ]);
    expect(l.choices?.fields.map((f) => [f.label, f.kind, f.key, f.required])).toEqual([
      ["Scenario 1", "checkbox", "option:1", false],
      ["Scenario 2", "checkbox", "option:2", false],
    ]);
    const text = offerText(offer({ items, template: "custom", choose: "one" }));
    expect(text).toContain("## Choose one");
    expect(text).toContain("Total with Scenario 2 (incl. VAT): €1,082.95");
    expect(text).toContain("[ ] Scenario 1");
    // The ticks are fields of the PDF, on the acceptance page.
    const pdf = await offerPdf(offer({ items, template: "custom", choose: "one" }));
    expect(pdf.fields.filter((f) => f.kind === "checkbox").map((f) => f.key)).toEqual([
      "option:1",
      "option:2",
    ]);

    // As signed with Scenario 2: its line is charged, the others stay optional.
    const signed = signedTotals(items, ["Scenario 2"]);
    expect([signed.subtotalCents, signed.vatCents, signed.totalCents]).toEqual([
      89500, 18795, 108295,
    ]);
    expect(signed.lines.map((x) => [x.kind ?? "charged", x.chosen])).toEqual([
      ["optional", false],
      ["optional", false],
      ["charged", true],
    ]);
    expect(withChoice(items, [])[0]?.chosen).toBe(false);

    // The ticks say the choice; one asks for exactly one.
    const fields = [
      { id: "a", key: "option:1" },
      { id: "b", key: "option:2" },
    ];
    expect(chosenOptions(items, "one", fields, { b: true, a: false })).toEqual(["Scenario 2"]);
    expect(() => chosenOptions(items, "one", fields, { a: true, b: true })).toThrow(/exactly one/);
    expect(() => chosenOptions(items, "one", fields, {})).toThrow(/exactly one/);
    expect(chosenOptions(items, "any", fields, {})).toEqual([]);
    expect(optionsOf(items).map((o) => o.lines)).toEqual([[0, 1], [2]]);
  });

  test("options are checked when an offer is drafted", () => {
    const rules = { noCharge: false, plan: false, require: requireAmounts };
    const opt = (cents: number, option: string) => ({
      description: "x",
      quantity: 1,
      unit_price_cents: cents,
      vat_rate_bps: 2100,
      kind: "optional" as const,
      option,
    });
    const base = {
      description: "Licence",
      quantity: 1,
      unit_price_cents: 10000,
      vat_rate_bps: 2100,
    };
    expect(checkOptions([opt(100, "A"), opt(200, "B")], "one", rules)).toBe("one");
    expect(checkOptions([base, opt(100, "A")], undefined, rules)).toBe("any");
    expect(checkOptions([base], "one", rules)).toBeNull();
    // Options alone with any picked could come to nothing.
    expect(() => checkOptions([opt(100, "A")], "any", rules)).toThrow(/more than zero/);
    expect(() => checkOptions([opt(100, "A")], "one", rules)).toThrow(/at least two options/);
    expect(() => checkOptions([{ ...base, option: "A" }, opt(100, "B")], "one", rules)).toThrow(
      /Line 1 has an option name/,
    );
    expect(() => checkOptions([base, opt(100, "A")], "any", { ...rules, plan: true })).toThrow(
      /invoice plan/,
    );
  });

  test("an offer of no charge says nothing is invoiced", () => {
    const free = offer({
      no_charge: true,
      items: [
        { description: "Pilot", bullets: [], quantity: 1, unit_price_cents: 0, vat_rate_bps: 2100 },
      ],
    });
    const l = layoutOffer(free);
    expect(l.totals.at(-1)).toEqual(["Total (incl. VAT)", "€0.00"]);
    expect(l.chargeNote).toBe("No charge: nothing is invoiced for this offer.");
    expect(offerText(free)).toContain("No charge: nothing is invoiced for this offer.");
    expect(layoutOffer(offer()).chargeNote).toBeNull();
  });

  test("the PDF places the acceptance blanks as fields, on the page, in walk order", async () => {
    const r = await offerPdf(offer({ language: "nl" }));
    expect(r.fields.map((f) => f.kind)).toEqual([
      "name",
      "text",
      "text",
      "text",
      "role",
      "text",
      "date",
      "signature",
    ]);
    expect(r.fields.find((f) => f.key === "vat_number")?.required).toBe(false);
    for (const f of r.fields) {
      expect(f.page).toBeLessThanOrEqual(r.pageCount);
      expect(f.x + f.width).toBeLessThanOrEqual(1);
      expect(f.y + f.height).toBeLessThanOrEqual(1);
    }
    expect(walkOrder(r.fields)).toEqual(r.fields);
    // The same offer renders to the same bytes, so its hash is stable.
    const again = await offerPdf(offer({ language: "nl" }));
    expect(Buffer.from(again.bytes).equals(Buffer.from(r.bytes))).toBe(true);
  });

  test("a per-month subscription renders on the same two pages", async () => {
    const items = [
      {
        description: "dembrane subscription",
        bullets: [],
        quantity: 12,
        unit_price_cents: 30000,
        vat_rate_bps: 2100,
      },
    ];
    for (const language of ["en", "nl"] as const) {
      const content = offer({ language, billing_unit: "month", items });
      const text = offerText(content);
      expect(text).toContain("| dembrane subscription | €");
      expect(text).toContain("| 12 |");
      const r = await offerPdf(content);
      expect(r.pageCount).toBe(2);
    }
  });

  test("each template puts the acceptance block on its own page and links the texts that apply", async () => {
    for (const template of ["subscription", "event", "custom"] as const)
      for (const language of ["en", "nl"] as const) {
        const content = offer({ template, language });
        const r = await offerPdf(content);
        expect(r.pageCount).toBe(2);
        expect(r.fields.every((f) => f.page === 2)).toBe(true);
        // The date and the signature share one line, the date first.
        const [date, signature] = r.fields.slice(-2);
        expect([date?.kind, signature?.kind]).toEqual(["date", "signature"]);
        expect((date?.y ?? 0) + (date?.height ?? 0)).toBeCloseTo(
          (signature?.y ?? 0) + (signature?.height ?? 0),
          6,
        );
        expect(date?.x).toBeLessThan(signature?.x ?? 0);
        const text = Buffer.from(r.bytes).toString("latin1");
        for (const kind of legalKinds(template))
          expect(text).toContain(`(${content.legal[kind].url})`);
        // A single event has no SLA, so its offer does not name one.
        if (template === "event") expect(text).not.toContain(`(${content.legal.sla.url})`);
        expect(text).toContain("DMSans-Text");
      }
  });

  test("a custom offer carries numbered amendments that take precedence, and every offer is signed electronically", async () => {
    const amendments = [
      {
        title: "Liability cap",
        body: "Regardless of article 12 of the General Terms and Conditions, dembrane's liability is capped at €30,000.\n\nThis applies per year.",
      },
    ];
    const text = offerText(offer({ template: "custom", amendments }));
    expect(text).toContain("## Amendments to the standard documents");
    expect(text).toContain("Amendment 1: Liability cap\nRegardless of article 12");
    expect(text).toContain("\nThis applies per year.");
    expect(text).toContain("5. Amendment 1: Liability cap, as set out in this offer.");
    expect(text).toContain("the amendment applies");
    expect(text).toContain("article 3:15a of the Dutch Civil Code");
    // Without amendments, the clause says nothing about them.
    const plain = offerText(offer({ template: "custom" }));
    expect(plain).not.toContain("Amendment");
    expect(plain).toContain("article 3:15a");
    const nl = offerText(offer({ template: "custom", language: "nl", amendments }));
    expect(nl).toContain("5. Aanvulling 1: Liability cap, zoals opgenomen in deze offerte.");
    expect(nl).toContain("artikel 3:15a BW");
    const pdf = await offerPdf(offer({ template: "custom", amendments }));
    expect(pdf.fields.every((f) => f.page === pdf.pageCount)).toBe(true);
  });

  test("the customer's own processing terms take the DPA's place in the list, and nothing says it is signed apart", () => {
    const own =
      "'GIBIT 2025 standaard' voor verwerking met aanpassingen zoals beschreven in het document 'Afwijkingen dembrane GIBIT 2025'";
    const nl = offerText(offer({ template: "event", language: "nl", processing_terms: own }));
    expect(nl).toContain(`3. ${own}.`);
    expect(nl).not.toContain("Verwerkersovereenkomst");
    expect(nl).not.toContain("apart ondertekend");
    // A subscription keeps its SLA as the only annex, with the customer's terms after it.
    const sub = offerText(offer({ processing_terms: "The customer's own processing terms" }));
    expect(sub).toContain("3. Annex A: Service Level Agreement");
    expect(sub).toContain("4. The customer's own processing terms.");
    expect(sub).not.toContain("Data Processing Agreement");
  });

  test("a long offer keeps its rows whole and still ends on the acceptance page", async () => {
    const one = offer().items[0] as OfferContent["items"][number];
    const r = await offerPdf(
      offer({ items: Array.from({ length: 8 }, () => ({ ...one, bullets: ["a", "b", "c"] })) }),
    );
    expect(r.pageCount).toBe(3);
    expect(r.fields.every((f) => f.page === 3)).toBe(true);
  });

  test("legal text preserves heading and clause text and splits only an attached website", () => {
    const body = [
      "#    Agreement",
      "###\t Scope of services",
      "1.20     Terms apply.",
      "Provider",
      "Website",
      "Purpose",
      "Provider (EU)https://portal.example/policy",
      "Records.",
      "Portal https://other.example",
      "https://portal.example",
      "Support.",
    ].join("\n");
    expect(legalBlocks(body)).toEqual([
      { kind: "heading", level: 1, text: "Agreement" },
      { kind: "heading", level: 2, text: "Scope of services" },
      { kind: "clause", number: "1.20", text: "Terms apply." },
      {
        kind: "table",
        header: ["Provider", "Website", "Purpose"],
        rows: [
          ["Provider (EU)", "https://portal.example/policy", "Records."],
          ["Portal https://other.example", "https://portal.example", "Support."],
        ],
      },
    ]);
  });

  test("a legal text gets back its headings, clauses, lists and tables", () => {
    const body = [
      "Article 2. Processing",
      "2.4. Processor shall not be permitted to:",
      "use the data for itself;",
      "sell the data.",
      "2.5. Workspaces and roles.",
      "Annex III. Sub-processors",
      "Sub-processor (location)",
      "Website",
      "Outsourced Processing",
      "Retention Periods",
      "DigitalOcean (EU)https://www.digitalocean.com/trust",
      "Hosting",
      "Duration of Agreement",
    ].join("\n");
    expect(legalBlocks(body)).toEqual([
      { kind: "heading", level: 2, text: "Article 2. Processing" },
      { kind: "clause", number: "2.4.", text: "Processor shall not be permitted to:" },
      { kind: "item", text: "use the data for itself;" },
      { kind: "item", text: "sell the data." },
      { kind: "clause", number: "2.5.", text: "Workspaces and roles." },
      { kind: "heading", level: 2, text: "Annex III. Sub-processors" },
      {
        kind: "table",
        header: [
          "Sub-processor (location)",
          "Website",
          "Outsourced Processing",
          "Retention Periods",
        ],
        rows: [
          [
            "DigitalOcean (EU)",
            "https://www.digitalocean.com/trust",
            "Hosting",
            "Duration of Agreement",
          ],
        ],
      },
    ]);
  });

  test("stamping values and the signature adds the audit page", async () => {
    const r = await textPdf("Plan", "# Plan\n\nText", { signing: true, language: "en" });
    const fields = r.fields.map((f, i) => ({ ...f, id: `f${i}` }));
    const values = { f0: "Anna", f1: "Wethouder", f2: "Gemeente", f3: "28-09-2026" };
    const out = await signedPdf(
      r.bytes,
      fields,
      values,
      { signature: png(), initials: null },
      {
        documentTitle: "Plan",
        documentId: "d",
        reference: null,
        version: 1,
        sha256: "a".repeat(64),
        signerName: "Anna",
        signerRole: "Wethouder",
        email: "a@b.example",
        organisation: "Gemeente",
        address: null,
        vatNumber: null,
        dpaAuthorised: true,
        signedAt: "2026-09-28T10:00:00.000Z",
        ip: "203.0.113.7",
        userAgent: "ua",
        confirmationText: "I, Anna, ...",
        signatureId: "s",
        method: "drawn",
        imageSha256: "b".repeat(64),
        language: "en",
        legal: [],
        trail: [
          {
            at: "2026-09-27T09:00:00.000Z",
            what: "Sent by Sam Staff (sam@dembrane.example), dembrane",
          },
          { at: "2026-09-28T09:58:00.000Z", what: "First opened by a@b.example" },
          { at: "2026-09-28T10:00:00.000Z", what: "Signed by a@b.example" },
        ],
      },
    );
    expect((await PDFDocument.load(out)).getPageCount()).toBe(r.pageCount + 1);
  });
});

describe("legal pages", () => {
  // Captures are copies of HTTPS pages. Resolve references as a browser would
  // after the HTML parser has decoded character references in the attributes.
  function activeContent(html: string): string[] {
    const active: string[] = [];
    for (const element of elements(readPage(html))) {
      const tag = element.tagName;
      if (
        tag === "script" &&
        (attribute(element, "type") !== "application/ld+json" || attribute(element, "src") != null)
      )
        active.push(tag);
      if (["iframe", "object", "embed", "base", "template"].includes(tag)) active.push(tag);
      for (const { name, value } of element.attrs) {
        const kind = referenceKind(name);
        if (
          name.startsWith("on") ||
          name === "srcdoc" ||
          name === "http-equiv" ||
          kind === "list" ||
          (kind === "url" && URL.parse(value, "https://www.dembrane.com/")?.protocol !== "https:")
        )
          active.push(tag + "." + name);
      }
    }
    return active;
  }

  test("captured pages contain legal text and metadata without executable site scripts", async () => {
    for (const kind of ["terms", "sla", "dpa"] as const)
      expect(activeContent(await fixtureHtml(kind))).toEqual([]);
  });

  test("legal captures accept HTTPS links, paths and fragments only", () => {
    expect(
      activeContent(
        '<a href="/terms"><img src="logo.png"></a><a href="#fees">Fees</a><a href="https://example.test/">Site</a>',
      ),
    ).toEqual([]);
    for (const href of [
      "http://example.test/",
      "https://[",
      "data:text/html,test",
      "custom:example",
      "java&#9;script:example",
      "VBScript:example",
    ])
      expect(activeContent(`<a href="${href}">link</a>`)).toEqual(["a.href"]);
    expect(activeContent('<svg><use xlink:href="data:,test"></use></svg>')).toEqual(["use.href"]);
    expect(
      activeContent(
        '<script src="/app.js"></script><img onerror="test"><iframe srcdoc="test"></iframe>',
      ),
    ).toEqual(["script", "img.onerror", "iframe", "iframe.srcdoc"]);
  });

  test("captured legal pages preserve the exact text and table layout used in offers", async () => {
    // legalSha256 deliberately ignores whitespace. Pin the actual customer copy as well.
    for (const [kind, title, digest] of [
      [
        "terms",
        "General Terms & Conditions",
        "19c80ddcd3b020b771e597c11bc039c30ff159135e39a004175fc5040aa04581",
      ],
      [
        "sla",
        "Service Level Agreement (SLA)",
        "e60990256143734ae08cc4cf45e633bc1a3599c0380a17c4e58d27543750ac31",
      ],
      [
        "dpa",
        "Data Processing Agreement (DPA)",
        "0c7e63568ee73ec0a31b3f9dd47acab1e7d5354739a1d618ec3e5e81345f40f5",
      ],
    ] as const) {
      const page = parseLegalPage(await fixtureHtml(kind));
      expect(page.title).toBe(title);
      expect(new Bun.CryptoHasher("sha256").update(page.body).digest("hex")).toBe(digest);
    }
  });
  test("a truncated prose block cannot become a legal version", () => {
    const html =
      '<h1>Our <i>terms</i></h1><span aria-label="Version">3.<b>1</b></span><div class="prose">' +
      "body ".repeat(100);
    expect(() => parseLegalPage(html)).toThrow(/missing/);
    expect(parseLegalPage(html + "</div>")).toMatchObject({ title: "Our terms", version: "3.1" });
  });
  test("the live HTML and the text capture of each page are the same text", async () => {
    for (const [kind, dump] of [
      ["terms", REFERENCE_TERMS],
      ["sla", REFERENCE_SLA],
      ["dpa", REFERENCE_DPA],
    ] as const) {
      const page = parseLegalPage(await fixtureHtml(kind));
      const capture = parseLegalDump(dump);
      expect(page.sha256).toBe(capture.sha256);
      expect([page.version, page.effectiveOn]).toEqual([capture.version, capture.effectiveOn]);
    }
    expect(parseLegalDump(REFERENCE_DPA).version).toBe("3.0.1");
  });
  test("the embedded first rows are the captures in reference/", async () => {
    for (const [file, text] of [
      ["legal-terms.txt", REFERENCE_TERMS],
      ["legal-sla.txt", REFERENCE_SLA],
      ["legal-dpa.txt", REFERENCE_DPA],
    ] as const)
      expect(await Bun.file(assetPath("accounts", "reference", file)).text()).toBe(text);
  });
  test("whitespace is layout, words are text", () => {
    expect(legalSha256("a b\n c")).toBe(legalSha256("a  b c"));
    expect(legalSha256("a b")).not.toBe(legalSha256("a c"));
    expect(() => parseLegalPage("<html><h1>x</h1></html>")).toThrow();
  });
});

describe("signing rules", () => {
  const field = (id: string, kind: string, key: string | null = null, required = true) =>
    ({ id, kind, key, required, label: id }) as unknown as FieldRow;
  const fields = [
    field("n", "name"),
    field("r", "role"),
    field("o", "text", "organisation"),
    field("c", "checkbox", null, false),
    field("s", "signature"),
  ];
  test("required fields, known fields, the right types", () => {
    expect(() => checkValues(fields, { n: "A", r: "B", o: "C" })).not.toThrow();
    expect(() => checkValues(fields, { n: "A", r: "", o: "C" })).toThrow(/r is required/);
    expect(() => checkValues(fields, { n: "A", r: "B", o: "C", x: "?" })).toThrow(/Unknown field/);
    expect(() => checkValues(fields, { n: "A", r: "B", o: "C", c: "yes" })).toThrow(/tick/);
    expect(signerFacts(fields, { n: " Anna ", r: "B", o: "" }, "Fallback BV")).toMatchObject({
      name: "Anna",
      organisation: "Fallback BV",
    });
  });
  test("signature images are PNGs of at most 512 KB", () => {
    expect(pngBytes(Buffer.from(png()).toString("base64"), "signature").byteLength).toBeGreaterThan(
      0,
    );
    expect(() => pngBytes(Buffer.from("GIF89a....").toString("base64"), "signature")).toThrow(
      /PNG/,
    );
  });
  test("the confirmation names the signer, the organisation, the document and its hash", () => {
    const doc = {
      kind: "offer",
      language: "en",
      title: "X x dembrane",
      reference: "DMB-1",
      sha256: "c".repeat(64),
    } as never;
    expect(
      confirmationText(doc, {
        name: "Anna",
        role: "Mayor",
        organisation: "Town",
        dpa_authorised: false,
      }),
    ).toBe(
      `I, Anna, Mayor, confirm that I may sign on behalf of Town, and I sign "X x dembrane" (DMB-1) as shown to me, SHA-256 ${"c".repeat(64)}. I am not authorised to agree to data processing on behalf of this organisation; the data processing agreement will be signed separately.`,
    );
    expect(
      confirmationText(doc, { name: "Anna", role: "", organisation: "Town", dpa_authorised: true }),
    ).toStartWith("I, Anna, confirm");
  });
});

describe("delivery to sam and Slack", () => {
  test("events go to the configured URL with the secret; 4xx is final, 5xx retries, unset fails the run", async () => {
    const seen: { url: string | null; secret: string | null; event: unknown }[] = [];
    const deliver =
      (status: number) =>
      async (t: { url: string | null; secret: string | null }, p: Record<string, unknown>) => {
        seen.push({ url: t.url, secret: t.secret, event: p.event });
        return { status, text: "" };
      };
    const p = { payload: { event: "account.document.signed" } };
    await runDeliverEvent(
      { deliver: deliver(204), url: "https://sam.example/hook", secret: "s3", logger: silent },
      p,
    );
    expect(seen[0]).toEqual({
      url: "https://sam.example/hook",
      secret: "s3",
      event: "account.document.signed",
    });
    await runDeliverEvent(
      { deliver: deliver(410), url: "https://sam.example/hook", secret: null, logger: silent },
      p,
    );
    await expect(
      runDeliverEvent(
        { deliver: deliver(502), url: "https://sam.example/hook", secret: null, logger: silent },
        p,
      ),
    ).rejects.toThrow(/502/);
    // Jobs are only queued while a receiver is set; one left over must not vanish.
    await expect(
      runDeliverEvent({ deliver: deliver(500), url: null, secret: null, logger: silent }, p),
    ).rejects.toThrow();
    expect(seen).toHaveLength(3);
  });
  test("Slack gets the line; a refusal retries; unset fails the run", async () => {
    const posted: unknown[] = [];
    await runNotifySlack(
      {
        post: async (_u, b) => {
          posted.push(b);
          return 200;
        },
        url: "https://hooks.slack.example/x",
      },
      { text: "signed" },
    );
    expect(posted).toEqual([{ text: "signed" }]);
    await expect(
      runNotifySlack(
        { post: async () => 500, url: "https://hooks.slack.example/x" },
        { text: "x" },
      ),
    ).rejects.toThrow();
    await expect(
      runNotifySlack({ post: async () => 500, url: null }, { text: "x" }),
    ).rejects.toThrow();
  });
});

describe("who signs, in the server's words", () => {
  test("says DPA, never the agreement spelled out, and ondertekent in Dutch", () => {
    const params = { document_title: "Offerte jaarlicentie DMB-DEMO-1" };
    expect(taskTitle({ code: "who_signs", params, title: null }, "nl-NL")).toBe(
      "Laat ons weten wie Offerte jaarlicentie DMB-DEMO-1 ondertekent",
    );
    expect(taskBody({ code: "who_signs", body: null }, "nl-NL")).toBe(
      "Wie de offerte ondertekent, wie de DPA ondertekent, en of je een eigen DPIA nodig hebt.",
    );
    expect(taskBody({ code: "who_signs", body: null }, "en-US")).toBe(
      "Who signs the offer, who signs the DPA, and whether you need a DPIA of your own.",
    );
    for (const language of LOCALES)
      expect(taskBody({ code: "who_signs", body: null }, language)).toContain("DPA");
  });

  test("the sign-the-DPA task says DPA in every language", () => {
    expect(taskTitle({ code: "sign_dpa", params: {}, title: null }, "en-US")).toBe(
      "Have the DPA signed",
    );
    expect(taskTitle({ code: "sign_dpa", params: {}, title: null }, "nl-NL")).toBe(
      "Laat de DPA ondertekenen",
    );
    for (const language of LOCALES) {
      expect(taskTitle({ code: "sign_dpa", params: {}, title: null }, language)).toContain("DPA");
      expect(taskBody({ code: "sign_dpa", body: null }, language)).toContain("DPA");
    }
  });
});

describe("onboarding task words", () => {
  test("every onboarding code has a title and body in each language the server writes", () => {
    for (const code of ONBOARDING_CODES)
      for (const language of LOCALES) {
        expect(taskTitle({ code, params: {}, title: null }, language)).not.toBe("");
        expect(taskBody({ code, body: null }, language)).toBeTruthy();
      }
    expect(taskTitle({ code: "explore_demo", params: {}, title: null }, "nl-NL")).toBe(
      "Bekijk de demo die we voor je hebben gemaakt",
    );
    expect(taskTitle({ code: "book_call", params: {}, title: null }, "en-US")).toBe(
      "Book a call with us",
    );
  });
});

describe("peppol", () => {
  const logger = { warn: () => {} } as never;
  const answer = (value: string, name: string) =>
    JSON.stringify({ matches: [{ participantID: { value }, entities: [{ name: [{ name }] }] }] });

  test("tries KvK, KBO, then a Dutch or Belgian VAT number", () => {
    expect(candidates({ kvk_number: "1234 5678" })).toEqual(["0106:12345678"]);
    expect(candidates({ kbo_number: "0123.456.789" })).toEqual(["0208:0123456789"]);
    expect(candidates({ vat_id: "nl 001234567 B01" })).toEqual(["9944:NL001234567B01"]);
    expect(candidates({ vat_id: "BE0123456789" })).toEqual([
      "9925:BE0123456789",
      "0208:0123456789",
    ]);
    expect(candidates({ vat_id: "DE123456789" })).toEqual([]);
  });

  test("the first identifier the directory knows wins; an empty answer tries the next", async () => {
    const asked: string[] = [];
    const fetchText = async (url: string) => {
      asked.push(url);
      return url.includes("0106")
        ? JSON.stringify({ matches: [] })
        : answer("9944:NL001234567B01", "Gemeente X");
    };
    expect(
      await lookupPeppol(
        { fetchText, logger },
        { kvk_number: "12345678", vat_id: "NL001234567B01" },
      ),
    ).toEqual({ participant_id: "9944:NL001234567B01", name: "Gemeente X" });
    expect(asked[0]).toContain(encodeURIComponent("iso6523-actorid-upis::0106:12345678"));
  });

  test("a directory that fails is no match", async () => {
    const fetchText = async () => {
      throw new Error("down");
    };
    expect(await lookupPeppol({ fetchText, logger }, { kvk_number: "12345678" })).toBeNull();
  });
});

describe("invoice parts", () => {
  const line = (cents: number, bps = 2100) => ({
    description: "Licence",
    quantity: 1,
    unit_price_cents: cents,
    vat_rate_bps: bps,
  });

  test("twelve monthly parts of a year's licence: equal cents, the rest in the last", () => {
    const parts = invoiceParts({ kind: "monthly", parts: 12 }, [line(250000)]);
    expect(parts.slice(0, 11).every((p) => p.subtotal_cents === 20833)).toBe(true);
    expect(parts[11]?.subtotal_cents).toBe(20837);
    expect(parts.reduce((s, p) => s + p.subtotal_cents, 0)).toBe(250000);
    expect(parts.reduce((s, p) => s + p.vat_cents, 0)).toBe(52500);
    expect(parts.map((p) => p.due)).toContainEqual({ kind: "month_start", months: 11 });
  });

  test("instalments by share: thirds that add up, at the offer's one rate", () => {
    const plan = {
      kind: "instalments" as const,
      parts: [
        { on: "signing", share_bps: 3333 },
        { on: "2026-12-01", share_bps: 3333 },
        { on: "2027-01-01", share_bps: 3334 },
      ],
    };
    const parts = invoiceParts(checkInvoicePlan(plan, [line(100001)]), [line(100001)]);
    expect(parts.map((p) => p.subtotal_cents)).toEqual([33330, 33330, 33341]);
    expect(parts.reduce((s, p) => s + p.total_cents, 0)).toBe(100001 + vatOf(100001, 2100));
  });

  test("a month later is the same day, or the month's last", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-15", 2)).toBe("2027-01-15");
    expect(dueOn({ kind: "date", date: "2026-01-01" }, "2026-03-01")).toBe("2026-03-01");
    // Monthly parts fall on the 1st of the following calendar months.
    expect(dueOn({ kind: "month_start", months: 1 }, "2026-10-23")).toBe("2026-11-01");
    expect(dueOn({ kind: "month_start", months: 3 }, "2026-11-30")).toBe("2027-02-01");
    expect(amsterdamDay(new Date("2026-10-24T22:30:00Z"))).toBe("2026-10-25");
  });
});
