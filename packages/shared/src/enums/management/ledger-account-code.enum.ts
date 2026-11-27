import { z } from "zod";
import { type LedgerAccountType } from "./ledger-account-type.enum.js";

/**
 * Plan de cuentas (gestion-inmobiliaria §3, modelo-datos §8.4). Una cuenta = un código + una moneda +, según el
 * código, una sub-cuenta por persona, contrato o caja.
 *
 * Solo se crean cuentas de `LEDGER_V1_ACCOUNT_CODES`; los demás códigos están reservados para etapas futuras
 * (1.5, 2.5, 2.6, 4.2, 4.3, 5.1) y existen para que el plan quede completo y estable.
 */
export const LEDGER_ACCOUNT_CODES = [
  "1.1",
  "1.2",
  "1.3",
  "1.4",
  "1.5",
  "2.1",
  "2.2",
  "2.3",
  "2.4",
  "2.5",
  "2.6",
  "2.7",
  "3.1",
  "4.1",
  "4.2",
  "4.3",
  "4.4",
  "5.1",
  "5.2",
] as const;
export const LedgerAccountCodeSchema = z.enum(
  LEDGER_ACCOUNT_CODES,
  "El código de cuenta no es válido",
);
export type LedgerAccountCode = z.infer<typeof LedgerAccountCodeSchema>;

/** Códigos que la versión 1 usa (D47, O-6, O-18). Las demás cuentas del plan no se crean. */
export const LEDGER_V1_ACCOUNT_CODES = [
  "1.1",
  "1.2",
  "1.3",
  "1.4",
  "2.1",
  "2.2",
  "2.3",
  "2.4",
  "2.7",
  "3.1",
  "4.1",
  "4.4",
  "5.2",
] as const satisfies readonly LedgerAccountCode[];
export type LedgerV1AccountCode = (typeof LEDGER_V1_ACCOUNT_CODES)[number];

/**
 * Qué sub-cuenta exige un código (el `CHECK` de `LedgerAccount`): `person` (2.1, 2.2, 2.4, 2.5), `contract`
 * (1.4, 2.3), `cash` (1.1, 1.2, 1.3) o `none` (los demás).
 */
export const LEDGER_ACCOUNT_SCOPES = ["none", "person", "contract", "cash"] as const;
export const LedgerAccountScopeSchema = z.enum(
  LEDGER_ACCOUNT_SCOPES,
  "El alcance de la cuenta no es válido",
);
export type LedgerAccountScope = z.infer<typeof LedgerAccountScopeSchema>;

export interface LedgerAccountMeta {
  readonly name: string;
  readonly type: LedgerAccountType;
  readonly scope: LedgerAccountScope;
}

/** Mapa `código → {nombre, tipo, alcance}`. El tipo coincide con el prefijo del código (lo verifica una prueba). */
export const LEDGER_ACCOUNT_META = {
  "1.1": { name: "Caja – efectivo", type: "asset", scope: "cash" },
  "1.2": { name: "Banco – fondos de terceros", type: "asset", scope: "cash" },
  "1.3": { name: "Banco – operativo", type: "asset", scope: "cash" },
  "1.4": { name: "Inquilino – a cobrar", type: "asset", scope: "contract" },
  "1.5": { name: "Adelantos a propietarios", type: "asset", scope: "none" },
  "2.1": { name: "Propietario – a pagar", type: "liability", scope: "person" },
  "2.2": { name: "Rentas devengadas no cobradas", type: "liability", scope: "person" },
  "2.3": { name: "Depósitos en garantía", type: "liability", scope: "contract" },
  "2.4": { name: "Proveedores – a pagar", type: "liability", scope: "person" },
  "2.5": { name: "Agentes – comisiones a pagar", type: "liability", scope: "person" },
  "2.6": { name: "Cobros sin identificar", type: "liability", scope: "none" },
  "2.7": { name: "Honorarios por retirar", type: "liability", scope: "none" },
  "3.1": { name: "Patrimonio", type: "equity", scope: "none" },
  "4.1": { name: "Honorarios de administración", type: "income", scope: "none" },
  "4.2": { name: "Comisiones por venta", type: "income", scope: "none" },
  "4.3": { name: "Honorarios por alquiler (nuevo contrato)", type: "income", scope: "none" },
  "4.4": { name: "Punitorios cobrados", type: "income", scope: "none" },
  "5.1": { name: "Comisiones de agentes", type: "expense", scope: "none" },
  "5.2": { name: "Gastos operativos", type: "expense", scope: "none" },
} as const satisfies Record<LedgerAccountCode, LedgerAccountMeta>;
