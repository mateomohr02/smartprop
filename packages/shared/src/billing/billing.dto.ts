import { z } from "zod";
import { MercadoPagoCheckoutUrlSchema } from "./mercadopago.js";
import {
  BillingCycleSchema,
  DEFAULT_BILLING_CYCLE,
  type BillingCycle,
} from "../enums/billing-cycle.enum.js";
import {
  BillingNoticeCodeSchema,
  BillingNoticeSeveritySchema,
  type BillingNoticeCode,
} from "../enums/billing-notice-code.enum.js";
import { BlockReasonSchema } from "../enums/block-reason.enum.js";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";
import { PaymentProviderSchema } from "../enums/payment-provider.enum.js";
import { PAYMENT_STATUSES, PaymentStatusSchema } from "../enums/payment-status.enum.js";
import { PlanSlugSchema } from "../enums/plan-slug.enum.js";
import { SubscriptionStatusSchema } from "../enums/subscription-status.enum.js";
import { TenantStatusSchema, type TenantStatus } from "../enums/tenant-status.enum.js";
import { TenantTimezoneSchema } from "../tenants/tenant-timezone.schema.js";
import { paginationShape } from "../common/pagination.schema.js";
import { defineTableQuery } from "../common/table-query.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { DayKeySchema, type DayKey } from "../metrics/day-key.js";
import { overdueSchedule, daysSinceOverdue, tenantAccessFor } from "./lifecycle.js";
import { ChargeDtoSchema, SetupInfoDtoSchema } from "./charges.js";
import { BillingAmountSchema, BillingPriceSchema } from "./money.js";
import { PlanDtoSchema } from "./plans.js";

/**
 * DTOs de la pantalla de suscripción del panel (P8, UC-12). Roles: owner y admin (D10). Sin `tenantId` (sale
 * de la sesión), sin ids de MP, sin datos de pago. Las rutas (`GET /billing/subscription`, `GET /billing/payments`,
 * `POST /billing/checkout`) están EXENTAS del bloqueo `SUBSCRIPTION_BLOCKED`: son la pantalla de pago.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** Fechas de los hitos de un cobro vencido, para el texto "tu sitio sigue online hasta el 26/11". */
export const BillingOverdueDtoSchema = z.object({
  /** Día 0: primer día sin cobertura. */
  since: DayKeySchema,
  daysOverdue: z.number().int().min(0),
  panelBlockOn: DayKeySchema,
  siteSuspensionOn: DayKeySchema,
  cancellationOn: DayKeySchema,
  purgeOn: DayKeySchema,
});
export type BillingOverdueDto = z.infer<typeof BillingOverdueDtoSchema>;

/** Aviso de facturación: el código lo traduce el panel (i18n); `deadline` es la próxima fecha límite. */
export const BillingNoticeDtoSchema = z.object({
  code: BillingNoticeCodeSchema,
  severity: BillingNoticeSeveritySchema,
  since: DayKeySchema,
  deadline: DayKeySchema,
});
export type BillingNoticeDto = z.infer<typeof BillingNoticeDtoSchema>;

const NOTICE_BY_STATUS: Readonly<
  Partial<Record<TenantStatus, { code: BillingNoticeCode; severity: "warning" | "error" }>>
> = {
  past_due: { code: "payment_past_due", severity: "warning" },
  blocked: { code: "panel_blocked", severity: "error" },
  site_suspended: { code: "site_suspended", severity: "error" },
  canceled: { code: "subscription_canceled", severity: "error" },
};

/**
 * Avisos que muestra el panel para el estado del tenant y su fecha de vencimiento. Función pura (reloj
 * inyectado). `[]` si todo está al día o el tenant está exento (`currentPeriodEnd = null`).
 * `deadline`: `past_due` -> bloqueo del panel; `blocked` -> suspensión del sitio; `site_suspended` -> baja;
 * `canceled` -> borrado de datos personales (día 180).
 */
export function buildBillingNotices(input: {
  status: TenantStatus;
  currentPeriodEnd: DayKey | null;
}): BillingNoticeDto[] {
  const { status, currentPeriodEnd } = input;
  const notice = NOTICE_BY_STATUS[status];
  if (notice === undefined || currentPeriodEnd === null) return [];
  const schedule = overdueSchedule(currentPeriodEnd);
  const deadline: Record<string, DayKey> = {
    past_due: schedule.panelBlockOn,
    blocked: schedule.siteSuspensionOn,
    site_suspended: schedule.cancellationOn,
    canceled: schedule.purgeOn,
  };
  return [{ ...notice, since: schedule.overdueSince, deadline: deadline[status]! }];
}

