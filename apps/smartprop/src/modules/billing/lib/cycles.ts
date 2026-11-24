import {
  BILLING_CYCLES,
  BILLING_CYCLE_MONTHS,
  type BillingCycle,
  type BillingPrice,
  type PlanDto,
} from "@smartprop/shared";

/** Periodos de contratacion (D43.4) y sus precios por plan. Todo con enteros en la unidad minima. */

export const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Mensual",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  annual: "Anual",
};

/** Como se lee un precio de cada periodo: `$ 25.000 por mes`, `$ 70.000 cada 3 meses`. */
export const CYCLE_PRICE_SUFFIX: Record<BillingCycle, string> = {
  monthly: "por mes",
  quarterly: "cada 3 meses",
  semiannual: "cada 6 meses",
  annual: "por año",
};

/** Precio de un plan en un periodo; `null` si ese plan no lo vende. El mensual cae a `plan.price`. */
export function priceForCycle(plan: PlanDto, cycle: BillingCycle): BillingPrice | null {
  const listed = plan.prices?.find((price) => price.billingCycle === cycle);
  if (listed) return { amount: listed.amount, currency: listed.currency };
  if (cycle === "monthly" && plan.billingCycle === "monthly") return plan.price;
  return null;
}

/** `true` si la API informa precios por periodo (D43). Una API anterior solo manda el mensual. */
export function hasCyclePrices(plans: readonly PlanDto[]): boolean {
  return plans.some((plan) => (plan.prices?.length ?? 0) > 0);
}

/** Periodos que alguno de los planes tiene a la venta, en el orden canonico (mensual primero). */
export function availableCycles(plans: readonly PlanDto[]): BillingCycle[] {
  return BILLING_CYCLES.filter((cycle) =>
    plans.some((plan) => priceForCycle(plan, cycle) !== null),
  );
}

/**
 * Ahorro entero (%) de pagar el periodo frente a pagar `meses` veces el mensual; 0 si no hay ahorro. Aritmetica de
 * enteros sobre montos en la unidad minima: nunca se redondea un monto, solo se informa el porcentaje hacia abajo.
 */
export function savingsPercent(plan: PlanDto, cycle: BillingCycle): number {
  const monthly = priceForCycle(plan, "monthly");
  const price = priceForCycle(plan, cycle);
  if (monthly === null || price === null || cycle === "monthly") return 0;
  const reference = monthly.amount * BILLING_CYCLE_MONTHS[cycle];
  if (reference <= 0 || price.amount >= reference) return 0;
  return Math.floor(((reference - price.amount) * 100) / reference);
}
