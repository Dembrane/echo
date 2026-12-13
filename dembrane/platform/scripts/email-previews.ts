/**
 * Renders every email the platform sends, in English and Dutch, with sample data, to one
 * folder: <name>.<locale>.html and .txt, plus an index.html that shows them side by side.
 * For reviewing copy and design without sending anything.
 *
 *   bun scripts/email-previews.ts [outdir]   (default: ./email-previews)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type EmailTemplate, render, subjectOf } from "../packages/account/src/emails";
import {
  freeAiOutEmail,
  paymentFailedEmail,
  tierExpiredEmail,
  tierExpiringSoonEmail,
} from "../packages/billing/src/emails";
import { supportEmail } from "../packages/staff/src/emails";
import {
  orgInviteEmail,
  supportAccessEmail,
  tierDowngradedEmail,
  workspaceInviteEmail,
} from "../packages/tenancy/src/emails";

const out = path.resolve(process.argv[2] ?? "email-previews");
const LOCALES = ["en-US", "nl-NL"] as const;
const D = "https://dashboard.dembrane.com";
const offer = {
  org_name: "Gemeente Utrecht",
  document_title: "Gemeente Utrecht x dembrane 2027",
  sign_url: `${D}/o/1/account/documents/2/sign`,
};

const signer = {
  ...offer,
  sign_url: `${offer.sign_url}?invite=example`,
  valid_until: "2027-01-15",
  billing_until: "2027-01-31T12:15:00Z",
};

type Preview = (locale: string) => { subject: string; html: string; text: string };
const catalog =
  (t: EmailTemplate): Preview =>
  (locale) => ({
    subject: subjectOf(t, locale) ?? "",
    ...render(t, locale),
  });

/** The call-to-cash flow first, in the order a customer meets them. */
const previews: Record<string, Preview> = {
  account_invite: catalog({
    template: "account_invite",
    data: { org_name: offer.org_name, sign_in_url: `${D}/o/1/account` },
  }),
  account_demo_ready: catalog({
    template: "account_demo_ready",
    data: {
      demo_name: "Wijkraad Lombok",
      org_name: offer.org_name,
      demo_url: `${D}/login?next=${encodeURIComponent("/nl-NL/w/1/projects/2/overview")}`,
    },
  }),
  account_offer_sent: catalog({
    template: "account_offer_sent",
    data: {
      ...offer,
      reference: "OFF-2027-014",
      total_cents: "1210000",
      currency: "EUR",
      valid_until: signer.valid_until,
      manager_name: "Anna de Vries",
    },
  }),
  account_signer_invite: catalog({
    template: "account_signer_invite",
    data: { ...signer, inviter_name: "Bram Jansen" },
  }),
  account_signer_reminder: catalog({
    template: "account_signer_invite",
    data: { ...signer, inviter_name: "Sanne Bakker", reminder: "yes" },
  }),
  account_room_invite: catalog({
    template: "account_room_invite",
    data: {
      org_name: offer.org_name,
      inviter_name: "Bram Jansen",
      room_url: `${D}/o/1/account/join?invite=abc`,
      expires_at: "2027-01-31T12:15:00Z",
    },
  }),
  account_room_added: catalog({
    template: "account_room_invite",
    data: {
      org_name: offer.org_name,
      inviter_name: "Bram Jansen",
      room_url: `${D}/o/1/account`,
      added: "yes",
    },
  }),
  account_signed_copy: catalog({
    template: "account_signed_copy",
    data: {
      org_name: offer.org_name,
      document_title: offer.document_title,
      document_url: offer.sign_url,
      reference: "OFF-2027-014",
      signer_name: "Alex de Vries",
      signer_email: "alex@example.test",
      signed_at: "2027-01-07T10:00:00Z",
      document_id: "00000000-0000-4000-8000-000000000002",
      sha256: "abcdef01".repeat(8),
      attached: "yes",
    },
  }),
  account_document_withdrawn: catalog({
    template: "account_document_withdrawn",
    data: {
      org_name: offer.org_name,
      account_url: `${D}/o/1/account`,
      document_title: offer.document_title,
      manager_name: "Anna de Vries",
      note: "A corrected offer with the new start date follows this week.",
    },
  }),
  account_task_reminder: catalog({
    template: "account_task_reminder",
    data: {
      org_name: offer.org_name,
      account_url: `${D}/o/1/account`,
      task_title: "Billing details",
      task_body:
        "Who we invoice: legal name, address, VAT or KvK number, billing email and, if you use one, your PO number.",
      manager_name: "Anna de Vries",
    },
  }),
  account_confirmation_code: catalog({
    template: "account_confirmation_code",
    data: { code: "482913" },
  }),
  sign_in_code: catalog({ template: "sign_in_code", data: { code: "482913" } }),
  payment_failed: (l) => paymentFailedEmail(`${D}/o/1/settings/billing`, l),
  tier_expiring: (l) =>
    tierExpiringSoonEmail(
      {
        workspaceName: "Participatie 2027",
        currentTier: "Pro",
        expiresDate: "1 November 2026",
        workspaceUrl: `${D}/w/1/settings/billing`,
      },
      l,
    ),
  tier_expired: (l) =>
    tierExpiredEmail(
      {
        workspaceName: "Participatie 2027",
        fromTier: "Pro",
        freezeItems: ["Freeze API access (existing tokens keep working; no new tokens)"],
        revertItems: ["Remove your custom logo (revert to dembrane logo)"],
        workspaceUrl: `${D}/w/1/settings/billing`,
      },
      l,
    ),
  free_ai_out: (l) =>
    freeAiOutEmail(
      {
        name: "Gemeente Utrecht",
        resetDate: "1 December 2026",
        workspaceUrl: `${D}/w/1/settings/billing`,
      },
      l,
    ),
  tier_downgraded: (l) =>
    tierDowngradedEmail(
      {
        workspaceName: "Participatie 2027",
        fromTier: "Pro",
        toTier: "free",
        downgradedAtHuman: "12 October 2026",
        freezeItems: ["Freeze data export (existing files stay; new exports blocked)"],
        revertItems: [],
        workspaceUrl: `${D}/w/1`,
      },
      l,
    ),
  org_invite: (l) =>
    orgInviteEmail(
      {
        inviterName: "Bram Jansen",
        orgName: "Gemeente Utrecht",
        role: "admin",
        inviteUrl: D,
        expiresAt: "2027-01-31T12:15:00Z",
      },
      l,
    ),
  workspace_invite: (l) =>
    workspaceInviteEmail(
      { inviterName: "Bram Jansen", workspaceName: "Participatie 2027", inviteUrl: D },
      l,
    ),
  verify_email: catalog({ template: "verify_email", data: { verify_url: `${D}/verify?t=x` } }),
  reset_password: catalog({ template: "reset_password", data: { reset_url: `${D}/reset?t=x` } }),
  report_published: catalog({
    template: "report_published",
    data: {
      portal_url: "https://portal.dembrane.com",
      project_id: "p1",
      token: "t",
      conversation_name: "Wijkgesprek Overvecht",
    },
  }),
  support_reply: catalog({
    template: "support_reply",
    data: {
      content: "full",
      ticket_number: "42",
      ticket_url: `${D}/en-US/support/1`,
      resolved: "no",
      first_name: "Anna",
      subject: "Export to PDF spins forever",
      message:
        "Thanks for the details.\n\nWe found the cause and shipped a fix. Could you try again?",
      author_name: "Sameer",
    },
  }),
  support_opened: catalog({
    template: "support_opened",
    data: {
      content: "full",
      ticket_number: "43",
      ticket_url: `${D}/en-US/support/2`,
      resolved: "no",
      first_name: "Anna",
      subject: "Your export did not finish",
      message:
        "We saw your PDF export stop halfway this morning. We restarted it and it finished; the file is in your downloads now.",
      author_name: "Sameer",
    },
  }),
  support_reply_pointer: catalog({
    template: "support_reply",
    data: {
      content: "pointer",
      ticket_number: "42",
      ticket_url: `${D}/en-US/support/1`,
      resolved: "yes",
      first_name: "Anna",
    },
  }),
  support_resolved: catalog({
    template: "support_resolved",
    data: {
      content: "full",
      ticket_number: "42",
      ticket_url: `${D}/en-US/support/1`,
      first_name: "Anna",
      subject: "Export to PDF spins forever",
    },
  }),
  support_resolved_pointer: catalog({
    template: "support_resolved",
    data: { content: "pointer", ticket_number: "42", ticket_url: `${D}/en-US/support/1` },
  }),
  support_requester_replied: catalog({
    template: "support_requester_replied",
    data: {
      content: "full",
      ticket_number: "42",
      ticket_url: `${D}/en-US/admin/support/1`,
      resolved: "no",
      first_name: "Sameer",
      subject: "Export to PDF spins forever",
      message: "I tried again this morning and it still stops at 80%.",
      author_name: "Anna",
    },
  }),
  support_requester_replied_pointer: catalog({
    template: "support_requester_replied",
    data: {
      content: "pointer",
      ticket_number: "42",
      ticket_url: `${D}/en-US/admin/support/1`,
      resolved: "no",
      first_name: "Sameer",
    },
  }),
  support_received: catalog({
    template: "support_received",
    data: {
      content: "full",
      ticket_number: "44",
      ticket_url: `${D}/en-US/support/3`,
      resolved: "no",
      first_name: "Anna",
      subject: "Export to PDF spins forever",
      message: "The export of the Council survey stops at 80%.",
      author_name: "Anna",
    },
  }),
  support_received_pointer: catalog({
    template: "support_received",
    data: {
      content: "pointer",
      ticket_number: "44",
      ticket_url: `${D}/en-US/support/3`,
      resolved: "no",
      first_name: "Anna",
    },
  }),
  support_reopened: catalog({
    template: "support_reopened",
    data: {
      content: "full",
      ticket_number: "42",
      ticket_url: `${D}/en-US/admin/support/1`,
      resolved: "no",
      first_name: "Sameer",
      subject: "Export to PDF spins forever",
      message: "It broke again after the update.",
      author_name: "Anna",
    },
  }),
  support_reopened_pointer: catalog({
    template: "support_reopened",
    data: {
      content: "pointer",
      ticket_number: "42",
      ticket_url: `${D}/en-US/admin/support/1`,
      resolved: "no",
      first_name: "Sameer",
    },
  }),
  support_assigned: catalog({
    template: "support_assigned",
    data: {
      content: "full",
      ticket_number: "42",
      ticket_url: `${D}/en-US/admin/support/1`,
      first_name: "Sameer",
      subject: "Export to PDF spins forever",
    },
  }),
  support_assigned_pointer: catalog({
    template: "support_assigned",
    data: { content: "pointer", ticket_number: "42", ticket_url: `${D}/en-US/admin/support/1` },
  }),
  support_request: (l) =>
    supportAccessEmail(
      "Participatie 2027",
      { kind: "request", staffName: "Sameer", note: "", settingsUrl: D },
      l,
    ),
  staff_support_joined: (l) =>
    supportEmail(
      "support_access_joined",
      { workspace_name: "Participatie 2027", staff_name: "Sameer", settings_url: D },
      l,
    ),
};

mkdirSync(out, { recursive: true });
const rows: string[] = [];
for (const [name, make] of Object.entries(previews)) {
  const cells: string[] = [];
  for (const locale of LOCALES) {
    const r = make(locale);
    const file = `${name}.${locale}`;
    writeFileSync(path.join(out, `${file}.html`), r.html);
    writeFileSync(path.join(out, `${file}.txt`), `Subject: ${r.subject}\n\n${r.text}`);
    cells.push(
      `<td><p><b>${locale}</b> · ${r.subject.replace(/</g, "&lt;")}</p><iframe src="${file}.html"></iframe></td>`,
    );
  }
  rows.push(`<tr><th colspan="2">${name}</th></tr><tr>${cells.join("")}</tr>`);
}
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><meta charset="utf-8"><title>Email previews</title><style>body{font-family:system-ui;margin:24px}th{text-align:left;padding-top:32px}iframe{width:640px;height:900px;border:1px solid #ddd}</style><table>${rows.join("")}</table>`,
);
process.stdout.write(
  `${Object.keys(previews).length} emails x ${LOCALES.length} languages in ${out}\n`,
);
