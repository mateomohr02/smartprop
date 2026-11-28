import {
  CASH_TRANSFER_KINDS,
  CASH_TRANSFER_REFERENCE_MAX,
  CashTransferCreateSchema,
  LocalDaySchema,
  checkCashTransferAccounts,
  classifyOccurredOn,
  type CashAccountDto,
  type CashTransferCreate,
  type CashTransferKind,
  type CoverageCurrencyDto,
} from "@smartprop/shared";
import { z } from "zod";
import { formatMoney, parseMoneyInput } from "@/modules/management/shared/lib/money";
import { TRANSFER_MESSAGES } from "../transfer-messages";

const t = TRANSFER_MESSAGES.form;

/** Valores del formulario de traspaso: todo texto, tal como lo escribe la persona. */
export interface TransferFormValues {
  kind: CashTransferKind;
  fromCashAccountId: string;
  toCashAccountId: string;
  amount: string;
  /** Parte del monto que son honorarios (solo en el retiro de fondos propios). */
  fees: string;
  occurredOn: string;
  reference: string;
}

export type TransferFormField = keyof TransferFormValues;

export interface TransferFormContext {
  accounts: readonly CashAccountDto[];
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
}

/** Cajas activas que se pueden elegir de un lado del traspaso, segun el tipo y la caja ya elegida del otro lado. */
export function accountOptions(
  accounts: readonly CashAccountDto[],
  kind: CashTransferKind,
  side: "from" | "to",
  otherId: string,
): CashAccountDto[] {
  const other = accounts.find((account) => account.id === otherId);
  return accounts.filter((account) => {
    if (!account.isActive || account.id === otherId) return false;
    if (kind === "own_funds_withdrawal") {
      if (account.custody !== (side === "from" ? "third_party" : "own")) return false;
    } else if (kind === "deposit") {
      if (account.kind !== (side === "from" ? "cash" : "bank")) return false;
    }
    if (other && other.currency !== account.currency) return false;
    if (kind !== "own_funds_withdrawal" && other && other.custody !== account.custody) return false;
    return true;
  });
}

function accountsIssueText(kind: CashTransferKind, issue: string): string {
  if (issue === "CURRENCY_MISMATCH") return t.currencyMismatch;
  if (issue === "ACCOUNT_KIND_INVALID") return t.kindDeposit;
  if (kind === "own_funds_withdrawal") return t.custodyWithdrawal;
  return kind === "deposit" ? t.custodyDeposit : t.custodyBetween;
}

/**
 * Valida el formulario con las reglas del contrato (`checkCashTransferAccounts` y el schema de entrada) y devuelve los
 * errores por campo. Una sola funcion para que el formulario y el envio nunca discrepen; la API vuelve a validar todo.
 */
export function evaluateTransferForm(
  values: TransferFormValues,
  context: TransferFormContext,
): { field: TransferFormField; message: string }[] {
  const issues: { field: TransferFormField; message: string }[] = [];
  const add = (field: TransferFormField, message: string) => issues.push({ field, message });

  const from = context.accounts.find((a) => a.id === values.fromCashAccountId);
  const to = context.accounts.find((a) => a.id === values.toCashAccountId);
  if (values.fromCashAccountId === "") add("fromCashAccountId", t.accountRequired);
  else if (!from) add("fromCashAccountId", t.accountRequired);
  if (values.toCashAccountId === "") add("toCashAccountId", t.accountRequired);
  else if (!to) add("toCashAccountId", t.accountRequired);
  if (from && to) {
    if (from.id === to.id) {
      add("toCashAccountId", t.sameAccount);
    } else {
      const issue = checkCashTransferAccounts({ kind: values.kind, from, to });
      if (issue !== null) add("toCashAccountId", accountsIssueText(values.kind, issue));
    }
  }

  const amount = values.amount.trim() === "" ? null : parseMoneyInput(values.amount);
  if (amount === null) add("amount", t.amountInvalid);
  else if (amount <= 0) add("amount", t.amountPositive);

  if (values.kind === "own_funds_withdrawal" && values.fees.trim() !== "") {
    const fees = parseMoneyInput(values.fees);
    if (fees === null) add("fees", t.feesInvalid);
    else if (amount !== null && amount > 0 && fees > amount) add("fees", t.feesExceed);
  }

  const day = LocalDaySchema.safeParse(values.occurredOn);
  if (!day.success) add("occurredOn", t.dateInvalid);
  else if (classifyOccurredOn(day.data, context.today) === "future") {
    add("occurredOn", t.dateFuture);
  }

  if (values.reference.trim().length > CASH_TRANSFER_REFERENCE_MAX) {
    add("reference", t.referenceTooLong(CASH_TRANSFER_REFERENCE_MAX));
  }
  return issues;
}

