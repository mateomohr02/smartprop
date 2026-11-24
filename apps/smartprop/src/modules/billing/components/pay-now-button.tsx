"use client";

import type { BillingCycle, PlanSlug } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useCheckout, type CheckoutAction } from "../hooks/use-checkout";
import { MESSAGES } from "../messages";
import { CheckoutResult } from "./checkout-result";

export interface PayNowButtonProps {
  /** Plan actual de la suscripcion vencida. */
  planSlug: PlanSlug;
  /** Periodo actual: al regularizar se manda explicito para no volver a mensual sin querer (D43.4). */
  billingCycle?: BillingCycle;
  action: CheckoutAction;
  redirect?: (url: string) => void;
  timeZone?: string;
}

/**
 * "Pagar con Mercado Pago" de la pantalla de pago (P8, D11, D24.6): con la suscripcion vencida la API deja contratar
 * cualquier plan vendible, el actual incluido; este boton inicia el cobro del plan actual. El cliente solo manda el
 * `planSlug` (y el periodo): el precio sale del servidor.
 */
export function PayNowButton({
  planSlug,
  billingCycle,
  action,
  redirect,
  timeZone = "America/Argentina/Buenos_Aires",
}: PayNowButtonProps) {
  const checkout = useCheckout({ action, ...(redirect ? { redirect } : {}) });
  return (
    <div className="space-y-2">
      <Button
        type="button"
        disabled={checkout.pending}
        onClick={() => checkout.start({ planSlug, ...(billingCycle ? { billingCycle } : {}) })}
      >
        {checkout.redirecting ? MESSAGES.plans.redirecting : MESSAGES.overdue.payNow}
      </Button>
      {checkout.error ? <Alert variant="error">{checkout.error}</Alert> : null}
      <CheckoutResult outcome={checkout.outcome} timeZone={timeZone} />
    </div>
  );
}
