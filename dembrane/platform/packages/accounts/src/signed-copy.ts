import { sendEmail } from "@dembrane/account";
import { translator } from "@dembrane/i18n";
import type { AccountsDeps, Conn } from "./deps";
import { customerSignUrl } from "./invoice";
import type { DocumentRow, OrgRow } from "./storage";
import { store } from "./storage";

/**
 * A signed PDF up to this size travels with the email. Mail providers refuse messages near
 * 30 MB and base64 adds a third, so larger copies are linked instead.
 */
export const MAX_ATTACHED_BYTES = 8 * 1024 * 1024;

export interface SignedCopy {
  readonly signerName: string;
  readonly signerEmail: string;
  readonly customerEmails: readonly string[];
  readonly signedAt: string;
  readonly pdfKey: string;
  readonly pdfSha256: string;
  readonly pdfBytes: number;
}

/**
 * After the final signature, the customer signers and the people who run the account (owners and admins) each
 * get one email with the signing details and the signed PDF, in the document's language.
 * The customer's own act sets it off, and it is queued in the signing transaction, so it
 * exists only if the signature does. An address that is both signer and admin gets one.
 * Returns the queued addresses for the staff timeline.
 */
export async function emailSignedCopy(
  d: AccountsDeps,
  tx: Conn,
  org: OrgRow,
  doc: DocumentRow,
  copy: SignedCopy,
): Promise<string[]> {
  const addresses = new Map<string, string | null>();
  for (const email of copy.customerEmails) addresses.set(email.trim().toLowerCase(), null);
  for (const m of await store.members(tx, org.id)) {
    if (!m.verified || !m.email || (m.role !== "owner" && m.role !== "admin")) continue;
    const email = m.email.trim().toLowerCase();
    if (!addresses.has(email)) addresses.set(email, m.appUserId);
  }
  const attached = copy.pdfBytes <= MAX_ATTACHED_BYTES;
  const language = doc.language === "nl" ? "nl" : "en";
  const filename = `${doc.title.replace(/[^A-Za-z0-9._ -]+/g, "_")} (signed).pdf`;
  for (const [index, [email, adminId]] of [...addresses].entries())
    await d.jobs.enqueue(
      sendEmail,
      {
        to: email,
        language,
        subject: translator(language)("email.account_signed_copy.subject"),
        template: "account_signed_copy",
        delivery: { kind: "signed_copy", orgId: org.id, subjectId: doc.id, adminId },
        data: {
          org_name: org.name,
          document_title: doc.title,
          ...(doc.reference && { reference: doc.reference }),
          signer_name: copy.signerName,
          signer_email: copy.signerEmail,
          signed_at: copy.signedAt,
          document_id: doc.id,
          sha256: copy.pdfSha256,
          attached: attached ? "yes" : "no",
          document_url: customerSignUrl(d.settings.dashboardUrl, org.id, doc.id),
        },
        ...(attached && {
          attachments: [{ key: copy.pdfKey, filename, content_type: "application/pdf" }],
        }),
        context: `account signed copy ${doc.id}`,
      },
      { tx, workflowId: `accounts.signed-copy:${doc.id}:${adminId ?? `signer-${index}`}` },
    );
  return [...addresses.keys()];
}
