"use client";

import type { CheckoutRequest, CheckoutResultDto } from "@smartprop/shared";
import { useState, useTransition } from "react";
import { checkoutOutcome, type CheckoutOutcome } from "../lib/checkout-outcome";
import { checkoutErrorText } from "../messages";
import type { ActionResult } from "../types/action-result";

export type CheckoutAction = (input: CheckoutRequest) => Promise<ActionResult<CheckoutResultDto>>;

export interface UseCheckoutOptions {
  action: CheckoutAction;
  /** Navegacion a Mercado Pago. Se inyecta para poder probarla; por defecto `window.location.assign`. */
  redirect?: (url: string) => void;
  /** Se llama cuando un cambio ya rige sin cobro (`applied`): la pantalla se actualiza. */
  onApplied?: () => void;
}

const defaultRedirect = (url: string): void => window.location.assign(url);

/**
 * Inicia un cobro o un cambio: la accion devuelve un resultado por tipo y la pantalla actua segun cual sea.
 *  - `subscription`: se redirige al link de Mercado Pago (la misma pestana).
 *  - `proration`, `scheduled`: queda el resultado para mostrarlo (monto y link, o fecha en que rige).
 *  - `applied`: ya rige, sin cobro.
 * Todo link se valida como direccion de Mercado Pago (`checkoutOutcome`); si no valida no se usa. Mientras dura (y ya
 * redirigido) queda `pending`, para que no se pueda disparar dos veces. Solo viaja `{ planSlug, billingCycle? }`: el
 * precio y la inmobiliaria los decide la API.
 */
export function useCheckout({ action, redirect = defaultRedirect, onApplied }: UseCheckoutOptions) {
  const [isPending, startTransition] = useTransition();
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CheckoutOutcome | null>(null);

  function start(request: CheckoutRequest, onFinished?: () => void): void {
    setError(null);
    setErrorKind(null);
    setOutcome(null);
    startTransition(async () => {
      const result = await action(request);
      if (!result.ok) {
        setError(checkoutErrorText(result.kind, result.code));
        setErrorKind(result.kind);
        onFinished?.();
        return;
      }
      const next = checkoutOutcome(result.data);
      if (next.kind === "invalid") {
        setError(checkoutErrorText("unknown"));
        onFinished?.();
        return;
      }
      if (next.kind === "redirect") {
        setRedirecting(true);
        redirect(next.url);
        return;
      }
      setOutcome(next);
      if (next.kind === "applied") onApplied?.();
      onFinished?.();
    });
  }

  return { pending: isPending || redirecting, redirecting, error, errorKind, outcome, start };
}
