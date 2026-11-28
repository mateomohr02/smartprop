import { z } from "zod";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import {
  CashAccountKindSchema,
  CashCustodySchema,
} from "../../enums/management/ledger-cash-account.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { LedgerMovementsQuerySchema } from "../ledger/ledger.schema.js";

/**
 * Entradas de cajas y bancos (`CashAccount`, I10, modelo-datos §8.3.1). Ningún cuerpo lleva `tenantId` ni la
 * cuenta del libro: la crea el servidor junto con la caja (`ensureAccount`). **Nunca se guarda el CBU completo**:
 * solo los últimos 4 dígitos.
 */

export const CASH_ACCOUNT_NAME_MAX = 80;
export const CASH_ACCOUNT_BANK_NAME_MAX = 80;

export const CashAccountIdParamSchema = z.object({ id: z.uuid("La caja no es válida") });

const nameSchema = z
  .string("El nombre debe ser un texto")
  .trim()
  .min(1, "El nombre es obligatorio")
  .max(CASH_ACCOUNT_NAME_MAX, `El nombre no puede superar los ${CASH_ACCOUNT_NAME_MAX} caracteres`)
  .refine((v) => !CONTROL_CHARS.test(v), "El nombre contiene caracteres no permitidos");

const bankNameSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z
    .string("El banco debe ser un texto")
    .trim()
    .max(
      CASH_ACCOUNT_BANK_NAME_MAX,
      `El banco no puede superar los ${CASH_ACCOUNT_BANK_NAME_MAX} caracteres`,
    )
    .refine((v) => !CONTROL_CHARS.test(v), "El banco contiene caracteres no permitidos")
    .optional(),
);

const last4Schema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z
    .string("Los últimos 4 dígitos deben ser un texto")
    .regex(/^\d{4}$/, "Ingresá solo los últimos 4 dígitos de la cuenta")
    .optional(),
);

/**
 * `POST /cash-accounts`: alta de una caja o un banco. `kind` (`cash` o `bank`), `custody` (`third_party` o `own`)
 * y `currency` no cambian después. El nombre es único entre las cajas activas del tenant (409 si se repite).
 */
export const CashAccountCreateSchema = z.object({
  name: nameSchema,
  kind: CashAccountKindSchema,
  custody: CashCustodySchema,
  currency: ManagementCurrencySchema,
  bankName: bankNameSchema,
  accountLast4: last4Schema,
});
export type CashAccountCreate = z.infer<typeof CashAccountCreateSchema>;

/**
 * `PUT /cash-accounts/:id`: solo cambian el nombre y el estado (el trigger de la base no admite más). Hace falta
 * al menos uno. Desactivar una caja con saldo responde 409.
 */
export const CashAccountUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    isActive: z.boolean("El estado debe ser verdadero o falso").optional(),
  })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, {
    error: "Indicá el nombre o el estado",
    path: ["name"],
  });
export type CashAccountUpdate = z.infer<typeof CashAccountUpdateSchema>;

/** `GET /cash-accounts/:id/movements?from&to&page`: los movimientos de una caja (el libro, filtrado). */
export const CashMovementsQuerySchema = LedgerMovementsQuerySchema;
export type CashMovementsQuery = z.infer<typeof CashMovementsQuerySchema>;
