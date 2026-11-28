import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { OwnerShareKindSchema } from "../../enums/management/payment.enums.js";
import {
  SettlementLineKindSchema,
  SettlementLineReferenceTypeSchema,
  SettlementStatusSchema,
  SettlementWarningCodeSchema,
  SettlementExcludableReferenceTypeSchema,
} from "../../enums/management/settlement.enums.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { SignedLinkDtoSchema } from "../documents/document.dto.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { AmountSchema, SignedAmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";
import { SETTLEMENT_PAYMENT_REFERENCE_MAX } from "./settlement.schema.js";
import { settlementTotalsFromLines } from "./settlement-rules.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de las liquidaciones para el panel (D47). Lista blanca: sin `tenantId`, sin ids de asientos, sin la clave de
 * idempotencia y **sin `storageKey` del PDF** (se descarga solo por `SignedLinkDto`, SEC-39). Los nombres y los
 * rótulos se arman al leer, uniendo `Person`, contrato e inmueble bajo RLS: `SettlementLine` no guarda texto. Todos
 * los montos son enteros en la unidad mínima de la moneda de la liquidación, **con signo**; nunca decimales.
 */

/** Contrato de una línea, resumido. */
export const SettlementContractRefDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
});
export type SettlementContractRefDto = z.infer<typeof SettlementContractRefDtoSchema>;

const REFERENCE_OF_KIND = {
  collection: "payment_owner_share",
  reversal: "payment_owner_share",
  late_fee: "payment_owner_share",
  fee: "payment_owner_share",
  expense: "expense_owner_share",
  carryover: "owner_settlement",
} as const;

/**
 * Una línea de la liquidación (`SettlementLine`). `amount` va con el signo con que suma al neto y nunca es cero:
 * `collection` > 0, `reversal`, `expense` y `carryover` < 0; `late_fee` y `fee` según el cobro (el honorario
 * de un cobro es negativo; el de una reversa, positivo). `label` es el texto armado al leer («Cobro 09/2026 ·
 * Av. Siempreviva 742»).
 */
export const SettlementLineDtoSchema = z
  .object({
    id: z.uuid(),
    position: z.number().int().min(1),
    kind: SettlementLineKindSchema,
    referenceType: SettlementLineReferenceTypeSchema,
    referenceId: z.uuid(),
    contract: SettlementContractRefDtoSchema.nullable(),
    property: LeasePropertyRefDtoSchema.nullable(),
    periodMonth: PeriodMonthSchema.nullable(),
    amount: SignedAmountSchema,
    label: z.string().min(1).max(160),
  })
  .superRefine((v, ctx) => {
    if (v.amount === 0) {
      ctx.addIssue({ code: "custom", path: ["amount"], message: "Una línea no puede ser cero" });
    }
    if (REFERENCE_OF_KIND[v.kind] !== v.referenceType) {
      ctx.addIssue({
        code: "custom",
        path: ["referenceType"],
        message: "El origen de la línea no corresponde a su tipo",
      });
    }
    const wrongSign =
      v.kind === "collection"
        ? v.amount < 0
        : v.kind === "reversal" || v.kind === "expense" || v.kind === "carryover"
          ? v.amount > 0
          : false;
    if (wrongSign) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "El signo del importe no corresponde al tipo de línea",
      });
    }
  });
export type SettlementLineDto = z.infer<typeof SettlementLineDtoSchema>;

/**
 * Totales de la liquidación. `netAmount = grossAmount + lateFeeAmount − feeAmount − expenseAmount +
 * carryoverAmount` y **puede ser negativo** (el propietario le debe a la inmobiliaria: se cierra sin transferencia y
 * se arrastra a la próxima).
 */
export const SettlementTotalsDtoSchema = z
  .object({
    grossAmount: SignedAmountSchema,
    lateFeeAmount: SignedAmountSchema,
    feeAmount: SignedAmountSchema,
    expenseAmount: SignedAmountSchema,
    carryoverAmount: SignedAmountSchema,
    netAmount: SignedAmountSchema,
  })
  .refine(
    (v) =>
      v.netAmount ===
      v.grossAmount + v.lateFeeAmount - v.feeAmount - v.expenseAmount + v.carryoverAmount,
    {
      error:
        "El neto debe ser el bruto más los punitorios, menos los honorarios y los gastos, más el arrastre",
      path: ["netAmount"],
    },
  );
export type SettlementTotalsDto = z.infer<typeof SettlementTotalsDtoSchema>;

