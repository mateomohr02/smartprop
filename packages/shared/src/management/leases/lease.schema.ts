import { z } from "zod";
import { paginationShape, searchTextSchema } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import {
  ContractLineKindSchema,
  FeeBaseSchema,
  LateFeeDestinationSchema,
  LeaseIndexTypeSchema,
  LeaseRegimeSchema,
  LeaseStatusSchema,
  TerminationReasonSchema,
} from "../../enums/management/lease.enums.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";
import { OwnerSharesSchema } from "../people/owners.js";
import {
  ADMIN_FEE_BP_MAX,
  LATE_FEE_DAILY_BP_MAX,
  LEASE_DUE_DAY_MAX,
  LEASE_DUE_DAY_MIN,
  MAX_INDEX_LAG_DAYS,
  MAX_INDEX_LAG_MONTHS,
  resolveIndexLag,
  validateLeaseTerms,
} from "./lease-rules.js";

/**
 * Entradas de los contratos de locación (`LeaseContract` y sus hijos, modelo-datos §8.3.3). Los montos son
 * enteros en la unidad mínima de la moneda del contrato; las fechas, días de negocio `AAAA-MM-DD`; los
 * porcentajes, basis points. Ningún cuerpo lleva `tenantId` ni `number` (lo asigna la API).
 */

export const MAX_GUARANTORS_PER_CONTRACT = 10;
export const MAX_LINE_TEMPLATES_PER_CONTRACT = 30;
export const LINE_TEMPLATE_DESCRIPTION_MAX = 80;

const intField = (label: string, min: number, max: number) =>
  z
    .number(`${label} debe ser un número`)
    .int(`${label} debe ser un entero`)
    .min(min, `${label} debe ser al menos ${min}`)
    .max(max, `${label} no puede superar ${max}`);

const personIdSchema = z.uuid("La persona no es válida");

/** Campos de las condiciones del contrato, sin obligatoriedad ni valores por defecto: los arman el alta y la edición. */
const fields = {
  regime: LeaseRegimeSchema,
  startDate: LocalDaySchema,
  endDate: LocalDaySchema,
  currency: ManagementCurrencySchema,
  baseRentAmount: AmountSchema,
  indexType: LeaseIndexTypeSchema,
  adjustEveryMonths: intField("La periodicidad del ajuste", 1, 12),
  indexLagMonths: intField("El desfase en meses", 0, MAX_INDEX_LAG_MONTHS),
  indexLagDays: intField("El desfase en días", 0, MAX_INDEX_LAG_DAYS),
  dueDay: intField("El día de vencimiento", LEASE_DUE_DAY_MIN, LEASE_DUE_DAY_MAX),
  lateFeeDailyBp: intField("La tasa punitoria diaria", 0, LATE_FEE_DAILY_BP_MAX),
  lateFeeDestination: LateFeeDestinationSchema,
  adminFeeBp: intField("Los honorarios de administración", 0, ADMIN_FEE_BP_MAX),
  adminFeeBase: FeeBaseSchema,
  depositAmount: NonNegativeAmountSchema,
  notifyLesseeOfAdjustments: z.boolean("Indicá si se avisa al inquilino de los ajustes"),
};

// ---------------------------------------------------------------------------------------------------------------
// Cargos programados
// ---------------------------------------------------------------------------------------------------------------

/** Descripción de un cargo: 1 a 80 caracteres, sin caracteres de control. **No debe llevar datos personales.** */
export const LineTemplateDescriptionSchema = z
  .string("La descripción es obligatoria")
  .trim()
  .min(1, "La descripción es obligatoria")
  .max(
    LINE_TEMPLATE_DESCRIPTION_MAX,
    `La descripción no puede superar los ${LINE_TEMPLATE_DESCRIPTION_MAX} caracteres`,
  )
  .refine((v) => !CONTROL_CHARS.test(v), "La descripción contiene caracteres no permitidos");

/**
 * Cargo programado (`ContractLineTemplate`): expensas, servicios, otro cargo o descuento. `amount` nulo o ausente =
 * **variable** (se carga cada mes: las expensas); un descuento guarda el monto en positivo. `toPeriod` nulo =
 * sin fin; igual a `fromPeriod` = un solo mes (cargo único). Los períodos son el día 1 del mes.
 */
