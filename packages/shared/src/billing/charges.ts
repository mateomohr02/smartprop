import { z } from "zod";
import { MercadoPagoCheckoutUrlSchema } from "./mercadopago.js";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";
import { BillingCycleSchema } from "../enums/billing-cycle.enum.js";
import { ChargeKindSchema } from "../enums/charge-kind.enum.js";
import { ChargeStatusSchema } from "../enums/charge-status.enum.js";
import { PlanSlugSchema } from "../enums/plan-slug.enum.js";
import {
  SetupPriceVariantSchema,
  type SetupPriceVariant,
} from "../enums/setup-price-variant.enum.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { BillingAmountSchema } from "./money.js";

/**
 * Pagos únicos con Checkout Pro (D43.1): la configuración (D14) y el prorrateo de un upgrade (D43.5).
 * Sin `tenantId` (sale de la sesión), sin ids de Mercado Pago ni datos del pagador.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/* ---------------------------------------------------------------------------------------------------------
 * Plazos y mínimos (D43). Reglas iguales para todos los tenants (D14).
 * ------------------------------------------------------------------------------------------------------- */

/** Vigencia del link de pago de la configuración, en horas: «en llamada» 48 h, de lista 7 días (D43.2). */
export const SETUP_LINK_TTL_HOURS = { call: 48, list: 168 } as const;

/** Vigencia del link de pago de un prorrateo, en horas (D43.5). */
export const PRORATION_LINK_TTL_HOURS = 48;

/**
 * Monto mínimo cobrable de un pago único, en la unidad mínima de ARS (100 = $1,00). Por debajo, un upgrade rige
 * sin cobro (D43.5). VALOR PROVISORIO: se confirma contra el mínimo de Checkout Pro en el sandbox de Mercado Pago.
 */
export const MIN_CHARGE_AMOUNT = 100;

/** Cada cuántos minutos el cron consulta los cobros y preaprobaciones pendientes (D43.6). */
export const PENDING_POLL_INTERVAL_MINUTES = 10;

/** Vigencia en horas del link de un cobro de configuración según su variante. */
export function setupLinkTtlHours(variant: SetupPriceVariant): number {
  return SETUP_LINK_TTL_HOURS[variant];
}

/** `true` si el monto alcanza para cobrarse con Checkout Pro (entero y al menos `MIN_CHARGE_AMOUNT`). */
export function isChargeableAmount(amount: number): boolean {
  return Number.isInteger(amount) && amount >= MIN_CHARGE_AMOUNT;
}

/* ---------------------------------------------------------------------------------------------------------
 * DTOs.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * `Charge` tal como lo ven el panel (P8) y el backoffice.
 *  - `priceVariant`: solo la configuración (`null` en un prorrateo).
 *  - `checkoutUrl`: el link de pago, SOLO mientras el cobro está `pending` y vigente; en cualquier otro caso `null`.
 *  - `expiresAt`: vencimiento del link (`null` si fue bonificado).
 */
export const ChargeDtoSchema = z
  .object({
    id: z.uuid(),
    kind: ChargeKindSchema,
    status: ChargeStatusSchema,
    planSlug: PlanSlugSchema,
    billingCycle: BillingCycleSchema,
    amount: BillingAmountSchema,
    currency: BillingCurrencySchema,
    priceVariant: SetupPriceVariantSchema.nullable(),
    checkoutUrl: MercadoPagoCheckoutUrlSchema.nullable(),
    expiresAt: UtcInstantSchema.nullable(),
    paidAt: UtcInstantSchema.nullable(),
    createdAt: UtcInstantSchema,
    /**
     * Expand (D43.6): `true` cuando Mercado Pago tiene un pago `pending` o `in_process` asociado al cobro
     * (p. ej. un ticket de Rapipago o Pago Fácil todavía sin acreditar). El panel muestra «en acreditación». Solo
     * tiene sentido con `status: "pending"`; ausente o `false` = sin pago en curso. Una API anterior no lo manda.
     */
    paymentInProgress: z.boolean().optional(),
  })
  .refine((c) => c.checkoutUrl === null || c.status === "pending", {
    message: "Solo un cobro pendiente tiene dirección de pago",
    path: ["checkoutUrl"],
  })
  .refine((c) => c.kind === "setup" || c.priceVariant === null, {
    message: "Solo la configuración tiene variante de precio",
    path: ["priceVariant"],
  });
export type ChargeDto = z.infer<typeof ChargeDtoSchema>;
export const ChargeResponseSchema = apiSuccessSchema(ChargeDtoSchema);
export type ChargeResponse = z.infer<typeof ChargeResponseSchema>;

export const ChargeListDtoSchema = z.object({ items: z.array(ChargeDtoSchema) });
export type ChargeListDto = z.infer<typeof ChargeListDtoSchema>;
export const ChargeListResponseSchema = apiSuccessSchema(ChargeListDtoSchema);
export type ChargeListResponse = z.infer<typeof ChargeListResponseSchema>;

/** Estado de la configuración para el panel (D43.3): `required` = todavía no hay link ni pago. */
export const SETUP_STATUSES = ["required", "pending", "paid", "waived"] as const;
export const SetupStatusSchema = z.enum(
  SETUP_STATUSES,
  "El estado de la configuración no es válido",
);
export type SetupStatus = z.infer<typeof SetupStatusSchema>;

export const SetupInfoDtoSchema = z.object({
  status: SetupStatusSchema,
  /** El cobro de configuración vigente (o el último pagado o bonificado); ausente si `required` sin link. */
  charge: ChargeDtoSchema.optional(),
});
export type SetupInfoDto = z.infer<typeof SetupInfoDtoSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Backoffice (superadmin).
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Genera el link de la configuración. Estricto y SIN monto: el superadmin elige plan y variante; el precio sale
 * de `Plan` en el servidor (D43.2). Generar otro cancela el anterior.
 */
export const CreateSetupChargeRequestSchema = z.strictObject({
  planId: z.uuid("El plan no es válido"),
  variant: SetupPriceVariantSchema,
});
export type CreateSetupChargeRequest = z.infer<typeof CreateSetupChargeRequestSchema>;

/** Bonifica la configuración. El motivo queda en el `AuditLog`. */
export const WaiveSetupRequestSchema = z.strictObject({
  reason: z
    .string("El motivo debe ser un texto")
    .trim()
    .min(3, "El motivo debe tener al menos 3 caracteres")
    .max(200, "El motivo no puede superar los 200 caracteres")
    .refine((v) => !CONTROL_CHARS.test(v), "El motivo contiene caracteres no permitidos"),
});
export type WaiveSetupRequest = z.infer<typeof WaiveSetupRequestSchema>;

/**
 * Resultado de `DELETE /billing/pending-change` (D43.5, 200): qué se canceló. `proration` = un prorrateo sin pagar
 * (su link se vence en Mercado Pago); `subscription` = un cambio programado o una regularización sin autorizar
 * (se cancela la preaprobación pendiente). Si no había nada pendiente, la API responde 404.
 */
export const CANCELED_PENDING_CHANGES = ["proration", "subscription"] as const;
export const CancelPendingChangeResultDtoSchema = z.object({
  canceled: z.enum(CANCELED_PENDING_CHANGES, "El cambio cancelado no es válido"),
});
export type CancelPendingChangeResultDto = z.infer<typeof CancelPendingChangeResultDtoSchema>;
export const CancelPendingChangeResponseSchema = apiSuccessSchema(
  CancelPendingChangeResultDtoSchema,
);
export type CancelPendingChangeResponse = z.infer<typeof CancelPendingChangeResponseSchema>;
