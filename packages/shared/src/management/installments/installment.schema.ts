import { z } from "zod";
import { paginationShape, queryBoolean } from "../../common/pagination.schema.js";
import {
  InstallmentLineKindSchema,
  InstallmentStatusSchema,
} from "../../enums/management/installment.enums.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LineTemplateDescriptionSchema } from "../leases/lease.schema.js";
import { MAX_MANAGEMENT_AMOUNT } from "../money/amount.js";
import {
  MAX_INSTALLMENT_LINES,
  computeInstallmentTotal,
  isValidInstallmentLineAmount,
} from "./installment-rules.js";

/**
 * Entradas de las cuotas (`Installment` e `InstallmentLine`, modelo-datos §8.3.5). Las cuotas **no se crean por
 * la API**: las genera el job `installments-generate`. El usuario completa los borradores, emite, anula y lee.
 * Ningún cuerpo lleva `tenantId`.
 */

export const InstallmentIdParamSchema = z.object({ id: z.uuid("La cuota no es válida") });

/**
 * `GET /installments?contractId&status&period&overdue&page`. `overdue=true` filtra las vencidas (el estado se
 * deduce con `Tenant.timezone`; `isInstallmentOverdue`); `overdue=false` las no vencidas.
 */
export const InstallmentListQuerySchema = z.object({
  contractId: z.uuid("El contrato no es válido").optional(),
  status: InstallmentStatusSchema.optional(),
  period: PeriodMonthSchema.optional(),
  overdue: queryBoolean("El filtro de vencidas"),
  ...paginationShape,
});
export type InstallmentListQuery = z.infer<typeof InstallmentListQuerySchema>;

/**
 * Una línea de una cuota en borrador (`PUT /installments/:id/lines`). El monto va **con signo**, como se guarda:
 * un `discount` es negativo (≤ −1) y los demás positivos (≥ 1). `templateId` y `reimbursesExpenseId` conservan el
 * vínculo con el cargo programado o con el gasto reintegrado: el cliente los devuelve tal como los recibió.
 * La posición la da el orden del arreglo (1, 2, 3...).
 */
export const InstallmentLineInputSchema = z
  .object({
    kind: InstallmentLineKindSchema,
    description: LineTemplateDescriptionSchema,
    amount: z
      .number("El monto debe ser un número")
      .int("El monto debe ser un entero en la unidad mínima")
      .min(-MAX_MANAGEMENT_AMOUNT, "El monto es demasiado bajo")
      .max(MAX_MANAGEMENT_AMOUNT, "El monto es demasiado alto"),
    templateId: z.uuid("El cargo programado no es válido").nullish(),
    reimbursesExpenseId: z.uuid("El gasto no es válido").nullish(),
  })
  .superRefine((line, ctx) => {
    if (!isValidInstallmentLineAmount(line.kind, line.amount)) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message:
          line.kind === "discount"
            ? "Un descuento debe ser un monto negativo"
            : "El monto de la línea debe ser mayor a cero",
      });
    }
  });
export type InstallmentLineInput = z.infer<typeof InstallmentLineInputSchema>;

/**
 * `PUT /installments/:id/lines`: reemplaza **todas** las líneas de una cuota en borrador (409 `INVALID_TRANSITION`
 * si no lo es). 1 a 50 líneas y el total (descuentos incluidos) no puede ser negativo (L15-14). Emitir con total 0
 * lo rechaza la API (422).
 */
export const InstallmentLinesReplaceSchema = z
  .object({
    lines: z
      .array(InstallmentLineInputSchema, "Las líneas deben ser una lista")
      .min(1, "La cuota necesita al menos una línea")
      .max(
        MAX_INSTALLMENT_LINES,
        `Una cuota no puede tener más de ${MAX_INSTALLMENT_LINES} líneas`,
      ),
  })
  .superRefine((v, ctx) => {
    // Las líneas con error propio ya se informan por separado: acá solo se mira el total de las que están bien.
    const valid = v.lines.filter((l) => isValidInstallmentLineAmount(l.kind, l.amount));
    if (valid.length === v.lines.length && computeInstallmentTotal(valid) < 0n) {
      ctx.addIssue({
        code: "custom",
        path: ["lines"],
        message: "El total de la cuota no puede ser negativo",
      });
    }
  });
export type InstallmentLinesReplace = z.infer<typeof InstallmentLinesReplaceSchema>;
