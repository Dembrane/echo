export { EMAIL_RE, normaliseEmail } from "@dembrane/core";
export type { AccountDeps, Jobs } from "./deps";
export {
  type EmailTemplate,
  render,
  type SupportEmail,
  type SupportReplyData,
  type SupportResolvedData,
  subjectOf,
} from "./emails";
export { inviteAcceptUrl, inviteHash } from "./invites/hash";
export { type AccountDelivery, emailHandler, sendEmail } from "./jobs";
export { type AccountApiDeps, accountRoutes } from "./routes";
export { flagsHighRisk, getMe, trainingStatus } from "./service";
