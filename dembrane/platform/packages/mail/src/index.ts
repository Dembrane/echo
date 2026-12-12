export { type MailLog, maskAddress, recipientMatcher, withRecipientAllowlist } from "./allowlist";
export * as brand from "./brand";
export * as email from "./email";
export { type EmailFrame, emailFrame, emailText, type RenderedEmail } from "./email";
export {
  broadcastMailerFromSettings,
  type MailSettings,
  mailerFromSettings,
  missingMailKey,
} from "./factory";
export {
  buildBroadcastUnsubscribeHeaders,
  createUnsubscribeToken,
  EMAIL_TOPICS,
  type EmailTopic,
  escapeHtml,
  headerAddress,
  headerMailbox,
  headerName,
  headerText,
  hmacEmail,
  type MailAttachment,
  MailDeliveryError,
  type Mailer,
  type MailMessage,
  type MailStream,
  MemoryMailer,
  type SendResult,
  StreamRouterMailer,
  type StreamRouterOptions,
  sanitizeHeaders,
  UNSUBSCRIBE_TOKEN_SECONDS,
  type UnsubscribeTokenPayload,
  verifyUnsubscribeToken,
} from "./mailer";
export { ScalewayMailer, type ScalewayMailOptions } from "./scaleway";
export { SendGridMailer, type SendGridOptions } from "./sendgrid";
