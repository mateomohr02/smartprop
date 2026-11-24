import { z } from "zod";

/**
 * Ciclo de facturación (período de contratación, D43.4). Frecuencia de la preaprobación de Mercado Pago:
 * 1, 3, 6 y 12 meses (`BILLING_CYCLE_MONTHS`). El ajuste por IPC es trimestral pero es un cambio de precio,
 * no otro ciclo. El precio de cada plan en cada ciclo es un dato (`PlanPrice`). Se amplió con *expand*: `monthly`
 * sigue siendo el valor por defecto y el que usan `Plan.billingCycle` y los consumidores anteriores.
 */
export const BILLING_CYCLES = ["monthly", "quarterly", "semiannual", "annual"] as const;
export const BillingCycleSchema = z.enum(BILLING_CYCLES, "El ciclo de facturación no es válido");
export type BillingCycle = z.infer<typeof BillingCycleSchema>;

/** Meses que cubre cada ciclo (`frequency` de `auto_recurring` en Mercado Pago, con `frequency_type: months`). */
export const BILLING_CYCLE_MONTHS: Readonly<Record<BillingCycle, 1 | 3 | 6 | 12>> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

/** Ciclo por defecto cuando el pedido no lo indica (compatibilidad con el contrato anterior). */
export const DEFAULT_BILLING_CYCLE: BillingCycle = "monthly";