export const ContractLineTemplateInputSchema = z
  .object({
    kind: ContractLineKindSchema,
    description: LineTemplateDescriptionSchema,
    amount: AmountSchema.nullish().transform((v) => v ?? null),
    fromPeriod: PeriodMonthSchema,
    toPeriod: PeriodMonthSchema.nullish().transform((v) => v ?? null),
  })
  .refine((v) => v.toPeriod === null || v.toPeriod >= v.fromPeriod, {
    error: "El período final no puede ser anterior al inicial",
    path: ["toPeriod"],
  });
export type ContractLineTemplateInput = z.infer<typeof ContractLineTemplateInputSchema>;

/** `PUT /contracts/:id/line-templates`: reemplaza todos los cargos programados. */
export const ContractLineTemplatesReplaceSchema = z.object({
  lineTemplates: z
    .array(ContractLineTemplateInputSchema, "Los cargos deben ser una lista")
    .max(
      MAX_LINE_TEMPLATES_PER_CONTRACT,
      `Un contrato no puede tener más de ${MAX_LINE_TEMPLATES_PER_CONTRACT} cargos`,
    ),
});
export type ContractLineTemplatesReplace = z.infer<typeof ContractLineTemplatesReplaceSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Garantes y propietarios al firmar
// ---------------------------------------------------------------------------------------------------------------

const guarantorIdsSchema = z
  .array(personIdSchema, "Los garantes deben ser una lista")
  .max(
    MAX_GUARANTORS_PER_CONTRACT,
    `Un contrato no puede tener más de ${MAX_GUARANTORS_PER_CONTRACT} garantes`,
  )
  .refine((ids) => new Set(ids).size === ids.length, "Un garante no puede repetirse");

/** `PUT /contracts/:id/guarantors`: reemplaza los garantes (personas con el rol `guarantor`). */
export const ContractGuarantorsReplaceSchema = z.object({
  guarantors: z
    .array(z.object({ personId: personIdSchema }), "Los garantes deben ser una lista")
    .max(
      MAX_GUARANTORS_PER_CONTRACT,
      `Un contrato no puede tener más de ${MAX_GUARANTORS_PER_CONTRACT} garantes`,
    )
    .refine(
      (g) => new Set(g.map((x) => x.personId)).size === g.length,
      "Un garante no puede repetirse",
    ),
});
export type ContractGuarantorsReplace = z.infer<typeof ContractGuarantorsReplaceSchema>;

/**
 * `PUT /contracts/:id/owners`: reemplaza los propietarios **al firmar** (solo en borrador; activado es
 * inmutable). Mismas reglas que los titulares del inmueble: suman 10000 bp (422 `OWNER_SHARES_INVALID`).
 */
export const ContractOwnersReplaceSchema = z.object({ owners: OwnerSharesSchema });
export type ContractOwnersReplace = z.infer<typeof ContractOwnersReplaceSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Alta y edición
// ---------------------------------------------------------------------------------------------------------------

/**
 * `POST /contracts`: crea el contrato en `draft`. El número lo asigna la API (`ManagementSequence`) y los
 * propietarios al firmar se copian del inmueble (`OWNERS_REQUIRED` si no tiene). El inquilino es una persona
 * que ya existe (`lesseeId`); la API le agrega el rol `lessee`.
 *
 * Reglas cruzadas (se informan por campo, 422): `endDate` posterior a `startDate` y a lo sumo 120 meses; la
 * periodicidad depende del índice; el régimen condiciona índice y periodicidad (con `params.code =
 * 'LEASE_REGIME_MISMATCH'`, 422 `LEASE_REGIME_MISMATCH`); si hay punitorios, `lateFeeDestination` es obligatorio.
 * El schema devuelve las condiciones ya resueltas: `adjustEveryMonths` nulo sin índice y el desfase del índice
 * (`resolveIndexLag`).
 */
