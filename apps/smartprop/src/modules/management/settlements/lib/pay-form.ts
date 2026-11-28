import {
  SETTLEMENT_PAYMENT_REFERENCE_MAX,
  SettlementPaySchema,
  isLocalDay,
  type CashAccountDto,
  type ManagementCurrency,
  type SettlementPay,
} from "@smartprop/shared";
import { z } from "zod";
import { SETTLEMENT_MESSAGES } from "../messages";

const t = SETTLEMENT_MESSAGES.pay;

export interface PayFormValues {
  cashAccountId: string;
  paidOn: string;
  reference: string;
}

export type PayFormField = keyof PayFormValues;

export interface PayFormContext {
  /** Neto positivo: hay transferencia y la caja es obligatoria. Con neto cero o negativo no lleva caja (O-58). */
  needsCash: boolean;
  /** Hoy en la zona de la inmobiliaria. */
  today: string;
}

/** Reglas del contrato (`SettlementPaySchema`) con los textos de la pantalla. La API vuelve a validar todo. */
export function createPayFormSchema(context: PayFormContext) {
  return z
    .object({
      cashAccountId: z.string(),
      paidOn: z.string(),
      reference: z.string(),
    })
    .superRefine((values, ctx) => {
      if (context.needsCash && values.cashAccountId === "") {
        ctx.addIssue({ code: "custom", path: ["cashAccountId"], message: t.cashRequired });
      }
      if (!isLocalDay(values.paidOn)) {
        ctx.addIssue({ code: "custom", path: ["paidOn"], message: t.paidOnInvalid });
      } else if (values.paidOn > context.today) {
        ctx.addIssue({ code: "custom", path: ["paidOn"], message: t.paidOnFuture });
      }
      if (values.reference.trim().length > SETTLEMENT_PAYMENT_REFERENCE_MAX) {
        ctx.addIssue({
          code: "custom",
          path: ["reference"],
          message: t.referenceTooLong(SETTLEMENT_PAYMENT_REFERENCE_MAX),
        });
      }
    });
}

/** Cuerpo de `POST /pay`: sin caja si no hay transferencia; `null` si el cuerpo no pasa el schema compartido. */
export function toPayBody(values: PayFormValues, context: PayFormContext): SettlementPay | null {
  const parsed = SettlementPaySchema.safeParse({
    ...(context.needsCash ? { cashAccountId: values.cashAccountId } : {}),
    paidOn: values.paidOn,
    reference: values.reference,
  });
  return parsed.success ? parsed.data : null;
}

/** Cajas que sirven para pagar: de terceros, activas y de la moneda de la liquidación. */
export function payableCashAccounts(
  accounts: readonly CashAccountDto[] | null,
  currency: ManagementCurrency,
): CashAccountDto[] {
  return (accounts ?? []).filter(
    (account) =>
      account.isActive && account.custody === "third_party" && account.currency === currency,
  );
}