const SettlementSummaryShape = z.object({
  id: z.uuid(),
  /** Correlativo sin saltos, asignado al emitir; `null` en un borrador (y en uno anulado antes de emitirse). */
  number: z.number().int().min(1).nullable(),
  status: SettlementStatusSchema,
  owner: PersonRefDtoSchema,
  currency: ManagementCurrencySchema,
  cutoffDate: LocalDaySchema,
  netAmount: SignedAmountSchema,
  issuedOn: LocalDaySchema.nullable(),
  paidOn: LocalDaySchema.nullable(),
  /** Cuándo el worker envió el email al propietario; `null` si no tiene email, falló o todavía no salió. */
  emailedAt: UtcInstantSchema.nullable(),
  createdAt: UtcInstantSchema,
});

/** Fila de `GET /settlements`. */
export const SettlementSummaryDtoSchema = SettlementSummaryShape;
export type SettlementSummaryDto = z.infer<typeof SettlementSummaryDtoSchema>;

export const SettlementListDtoSchema = paginatedSchema(SettlementSummaryDtoSchema);
export type SettlementListDto = z.infer<typeof SettlementListDtoSchema>;

/** Un ítem que el usuario sacó del borrador: sigue libre para la próxima liquidación (L18-04). */
export const SettlementExcludedItemDtoSchema = z.object({
  referenceType: SettlementExcludableReferenceTypeSchema,
  referenceId: z.uuid(),
  occurredOn: LocalDaySchema,
  /** Lo que sumaría al neto si entrara (con signo). */
  amount: SignedAmountSchema,
  label: z.string().min(1).max(160),
});
export type SettlementExcludedItemDto = z.infer<typeof SettlementExcludedItemDtoSchema>;

export const SettlementCashAccountRefDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
export type SettlementCashAccountRefDto = z.infer<typeof SettlementCashAccountRefDtoSchema>;

/** Liquidación que absorbió el resultado negativo de otra (`carriedIntoSettlementId`). */
export const SettlementCarriedIntoDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1).nullable(),
});
export type SettlementCarriedIntoDto = z.infer<typeof SettlementCarriedIntoDtoSchema>;

/**
 * `GET /settlements/:id` y respuesta de crear, excluir, emitir, pagar, anular y revertir el pago. En un `draft` las
 * líneas son la vista previa (se regeneran al recalcular); desde `issued` son inmutables. `warnings` no impide
 * emitir (sin email del propietario: el PDF se entrega a mano, L18-11).
 */
export const SettlementDetailDtoSchema = SettlementSummaryShape.extend({
  totals: SettlementTotalsDtoSchema,
  lines: z.array(SettlementLineDtoSchema),
  excludedItems: z.array(SettlementExcludedItemDtoSchema),
  warnings: z.array(SettlementWarningCodeSchema),
  paidCashAccount: SettlementCashAccountRefDtoSchema.nullable(),
  paymentReference: z.string().max(SETTLEMENT_PAYMENT_REFERENCE_MAX).nullable(),
  /** `true` si ya está el PDF guardado (desde que se emite); el enlace sale de `GET /settlements/:id/pdf`. */
  hasPdf: z.boolean(),
  /** Si la liquidación cerró con neto ≤ 0 y su resultado ya entró a otra como arrastre. */
  carriedInto: SettlementCarriedIntoDtoSchema.nullable(),
  voidedAt: UtcInstantSchema.nullable(),
}).superRefine((v, ctx) => {
  const fromLines = settlementTotalsFromLines(
    v.lines.map((l) => ({ kind: l.kind, amount: BigInt(l.amount) })),
  );
  const totals = {
    grossAmount: BigInt(v.totals.grossAmount),
    lateFeeAmount: BigInt(v.totals.lateFeeAmount),
    feeAmount: BigInt(v.totals.feeAmount),
    expenseAmount: BigInt(v.totals.expenseAmount),
    carryoverAmount: BigInt(v.totals.carryoverAmount),
    netAmount: BigInt(v.totals.netAmount),
  };
  if (
    (Object.keys(totals) as (keyof typeof totals)[]).some((key) => totals[key] !== fromLines[key])
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["totals"],
      message: "Los totales deben salir de las líneas",
    });
  }
  if (v.netAmount !== v.totals.netAmount) {
    ctx.addIssue({
      code: "custom",
      path: ["netAmount"],
      message: "El neto del resumen debe ser el de los totales",
    });
  }
  const numbered = v.status === "issued" || v.status === "paid";
  if (numbered && v.number === null) {
    ctx.addIssue({
      code: "custom",
      path: ["number"],
      message: "Una liquidación emitida tiene número",
    });
  }
  if (v.status === "draft" && v.number !== null) {
    ctx.addIssue({
      code: "custom",
      path: ["number"],
      message: "Un borrador no tiene número",
    });
  }
  if ((v.status === "paid") !== (v.paidOn !== null)) {
    ctx.addIssue({
      code: "custom",
      path: ["paidOn"],
      message: "La fecha de pago existe solo en una liquidación pagada",
    });
  }
  if (v.paidCashAccount !== null && v.status !== "paid") {
    ctx.addIssue({
      code: "custom",
      path: ["paidCashAccount"],
      message: "La caja de pago existe solo en una liquidación pagada",
    });
  }
  if (v.status === "draft" && v.hasPdf) {
    ctx.addIssue({ code: "custom", path: ["hasPdf"], message: "Un borrador no tiene PDF" });
  }
});
export type SettlementDetailDto = z.infer<typeof SettlementDetailDtoSchema>;

