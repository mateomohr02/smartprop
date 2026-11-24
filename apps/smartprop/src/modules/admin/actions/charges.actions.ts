"use server";

import {
  ChargeDtoSchema,
  CreateSetupChargeRequestSchema,
  WaiveSetupRequestSchema,
  type ChargeDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Cobro de configuracion (D43, B1). Cada accion vuelve a validar con el schema compartido (el navegador no es
 * confiable): el tenant va en la RUTA y el cuerpo NO lleva monto, vencimiento ni link: el superadmin elige plan y variante
 * y la API calcula el monto desde `Plan`. El motivo de una bonificacion queda solo en el cobro (la API no lo audita en
 * texto libre) y la pantalla pide no escribir datos personales.
 */

/** `POST /admin/tenants/:id/setup-charge`: genera el link de pago. Uno nuevo cancela el anterior. */
export async function createSetupChargeAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<ChargeDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = CreateSetupChargeRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/setup-charge`, {
    method: "POST",
    body: parsed.data,
    schema: ChargeDtoSchema,
  });
}

/** `POST /admin/tenants/:id/setup-charge/waive`: bonifica la configuracion con un motivo obligatorio. */
export async function waiveSetupChargeAction(
  tenantId: string,
  input: unknown,
): Promise<ActionResult<ChargeDto>> {
  if (!Id.safeParse(tenantId).success) return invalidInput();
  const parsed = WaiveSetupRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/tenants/${tenantId}/setup-charge/waive`, {
    method: "POST",
    body: parsed.data,
    schema: ChargeDtoSchema,
  });
}
