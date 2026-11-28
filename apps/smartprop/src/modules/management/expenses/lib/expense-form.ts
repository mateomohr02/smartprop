import {
  EXPENSE_CATEGORIES,
  EXPENSE_CHARGED_TO,
  EXPENSE_DESCRIPTION_MAX,
  ExpenseCreateSchema,
  LocalDaySchema,
  MANAGEMENT_CURRENCIES,
  checkExpensePayment,
  classifyOccurredOn,
  expenseRequiredCustody,
  type CashAccountDto,
  type ExpenseCategory,
  type ExpenseChargedTo,
  type ExpenseCreate,
  type ManagementCurrency,
} from "@smartprop/shared";
import { z } from "zod";
import { parseMoneyInput } from "@/modules/management/shared/lib/money";
import { EXPENSE_MESSAGES } from "../messages";

const t = EXPENSE_MESSAGES.form;

/** Valores del formulario de gasto: todo texto, tal como lo escribe la persona. */
export interface ExpenseFormValues {
  chargedTo: ExpenseChargedTo;
  propertyId: string;
  contractId: string;
  supplierId: string;
  category: ExpenseCategory;
  description: string;
  amount: string;
  currency: ManagementCurrency;
  incurredOn: string;
  payNow: boolean;
  cashAccountId: string;
  paidOn: string;
}

export type ExpenseFormField = keyof ExpenseFormValues;

export interface ExpenseFormContext {
  /** `null` si no se pudieron leer las cajas. */
  accounts: readonly CashAccountDto[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
}

/** Cajas con las que se puede pagar un gasto: activas, de su moneda y de la custodia que exige quien lo paga (SEC-40). */
export function accountsForExpense(
  accounts: readonly CashAccountDto[] | null,
  chargedTo: ExpenseChargedTo,
  currency: ManagementCurrency,
): CashAccountDto[] {
  const custody = expenseRequiredCustody(chargedTo);
  return (accounts ?? []).filter(
    (account) => account.isActive && account.currency === currency && account.custody === custody,
  );
}

function checkDay(
  value: string,
  today: string,
  messages: { invalid: string; future: string },
): string | null {
  const day = LocalDaySchema.safeParse(value);
  if (!day.success) return messages.invalid;
  return classifyOccurredOn(day.data, today) === "future" ? messages.future : null;
}

/**
 * Valida el formulario con las reglas del contrato (L19) y devuelve los errores por campo. Una sola funcion para que el
 * formulario y el envio nunca discrepen; la API vuelve a validar todo (moneda del contrato, proveedor con rol, saldo).
 */
export function evaluateExpenseForm(
  values: ExpenseFormValues,
  context: ExpenseFormContext,
): { field: ExpenseFormField; message: string }[] {
  const issues: { field: ExpenseFormField; message: string }[] = [];
  const add = (field: ExpenseFormField, message: string) => issues.push({ field, message });

  if (values.chargedTo !== "agency") {
    if (values.propertyId === "") add("propertyId", t.propertyRequired);
    if (values.supplierId === "") add("supplierId", t.supplierRequired);
    if (values.chargedTo === "lessee" && values.contractId === "") {
      add("contractId", t.contractRequired);
    }
  }

  const description = values.description.trim();
  if (description === "") add("description", t.descriptionRequired);
  else if (description.length > EXPENSE_DESCRIPTION_MAX) {
    add("description", t.descriptionTooLong(EXPENSE_DESCRIPTION_MAX));
  }

  const amount = values.amount.trim() === "" ? null : parseMoneyInput(values.amount);
  if (amount === null) add("amount", t.amountInvalid);
  else if (amount <= 0) add("amount", t.amountPositive);

  const incurred = checkDay(values.incurredOn, context.today, {
    invalid: t.dateInvalid,
    future: t.dateFuture,
  });
  if (incurred) add("incurredOn", incurred);

  if (values.payNow) {
    if (values.cashAccountId === "") {
      add("cashAccountId", t.accountRequired);
    } else {
      const account = (context.accounts ?? []).find((a) => a.id === values.cashAccountId);
      if (!account) {
        add("cashAccountId", t.accountMissing);
      } else {
        const issue = checkExpensePayment({
          chargedTo: values.chargedTo,
          currency: values.currency,
          amount: 0n,
          cashAccount: { currency: account.currency, custody: account.custody },
        });
        if (issue === "CURRENCY_MISMATCH") add("cashAccountId", t.currencyMismatch);
        else if (issue === "EXPENSE_CUSTODY_MISMATCH") add("cashAccountId", t.custodyMismatch);
      }
    }
    const paid = checkDay(values.paidOn, context.today, {
      invalid: t.dateInvalid,
      future: t.dateFuture,
    });
    if (paid) add("paidOn", paid);
  }
  return issues;
}

/** Schema de React Hook Form: delega en `evaluateExpenseForm` para que los errores salgan por campo antes de enviar. */
export function createExpenseFormSchema(context: ExpenseFormContext) {
  return z
    .object({
      chargedTo: z.enum(EXPENSE_CHARGED_TO),
      propertyId: z.string(),
      contractId: z.string(),
      supplierId: z.string(),
      category: z.enum(EXPENSE_CATEGORIES),
      description: z.string(),
      amount: z.string(),
      currency: z.enum(MANAGEMENT_CURRENCIES),
      incurredOn: z.string(),
      payNow: z.boolean(),
      cashAccountId: z.string(),
      paidOn: z.string(),
    })
    .superRefine((values, ctx) => {
      for (const issue of evaluateExpenseForm(values, context)) {
        ctx.addIssue({ code: "custom", path: [issue.field], message: issue.message });
      }
    });
}

/** Cuerpo de `POST /expenses` validado con el schema del contrato; `null` si algo no cierra. */
export function toExpenseBody(values: ExpenseFormValues): ExpenseCreate | null {
  const amount = parseMoneyInput(values.amount);
  if (amount === null) return null;
  const agency = values.chargedTo === "agency";
  const parsed = ExpenseCreateSchema.safeParse({
    chargedTo: values.chargedTo,
    ...(values.propertyId ? { propertyId: values.propertyId } : {}),
    ...(values.contractId && !agency ? { contractId: values.contractId } : {}),
    ...(values.supplierId ? { supplierId: values.supplierId } : {}),
    category: values.category,
    description: values.description,
    amount,
    currency: values.currency,
    incurredOn: values.incurredOn,
    ...(values.payNow
      ? { payNow: { cashAccountId: values.cashAccountId, paidOn: values.paidOn } }
      : {}),
  });
  return parsed.success ? parsed.data : null;
}
