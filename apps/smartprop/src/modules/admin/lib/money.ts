import type { BillingPrice } from "@smartprop/shared";

/** Monto en la unidad minima (centavos) a texto es-AR (`$ 15.000,00`). */
export function formatPrice(price: BillingPrice): string {
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: price.currency,
  }).format(price.amount / 100);
}