/** Schema de React Hook Form: delega en `evaluateTransferForm` para que los errores salgan por campo antes de enviar. */
export function createTransferFormSchema(context: TransferFormContext) {
  return z
    .object({
      kind: z.enum(CASH_TRANSFER_KINDS),
      fromCashAccountId: z.string(),
      toCashAccountId: z.string(),
      amount: z.string(),
      fees: z.string(),
      occurredOn: z.string(),
      reference: z.string(),
    })
    .superRefine((values, ctx) => {
      for (const issue of evaluateTransferForm(values, context)) {
        ctx.addIssue({ code: "custom", path: [issue.field], message: issue.message });
      }
    });
}

/** Cuerpo de `POST /cash/transfers` validado con el schema del contrato; `null` si algo no cierra. */
export function toTransferBody(values: TransferFormValues): CashTransferCreate | null {
  const amount = parseMoneyInput(values.amount);
  if (amount === null) return null;
  const fees = values.kind === "own_funds_withdrawal" ? parseMoneyInput(values.fees || "0") : 0;
  if (fees === null) return null;
  const parsed = CashTransferCreateSchema.safeParse({
    kind: values.kind,
    fromCashAccountId: values.fromCashAccountId,
    toCashAccountId: values.toCashAccountId,
    amount,
    feesRecognizedAmount: fees,
    occurredOn: values.occurredOn,
    reference: values.reference,
  });
  return parsed.success ? parsed.data : null;
}

export type CoverageAdvice =
  | { type: "deficit"; deficit: number }
  | { type: "exceeds"; max: number }
  | { type: "fees"; max: number };

/**
 * Aviso previo de un retiro de fondos propios segun la cobertura de la moneda (O-61). No bloquea el envio: la cobertura
 * puede cambiar y la API decide siempre; solo evita una ida y vuelta cuando ya se sabe que va a rechazarlo.
 */
export function coverageAdvice(
  body: Pick<CashTransferCreate, "kind" | "amount" | "feesRecognizedAmount">,
  coverage: CoverageCurrencyDto | null,
): CoverageAdvice | null {
  if (body.kind !== "own_funds_withdrawal" || coverage === null) return null;
  if (!coverage.covered) return { type: "deficit", deficit: coverage.deficit };
  if (body.feesRecognizedAmount > coverage.feesToWithdraw) {
    return { type: "fees", max: coverage.feesToWithdraw };
  }
  if (body.amount - body.feesRecognizedAmount > coverage.surplus) {
    return { type: "exceeds", max: coverage.withdrawable };
  }
  return null;
}

/** Texto del 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` al crear un traspaso, explicado con la cobertura a la vista. */
export function fundsFailureText(
  body: Pick<CashTransferCreate, "kind" | "amount" | "feesRecognizedAmount">,
  coverage: CoverageCurrencyDto | null,
  currency: string,
): string {
  const f = TRANSFER_MESSAGES.failure;
  if (body.kind !== "own_funds_withdrawal") return f.sourceBalance;
  const advice = coverageAdvice(body, coverage);
  if (advice?.type === "deficit") {
    return f.coverageDeficit(formatMoney(advice.deficit, currency));
  }
  if (advice?.type === "exceeds" || advice?.type === "fees") {
    return f.coverageExceeds(formatMoney(coverage?.withdrawable ?? 0, currency));
  }
  return f.coverageGeneric;
}