export const LeaseContractCreateSchema = z
  .object({
    propertyId: z.uuid("El inmueble no es válido"),
    lesseeId: z.uuid("El inquilino no es válido"),
    regime: fields.regime,
    startDate: fields.startDate,
    endDate: fields.endDate,
    currency: fields.currency,
    baseRentAmount: fields.baseRentAmount,
    indexType: fields.indexType,
    adjustEveryMonths: fields.adjustEveryMonths.nullish(),
    indexLagMonths: fields.indexLagMonths.optional(),
    indexLagDays: fields.indexLagDays.optional(),
    dueDay: fields.dueDay,
    lateFeeDailyBp: fields.lateFeeDailyBp.default(0),
    lateFeeDestination: fields.lateFeeDestination.optional(),
    adminFeeBp: fields.adminFeeBp.default(0),
    adminFeeBase: fields.adminFeeBase.default("rent"),
    depositAmount: fields.depositAmount.default(0),
    notifyLesseeOfAdjustments: fields.notifyLesseeOfAdjustments.default(true),
    previousContractId: z.uuid("El contrato anterior no es válido").optional(),
    guarantorIds: guarantorIdsSchema.optional(),
    lineTemplates: ContractLineTemplatesReplaceSchema.shape.lineTemplates.optional(),
  })
  .superRefine((v, ctx) => {
    const issues = validateLeaseTerms({
      regime: v.regime,
      startDate: v.startDate,
      endDate: v.endDate,
      indexType: v.indexType,
      adjustEveryMonths: v.adjustEveryMonths ?? null,
      lateFeeDailyBp: v.lateFeeDailyBp,
    });
    for (const issue of issues) {
      ctx.addIssue({
        code: "custom",
        path: [issue.path],
        message: issue.message,
        ...(issue.code ? { params: { code: issue.code } } : {}),
      });
    }
    if (v.indexType !== "ipc" && v.indexLagMonths !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["indexLagMonths"],
        message: "El desfase en meses solo aplica al IPC",
      });
    }
    if (v.indexType !== "icl" && v.indexLagDays !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["indexLagDays"],
        message: "El desfase en días solo aplica al ICL",
      });
    }
    if (v.lateFeeDailyBp > 0 && v.lateFeeDestination === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["lateFeeDestination"],
        message: "Indicá a quién se asignan los punitorios",
      });
    }
  })
  .transform((v) => ({
    ...v,
    adjustEveryMonths: v.adjustEveryMonths ?? null,
    ...resolveIndexLag(v.indexType, v),
    lateFeeDestination: v.lateFeeDestination ?? ("owner" as const),
  }));
export type LeaseContractCreate = z.infer<typeof LeaseContractCreateSchema>;

/**
 * `PUT /contracts/:id` de un contrato en **borrador**: edición parcial (al menos un campo). No cambia el inmueble
 * (los propietarios se copiaron de él: para otro inmueble, se crea otro borrador). No aplica valores por defecto
 * ni las reglas cruzadas, porque no ve los campos que no se enviaron: la API debe correr `validateLeaseTerms`
 * sobre el contrato ya fusionado (422 `LEASE_REGIME_MISMATCH` si corresponde).
 */
export const LeaseContractUpdateSchema = z
  .object({
    lesseeId: z.uuid("El inquilino no es válido").optional(),
    regime: fields.regime.optional(),
    startDate: fields.startDate.optional(),
    endDate: fields.endDate.optional(),
    currency: fields.currency.optional(),
    baseRentAmount: fields.baseRentAmount.optional(),
    indexType: fields.indexType.optional(),
    adjustEveryMonths: fields.adjustEveryMonths.nullable().optional(),
    indexLagMonths: fields.indexLagMonths.optional(),
    indexLagDays: fields.indexLagDays.optional(),
    dueDay: fields.dueDay.optional(),
    lateFeeDailyBp: fields.lateFeeDailyBp.optional(),
    lateFeeDestination: fields.lateFeeDestination.optional(),
    adminFeeBp: fields.adminFeeBp.optional(),
    adminFeeBase: fields.adminFeeBase.optional(),
    depositAmount: fields.depositAmount.optional(),
    notifyLesseeOfAdjustments: fields.notifyLesseeOfAdjustments.optional(),
    previousContractId: z.uuid("El contrato anterior no es válido").nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    error: "Indicá al menos un dato para modificar",
  });
