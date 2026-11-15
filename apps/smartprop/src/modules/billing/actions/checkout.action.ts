"use server";

import { CheckoutDtoSchema, CheckoutRequestSchema, type CheckoutDto } from "@smartprop/shared";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

/**
 * `POST /billing/checkout`: alta de la suscripcion o cambio de plan. El cuerpo es SOLO `{ planSlug }`: el precio lo
 * decide la API desde `Plan` y el tenant sale de la sesion; el navegador nunca los manda (el schema es estricto y
 * se vuelve a validar aca). La API devuelve la direccion https de Mercado Pago a la que el cliente redirige.
 */
export async function checkoutAction(input: unknown): Promise<ActionResult<CheckoutDto>> {
  const parsed = CheckoutRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/billing/checkout", {
    method: "POST",
    body: { planSlug: parsed.data.planSlug },
    schema: CheckoutDtoSchema,
  });
}
