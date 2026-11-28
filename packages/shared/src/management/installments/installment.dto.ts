import { z } from "zod";
import {
  InstallmentLineKindSchema,
  InstallmentReviewReasonSchema,
  InstallmentStatusSchema,
} from "../../enums/management/installment.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import {
  MAX_MANAGEMENT_AMOUNT,
  NonNegativeAmountSchema,
  SignedAmountSchema,
} from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de cuotas para el panel (D47). Lista blanca de campos: sin `tenantId`, sin ids de asientos. Los nombres y la
 * dirección se arman al leer, uniendo `Person` y el inmueble bajo RLS. Montos en la unidad mínima de la moneda del
 * contrato. «Vencida» no es un estado: la API lo deduce con `Tenant.timezone` (`isOverdue`, `daysOverdue`).
 */

/**
 * Total de una cuota: entero con signo acotado al tope de la gestión. Solo un **borrador** puede ser negativo (D48 O-37: el total
 * provisional da negativo y la cuota no se emite); la regla por estado la impone `InstallmentSummaryDtoSchema`.
 */
const InstallmentTotalAmountSchema = SignedAmountSchema.min(
  -MAX_MANAGEMENT_AMOUNT,
  "El monto es demasiado alto",
).max(MAX_MANAGEMENT_AMOUNT, "El monto es demasiado alto");

/** Un total negativo solo es válido en un borrador (expand: los demás estados siguen sin admitirlo). */
function checkNegativeTotalOnlyInDraft(
  value: { status: string; totalAmount: number },
  ctx: z.RefinementCtx,
): void {
  if (value.totalAmount < 0 && value.status !== "draft") {
    ctx.addIssue({
      code: "custom",
      path: ["totalAmount"],
      message: "El monto no puede ser negativo",
    });
  }
}

const InstallmentSummaryShape = z.object({
  id: z.uuid(),
  contractId: z.uuid(),
  contractNumber: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  periodMonth: PeriodMonthSchema,
  dueDate: LocalDaySchema,
  status: InstallmentStatusSchema,
  /** Solo en `draft`: por qué necesita revisión. */
  reviewReason: InstallmentReviewReasonSchema.nullable(),
  currency: ManagementCurrencySchema,
  /** Σ de las líneas con monto; provisional en `draft`, donde puede ser negativo (`reviewReason = negative_total`). */
  totalAmount: InstallmentTotalAmountSchema,
  /** Capital imputado (sin punitorios): `0 ≤ paidAmount ≤ totalAmount`. */
  paidAmount: NonNegativeAmountSchema,
  /** `totalAmount − paidAmount`. */
  balanceAmount: NonNegativeAmountSchema,
  isOverdue: z.boolean(),
  /** 0 si no está vencida; el día siguiente al vencimiento es 1. */
  daysOverdue: z.number().int().min(0),
});

/** Fila de `GET /installments`. */
export const InstallmentSummaryDtoSchema = InstallmentSummaryShape.superRefine(
  checkNegativeTotalOnlyInDraft,
);
export type InstallmentSummaryDto = z.infer<typeof InstallmentSummaryDtoSchema>;

export const InstallmentListDtoSchema = paginatedSchema(InstallmentSummaryDtoSchema);
export type InstallmentListDto = z.infer<typeof InstallmentListDtoSchema>;

/**
 * Línea de una cuota. `amount` va con signo (un `discount` es negativo). Es `null` solo en una línea de un
 * **borrador** que el operador todavía tiene que completar (línea variable sin monto o alquiler de un período
 * incompleto); en una cuota emitida nunca es `null`.
 */
export const InstallmentLineDtoSchema = z.object({
  id: z.uuid(),
  position: z.number().int().min(1),
  kind: InstallmentLineKindSchema,
  description: z.string(),
  amount: SignedAmountSchema.nullable(),
  /** Cargo programado del que nació, o `null`. */
  templateId: z.uuid().nullable(),
  /** Gasto del que es reintegro (L15-15), o `null`. */
  reimbursesExpenseId: z.uuid().nullable(),
});
export type InstallmentLineDto = z.infer<typeof InstallmentLineDtoSchema>;

/**
 * Detalle de una cuota (`GET`/`PUT lines`/`issue`/`void`). Las imputaciones de los cobros y los punitorios
 * estimados se suman en GM4 (*expand*: son campos nuevos de este mismo DTO).
 */
export const InstallmentDetailDtoSchema = InstallmentSummaryShape.extend({
  lines: z.array(InstallmentLineDtoSchema),
  /** Desde qué día corren los punitorios del saldo vigente (arranca en `dueDate`). `null` en un borrador. */
  interestFromDate: LocalDaySchema.nullable(),
  /** Punitorios ya devengados e impagos (dato de control fuera del libro). */
  lateFeeUnpaid: NonNegativeAmountSchema,
  issuedAt: UtcInstantSchema.nullable(),
  voidedAt: UtcInstantSchema.nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
}).superRefine(checkNegativeTotalOnlyInDraft);
export type InstallmentDetailDto = z.infer<typeof InstallmentDetailDtoSchema>;
