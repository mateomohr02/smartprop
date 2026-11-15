"use server";

import {
  ExportDownloadDtoSchema,
  ExportDtoSchema,
  ExportRequestSchema,
  TotpVerifySchema,
  type ExportDownloadDto,
  type ExportDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Exportacion de datos a pedido de una inmobiliaria (D25). El pedido y su estado van por la API; la descarga pide el codigo
 * 2FA del superadmin EN CADA descarga (`POST .../download` con `{ code }`), devuelve una URL firmada de 15 minutos y la API
 * limita las descargas por pedido. El codigo no se guarda ni se registra; la URL se devuelve a quien la pidio y no se persiste.
 */

/** `POST /admin/tenants/:id/export`: solicita la exportacion. 409 si ya hay un pedido activo. */
export async function requestExportAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<ExportDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = ExportRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/export`, {
    method: "POST",
    body: parsed.data,
    schema: ExportDtoSchema,
  });
}

/** `POST /admin/tenants/:id/exports/:exportId/download` con el codigo 2FA. */
export async function downloadExportAction(
  tenantId: string,
  exportId: string,
  input: unknown,
): Promise<ActionResult<ExportDownloadDto>> {
  if (!Id.safeParse(tenantId).success || !Id.safeParse(exportId).success) return invalidInput();
  const parsed = TotpVerifySchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/exports/${exportId}/download`, {
    method: "POST",
    body: parsed.data,
    schema: ExportDownloadDtoSchema,
  });
}
