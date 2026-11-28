import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import {
  ExpenseCategorySchema,
  ExpenseChargedToSchema,
  ExpenseStatusSchema,
} from "../../enums/management/expense.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { LocalDaySchema } from "../common/local-day.js";
import { ReversalSchema } from "../ledger/ledger.schema.js";
import { AmountSchema } from "../money/amount.js";

/**
 * Entradas de los gastos (`Expense`, modelo-datos §8.3.7, L19 y L22). Ningún cuerpo lleva `tenantId`, el reparto
 * entre propietarios ni los asientos: el servidor toma los titulares del contrato (o del inmueble) y calcula las
 * partes con `splitByShares`. La clave de idempotencia viaja en la cabecera `Idempotency-Key`
 * (`IdempotencyHeadersSchema`), no en el cuerpo.
 */

/** Largo máximo de la descripción de un gasto: sin datos personales (se imprime en el PDF de la liquidación). */
export const EXPENSE_DESCRIPTION_MAX = 120;

export const ExpenseIdParamSchema = z.object({ id: z.uuid("El gasto no es válido") });

const DescriptionSchema = z
  .string("La descripción debe ser un texto")
  .trim()
  .min(1, "La descripción es obligatoria")
  .max(
    EXPENSE_DESCRIPTION_MAX,
    `La descripción no puede superar los ${EXPENSE_DESCRIPTION_MAX} caracteres`,
  )
  .refine((v) => !CONTROL_CHARS.test(v), "La descripción contiene caracteres no permitidos");

/**
 * Pago de un gasto: la caja de la que sale y el día del pago. La caja debe ser de **custodia `third_party`** si el
 * gasto es de un propietario o del inquilino, y **`own`** si es de la inmobiliaria (422 `EXPENSE_CUSTODY_MISMATCH`);
 * y de la moneda del gasto (422 `CURRENCY_MISMATCH`). Lo comparten `payNow` del alta y `POST /expenses/:id/pay`.
 */
export const ExpensePaySchema = z.object({
  cashAccountId: z.uuid("La caja no es válida"),
  paidOn: LocalDaySchema,
});
export type ExpensePay = z.infer<typeof ExpensePaySchema>;

/**
 * `POST /expenses` (con `Idempotency-Key`). Reglas (L19): `owner` y `lessee` exigen inmueble y proveedor; `lessee`
 * exige además el contrato (de ahí salen los titulares y el cargo de reintegro); `agency` no exige nada más y el
 * proveedor es opcional. El proveedor debe tener el rol `supplier` y la moneda debe ser la del contrato o del
 * inmueble (422 `CURRENCY_MISMATCH`). `payNow` registra también el pago en la misma operación.
 */
export const ExpenseCreateSchema = z
  .object({
    chargedTo: ExpenseChargedToSchema,
    propertyId: z.uuid("El inmueble no es válido").optional(),
    contractId: z.uuid("El contrato no es válido").optional(),
    supplierId: z.uuid("El proveedor no es válido").optional(),
    category: ExpenseCategorySchema,
    description: DescriptionSchema,
    amount: AmountSchema,
    currency: ManagementCurrencySchema,
    incurredOn: LocalDaySchema,
    payNow: ExpensePaySchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.chargedTo === "agency") return;
    if (v.propertyId === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["propertyId"],
        message: "Un gasto de propietario o de inquilino necesita el inmueble",
      });
    }
    if (v.supplierId === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["supplierId"],
        message: "Un gasto de propietario o de inquilino necesita el proveedor",
      });
    }
    if (v.chargedTo === "lessee" && v.contractId === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["contractId"],
        message: "Un gasto a cargo del inquilino necesita el contrato",
      });
    }
  });
export type ExpenseCreate = z.infer<typeof ExpenseCreateSchema>;

/** Forma canónica del cuerpo de un gasto, para el `requestHash` de la idempotencia (claves en orden fijo). */
export function canonicalExpenseRequest(body: ExpenseCreate): string {
  return JSON.stringify([
    body.chargedTo,
    body.propertyId ?? null,
    body.contractId ?? null,
    body.supplierId ?? null,
    body.category,
    body.description,
    body.amount,
    body.currency,
    body.incurredOn,
    body.payNow?.cashAccountId ?? null,
    body.payNow?.paidOn ?? null,
  ]);
}

/** Forma canónica del cuerpo del pago de un gasto. */
export function canonicalExpensePayRequest(body: ExpensePay): string {
  return JSON.stringify([body.cashAccountId, body.paidOn]);
}

/** `GET /expenses?propertyId&contractId&supplierId&status&page`. */
export const ExpenseListQuerySchema = z.object({
  propertyId: z.uuid("El inmueble no es válido").optional(),
  contractId: z.uuid("El contrato no es válido").optional(),
  supplierId: z.uuid("El proveedor no es válido").optional(),
  status: ExpenseStatusSchema.optional(),
  ...paginationShape,
});
export type ExpenseListQuery = z.infer<typeof ExpenseListQuerySchema>;

/**
 * `POST /expenses/:id/void`: anula el gasto. Si estaba pagado se revierte primero el pago y luego el
 * reconocimiento (L19-16). Mismo cuerpo que toda reversa: el motivo codificado, sin texto libre.
 */
export const ExpenseVoidSchema = ReversalSchema;
export type ExpenseVoid = z.infer<typeof ExpenseVoidSchema>;
