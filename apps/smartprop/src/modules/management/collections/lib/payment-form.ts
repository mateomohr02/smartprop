import {
  LeasePaymentCreateSchema,
  LocalDaySchema,
  PAYMENT_REFERENCE_MAX,
  PaymentMethodSchema,
  checkPaymentCashAccount,
  classifyOccurredOn,
  type ContractDebtDto,
  type LeasePaymentCreate,
  type PaymentMethod,
  type PaymentPreviewDto,
} from "@smartprop/shared";
import { z } from "zod";
import { usableCashAccounts } from "@/modules/management/leases/components/cash-account-field";
import type { CashAccountOption } from "@/modules/management/leases/types/cash-account";
import { formatMoney, parseMoneyInput } from "@/modules/management/shared/lib/money";
import { COLLECTION_MESSAGES } from "../messages";
import { debtAsOf, previewPayment } from "./preview";

const t = COLLECTION_MESSAGES.form;

/** Valores del formulario de cobro: todo texto, tal como lo escribe la persona. */
export interface PaymentFormValues {
  receivedOn: string;
  amount: string;
  method: PaymentMethod;
  cashAccountId: string;
  reference: string;
}

export type PaymentFormField = keyof PaymentFormValues;

export interface PaymentFormContext {
  debt: ContractDebtDto;
  /** Hoy en el dia local de la inmobiliaria. */
  today: string;
  /** Solo el dueño puede fechar un cobro a mas de 62 dias (O-15). */
  canBackdateBeyondLimit: boolean;
  /** Cajas leidas de la API (`null` si la lectura fallo: la pantalla no deja enviar). */
  cashAccounts: readonly CashAccountOption[] | null;
}

export interface PaymentFormEvaluation {
  issues: { field: PaymentFormField; message: string }[];
  /** Monto en centavos si el texto es un importe valido y positivo. */
  amount: number | null;
  /** Imputacion calculada con las mismas funciones que usa la API; `null` si algo no cierra. */
  preview: PaymentPreviewDto | null;
}

/**
 * Cajas que se pueden elegir para un medio: fondos de terceros, activas, de la moneda del contrato y, para un cobro en
 * efectivo, de efectivo (L17-22). Una caja sin `kind` conocido se ofrece: la API decide.
 */
export function accountsForMethod(
  accounts: readonly CashAccountOption[] | null,
  context: Pick<PaymentFormContext, "debt">,
  method: PaymentMethod,
): CashAccountOption[] {
  return usableCashAccounts(accounts, context.debt.currency).filter(
    (account) => method !== "cash" || account.kind === undefined || account.kind === "cash",
  );
}

/**
 * Valida el formulario con las reglas del contrato (L17) y calcula la vista previa. Es una sola funcion para que el
 * formulario, la vista previa y el envio nunca discrepen. Los errores se asignan al campo que la persona tiene que
 * corregir; la API vuelve a validar todo.
 */
export function evaluatePaymentForm(
  values: PaymentFormValues,
  context: PaymentFormContext,
): PaymentFormEvaluation {
  const issues: PaymentFormEvaluation["issues"] = [];
  const add = (field: PaymentFormField, message: string) => issues.push({ field, message });
  const { debt } = context;

  const parsedAmount = values.amount.trim() === "" ? null : parseMoneyInput(values.amount);
  let amount: number | null = null;
  if (parsedAmount === null) add("amount", t.amountInvalid);
  else if (parsedAmount <= 0) add("amount", t.amountPositive);
  else amount = parsedAmount;

  let dateOk = false;
  const day = LocalDaySchema.safeParse(values.receivedOn);
  if (!day.success) {
    add("receivedOn", day.error.issues[0]?.message ?? t.dateFuture);
  } else {
    const check = classifyOccurredOn(day.data, context.today);
    if (check === "future") add("receivedOn", t.dateFuture);
    else if (check === "too_old" && !context.canBackdateBeyondLimit)
      add("receivedOn", t.dateTooOld);
    else dateOk = true;
  }

  // Sin caja elegida todavia la vista previa se calcula igual (con la moneda del contrato); con una caja mala, no.
  let accountOk = true;
  if (values.cashAccountId === "") {
    add("cashAccountId", t.accountRequired);
  } else {
    const account = (context.cashAccounts ?? []).find((a) => a.id === values.cashAccountId);
    if (!account) {
      accountOk = false;
      add("cashAccountId", t.accountMissing);
    } else if (account.kind === undefined) {
      accountOk = account.currency === debt.currency && account.custody === "third_party";
      if (!accountOk) add("cashAccountId", t.currencyOrCustody);
    } else {
      const issue = checkPaymentCashAccount({
        contractCurrency: debt.currency,
        cashAccount: {
          currency: account.currency,
          kind: account.kind,
          custody: account.custody,
        },
        method: values.method,
      });
      accountOk = issue === null;
      if (issue === "CASH_METHOD_REQUIRES_CASH_BOX") add("method", t.cashNeedsCashBox);
      else if (issue === "CURRENCY_MISMATCH") add("cashAccountId", t.currencyMismatch);
      else if (issue !== null) add("cashAccountId", t.custodyInvalid);
    }
  }

  if (values.reference.trim().length > PAYMENT_REFERENCE_MAX) {
    add("reference", t.referenceTooLong(PAYMENT_REFERENCE_MAX));
  }

  let preview: PaymentPreviewDto | null = null;
  if (amount !== null && dateOk && accountOk) {
    const outcome = previewPayment({
      debt,
      amount,
      receivedOn: values.receivedOn,
      today: context.today,
      canBackdateBeyondLimit: context.canBackdateBeyondLimit,
      cashAccountCurrency: debt.currency,
    });
    if (outcome.ok) {
      preview = outcome.preview;
    } else if (outcome.code === "PAYMENT_EXCEEDS_DEBT") {
      const total = debtAsOf(debt, values.receivedOn).total;
      add("amount", t.amountExceeds(formatMoney(total, debt.currency)));
    } else if (outcome.code === "NOTHING_TO_ALLOCATE") {
      add("amount", t.nothingToAllocate);
    } else if (outcome.code === "BACKDATE_NOT_ALLOWED") {
      add("receivedOn", t.dateBeforeLastPayment);
    } else {
      add("cashAccountId", t.currencyMismatch);
    }
  }
  return { issues, amount, preview };
}

/** Schema de React Hook Form: delega en `evaluatePaymentForm` para que los errores salgan por campo antes de enviar. */
export function createPaymentFormSchema(context: PaymentFormContext) {
  return z
    .object({
      receivedOn: z.string(),
      amount: z.string(),
      method: PaymentMethodSchema,
      cashAccountId: z.string(),
      reference: z.string(),
    })
    .superRefine((values, ctx) => {
      for (const issue of evaluatePaymentForm(values, context).issues) {
        ctx.addIssue({ code: "custom", path: [issue.field], message: issue.message });
      }
    });
}

/** Cuerpo de `POST /payments` validado con el schema del contrato; `null` si algo no cierra. */
export function toPaymentBody(
  contractId: string,
  values: PaymentFormValues,
): LeasePaymentCreate | null {
  const amount = parseMoneyInput(values.amount);
  if (amount === null) return null;
  const parsed = LeasePaymentCreateSchema.safeParse({
    contractId,
    cashAccountId: values.cashAccountId,
    amount,
    receivedOn: values.receivedOn,
    method: values.method,
    reference: values.reference,
  });
  return parsed.success ? parsed.data : null;
}
