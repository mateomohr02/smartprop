import type { PlanSlug } from "@smartprop/shared";
import { PENDING } from "./pending";

/**
 * UNICA FUENTE DE VERDAD de los precios del sitio comercial (D14, D24).
 *
 * VALORES DE PRUEBA, CLARAMENTE FALSOS: el humano los reemplaza por los reales (calculados con los pilotos, en
 * ARS) y pone `PRICING_IS_PLACEHOLDER = false` ANTES de publicar. Mientras sean de prueba, la pagina de planes
 * lo avisa y, con `VERCEL_ENV=production`, el sitio comercial no se construye (ver `readiness.ts`).
 *
 * Montos: enteros en la unidad minima (centavos de peso), nunca `float`.
 *  - monthly: abono mensual.
 *  - setupInCall: setup contratando en la llamada (con descuento).
 *  - setupOutOfCall: setup sin llamada (precio real, D14).
 */
export const PRICING_IS_PLACEHOLDER = true;

export interface SellablePlanPricing {
  monthly: number;
  setupInCall: number;
  setupOutOfCall: number;
}

export type SellablePlanSlug = Extract<PlanSlug, "base" | "premium">;

export const PRICING: Readonly<Record<SellablePlanSlug, SellablePlanPricing>> = {
  base: { monthly: 1_111_100, setupInCall: 2_222_200, setupOutOfCall: 3_333_300 },
  premium: { monthly: 4_444_400, setupInCall: 5_555_500, setupOutOfCall: 6_666_600 },
};

export const PRICING_COPY = {
  intro:
    "Precios en pesos, con ajuste trimestral por IPC. Sin límite de propiedades, leads ni usuarios.",
  /** Regla del descuento (D14): misma regla y misma ventana para todos. La ventana exacta no esta cerrada. */
  discountRule: `${PENDING} Regla y ventana del descuento por contratar en la llamada (D14: igual para todos, por escrito en la propuesta).`,
  placeholderNotice:
    "Los precios que ves son valores de prueba y no son los precios reales de SmartProp.",
} as const;

const ARS = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });

/** Formatea un monto en la unidad minima como pesos (`$ 11.111,00`). */
export function formatArs(minorUnits: number): string {
  return ARS.format(minorUnits / 100);
}
