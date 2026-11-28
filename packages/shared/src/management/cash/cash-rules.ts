import type {
  CashAccountKind,
  CashCustody,
} from "../../enums/management/ledger-cash-account.enum.js";
import type { LedgerAccountCode } from "../../enums/management/ledger-account-code.enum.js";

/**
 * Cuenta del plan que corresponde a una caja (modelo-datos §8.3.1, D48 O-7): el **efectivo** va a `1.1`
 * cualquiera sea su custodia (la custodia vive en `CashAccount`); un **banco de terceros** a `1.2` y un **banco
 * propio** a `1.3`. Existen las cuatro combinaciones de clase y custodia.
 */
export type CashLedgerAccountCode = Extract<LedgerAccountCode, "1.1" | "1.2" | "1.3">;

export function cashAccountLedgerCode(
  kind: CashAccountKind,
  custody: CashCustody,
): CashLedgerAccountCode {
  if (kind === "cash") return "1.1";
  return custody === "third_party" ? "1.2" : "1.3";
}
