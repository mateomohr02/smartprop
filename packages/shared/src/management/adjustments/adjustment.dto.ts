import { z } from "zod";
import {
  AdjustmentNoticeStatusSchema,
  AdjustmentSkipReasonSchema,
  AdjustmentSourceSchema,
  AdjustmentStatusSchema,
} from "../../enums/management/adjustment.enums.js";
import { IndexSeriesSchema } from "../../enums/management/index-value.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { IndexValueE6Schema } from "../indexes/index-value.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { AmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de ajustes de alquiler para el panel (D47). Lista blanca de campos: sin `tenantId`. Los nombres y la
 * dirección se arman al leer. Montos en la unidad mínima de la moneda del contrato; niveles de índice como entero
 * (`valueE6`, nivel por un millón); el factor, también a 6 decimales (`1,06118 → 1061180`).
 */

/** Fila de `GET /adjustments`. `newAmount` es `null` mientras `pending_index`. */
export const RentAdjustmentSummaryDtoSchema = z.object({
  id: z.uuid(),
  contractId: z.uuid(),
  contractNumber: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  /** Día 1 del mes desde el que rige el nuevo alquiler. */
  effectivePeriod: PeriodMonthSchema,
  status: AdjustmentStatusSchema,
  source: AdjustmentSourceSchema,
  currency: ManagementCurrencySchema,
  previousAmount: AmountSchema,
  newAmount: AmountSchema.nullable(),
  /** `true` si el ajuste bloquea la cuota de su período (período empezado y sin resolver): alerta crítica. */
  blocksInstallment: z.boolean(),
});
export type RentAdjustmentSummaryDto = z.infer<typeof RentAdjustmentSummaryDtoSchema>;

export const RentAdjustmentListDtoSchema = paginatedSchema(RentAdjustmentSummaryDtoSchema);
export type RentAdjustmentListDto = z.infer<typeof RentAdjustmentListDtoSchema>;

/** Un valor de índice que falta para calcular el ajuste (el ajuste está `pending_index`). */
export const MissingIndexValueDtoSchema = z.object({
  series: IndexSeriesSchema,
  valueDate: LocalDaySchema,
});
export type MissingIndexValueDto = z.infer<typeof MissingIndexValueDtoSchema>;

/**
 * Vista previa y detalle de un ajuste (`GET /adjustments/:id` y la respuesta de aplicar, omitir y revertir).
 * Los cuatro campos de la ventana son la **copia** de lo usado: el ajuste conserva su historia aunque el
 * superadmin corrija el índice después. Los niveles son `null` si faltan (`pending_index`) o si el ajuste se
 * aplicó a mano sin ellos.
 */
export const RentAdjustmentDetailDtoSchema = RentAdjustmentSummaryDtoSchema.extend({
  startIndexDate: LocalDaySchema,
  startIndexE6: IndexValueE6Schema.nullable(),
  endIndexDate: LocalDaySchema,
  endIndexE6: IndexValueE6Schema.nullable(),
  /** Factor `fin / inicio` a 6 decimales, para mostrar; `null` sin los dos niveles. */
  factorE6: z.number().int().min(1).nullable(),
  /** `true` si el factor es menor que 1 (el índice bajó) o el monto nuevo es menor que el anterior: aviso destacado. */
  isDecrease: z.boolean(),
  /** Valores que faltan (solo `pending_index`); vacío en los demás estados. */
  missingIndexValues: z.array(MissingIndexValueDtoSchema),
  skipReason: AdjustmentSkipReasonSchema.nullable(),
  note: z.string().nullable(),
  /** Cuándo se encoló el aviso al inquilino; `null` si no se envió. */
  noticeSentAt: UtcInstantSchema.nullable(),
  /** Qué pasó con el aviso al inquilino (solo `applied`; `null` en los demás). Se informa en pantalla. */
  noticeStatus: AdjustmentNoticeStatusSchema.nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
  /** Solo en la respuesta de revertir (O-40): cuantos borradores de cuota se anularon para regenerarlos. */
  discardedDrafts: z.number().int().min(0).optional(),
});
export type RentAdjustmentDetailDto = z.infer<typeof RentAdjustmentDetailDtoSchema>;
