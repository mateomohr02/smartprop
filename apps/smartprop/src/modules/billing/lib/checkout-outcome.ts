import {
  isMercadoPagoCheckoutUrl,
  type BillingPrice,
  type CheckoutResultDto,
} from "@smartprop/shared";

/** Lo que la pantalla hace con el resultado de `POST /billing/checkout`, ya con los links validados. */
export type CheckoutOutcome =
  | { kind: "redirect"; url: string }
  | { kind: "proration"; url: string; price: BillingPrice }
  | { kind: "scheduled"; url: string; effectiveAt: string }
  | { kind: "applied" }
  | { kind: "invalid" };

/**
 * Convierte el resultado de la API. Todo link se valida con `isMercadoPagoCheckoutUrl` (https y host de Mercado
 * Pago) aunque el schema ya lo exija: un link que no valida NO se usa y el resultado es `invalid`.
 */
export function checkoutOutcome(result: CheckoutResultDto): CheckoutOutcome {
  switch (result.kind) {
    case "applied":
      return { kind: "applied" };
    case "subscription":
      return isMercadoPagoCheckoutUrl(result.checkoutUrl)
        ? { kind: "redirect", url: result.checkoutUrl }
        : { kind: "invalid" };
    case "proration":
      return isMercadoPagoCheckoutUrl(result.checkoutUrl)
        ? {
            kind: "proration",
            url: result.checkoutUrl,
            price: { amount: result.amount, currency: result.currency },
          }
        : { kind: "invalid" };
    case "scheduled":
      return isMercadoPagoCheckoutUrl(result.checkoutUrl)
        ? { kind: "scheduled", url: result.checkoutUrl, effectiveAt: result.effectiveAt }
        : { kind: "invalid" };
  }
}
