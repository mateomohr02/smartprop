import { z } from "zod";

/**
 * Ciclo de facturación. El MVP-A cobra una suscripción mensual en pesos (A1-A2); el ajuste por IPC es
 * trimestral pero es un cambio de precio, no otro ciclo. El enum admite sumar ciclos con *expand*.
 */
export const BILLING_CYCLES = ["monthly"] as const;
export const BillingCycleSchema = z.enum(BILLING_CYCLES, "El ciclo de facturación no es válido");
export type BillingCycle = z.infer<typeof BillingCycleSchema>;
