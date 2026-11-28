import { z } from "zod";
import {
  CashTransferKindSchema,
  CashTransferStatusSchema,
} from "../../enums/management/cash-transfer.enums.js";
import {
  CashAccountKindSchema,
  CashCustodySchema,
} from "../../enums/management/ledger-cash-account.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";
import { CASH_TRANSFER_REFERENCE_MAX } from "./transfer.schema.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de los traspasos (`CashTransfer`). Lista blanca: sin `tenantId`, sin ids de asientos y sin la clave de
 * idempotencia. Montos enteros en la unidad mínima de la moneda; nunca decimales.
 */

/** Caja de un traspaso, resumida. */
export const CashTransferAccountRefDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: CashAccountKindSchema,
  custody: CashCustodySchema,
});
export type CashTransferAccountRefDto = z.infer<typeof CashTransferAccountRefDtoSchema>;

/**
 * Un traspaso entre cajas. `feesRecognizedAmount` es la parte que cancela honorarios por retirar (`2.7`) y se
 * reconoce como ingreso `4.1`; `ownFundsAmount = amount − feesRecognizedAmount` son fondos propios ya reconocidos
 * (punitorios de la inmobiliaria). Solo el retiro de fondos propios reconoce honorarios.
 */
export const CashTransferDtoSchema = z
  .object({
    id: z.uuid(),
    kind: CashTransferKindSchema,
    from: CashTransferAccountRefDtoSchema,
    to: CashTransferAccountRefDtoSchema,
    currency: ManagementCurrencySchema,
    amount: AmountSchema,
    feesRecognizedAmount: NonNegativeAmountSchema,
    ownFundsAmount: NonNegativeAmountSchema,
    occurredOn: LocalDaySchema,
    reference: z.string().max(CASH_TRANSFER_REFERENCE_MAX).nullable(),
    status: CashTransferStatusSchema,
    reversedAt: UtcInstantSchema.nullable(),
    createdAt: UtcInstantSchema,
  })
  .superRefine((v, ctx) => {
    if (v.feesRecognizedAmount + v.ownFundsAmount !== v.amount) {
      ctx.addIssue({
        code: "custom",
        path: ["ownFundsAmount"],
        message: "Los honorarios y los fondos propios deben sumar el monto",
      });
    }
    if (v.kind !== "own_funds_withdrawal" && v.feesRecognizedAmount !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["feesRecognizedAmount"],
        message: "Solo el retiro de fondos propios reconoce honorarios",
      });
    }
    if (
      v.kind === "own_funds_withdrawal" &&
      (v.from.custody !== "third_party" || v.to.custody !== "own")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "El retiro de fondos propios va de una caja de terceros a una propia",
      });
    }
    if ((v.status === "reversed") !== (v.reversedAt !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["reversedAt"],
        message: "La fecha de reversa existe solo en un traspaso revertido",
      });
    }
  });
export type CashTransferDto = z.infer<typeof CashTransferDtoSchema>;

/** `GET /cash/transfers?from&to&page`. */
export const CashTransferListDtoSchema = paginatedSchema(CashTransferDtoSchema);
export type CashTransferListDto = z.infer<typeof CashTransferListDtoSchema>;
