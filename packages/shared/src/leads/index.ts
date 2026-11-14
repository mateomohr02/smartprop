// CRM de leads (M5-01): contacto, lead, actividades, visitas, consentimiento, formulario público, DTOs del
// panel y payloads de los emails por outbox. Los enums de dominio viven en ../enums (una sola definición); se
// reexportan por comodidad.
export {
  LEAD_STATUSES,
  LeadStatusSchema,
  LEAD_TRANSITION_TARGETS,
  LeadTransitionTargetSchema,
  type LeadStatus,
  type LeadTransitionTarget,
} from "../enums/lead-status.enum.js";
export {
  LEAD_LOST_REASONS,
  LeadLostReasonSchema,
  type LeadLostReason,
} from "../enums/lead-lost-reason.enum.js";
export {
  LEAD_SOURCES,
  LeadSourceSchema,
  MANUAL_LEAD_SOURCES,
  ManualLeadSourceSchema,
  type LeadSource,
  type ManualLeadSource,
} from "../enums/lead-source.enum.js";
export {
  LEAD_ACTIVITY_TYPES,
  LeadActivityTypeSchema,
  MANUAL_ACTIVITY_TYPES,
  ManualActivityTypeSchema,
  type LeadActivityType,
  type ManualActivityType,
} from "../enums/lead-activity-type.enum.js";
export { VISIT_STATUSES, VisitStatusSchema, type VisitStatus } from "../enums/visit-status.enum.js";

export * from "./limits.js";
export * from "./consent.schema.js";
export * from "./contact.schema.js";
export * from "./lead-transitions.js";
export * from "./public-lead.schema.js";
export * from "./contact-form-state.js";
export * from "./lead.schema.js";
export * from "./visit.schema.js";
export * from "./email-payload.js";
export * from "./activity.dto.js";
export * from "./visit.dto.js";
export * from "./lead.dto.js";
