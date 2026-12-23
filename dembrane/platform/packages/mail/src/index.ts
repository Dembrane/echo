export { type MailLog, maskAddress, recipientMatcher, withRecipientAllowlist } from "./allowlist";
export * as brand from "./brand";
export * as email from "./email";
export { type EmailFrame, emailFrame, emailText, type RenderedEmail } from "./email";
export { type MailSettings, mailerFromSettings, mailGap, missingMailKey } from "./factory";
export {
  escapeHtml,
  type MailAttachment,
  type Mailer,
  type MailMessage,
  type MailReceipt,
  MemoryMailer,
} from "./mailer";
export { ScalewayMailer, type ScalewayMailOptions } from "./scaleway";
export { SendGridMailer, type SendGridOptions } from "./sendgrid";