/** Resumen de plazos de un cobro vencido (`null` si no hay deuda). */
export function buildBillingOverdue(input: {
  status: TenantStatus;
  currentPeriodEnd: DayKey | null;
  now: Date;
  timezone: string;
}): BillingOverdueDto | null {
  const { status, currentPeriodEnd, now, timezone } = input;
  if (currentPeriodEnd === null || NOTICE_BY_STATUS[status] === undefined) return null;
  const schedule = overdueSchedule(currentPeriodEnd);
  return {
    since: schedule.overdueSince,
    daysOverdue: Math.max(0, daysSinceOverdue(currentPeriodEnd, now, timezone)),
    panelBlockOn: schedule.panelBlockOn,
    siteSuspensionOn: schedule.siteSuspensionOn,
    cancellationOn: schedule.cancellationOn,
    purgeOn: schedule.purgeOn,
  };
}

/** Acceso del tenant según su estado (lo que el panel y el sitio aplican); ver `TENANT_ACCESS`. */
export const BillingAccessDtoSchema = z.object({
  panel: z.enum(["full", "payment_only", "none"]),
  site: z.enum(["online", "suspended", "not_live"]),
  blockReason: BlockReasonSchema.nullable(),
});
export type BillingAccessDto = z.infer<typeof BillingAccessDtoSchema>;

export function toBillingAccessDto(status: TenantStatus): BillingAccessDto {
  const access = tenantAccessFor(status);
  return { panel: access.panel, site: access.site, blockReason: access.blockReason };
}

/** Próximo cobro: fecha (día del calendario del tenant) y monto. `null` si no hay (cancelada o exenta). */
export const NextChargeDtoSchema = z.object({
  day: DayKeySchema,
  price: BillingPriceSchema,
});
export type NextChargeDto = z.infer<typeof NextChargeDtoSchema>;

/** `GET /billing/subscription`: plan actual, estado, próximo cobro, deuda, avisos y planes disponibles. */
export const BillingSubscriptionDtoSchema = z.object({
  plan: PlanDtoSchema,
  /** `Subscription.status`. */
  status: SubscriptionStatusSchema,
  /** `Tenant.status` (L11): es el que decide la pantalla. */
  tenantStatus: TenantStatusSchema,
  access: BillingAccessDtoSchema,
  price: BillingPriceSchema,
  billingCycle: BillingCycleSchema,
  paymentProvider: PaymentProviderSchema,
  /** Último día cubierto; `null` = sin ciclo (piloto sin costo). */
  currentPeriodEnd: DayKeySchema.nullable(),
  nextCharge: NextChargeDtoSchema.nullable(),
  overdue: BillingOverdueDtoSchema.nullable(),
  notices: z.array(BillingNoticeDtoSchema),
  /** Planes a los que puede cambiar (los vendibles, sin el actual). */
  availablePlans: z.array(PlanDtoSchema),
  /**
   * Expand (M9): zona horaria del tenant, con la que se cortan los días de `currentPeriodEnd` y de
   * `pendingStartsAt`. Opcional: una API anterior no la manda.
   */
  timezone: TenantTimezoneSchema.optional(),
  /** Expand: plan al que cambia al fin del período (downgrade, D24); `null` o ausente si no hay cambio programado. */
  pendingPlanSlug: PlanSlugSchema.nullable().optional(),
  /** Expand: día (calendario del tenant) desde el que rige `pendingPlanSlug`; `null` si no hay. */
  pendingStartsAt: DayKeySchema.nullable().optional(),
  /** Expand (D43.5): ciclo al que cambia al fin del período; `null` o ausente si no hay cambio de período programado. */
  pendingBillingCycle: BillingCycleSchema.nullable().optional(),
  /** Expand (D43.3): estado del cobro de configuración y su link; ausente en una API anterior. */
  setup: SetupInfoDtoSchema.optional(),
  /** Expand (D43.5): cobros pendientes de pago (prorrateo de un upgrade en curso); ausente en una API anterior. */
  pendingCharges: z.array(ChargeDtoSchema).optional(),
});
export type BillingSubscriptionDto = z.infer<typeof BillingSubscriptionDtoSchema>;
/**
 * Inmobiliaria BONIFICADA (D45.2). Exige la MARCA explicita que pone el superadmin (`Tenant.complimentaryReason`); sin ella
 * nunca lo es, aunque el tenant este `active` sin suscripcion (L11: un cliente nuevo queda `active` al terminar el onboarding y
 * ANTES de contratar). Con la marca, ademas: `Tenant.status = 'active'`, sin suscripcion confirmada con Mercado Pago (sin fila
 * `Subscription`, o con `providerSubscriptionId` nulo), sin contratacion en curso (`pendingProviderSubscriptionId` y
 * `pendingPlanId` nulos) y sin un `Charge` en estado `pending` (p. ej. el link de la configuracion). Con algo pendiente NO es
 * bonificada: P8 sigue el flujo normal de pago y nunca muestra «sin cargo». Una en `provisioning`, `past_due`, `blocked`, etc.
 * tampoco lo es.
 */
