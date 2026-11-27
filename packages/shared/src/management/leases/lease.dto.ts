import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import {
  ContractLineKindSchema,
  DepositStatusSchema,
  FeeBaseSchema,
  LateFeeDestinationSchema,
  LeaseIndexTypeSchema,
  LeaseRegimeSchema,
  LeaseStatusSchema,
  TerminationReasonSchema,
} from "../../enums/management/lease.enums.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";
import { OwnerShareDtoSchema, PersonRefDtoSchema } from "../people/people.dto.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de contratos de locación para el panel (D47). Lista blanca: sin `tenantId`. Los nombres de las personas se
 * arman al leer, uniendo `Person` bajo RLS. Montos en la unidad mínima de la moneda del contrato.
 */

/** Inmueble de un contrato, resumido. */
export const LeasePropertyRefDtoSchema = z.object({
  id: z.uuid(),
  address: z.string(),
});
export type LeasePropertyRefDto = z.infer<typeof LeasePropertyRefDtoSchema>;

/** Cargo programado del contrato (`ContractLineTemplate`). `amount` nulo = variable. */
export const ContractLineTemplateDtoSchema = z.object({
  id: z.uuid(),
  kind: ContractLineKindSchema,
  description: z.string(),
  amount: AmountSchema.nullable(),
  fromPeriod: PeriodMonthSchema,
  toPeriod: PeriodMonthSchema.nullable(),
  /** Si el cargo nació del reintegro de un gasto a cargo del inquilino (GM5); `null` en un cargo cargado a mano. */
  reimbursesExpenseId: z.uuid().nullable(),
});
export type ContractLineTemplateDto = z.infer<typeof ContractLineTemplateDtoSchema>;

/** Fila de `GET /contracts`. */
export const LeaseContractSummaryDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
  status: LeaseStatusSchema,
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  startDate: LocalDaySchema,
  endDate: LocalDaySchema,
  /** Si se rescindió: el día de la rescisión; si no, `null`. */
  terminatedOn: LocalDaySchema.nullable(),
  currency: ManagementCurrencySchema,
  currentRentAmount: AmountSchema,
  indexType: LeaseIndexTypeSchema,
});
export type LeaseContractSummaryDto = z.infer<typeof LeaseContractSummaryDtoSchema>;

export const LeaseContractListDtoSchema = paginatedSchema(LeaseContractSummaryDtoSchema);
export type LeaseContractListDto = z.infer<typeof LeaseContractListDtoSchema>;

/**
 * Ficha del contrato (`GET`/`POST`/`PUT /contracts/:id` y las acciones). `owners` son los propietarios **al
 * firmar** (inmutables desde que está `active`); en `draft` son la copia editable del inmueble.
 */
export const LeaseContractDetailDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
  status: LeaseStatusSchema,
  regime: LeaseRegimeSchema,
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  startDate: LocalDaySchema,
  endDate: LocalDaySchema,
  currency: ManagementCurrencySchema,
  baseRentAmount: AmountSchema,
  /** Alquiler vigente (solo lo cambia la aplicación de un ajuste, INV-09). */
  currentRentAmount: AmountSchema,
  /** Desde qué período rige `currentRentAmount`; `null` si todavía es el alquiler base. */
  currentRentFrom: PeriodMonthSchema.nullable(),
  indexType: LeaseIndexTypeSchema,
  /** Nulo si y solo si `indexType = none`. */
  adjustEveryMonths: z.number().int().min(1).max(12).nullable(),
  indexLagMonths: z.number().int().min(0),
  indexLagDays: z.number().int().min(0),
  dueDay: z.number().int().min(1).max(28),
  lateFeeDailyBp: z.number().int().min(0),
  lateFeeDestination: LateFeeDestinationSchema,
  adminFeeBp: z.number().int().min(0),
  adminFeeBase: FeeBaseSchema,
  /** Primer mes a generar y ancla de la periodicidad del ajuste: `null` hasta que se activa. */
  firstInstallmentPeriod: PeriodMonthSchema.nullable(),
  adjustmentAnchor: LocalDaySchema.nullable(),
  depositAmount: NonNegativeAmountSchema,
  depositStatus: DepositStatusSchema,
  notifyLesseeOfAdjustments: z.boolean(),
  terminatedOn: LocalDaySchema.nullable(),
  terminationReason: TerminationReasonSchema.nullable(),
  previousContractId: z.uuid().nullable(),
  activatedAt: UtcInstantSchema.nullable(),
  owners: z.array(OwnerShareDtoSchema),
  guarantors: z.array(PersonRefDtoSchema),
  lineTemplates: z.array(ContractLineTemplateDtoSchema),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
});
export type LeaseContractDetailDto = z.infer<typeof LeaseContractDetailDtoSchema>;
