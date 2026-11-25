"use server";

import {
  AdminTenantDetailDtoSchema,
  SetTenantComplimentaryRequestSchema,
  type AdminTenantDetailDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Bonificacion de la suscripcion (D45, B1). Solo el superadmin la pone o la quita: la API decide el rol y el 2FA. Cada
 * accion vuelve a validar con el schema compartido; el tenant va en la RUTA y el cuerpo solo lleva el motivo.
 */

/** `PUT /admin/tenants/:id/complimentary`: pone la marca (o cambia el motivo) con un motivo obligatorio. */
export async function setTenantComplimentaryAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<AdminTenantDetailDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = SetTenantComplimentaryRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/complimentary`, {
    method: "PUT",
    body: parsed.data,
    schema: AdminTenantDetailDtoSchema,
  });
}

/** `DELETE /admin/tenants/:id/complimentary`: quita la marca (idempotente). */
export async function clearTenantComplimentaryAction(
  tenantId: string,
): Promise<ActionResult<AdminTenantDetailDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/complimentary`, {
    method: "DELETE",
    schema: AdminTenantDetailDtoSchema,
  });
}