export function isComplimentaryTenant(input: {
  tenantStatus: TenantStatus;
  /** El tenant tiene la marca de bonificada (`complimentaryReason` cargado). */
  marked: boolean;
  /** Hay un `Charge` del tenant en estado `pending` (cobro por pagar). */
  hasPendingCharge: boolean;
  /** `null` = no hay fila `Subscription`; si la hay, su `providerSubscriptionId` (nulo = sin confirmar) y lo pendiente. */
  subscription: {
    providerSubscriptionId: string | null;
    pendingProviderSubscriptionId: string | null;
    pendingPlanId: string | null;
  } | null;
}): boolean {
  if (!input.marked) return false;
  if (input.tenantStatus !== "active" || input.hasPendingCharge) return false;
  const sub = input.subscription;
  if (sub === null) return true;
  return (
    sub.providerSubscriptionId === null &&
    sub.pendingProviderSubscriptionId === null &&
    sub.pendingPlanId === null
  );
}

/**
 * `GET /billing/overview` (D45): estado de cobro de la inmobiliaria para P8, SIEMPRE 200 (no tiene el 404 de
 * `GET /billing/subscription`). Expand/contract: es una lectura nueva, ninguna respuesta existente cambia.
 *  - `complimentary: true` (bonificada): P8 muestra «Sin cargo» y no ofrece contratar ni cambiar de plan. `plan` es el de
 *    la `Subscription` solo si esta habilita features (`featuresSnapshot.features` no vacio: un plan elegido y nunca pagado
 *    no se muestra); `null` si no ("Plan bonificado"). Nunca montos, precios ni ids del
 *    proveedor.
 *  - `complimentary: false`: todo sigue como hoy (P8 usa `GET /billing/subscription`, `/billing/plans`, `/billing/charges`);
 *    `plan` es siempre `null`.
 */
export const BillingOverviewDtoSchema = z
  .object({
    complimentary: z.boolean(),
    plan: z.object({ slug: PlanSlugSchema, name: z.string().min(1).max(40) }).nullable(),
  })
  .refine((dto) => dto.complimentary || dto.plan === null, {
    message: "Solo una inmobiliaria bonificada informa el plan",
    path: ["plan"],
  });
export type BillingOverviewDto = z.infer<typeof BillingOverviewDtoSchema>;

export const BillingOverviewResponseSchema = apiSuccessSchema(BillingOverviewDtoSchema);
export type BillingOverviewResponse = z.infer<typeof BillingOverviewResponseSchema>;

export const BillingSubscriptionResponseSchema = apiSuccessSchema(BillingSubscriptionDtoSchema);
export type BillingSubscriptionResponse = z.infer<typeof BillingSubscriptionResponseSchema>;

/** Una fila del historial de pagos. `reference` es el número de operación de MP, útil para consultas. */
export const PaymentDtoSchema = z.object({
  id: z.uuid(),
  status: PaymentStatusSchema,
  price: BillingPriceSchema,
  reference: z.string().min(1).max(64),
  paidAt: UtcInstantSchema.nullable(),
  createdAt: UtcInstantSchema,
});
export type PaymentDto = z.infer<typeof PaymentDtoSchema>;

/** D40: columnas de la tabla de pagos (P8) que se pueden ordenar y filtrar en la API. LISTA BLANCA. */
export const PAYMENT_TABLE_COLUMNS = {
  status: { type: "enum", values: PAYMENT_STATUSES },
  reference: { type: "text" },
  createdAt: { type: "date" },
  paidAt: { type: "date" },
} as const;
export const paymentTable = defineTableQuery(PAYMENT_TABLE_COLUMNS, {
  defaultSort: { field: "createdAt", dir: "desc" },
});

