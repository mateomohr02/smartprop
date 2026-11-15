"use client";

import type { PlanSlug } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useCheckout, type CheckoutAction } from "../hooks/use-checkout";
import { MESSAGES } from "../messages";

export interface PayNowButtonProps {
  /** Plan actual de la suscripcion vencida. */
  planSlug: PlanSlug;
  action: CheckoutAction;
  redirect?: (url: string) => void;
}

/**
 * "Pagar con Mercado Pago" de la pantalla de pago (P8, D11): inicia el cobro del plan actual. El cliente solo manda el
 * `planSlug`. Si Mercado Pago ya tiene la suscripcion (409) se explica que reintenta el cobro (ver pedido de contrato:
 * la API hoy rechaza el checkout del mismo plan).
 */
export function PayNowButton({ planSlug, action, redirect }: PayNowButtonProps) {
  const checkout = useCheckout({ action, ...(redirect ? { redirect } : {}) });
  return (
    <div className="space-y-2">
      <Button type="button" disabled={checkout.pending} onClick={() => checkout.start(planSlug)}>
        {checkout.redirecting ? MESSAGES.plans.redirecting : MESSAGES.overdue.payNow}
      </Button>
      {checkout.error ? (
        <Alert variant="error">
          {checkout.errorKind === "conflict" ? MESSAGES.overdue.conflict : checkout.error}
        </Alert>
      ) : null}
    </div>
  );
}
