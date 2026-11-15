"use client";

import type { CheckoutDto, PlanSlug } from "@smartprop/shared";
import { useState, useTransition } from "react";
import { checkoutErrorText } from "../messages";
import type { ActionResult } from "../types/action-result";

export type CheckoutAction = (input: { planSlug: PlanSlug }) => Promise<ActionResult<CheckoutDto>>;

export interface UseCheckoutOptions {
  action: CheckoutAction;
  /** Navegacion a Mercado Pago. Se inyecta para poder probarla; por defecto `window.location.assign`. */
  redirect?: (url: string) => void;
}

const defaultRedirect = (url: string): void => window.location.assign(url);

/**
 * Inicia el cobro de un plan: la accion devuelve la direccion de Mercado Pago y se redirige ahi. Mientras dura (y ya
 * redirigido) queda `pending`, para que no se pueda disparar dos veces. Solo viaja el `planSlug`: el precio y la
 * inmobiliaria los decide la API. Solo se redirige a `https` (el schema compartido ya lo exige; esto es la segunda barrera).
 */
export function useCheckout({ action, redirect = defaultRedirect }: UseCheckoutOptions) {
  const [isPending, startTransition] = useTransition();
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<string | null>(null);

  function start(planSlug: PlanSlug, onFailure?: () => void): void {
    setError(null);
    setErrorKind(null);
    startTransition(async () => {
      const result = await action({ planSlug });
      if (result.ok && result.data.checkoutUrl.startsWith("https://")) {
        setRedirecting(true);
        redirect(result.data.checkoutUrl);
        return;
      }
      if (result.ok) {
        setError(checkoutErrorText("unknown"));
      } else {
        setError(checkoutErrorText(result.kind, result.code));
        setErrorKind(result.kind);
      }
      onFailure?.();
    });
  }

  return { pending: isPending || redirecting, redirecting, error, errorKind, start };
}
