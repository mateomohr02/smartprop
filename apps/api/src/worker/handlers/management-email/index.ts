export {
  createManagementEmailHandler,
  isManagementEmailPayload,
  ManagementEmailJobError,
  PANEL_BASE_PATH,
  type ManagementEmailHandlerDeps,
  type ManagementEmailLogger,
} from "./management-email.handler.js";
export { buildAlertsDigestEmail, type AlertsDigestInput } from "./alerts-digest-content.js";
export {
  buildRentAdjustmentNoticeEmail,
  type RentAdjustmentNoticeInput,
} from "./rent-adjustment-notice-content.js";
export {
  buildSettlementIssuedEmail,
  type SettlementIssuedInput,
} from "./settlement-issued-content.js";
export { hasPdfMagicBytes } from "./settlement-issued.js";
