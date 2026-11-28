import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { LocalDaySchema } from "../common/local-day.js";
import {
  AccountStatementLineDtoSchema,
  AccountStatementSectionDtoSchema,
} from "../ledger/ledger.dto.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { SignedAmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";

/**
 * Cuentas corrientes (I8, G11): **lectura del libro**, no una tabla. La del inquilino es la cuenta `1.4` del
 * contrato (saldo = lo que debe); la del propietario, `2.1` (lo que se le debe) y `2.2` (rentas devengadas).
 *
 * Son un *expand* de `AccountStatementDto` del libro (GM1): mismas secciones y filas con **una etiqueta más por
 * movimiento** (`label`, «Cuota 08/2026», «Cobro R 0001-00000123», «Liquidación 17») y los datos de quien se
 * consulta, todo armado al leer uniendo por `source` bajo RLS; el libro no guarda texto. Un cliente que solo conoce
 * `AccountStatementDto` sigue pudiendo leer estas respuestas. Montos enteros en la unidad mínima, siempre con su
 * moneda; nunca decimales.
 */

/** Una fila de la cuenta corriente con la etiqueta de su origen. */
export const StatementLineDtoSchema = AccountStatementLineDtoSchema.extend({
  label: z.string().min(1).max(120),
});
export type StatementLineDto = z.infer<typeof StatementLineDtoSchema>;

/** Una cuenta del extracto con sus filas etiquetadas. */
export const StatementSectionDtoSchema = AccountStatementSectionDtoSchema.extend({
  lines: z.array(StatementLineDtoSchema),
});
export type StatementSectionDto = z.infer<typeof StatementSectionDtoSchema>;

/** Contrato de la cuenta corriente de un inquilino. */
export const StatementContractRefDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
});
export type StatementContractRefDto = z.infer<typeof StatementContractRefDtoSchema>;

/**
 * `GET /ledger/statements/lessee/:contractId?from&to`: cuenta corriente del inquilino. Una sola sección (cuenta
 * `1.4` del contrato). `balanceDue` es el saldo al cierre de `to`: lo que debe (negativo si pagó de más).
 */
export const LesseeStatementDtoSchema = z.object({
  from: LocalDaySchema,
  to: LocalDaySchema,
  currency: ManagementCurrencySchema,
  contract: StatementContractRefDtoSchema,
  sections: z.array(StatementSectionDtoSchema),
  balanceDue: SignedAmountSchema,
});
export type LesseeStatementDto = z.infer<typeof LesseeStatementDtoSchema>;

/**
 * `GET /ledger/statements/owner/:personId?currency&from&to`: cuenta corriente del propietario en una moneda. Una
 * sección por cuenta (`2.1` y `2.2`). `payable` es el saldo de `2.1` al cierre de `to`: lo que se le debe.
 */
export const OwnerStatementDtoSchema = z.object({
  from: LocalDaySchema,
  to: LocalDaySchema,
  currency: ManagementCurrencySchema,
  owner: PersonRefDtoSchema,
  sections: z.array(StatementSectionDtoSchema),
  payable: SignedAmountSchema,
});
export type OwnerStatementDto = z.infer<typeof OwnerStatementDtoSchema>;
