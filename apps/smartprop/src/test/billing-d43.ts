import type { ChargeDto, PlanDto } from "@smartprop/shared";
import { BASE, FULL, PREMIUM, PRO, uuid } from "./billing";

/* Datos de ejemplo de D43: precios por periodo y cobros unicos (montos en la unidad minima, ficticios). */

/** Valores marcadores: si aparecen en el panel es porque se filtro un arancel (el panel no los muestra, D43). */
export const SETUP_LIST_MARK = 1_234_500;
export const SETUP_CALL_MARK = 777_700;

export const BASE_D43: PlanDto = {
  ...BASE,
  prices: [
    { billingCycle: "monthly", amount: 2_500_000, currency: "ARS" },
    { billingCycle: "quarterly", amount: 6_750_000, currency: "ARS" },
    { billingCycle: "annual", amount: 24_000_000, currency: "ARS" },
  ],
  setupListAmount: SETUP_LIST_MARK,
  setupCallAmount: SETUP_CALL_MARK,
};
export const PREMIUM_D43: PlanDto = {
  ...PREMIUM,
  price: { amount: 4_500_000, currency: "ARS" },
  prices: [
    { billingCycle: "monthly", amount: 4_500_000, currency: "ARS" },
    { billingCycle: "quarterly", amount: 12_150_000, currency: "ARS" },
    { billingCycle: "annual", amount: 43_200_000, currency: "ARS" },
  ],
  setupListAmount: SETUP_LIST_MARK,
  setupCallAmount: SETUP_CALL_MARK,
};
export const CATALOG_D43: PlanDto[] = [BASE_D43, PREMIUM_D43, PRO, FULL];

export const MP_URL = "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=test";
export const FOREIGN_URL = "https://mp.example/pay";

/** Un cobro de ejemplo: por defecto una configuracion pendiente con el link vigente (vence 48 h despues de `NOW`). */
export function charge(overrides: Partial<ChargeDto> = {}): ChargeDto {
  return {
    id: uuid(50),
    kind: "setup",
    status: "pending",
    planSlug: "premium",
    billingCycle: "monthly",
    amount: 9_000_000,
    currency: "ARS",
    priceVariant: "call",
    checkoutUrl: MP_URL,
    expiresAt: "2026-11-21T15:00:00.000Z",
    paidAt: null,
    createdAt: "2026-11-19T14:00:00.000Z",
    ...overrides,
  };
}
