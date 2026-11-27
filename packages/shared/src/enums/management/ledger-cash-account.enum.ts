import { z } from "zod";

/** Clase de caja (`CashAccount.kind`): efectivo o banco. */
export const CASH_ACCOUNT_KINDS = ["cash", "bank"] as const;
export const CashAccountKindSchema = z.enum(CASH_ACCOUNT_KINDS, "La clase de caja no es válida");
export type CashAccountKind = z.infer<typeof CashAccountKindSchema>;

/** Custodia de una caja: fondos de terceros (propietarios, inquilinos) o propios de la inmobiliaria. */
export const CASH_CUSTODIES = ["third_party", "own"] as const;
export const CashCustodySchema = z.enum(CASH_CUSTODIES, "La custodia no es válida");
export type CashCustody = z.infer<typeof CashCustodySchema>;
