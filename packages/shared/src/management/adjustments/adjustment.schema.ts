import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import {
  AdjustmentSkipReasonSchema,
  AdjustmentStatusSchema,
} from "../../enums/management/adjustment.enums.js";
import { AmountSchema } from "../money/amount.js";
import { INDEX_VALUE_E6_MAX } from "../indexes/index-value.js";

/**
 * Entradas de los ajustes de alquiler (`RentAdjustment`, modelo-datos §8.3.4; arquitectura «Índices y ajustes»).
 * Los ajustes **no se crean por la API**: los crea el job `adjustments-prepare`. El usuario solo los lee, aplica,
 * omite o revierte, siempre `owner` o `admin`.
 */

/** Largo máximo de la nota de un ajuste. */
export const ADJUSTMENT_NOTE_MAX = 140;

/** Nota de un ajuste: 1 a 140 caracteres, sin caracteres de control. **No debe llevar datos personales.** */
export const AdjustmentNoteSchema = z
  .string("La nota debe ser un texto")
  .trim()
  .min(1, "La nota es obligatoria")
  .max(ADJUSTMENT_NOTE_MAX, `La nota no puede superar los ${ADJUSTMENT_NOTE_MAX} caracteres`)
  .refine((v) => !CONTROL_CHARS.test(v), "La nota contiene caracteres no permitidos");

export const AdjustmentIdParamSchema = z.object({ id: z.uuid("El ajuste no es válido") });

/** `GET /adjustments?status&contractId&page`. */
export const AdjustmentListQuerySchema = z.object({
  status: AdjustmentStatusSchema.optional(),
  contractId: z.uuid("El contrato no es válido").optional(),
  ...paginationShape,
});
export type AdjustmentListQuery = z.infer<typeof AdjustmentListQuerySchema>;

/**
 * `POST /adjustments/:id/apply`. Dos formas excluyentes (cualquier campo de más se rechaza):
 *
 * - **Con índice**: `expectedStartIndexE6` y `expectedEndIndexE6` son los niveles que el usuario vio en la vista
 *   previa; si cambiaron, 409 `INDEX_CHANGED` (se recalcula y se vuelve a mostrar). Si falta un valor de la
 *   ventana, 409 `INDEX_MISSING`.
 * - **Manual**: `manualAmount` (el alquiler nuevo, en la unidad mínima) más `note` obligatoria (contratos
 *   escalonados o acuerdos). `source = 'manual'`.
 *
 * `acknowledgeDecrease` es la **confirmación explícita** de un ajuste que baja el alquiler (factor < 1 o monto
 * manual menor que el vigente; L16-11): la API responde 422 sobre ese campo si hace falta y no viene en `true`.
 * El resto de las reglas (orden de los ajustes, cuota del período ya emitida) las verifica la API.
 */
const expectedLevel = (label: string) =>
  z
    .number(`${label} debe ser un número`)
    .int(`${label} debe ser un entero`)
    .min(1, `${label} debe ser mayor a cero`)
    .max(INDEX_VALUE_E6_MAX, `${label} es demasiado alto`);

const IndexApplySchema = z.strictObject({
  expectedStartIndexE6: expectedLevel("El nivel inicial del índice"),
  expectedEndIndexE6: expectedLevel("El nivel final del índice"),
  acknowledgeDecrease: z.boolean("La confirmación debe ser verdadero o falso").optional(),
});

const ManualApplySchema = z.strictObject({
  manualAmount: AmountSchema,
  note: AdjustmentNoteSchema,
  acknowledgeDecrease: z.boolean("La confirmación debe ser verdadero o falso").optional(),
});

export const AdjustmentApplySchema = z.union([IndexApplySchema, ManualApplySchema], {
  error: "Indicá los índices que viste en la vista previa o un monto manual con su nota",
});
export type AdjustmentApply = z.infer<typeof AdjustmentApplySchema>;

/** `true` si el cuerpo es la forma manual (`manualAmount` + `note`). */
export function isManualAdjustmentApply(
  body: AdjustmentApply,
): body is z.infer<typeof ManualApplySchema> {
  return "manualAmount" in body;
}

/**
 * `POST /adjustments/:id/skip`: omitir el ajuste (el alquiler no cambia y la cuota se genera). `note` es opcional
 * (hasta 140 caracteres).
 */
export const AdjustmentSkipSchema = z.object({
  reason: AdjustmentSkipReasonSchema,
  note: AdjustmentNoteSchema.optional(),
});
export type AdjustmentSkip = z.infer<typeof AdjustmentSkipSchema>;
