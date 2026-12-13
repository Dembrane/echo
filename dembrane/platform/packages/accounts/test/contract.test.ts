import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import * as C from "../src/contract";
import * as F from "../src/fixtures";

// The UI is built against these fixtures; each must parse against the schema the route
// returns, so a contract change that breaks them fails here first.
const cases: [string, z.ZodType, unknown][] = [
  ["accountPage", C.AccountPage, F.accountPage],
  ["offerDetail", C.DocumentDetail, F.offerDetail],
  ["signedDpaDetail", C.DocumentDetail, F.signedDpaDetail],
  ["signTask", C.Task, F.signTask],
  ["billingTask", C.Task, F.billingTask],
  ["billingTaskDone", C.Task, F.billingTaskDone],
  ["ticket", C.Ticket, F.ticket],
  ["signRequest", C.SignRequest, F.signRequest],
  ["signResponse", C.SignResponse, F.signResponse],
  ["signingRequests", C.SigningRequests, F.signingRequests],
  ["accountList", C.AccountList, F.accountList],
  ["accountCard", C.AccountCard, F.accountCard],
  ["pushOfferRequest", C.PushOfferRequest, F.pushOfferRequest],
  ["pushOfferResponse", C.PushOfferResponse, F.pushOfferResponse],
  ["createAccountResponse", C.CreateAccountResponse, F.createAccountResponse],
  ["offerFieldsResponse", C.DocumentFields, F.offerFieldsResponse],
  ["tasksSummary", C.TasksSummary, F.tasksSummary],
  ["onboardingResponse", C.OnboardingResponse, F.onboardingResponse],
  ["demoCreateRequest", C.DemoCreateRequest, F.demoCreateRequest],
  ["demoRunning", C.DemoStatus, F.demoRunning],
  ["demoFailed", C.DemoStatus, F.demoFailed],
  ["demoDraft", C.DemoStatus, F.demoDraft],
  ["demoPublished", C.DemoStatus, F.demoPublished],
  ["demoCheckRequest", C.DemoCheckRequest, F.demoCheckRequest],
  ["demoCheckNewContact", C.DemoCheck, F.demoCheckNewContact],
  ["demoCheckCustomer", C.DemoCheck, F.demoCheckCustomer],
  ["demoCheckTwoOrganisations", C.DemoCheck, F.demoCheckTwoOrganisations],
  ["demoCreateInOrganisationRequest", C.DemoCreateRequest, F.demoCreateInOrganisationRequest],
  ["demoDraftInOrganisation", C.DemoStatus, F.demoDraftInOrganisation],
  ["demoPublishedInOrganisation", C.DemoStatus, F.demoPublishedInOrganisation],
];

describe("contract fixtures", () => {
  for (const [name, schema, value] of cases)
    test(`${name} parses`, () => {
      const r = schema.safeParse(value);
      if (!r.success) throw new Error(`${name}: ${JSON.stringify(r.error.issues, null, 2)}`);
      expect(r.success).toBe(true);
    });

  test("the demo scenario is all there", () => {
    const page = F.accountPage;
    expect(page.organisation.name).toBe("Example Town Council (sample)");
    expect(page.tasks.find((t) => t.kind === "sign")?.status).toBe("open");
    expect(page.tasks.find((t) => t.kind === "billing_details")?.locked).toBe(true);
    const offer = page.documents.find((d) => d.kind === "offer");
    expect(offer?.status).toBe("sent");
    expect(F.offerDetail.legal.map((l) => l.version)).toEqual(["2.0", "1.1", "3.0.1"]);
    expect(F.offerDetail.fields.some((f) => f.kind === "signature")).toBe(true);
    expect(page.documents.find((d) => d.status === "signed")?.signed_pdf_url).toBeTruthy();
    const invoice = page.documents.find((d) => d.kind === "invoice");
    expect(invoice?.invoice?.bank_transfer.iban).toBeTruthy();
    expect(page.tickets[0]?.messages.map((m) => m.from)).toEqual(["customer", "dembrane"]);
  });

  test("offer totals in the fixtures add up in integer cents", () => {
    const lines = F.offerDetail.lines ?? [];
    expect(lines.reduce((s, l) => s + l.net_cents, 0)).toBe(F.offerDetail.subtotal_cents as number);
    expect(lines.reduce((s, l) => s + l.vat_cents, 0)).toBe(F.offerDetail.vat_cents as number);
    expect((F.offerDetail.subtotal_cents as number) + (F.offerDetail.vat_cents as number)).toBe(
      F.offerDetail.total_cents as number,
    );
  });

  // main's views.ts ticketView: a new web pod can be served by an API pod still on the previous release.
  test("a ticket from the previous release's API parses, legacy statuses read as today's", () => {
    const msg = {
      id: crypto.randomUUID(),
      body: "Hoe?",
      from: "customer",
      created_at: "2026-11-24T12:00:00.000Z",
    };
    const old = (status: string, closed_at: string | null) => ({
      id: crypto.randomUUID(),
      subject: "Vraag",
      status,
      created_at: "2026-11-24T12:00:00.000Z",
      updated_at: "2026-11-24T12:00:00.000Z",
      closed_at,
      messages: [msg],
    });
    expect(C.Ticket.parse(old("open", null))).toMatchObject({
      status: "waiting_on_dembrane",
      resolved_at: null,
      messages: [{ author_name: null }],
    });
    expect(C.Ticket.parse(old("closed", "2026-11-25T12:00:00.000Z"))).toMatchObject({
      status: "resolved",
      resolved_at: null,
    });
    expect(C.Ticket.parse(old("waiting_on_customer", null)).status).toBe("waiting_on_customer");
  });

  test("an account card from the previous release's API parses with no ticket counts", () => {
    const { open_tickets: _open, total_tickets: _total, ...old } = F.accountCard;
    expect(C.AccountCard.parse(old)).toMatchObject({ open_tickets: 0, total_tickets: 0 });
  });

  test("an invoice's payment link is http or https, never a script or data link", () => {
    const invoice = (payment_url: unknown) =>
      C.InvoiceUpsertRequest.safeParse({
        number: "2026-0421",
        issued_on: "2026-12-01",
        due_on: "2026-12-31",
        subtotal_cents: 125_000,
        vat_cents: 26_250,
        total_cents: 151_250,
        status: "open",
        payment_url,
      });
    for (const ok of ["https://www.mollie.com/checkout/abc", "http://localhost:3000/pay", null])
      expect([ok, invoice(ok).success]).toEqual([ok, true]);
    expect(invoice(undefined).data?.payment_url).toBeNull();
    for (const bad of [
      "javascript:alert(document.cookie)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "mailto:finance@example.test",
      "https://pay.example.test/a b",
      "not a link",
    ])
      expect([bad, invoice(bad).success]).toEqual([bad, false]);
  });

  test("every route names a permission and zod schemas", () => {
    for (const [name, r] of Object.entries(C.ROUTES)) {
      expect(r.path.startsWith("/api/v2/")).toBe(true);
      expect(r.permission).toBeTruthy();
      for (const k of ["request", "response", "query"] as const) {
        const s = (r as Record<string, unknown>)[k];
        if (s !== undefined)
          expect(typeof (s as z.ZodType).safeParse, `${name}.${k}`).toBe("function");
      }
    }
  });
});