/** `GET /settlements/:id/pdf` (409 si es un borrador): URL firmada de 5 minutos, nunca pública (L18-27). */
export const SettlementPdfLinkDtoSchema = SignedLinkDtoSchema;
export type SettlementPdfLinkDto = z.infer<typeof SettlementPdfLinkDtoSchema>;

/** `POST /settlements/:id/resend-email` → 202: el reenvío quedó en el outbox con una clave nueva (L18-13). */
export const SettlementResendEmailDtoSchema = z.object({ queued: z.literal(true) });
export type SettlementResendEmailDto = z.infer<typeof SettlementResendEmailDtoSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Lo pendiente de un propietario
// ---------------------------------------------------------------------------------------------------------------

/** Parte de un cobro sin liquidar (`PaymentOwnerShare`). `netAmount = grossAmount + lateFeeAmount − feeAmount`. */
export const PendingPaymentShareDtoSchema = z
  .object({
    id: z.uuid(),
    kind: OwnerShareKindSchema,
    contract: SettlementContractRefDtoSchema,
    property: LeasePropertyRefDtoSchema,
    receivedOn: LocalDaySchema,
    grossAmount: SignedAmountSchema,
    lateFeeAmount: SignedAmountSchema,
    feeAmount: SignedAmountSchema,
    netAmount: SignedAmountSchema,
    /** `true` si entra con la fecha de corte pedida. */
    withinCutoff: z.boolean(),
  })
  .refine((v) => v.netAmount === v.grossAmount + v.lateFeeAmount - v.feeAmount, {
    error: "El neto debe ser el bruto más los punitorios menos los honorarios",
    path: ["netAmount"],
  });
export type PendingPaymentShareDto = z.infer<typeof PendingPaymentShareDtoSchema>;

/** Parte de un gasto sin liquidar (`ExpenseOwnerShare`). */
export const PendingExpenseShareDtoSchema = z.object({
  id: z.uuid(),
  expenseId: z.uuid(),
  description: z.string().min(1),
  incurredOn: LocalDaySchema,
  property: LeasePropertyRefDtoSchema.nullable(),
  amount: AmountSchema,
  withinCutoff: z.boolean(),
});
export type PendingExpenseShareDto = z.infer<typeof PendingExpenseShareDtoSchema>;

/** Resultado negativo anterior que entraría como arrastre. `amount` es ≤ 0. */
export const PendingCarryoverDtoSchema = z.object({
  settlementId: z.uuid(),
  number: z.number().int().min(1).nullable(),
  amount: SignedAmountSchema.refine((v) => v <= 0, "Un arrastre es cero o negativo"),
});
export type PendingCarryoverDto = z.infer<typeof PendingCarryoverDtoSchema>;

/**
 * `GET /owners/:personId/pending?currency&cutoffDate`: cobros y gastos sin liquidar del propietario, el arrastre
 * pendiente, su saldo `2.1` y los honorarios por retirar (`2.7`, global del tenant en esa moneda). `estimatedNet`
 * es lo que daría la liquidación si entraran todos los ítems dentro de la fecha de corte.
 */
export const OwnerPendingDtoSchema = z.object({
  owner: PersonRefDtoSchema,
  currency: ManagementCurrencySchema,
  cutoffDate: LocalDaySchema,
  payments: z.array(PendingPaymentShareDtoSchema),
  expenses: z.array(PendingExpenseShareDtoSchema),
  carryovers: z.array(PendingCarryoverDtoSchema),
  estimatedNet: SignedAmountSchema,
  /** Saldo de `2.1` del propietario: lo que se le debe. */
  payableBalance: SignedAmountSchema,
  /** Saldo de `2.7` del tenant en esa moneda (negativo solo tras una reversa que ya se retiró). */
  feesToWithdraw: SignedAmountSchema,
  /** Borrador abierto del propietario en esa moneda, si lo hay. */
  draftSettlementId: z.uuid().nullable(),
});
export type OwnerPendingDto = z.infer<typeof OwnerPendingDtoSchema>;
