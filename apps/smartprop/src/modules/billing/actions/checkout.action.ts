"use server";

import {
  CheckoutRequestSchema,
  CheckoutResultDtoSchema,
  type CheckoutResultDto,
} from "@smartprop/shared";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

/**
 * `POST /billing/checkout`: alta de la suscripcion, cambio de plan o de periodo (D43). El cuerpo es SOLO
 * `{ planSlug, billingCycle? }`: el precio lo decide la API desde `Plan`/`PlanPrice` y el tenant sale de la sesion; el
 * navegador nunca los manda (el schema es estricto y se vuelve a validar aca). La respuesta es un resultado por tipo
 * (`subscription`, `proration`, `scheduled`, `applied`) y todo link de pago ya viene validado como de Mercado Pago.
 */
export async function checkoutAction(input: unknown): Promise<ActionResult<CheckoutResultDto>> {
  const parsed = CheckoutRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/billing/checkout", {
    method: "POST",
    body: parsed.data,
    schema: CheckoutResultDtoSchema,
  });
}
