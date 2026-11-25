/**
 * Acciones del `AuditLog` que escribe el backoffice (D20: "toda operación del superadmin queda en `AuditLog`").
 * `AuditLog.action` es texto libre en la base (sin CHECK): estas constantes fijan los nombres para que la API,
 * el panel de auditoría (`GET /admin/audit`) y las pruebas hablen igual. `entity` es el nombre del modelo.
 * `before`/`after` excluyen campos 🟠 (secretos) y datos personales; el superadmin actúa fuera de un tenant,
 * así que el tenant afectado va en `app.audit_tenant_id` (segunda ampliación de D20).
 */
export const ADMIN_AUDIT_ACTIONS = {
  tenantCreate: "admin.tenant.create",
  tenantUpdate: "admin.tenant.update",
  tenantStatusChange: "admin.tenant.status_change",
  tenantFeaturesUpdate: "admin.tenant.features_update",
  tenantEmailSenderUpdate: "admin.tenant.email_sender_update",
  tenantEmailDomainStatus: "admin.tenant.email_domain_status",
  siteDraftSave: "admin.site.draft_save",
  sitePreviewCreate: "admin.site.preview_create",
  sitePublish: "admin.site.publish",
  siteRollback: "admin.site.rollback",
  onboardingChecklistUpdate: "admin.onboarding.checklist_update",
  onboardingRetry: "admin.onboarding.retry",
  deploymentRecord: "admin.deployment.record",
  deploymentUpdate: "admin.deployment.update",
  errorResolve: "admin.error.resolve",
  errorReopen: "admin.error.reopen",
  outboxRetry: "admin.outbox.retry",
  setupChargeCreate: "admin.charge.create",
  setupWaive: "admin.charge.waive",
  tenantComplimentarySet: "admin.tenant.complimentary_set",
  tenantComplimentaryCleared: "admin.tenant.complimentary_cleared",
} as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[keyof typeof ADMIN_AUDIT_ACTIONS];

export const ADMIN_AUDIT_ENTITIES = [
  "Tenant",
  "TenantSite",
  "TenantSiteVersion",
  "TenantFeature",
  "OnboardingRun",
  "Deployment",
  "ErrorLog",
  "OutboxJob",
  "Charge",
] as const;
export type AdminAuditEntity = (typeof ADMIN_AUDIT_ENTITIES)[number];
