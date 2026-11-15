import { z } from "zod";

/**
 * Pasos AUTOMATIZADOS del script `onboard <slug>` (D1.5 punto 2, D15 punto 6, RT-18), en orden de ejecución.
 * En el MVP-A el script automatiza base de datos, Vercel y variables; DNS, email y Search Console son la
 * checklist guiada (`ONBOARDING_CHECKLIST_ITEMS`). Agregar un paso al final no rompe corridas viejas
 * (*expand*, D4): un paso ausente cuenta como `pending`.
 *  - `create_tenant`: `Tenant` en `provisioning`.
 *  - `create_site`: `TenantSite` validado con `TenantSiteSchema`.
 *  - `generate_secrets`: `REVALIDATE_SECRET` y `SITE_API_KEY`, guardados cifrados.
 *  - `upload_assets`: imágenes a Cloudinary (`smartprop/<tenantId>/`).
 *  - `invite_owner`: crea al dueño y le envía la invitación.
 *  - `create_vercel_project`: proyecto de Vercel con Root Directory, rama y Ignored Build Step.
 *  - `set_env_vars`: `TENANT_ID`, `API_URL`, `REVALIDATE_SECRET`, `SITE_API_KEY` en el proyecto.
 *  - `deploy_preview`: despliegue de vista previa protegida (contraseña y `noindex`), sin producción.
 */
export const ONBOARDING_STEPS = [
  "create_tenant",
  "create_site",
  "generate_secrets",
  "upload_assets",
  "invite_owner",
  "create_vercel_project",
  "set_env_vars",
  "deploy_preview",
] as const;
export const OnboardingStepSchema = z.enum(ONBOARDING_STEPS, "El paso del onboarding no es válido");
export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;

export const ONBOARDING_STEP_STATUSES = ["pending", "running", "succeeded", "failed"] as const;
export const OnboardingStepStatusSchema = z.enum(
  ONBOARDING_STEP_STATUSES,
  "El estado del paso del onboarding no es válido",
);
export type OnboardingStepStatus = z.infer<typeof OnboardingStepStatusSchema>;

/** Estado de una corrida de `onboard` (`OnboardingRun`): se deduce de sus pasos. */
export const ONBOARDING_RUN_STATUSES = ["pending", "running", "failed", "succeeded"] as const;
export const OnboardingRunStatusSchema = z.enum(
  ONBOARDING_RUN_STATUSES,
  "El estado del onboarding no es válido",
);
export type OnboardingRunStatus = z.infer<typeof OnboardingRunStatusSchema>;

/** Grupos de la checklist guiada (RT-18). */
export const ONBOARDING_CHECKLIST_GROUPS = ["dns", "email", "search_console", "review"] as const;
export const OnboardingChecklistGroupSchema = z.enum(
  ONBOARDING_CHECKLIST_GROUPS,
  "El grupo de la checklist no es válido",
);
export type OnboardingChecklistGroup = z.infer<typeof OnboardingChecklistGroupSchema>;

/**
 * Ítems de la checklist guiada de onboarding (RT-18; D1.5 punto 4; arquitectura "Emails desde el dominio").
 * En el MVP-A los marca a mano el superadmin: no hay automatización de DNS, email ni Search Console.
 *  dns: acceso al DNS · registros del sitio · dominio agregado en Vercel · SSL activo · redirect canónico.
 *  email: dominio en el proveedor · DKIM · SPF (fusionado con el existente) · DMARC · dominio verificado ·
 *         email de prueba desde el dominio.
 *  search_console: propiedad verificada (TXT) · sitemap enviado.
 *  review: el cliente aprobó la vista previa protegida.
 */
export const ONBOARDING_CHECKLIST_ITEMS = [
  "dns_access",
  "dns_site_records",
  "vercel_domain_attached",
  "ssl_active",
  "canonical_redirect",
  "email_domain_registered",
  "email_dkim",
  "email_spf",
  "email_dmarc",
  "email_domain_verified",
  "email_test_sent",
  "search_console_property",
  "search_console_sitemap",
  "client_preview_approved",
] as const;
export const OnboardingChecklistItemSchema = z.enum(
  ONBOARDING_CHECKLIST_ITEMS,
  "El ítem de la checklist no es válido",
);
export type OnboardingChecklistItem = z.infer<typeof OnboardingChecklistItemSchema>;

/** `not_applicable` exige una nota (p. ej. el cliente ya tenía su propiedad de Search Console verificada). */
export const CHECKLIST_ITEM_STATUSES = ["pending", "done", "not_applicable"] as const;
export const ChecklistItemStatusSchema = z.enum(
  CHECKLIST_ITEM_STATUSES,
  "El estado del ítem no es válido",
);
export type ChecklistItemStatus = z.infer<typeof ChecklistItemStatusSchema>;
