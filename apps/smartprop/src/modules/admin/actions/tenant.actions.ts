"use server";

import {
  AdminChangeTenantStatusSchema,
  AdminTenantDetailDtoSchema,
  AdminTenantFeaturesDtoSchema,
  CreateAdminTenantResultDtoSchema,
  CreateAdminTenantSchema,
  OnboardingChecklistDtoSchema,
  OnboardingChecklistItemSchema,
  OnboardingRunDtoSchema,
  RetryOnboardingRequestSchema,
  SetEmailDomainStatusSchema,
  TenantEmailSenderDtoSchema,
  UpdateAdminTenantSchema,
  UpdateChecklistItemSchema,
  UpdateTenantEmailSenderSchema,
  UpdateTenantFeaturesSchema,
  type AdminTenantDetailDto,
  type AdminTenantFeaturesDto,
  type CreateAdminTenantResultDto,
  type OnboardingChecklistDto,
  type OnboardingRunDto,
  type TenantEmailSenderDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Escrituras de B1. Cada accion vuelve a validar con el schema compartido (el navegador no es confiable) y llama a la
 * API por el cliente autenticado: el tenant va en la RUTA (nunca en el cuerpo) y la API decide el rol, el 2FA y que
 * recurso existe. Ninguna pide ni envia datos de personas: el alta no recibe al titular (SEC-15).
 */

/** `POST /admin/tenants`: alta. Devuelve el comando `onboard`. */
export async function createTenantAction(
  input: unknown,
): Promise<ActionResult<CreateAdminTenantResultDto>> {
  const parsed = CreateAdminTenantSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/admin/tenants", {
    method: "POST",
    body: parsed.data,
    schema: CreateAdminTenantResultDtoSchema,
  });
}

/** `PUT /admin/tenants/:id`: datos de la inmobiliaria (dominio, zona horaria, tanda, datos legales). */
export async function updateTenantAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<AdminTenantDetailDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = UpdateAdminTenantSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}`, {
    method: "PUT",
    body: parsed.data,
    schema: AdminTenantDetailDtoSchema,
  });
}

/** `POST /admin/tenants/:id/status`: cambio manual de estado con motivo. 409 `ACTIVATION_BLOCKED` lista lo que falta. */
export async function changeTenantStatusAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<AdminTenantDetailDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = AdminChangeTenantStatusSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/status`, {
    method: "POST",
    body: parsed.data,
    schema: AdminTenantDetailDtoSchema,
  });
}

/** `PUT /admin/tenants/:id/features`: la lista completa de complementos y funcionalidades a medida. */
export async function updateTenantFeaturesAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<AdminTenantFeaturesDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = UpdateTenantFeaturesSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/features`, {
    method: "PUT",
    body: parsed.data,
    schema: AdminTenantFeaturesDtoSchema,
  });
}

/** `PUT /admin/tenants/:id/email-sender`: remitente. Cambiar de dominio lo vuelve a «sin verificar». */
export async function updateEmailSenderAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<TenantEmailSenderDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = UpdateTenantEmailSenderSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/email-sender`, {
    method: "PUT",
    body: parsed.data,
    schema: TenantEmailSenderDtoSchema,
  });
}

/** `PUT /admin/tenants/:id/email-domain-status`: marcar el dominio como verificado (manual en el MVP-A, RT-18). */
export async function setEmailDomainStatusAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<TenantEmailSenderDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = SetEmailDomainStatusSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/email-domain-status`, {
    method: "PUT",
    body: parsed.data,
    schema: TenantEmailSenderDtoSchema,
  });
}

/** `PUT /admin/tenants/:id/checklist/:item`: marca un item de la checklist guiada. */
export async function updateChecklistItemAction(
  tenantId: string,
  item: string,
  input: unknown,
): Promise<ActionResult<OnboardingChecklistDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsedItem = OnboardingChecklistItemSchema.safeParse(item);
  if (!parsedItem.success) return invalidInput();
  const parsed = UpdateChecklistItemSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/checklist/${parsedItem.data}`, {
    method: "PUT",
    body: parsed.data,
    schema: OnboardingChecklistDtoSchema,
  });
}

/** `POST /admin/tenants/:id/onboarding/retry`: deja los pasos fallidos listos para volver a ejecutar `onboard`. */
export async function retryOnboardingAction(
  tenantId: string,
): Promise<ActionResult<OnboardingRunDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = RetryOnboardingRequestSchema.safeParse({});
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/onboarding/retry`, {
    method: "POST",
    body: parsed.data,
    schema: OnboardingRunDtoSchema,
  });
}
