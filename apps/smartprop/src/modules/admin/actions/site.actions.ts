"use server";

import {
  CreateSitePreviewRequestSchema,
  PublishSiteRequestSchema,
  RollbackSiteRequestSchema,
  SaveSiteDraftSchema,
  SiteDraftDtoSchema,
  SitePreviewDtoSchema,
  SitePublishResultDtoSchema,
  SiteVersionNumberSchema,
  type SiteDraftDto,
  type SitePreviewDto,
  type SitePublishResultDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Escrituras del editor de `TenantSite` (B2, L07). La configuracion se valida con `TenantSiteSchema` (dentro de
 * `SaveSiteDraftSchema`) tanto en el formulario como aca y de nuevo en la API, que ademas chequea el plan. El tenant
 * viaja en la ruta. La direccion de la vista previa lleva un token de un solo uso: se devuelve a quien la pidio y no
 * se registra ni se guarda.
 */

/** `PATCH /admin/tenants/:id/site/draft`: guarda el borrador completo. 409 si otro superadmin guardo antes. */
export async function saveSiteDraftAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<SiteDraftDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = SaveSiteDraftSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/site/draft`, {
    method: "PATCH",
    body: parsed.data,
    schema: SiteDraftDtoSchema,
  });
}

/** `POST /admin/tenants/:id/site/publish`: publica el borrador como una version nueva. */
export async function publishSiteAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<SitePublishResultDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = PublishSiteRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/site/publish`, {
    method: "POST",
    body: parsed.data,
    schema: SitePublishResultDtoSchema,
  });
}

/** `POST /admin/tenants/:id/site/rollback/:version`: vuelve a una version anterior (crea una nueva). */
export async function rollbackSiteAction(
  tenantId: string,
  version: number,
  input: unknown,
): Promise<ActionResult<SitePublishResultDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  if (!SiteVersionNumberSchema.safeParse(version).success) return invalidInput();
  const parsed = RollbackSiteRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/site/rollback/${version}`, {
    method: "POST",
    body: parsed.data,
    schema: SitePublishResultDtoSchema,
  });
}

/** `POST /admin/tenants/:id/site/preview`: direccion firmada de la vista previa del borrador guardado. */
export async function createSitePreviewAction(
  tenantId: string,
): Promise<ActionResult<SitePreviewDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = CreateSitePreviewRequestSchema.safeParse({});
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/site/preview`, {
    method: "POST",
    body: parsed.data,
    schema: SitePreviewDtoSchema,
  });
}