export type LeaseContractUpdate = z.infer<typeof LeaseContractUpdateSchema>;

/** `PUT /contracts/:id` de un contrato **activo**: solo el aviso al inquilino (el resto de lo firmado no cambia). */
export const LeaseContractActiveUpdateSchema = z.object({
  notifyLesseeOfAdjustments: fields.notifyLesseeOfAdjustments,
});
export type LeaseContractActiveUpdate = z.infer<typeof LeaseContractActiveUpdateSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Activar, rescindir y depósito
// ---------------------------------------------------------------------------------------------------------------

/**
 * Recepción del depósito en garantía: `cashAccountId` es una caja de **terceros** de la moneda del contrato
 * (422 `CASH_ACCOUNT_CUSTODY_INVALID` o `CURRENCY_MISMATCH`). Genera el asiento F (`deposit_received`).
 */
export const DepositReceiveSchema = z.object({
  cashAccountId: z.uuid("La caja no es válida"),
  receivedOn: LocalDaySchema,
});
export type DepositReceive = z.infer<typeof DepositReceiveSchema>;

/**
 * `POST /contracts/:id/activate`: `firstInstallmentPeriod` (día 1 de mes, no anterior al mes de inicio; por
 * defecto el mayor entre el mes de inicio y el mes actual) y, si el depósito ya se recibió, los datos para
 * registrarlo en el mismo paso.
 */
export const ContractActivateSchema = z.object({
  firstInstallmentPeriod: PeriodMonthSchema.optional(),
  deposit: DepositReceiveSchema.optional(),
});
export type ContractActivate = z.infer<typeof ContractActivateSchema>;

/** `POST /contracts/:id/terminate`: rescisión. `terminatedOn` no puede ser anterior al inicio (lo verifica la API). */
export const ContractTerminateSchema = z.object({
  terminatedOn: LocalDaySchema,
  reason: TerminationReasonSchema,
});
export type ContractTerminate = z.infer<typeof ContractTerminateSchema>;

/**
 * `POST /contracts/:id/deposit/return`: reparte el depósito entre el inquilino y los propietarios (p. ej. daños).
 * `toLesseeAmount + toOwnersAmount` debe ser el depósito entero (`depositReturnSplitMatches`); el schema solo
 * exige que sea más que cero porque no conoce el depósito. Lleva `Idempotency-Key`.
 */
export const DepositReturnSchema = z
  .object({
    cashAccountId: z.uuid("La caja no es válida"),
    returnedOn: LocalDaySchema,
    toLesseeAmount: NonNegativeAmountSchema,
    toOwnersAmount: NonNegativeAmountSchema,
  })
  .refine((v) => v.toLesseeAmount + v.toOwnersAmount > 0, {
    error: "Indicá cuánto se devuelve",
    path: ["toLesseeAmount"],
  });
export type DepositReturn = z.infer<typeof DepositReturnSchema>;

/** `true` si el reparto suma exactamente el depósito (si no, 422 por campo `toOwnersAmount`). */
export function depositReturnSplitMatches(
  depositAmount: number,
  split: { toLesseeAmount: number; toOwnersAmount: number },
): boolean {
  return split.toLesseeAmount + split.toOwnersAmount === depositAmount;
}

// ---------------------------------------------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------------------------------------------

export const LeaseContractIdParamSchema = z.object({ id: z.uuid("El contrato no es válido") });

/** `GET /contracts?status&q&propertyId&lesseeId&endingBefore&page`. `endingBefore`: contratos que vencen antes de ese día. */
export const LeaseContractListQuerySchema = z.object({
  status: LeaseStatusSchema.optional(),
  q: searchTextSchema,
  propertyId: z.uuid("El inmueble no es válido").optional(),
  lesseeId: z.uuid("El inquilino no es válido").optional(),
  endingBefore: LocalDaySchema.optional(),
  ...paginationShape,
});
export type LeaseContractListQuery = z.infer<typeof LeaseContractListQuerySchema>;
