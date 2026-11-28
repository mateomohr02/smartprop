import { z } from "zod";
import {
  CashAccountKindSchema,
  CashCustodySchema,
} from "../../enums/management/ledger-cash-account.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { LedgerLineListDtoSchema } from "../ledger/ledger.dto.js";
import { SignedAmountSchema } from "../money/amount.js";
import { cashAccountLedgerCode } from "./cash-rules.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * Caja o banco con su saldo (`GET /cash-accounts`, `POST`, `PUT`). El saldo es la suma de los movimientos de su
 * cuenta del libro (INV-04), en el sentido del saldo normal (activo: débitos − créditos): nunca se guarda. Lista
 * blanca: sin `tenantId` ni el id de la cuenta del libro.
 */
export const CashAccountDtoSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: CashAccountKindSchema,
    custody: CashCustodySchema,
    currency: ManagementCurrencySchema,
    bankName: z.string().nullable(),
    /** Últimos 4 dígitos de la cuenta; nunca el CBU completo. */
    accountLast4: z
      .string()
      .regex(/^\d{4}$/, "Son 4 dígitos")
      .nullable(),
    isActive: z.boolean(),
    /** Cuenta del plan: `1.1` (efectivo), `1.2` (banco de terceros) o `1.3` (banco propio). */
    ledgerAccountCode: z.enum(["1.1", "1.2", "1.3"], "La cuenta del plan no es válida"),
    /** Puede ser negativo tras una reversa. */
    balance: SignedAmountSchema,
    createdAt: UtcInstantSchema,
  })
  .refine((v) => v.ledgerAccountCode === cashAccountLedgerCode(v.kind, v.custody), {
    error: "La cuenta del plan no corresponde a la clase y la custodia de la caja",
    path: ["ledgerAccountCode"],
  });
export type CashAccountDto = z.infer<typeof CashAccountDtoSchema>;

/** `GET /cash-accounts`: todas las cajas con su saldo (`CashAccountDto[]`). */
export const CashAccountListDtoSchema = z.array(CashAccountDtoSchema);
export type CashAccountListDto = z.infer<typeof CashAccountListDtoSchema>;

/** `GET /cash-accounts/:id/movements`: una página de movimientos de la caja (`PaginatedDto<LedgerLineDto>`). */
export const CashMovementListDtoSchema = LedgerLineListDtoSchema;
export type CashMovementListDto = z.infer<typeof CashMovementListDtoSchema>;