/**
 * `GET /billing/payments?page&pageSize&order` (paginado, más nuevo primero por defecto). D40: suma `sort`
 * (`campo:dir,...`) y `f.<columna>` de `PAYMENT_TABLE_COLUMNS`; `order` sigue valiendo para el orden por defecto.
 */
export const PaymentListQuerySchema = paymentTable.extend(
  z.object({
    page: paginationShape.page,
    pageSize: paginationShape.pageSize,
    order: paginationShape.order,
  }),
);
export type PaymentListQuery = z.infer<typeof PaymentListQuerySchema>;
export const PaymentListDtoSchema = paginatedSchema(PaymentDtoSchema);
export type PaymentListDto = z.infer<typeof PaymentListDtoSchema>;
export const PaymentListResponseSchema = apiSuccessSchema(PaymentListDtoSchema);
export type PaymentListResponse = z.infer<typeof PaymentListResponseSchema>;

/**
 * `POST /billing/checkout`: elegir plan (alta de la suscripción o cambio de plan). Estricto: cualquier campo
 * de más (un `tenantId`, un precio) se rechaza; el precio y el tenant los decide la API. Que el plan sea
 * vendible lo valida la API contra `Plan.isSellable` (422).
 */
export const CheckoutRequestSchema = z.strictObject({
  planSlug: PlanSlugSchema,
  /** Expand (D43.4): ciclo de contratación; sin él rige `monthly`, como antes. */
  billingCycle: BillingCycleSchema.optional(),
});
export type CheckoutRequest = z.infer<typeof CheckoutRequestSchema>;

/** Ciclo efectivo de un pedido de checkout (`monthly` si no lo indica). */
export function checkoutBillingCycle(request: Pick<CheckoutRequest, "billingCycle">): BillingCycle {
  return request.billingCycle ?? DEFAULT_BILLING_CYCLE;
}

/** Dirección de pago de Mercado Pago a la que el panel redirige. Solo `https`. */
export const CheckoutDtoSchema = z.object({
  provider: PaymentProviderSchema,
  checkoutUrl: MercadoPagoCheckoutUrlSchema,
});
export type CheckoutDto = z.infer<typeof CheckoutDtoSchema>;
export const CheckoutResponseSchema = apiSuccessSchema(CheckoutDtoSchema);
export type CheckoutResponse = z.infer<typeof CheckoutResponseSchema>;

/**
 * Resultado de `POST /billing/checkout` (D43.5), nuevo contrato de la respuesta (`CheckoutDto` queda para quien
 * todavía espera solo `{ provider, checkoutUrl }`; las variantes con link lo cumplen):
 *  - `subscription`: alta o regularización; el panel redirige a `checkoutUrl` (preaprobación pendiente).
 *  - `proration`: upgrade con cobro ya (Checkout Pro); `checkoutUrl` es el link del pago único de `amount`.
 *  - `scheduled`: downgrade o cambio de período; rige desde `effectiveAt` (instante UTC) y el dueño autoriza la
 *    preaprobación nueva en `checkoutUrl`.
 *  - `applied`: upgrade cuya diferencia queda por debajo de `MIN_CHARGE_AMOUNT`; ya rige, sin cobro.
 */
const httpsUrl = MercadoPagoCheckoutUrlSchema;
export const CheckoutResultDtoSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("subscription"),
    provider: PaymentProviderSchema,
    checkoutUrl: httpsUrl,
  }),
  z.object({
    kind: z.literal("proration"),
    provider: PaymentProviderSchema,
    checkoutUrl: httpsUrl,
    amount: BillingAmountSchema,
    currency: BillingCurrencySchema,
    chargeId: z.uuid(),
  }),
  z.object({
    kind: z.literal("scheduled"),
    provider: PaymentProviderSchema,
    checkoutUrl: httpsUrl,
    effectiveAt: UtcInstantSchema,
  }),
  z.object({ kind: z.literal("applied") }),
]);
export type CheckoutResultDto = z.infer<typeof CheckoutResultDtoSchema>;
export const CheckoutResultResponseSchema = apiSuccessSchema(CheckoutResultDtoSchema);
export type CheckoutResultResponse = z.infer<typeof CheckoutResultResponseSchema>;
