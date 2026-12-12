import type { Codes } from "./types";

/** Documents in a customer account: offers, agreements, invoices, and signing them. */
export const document = {
  "document.not_found": {
    action: "none",
    detail: "Document not found",
    description:
      "The document does not exist, is still a draft, or belongs to another organisation.",
  },
  "document.signer_only": {
    action: "none",
    detail: "Only {signer_email} can sign this document",
    description: "The document names one signer and the caller is someone else.",
  },
  "document.decline_signer_only": {
    action: "none",
    detail: "Only {signer_email} can decline this document",
    description: "The document names one signer and someone else tried to decline it.",
  },
  "document.not_declinable": {
    action: "none",
    detail: "This document cannot be declined now",
    description: "Only a sent or viewed document that needs a signature can be declined.",
  },
  "document.not_awaiting_signature": {
    action: "none",
    detail: "This document is not waiting for a signature",
    description: "The signing page was opened for a document that is not sent or viewed.",
  },
  "document.no_pdf": {
    action: "none",
    detail: "This document has no PDF",
    description: "The document's PDF is missing from storage.",
  },
  "document.file_integrity": {
    action: "contact_support",
    detail: "The stored file could not be verified. Please contact support.",
    description:
      "A document, earlier signed copy or acceptance attachment failed its integrity check.",
  },
  "document.not_signed": {
    action: "none",
    detail: "This document is not signed",
    description: "The signed PDF was asked for before the document was signed.",
  },
  "document.verified_email_required": {
    action: "sign_in",
    detail: "Sign in with a verified email address to sign",
    description: "Signing needs a session with a verified email address.",
  },
  "document.no_signature_needed": {
    action: "none",
    detail: "This document does not need a signature",
    description: "A signature was sent for a document that asks for none.",
  },
  "document.already_signed": {
    action: "none",
    detail: "This document is already signed",
    description: "The document was signed before, possibly by a racing request.",
  },
  "document.declined": {
    action: "none",
    detail: "This document was declined",
    description: "The document was declined and can no longer be signed.",
  },
  "document.withdrawn": {
    action: "none",
    detail: "This document was withdrawn",
    description: "Staff voided the document; it can no longer be signed.",
  },
  "document.offer_expired": {
    action: "contact_support",
    detail: "This offer expired on {valid_until}; ask us for a new one",
    description: "The offer's valid-until date has passed.",
  },
  "document.changed": {
    action: "retry",
    detail: "The document changed since you opened it. Reload it and read it again before signing.",
    description: "The sha256 the signer's page presented no longer matches the document.",
  },
  "document.signing_unavailable": {
    action: "contact_support",
    detail: "This document cannot be signed right now; we have been told.",
    description: "The stored PDF is missing or no longer matches its sha256; an error is logged.",
  },
  "document.dpa_not_authorised": {
    action: "fix_input",
    detail: "Only someone authorised to agree to data processing signs this",
    description: "A DPA was signed without confirming the signer is authorised.",
  },
  "document.confirmation_mismatch": {
    action: "fix_input",
    detail: "The confirmation text does not match what this document asks: {expected}",
    description: "The confirmation sentence differs from the one the server builds.",
  },
  "document.signature_unreadable": {
    action: "fix_input",
    detail: "The signature image could not be read as a PNG",
    description: "pdf-lib could not decode the signature or initials PNG.",
  },
  "document.image_too_large": {
    action: "fix_input",
    detail: "The {what} image is larger than 512 KB",
    description: "The signature or initials image is over 512 KB. what is signature or initials.",
  },
  "document.image_not_png": {
    action: "fix_input",
    detail: "The {what} image must be a PNG",
    description: "The signature or initials image is not a PNG. what is signature or initials.",
  },
  "document.field_unknown": {
    action: "retry",
    detail: "Unknown field {key}",
    description: "A value was sent for a field the document does not have.",
  },
  "document.field_tick_invalid": {
    action: "fix_input",
    detail: "{label}: tick or untick",
    description: "A checkbox field got a value that is not true or false.",
  },
  "document.signed_awaiting": {
    action: "none",
    detail: "Your signature is in; the other signature is still to come",
    description:
      "A document that asks for more than one signature has every customer signature it asks for; the rest is dembrane's.",
  },
  "document.second_signer_same": {
    action: "none",
    detail: "You signed already; someone else from your organisation signs second",
    description:
      "The first signer of a document that asks for a second signatory tried to sign again.",
  },
  "document.second_signer_only": {
    action: "none",
    detail: "Only {email} can sign second",
    description: "Someone other than the second signatory the offer names tried to sign second.",
  },
  "document.countersign_not_asked": {
    action: "none",
    detail: "This document asks for no counter-signature, or it is in already",
    audience: "staff",
    description:
      "Staff tried to counter-sign a document that does not ask for dembrane's signature, or has it.",
  },
  "document.countersign_not_you": {
    action: "none",
    detail: "Only {email} can counter-sign this offer",
    audience: "staff",
    description:
      "A staff member other than the one the offer names, or a staff key, tried to counter-sign.",
  },
  "document.annex_invalid": {
    action: "fix_input",
    detail: "An annex must be a PDF of at most 10 MB",
    audience: "staff",
    description: "The file given as an annex is not a readable PDF, or is too large.",
  },
  "document.annex_limit": {
    action: "fix_input",
    detail: "An offer takes at most {max} annexes",
    audience: "staff",
    description: "A draft offer already has the most annexes it can carry.",
  },
  "document.annex_not_found": {
    action: "none",
    detail: "This offer has no annex {number}",
    audience: "staff",
    description: "An annex number that is not on the draft.",
  },
  "document.choose_one": {
    action: "fix_input",
    detail: "Tick exactly one of the options",
    description:
      "An offer that asks the signer to pick one option was signed with none or several ticked.",
  },
  "document.option_unknown": {
    action: "fix_input",
    detail: "{option} is not one of this offer's options",
    audience: "staff",
    description: "An acceptance recorded outside dembrane names an option the offer does not have.",
  },
  "document.field_must_tick": {
    action: "fix_input",
    detail: "{label} must be ticked",
    description: "A required checkbox field is not ticked.",
  },
  "document.field_text_invalid": {
    action: "fix_input",
    detail: "{label}: expected text",
    description: "A text field got a value that is not text.",
  },
  "document.field_required": {
    action: "fix_input",
    detail: "{label} is required",
    description: "A required text field is empty.",
  },
  "document.field_date_invalid": {
    action: "fix_input",
    detail: "{label} must be a real date, not in the future and not before the document was sent",
    description:
      "A date field is not a day-month-year date, is in the future, or is before the document was sent.",
  },
  "document.pdf_invalid": {
    action: "fix_input",
    detail: "pdf_base64 is not a PDF",
    audience: "staff",
    description: "The uploaded base64 does not start with a PDF header.",
  },
  "document.pdf_unreadable": {
    action: "fix_input",
    detail: "pdf_base64 is not a readable PDF",
    audience: "staff",
    description: "The uploaded PDF could not be parsed to count its pages.",
  },
  "document.supersede_not_found": {
    action: "none",
    detail: "Document to supersede not found",
    audience: "staff",
    description: "The document a new one replaces does not exist or is of another kind.",
  },
  "document.signed_cannot_supersede": {
    action: "none",
    detail: "A signed document cannot be superseded",
    audience: "staff",
    description: "Signed documents are final; a replacement is a new document.",
  },
  "document.already_replaced": {
    action: "none",
    detail: "This document was already replaced by another version",
    audience: "staff",
    description:
      "A second revision of an offer another sent version already replaced; revise the newer one.",
  },
  "document.title_required": {
    action: "fix_input",
    detail: "A document needs a title",
    audience: "staff",
    description: "A document was created without a title.",
  },
  "document.vat_treatment": {
    action: "fix_input",
    detail: "A reverse-charged or outside-EU offer has only 0% lines",
    audience: "staff",
    description: "An offer marked reverse charge or outside the EU had a line with VAT.",
  },
  "document.content_required": {
    action: "fix_input",
    detail: "A document needs a body or a PDF",
    audience: "staff",
    description: "A document was created with neither a body nor a PDF.",
  },
  "document.fields_invalid": {
    action: "fix_input",
    detail: "{problem}",
    audience: "staff",
    description:
      "The placed signing fields do not fit the document (off the page, or no signature or name field).",
  },
  "document.fields_fixed": {
    action: "none",
    detail: "Fields are fixed once a document is sent",
    audience: "staff",
    description: "Fields can only be placed on a draft.",
  },
  "document.already_sent": {
    action: "none",
    detail: "This document was already sent",
    audience: "staff",
    description: "Send was asked for a document that is no longer a draft.",
  },
  "document.signed_cannot_void": {
    action: "none",
    detail: "A signed document cannot be voided",
    audience: "staff",
    description: "Signed documents are final and cannot be withdrawn.",
  },
  "document.outside_via_invalid": {
    action: "fix_input",
    detail: "A document of this kind cannot be accepted that way",
    audience: "staff",
    description:
      "An offer is accepted outside dembrane by order letter, email or paper; a DPA on paper or as their own document.",
  },
  "document.outside_date_invalid": {
    action: "fix_input",
    detail: "The acceptance date cannot be in the future or before the document was sent",
    audience: "staff",
    description: "The day given for an acceptance outside dembrane falls outside the window.",
  },
  "document.evidence_invalid": {
    action: "fix_input",
    detail: "The evidence must be a PDF or an email saved as EML",
    audience: "staff",
    description:
      "The evidence file of an acceptance outside dembrane is neither a PDF nor an email.",
  },
  "document.no_evidence": {
    action: "none",
    detail: "This document has no evidence of an acceptance outside dembrane",
    audience: "staff",
    description: "Evidence was asked for a document that was not accepted outside dembrane.",
  },
  "document.void_reason_required": {
    action: "fix_input",
    detail: "Give a reason to void an acceptance",
    audience: "staff",
    description: "Voiding a document accepted outside dembrane needs a reason for the record.",
  },
  "document.not_withdrawn": {
    action: "none",
    detail: "This document has not been withdrawn",
    audience: "staff",
    description: "A withdrawal message was asked for a document that is not void.",
  },
} as const satisfies Codes<"document">;
