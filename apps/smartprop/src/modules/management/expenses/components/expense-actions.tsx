"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ExpensePaySchema,
  LocalDaySchema,
  canonicalExpensePayRequest,
  canPayExpense,
  checkExpensePayment,
  classifyOccurredOn,
  type CashAccountDto,
  type ExpenseDto,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useAttemptKeys } from "@/modules/management/leases/lib/idempotency";
import { ReversalDialog } from "@/modules/management/shared/components/reversal-dialog";
import { formatMoney } from "@/modules/management/shared/lib/money";
import type { PayExpenseAction, VoidExpenseAction } from "../actions/expenses.actions";
import { accountsForExpense } from "../lib/expense-form";
import { EXPENSE_MESSAGES, failureText, isRetryable } from "../messages";

const t = EXPENSE_MESSAGES.pay;
const detail = EXPENSE_MESSAGES.detail;

export interface ExpenseActionsProps {
  expense: ExpenseDto;
  /** `null` si no se pudieron leer las cajas. */
  accounts: readonly CashAccountDto[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
  payAction: PayExpenseAction;
  voidAction: VoidExpenseAction;
}

/**
 * Acciones de un gasto (G9): pagarlo desde una caja y anularlo. Solo ordena la pantalla: el estado y el rol los decide la API
 * (dueño y administrador), asi que un 403 o un 409 se muestran como cualquier otro fallo. Un gasto anulado no ofrece nada.
 */
export function ExpenseActions({
  expense,
  accounts,
  today,
  payAction,
  voidAction,
}: ExpenseActionsProps) {
  const router = useRouter();
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const canPay = canPayExpense(expense.status);
  const canVoid = expense.status !== "void";

  return (
    <div className="space-y-3">
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {expense.status === "paid" ? (
        <p className="text-sm text-muted-foreground">{detail.paidNote}</p>
      ) : null}
      {canPay || canVoid ? (
        <div className="flex flex-wrap gap-2">
          {canPay ? (
            <Button type="button" onClick={() => setPaying(true)}>
              {detail.pay}
            </Button>
          ) : null}
          {canVoid ? (
            <Button type="button" variant="danger" onClick={() => setVoiding(true)}>
              {detail.void}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Modal open={paying} title={t.title} onClose={() => setPaying(false)}>
        <PayForm
          expense={expense}
          accounts={accounts}
          today={today}
          payAction={payAction}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            setNotice(t.done);
            router.refresh();
          }}
        />
      </Modal>

      <ReversalDialog
        open={voiding}
        title={EXPENSE_MESSAGES.void.title}
        warning={EXPENSE_MESSAGES.void.warning}
        submitLabel={EXPENSE_MESSAGES.void.submit}
        onClose={() => setVoiding(false)}
        onSubmit={async (reasonCode) => {
          const result = await voidAction(expense.id, { reasonCode });
          if (result.ok) {
            setVoiding(false);
            setNotice(EXPENSE_MESSAGES.void.done);
            router.refresh();
            return null;
          }
          return failureText(result.kind, result.code, result.message);
        }}
      />
    </div>
  );
}

interface PayValues {
  cashAccountId: string;
  paidOn: string;
}

function PayForm({
  expense,
  accounts,
  today,
  payAction,
  onClose,
  onDone,
}: Omit<ExpenseActionsProps, "voidAction"> & { onClose: () => void; onDone: () => void }) {
  const keys = useAttemptKeys();
  const [banner, setBanner] = useState<{ text: string; retry: boolean } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const options = accountsForExpense(accounts, expense.chargedTo, expense.currency);
  const own = expense.chargedTo === "agency";

  const resolver = useMemo(
    () =>
      zodResolver(
        z.object({ cashAccountId: z.string(), paidOn: z.string() }).superRefine((values, ctx) => {
          if (values.cashAccountId === "") {
            ctx.addIssue({ code: "custom", path: ["cashAccountId"], message: t.accountRequired });
          } else {
            const account = (accounts ?? []).find((a) => a.id === values.cashAccountId);
            const issue = account
              ? checkExpensePayment({
                  chargedTo: expense.chargedTo,
                  currency: expense.currency,
                  amount: 0n,
                  cashAccount: { currency: account.currency, custody: account.custody },
                })
              : null;
            if (!account || issue !== null) {
              ctx.addIssue({
                code: "custom",
                path: ["cashAccountId"],
                message: failureText("validation", issue ?? undefined, t.accountRequired),
              });
            }
          }
          const day = LocalDaySchema.safeParse(values.paidOn);
          if (!day.success) {
            ctx.addIssue({ code: "custom", path: ["paidOn"], message: t.dateInvalid });
          } else if (classifyOccurredOn(day.data, today) === "future") {
            ctx.addIssue({ code: "custom", path: ["paidOn"], message: t.dateFuture });
          }
        }),
      ),
    [accounts, expense.chargedTo, expense.currency, today],
  );
  const form = useForm<PayValues>({
    resolver,
    mode: "onChange",
    defaultValues: { cashAccountId: "", paidOn: today },
  });
  const { errors, isSubmitting } = form.formState;

  async function send(values: PayValues) {
    const body = ExpensePaySchema.safeParse(values);
    if (!body.success) {
      setBanner({ text: failureText("validation", undefined, ""), retry: false });
      return;
    }
    setBanner(null);
    setUnconfirmed(false);
    try {
      const key = keys.keyFor(canonicalExpensePayRequest(body.data));
      const result = await payAction(expense.id, body.data, key);
      if (result.ok) {
        keys.clear();
        onDone();
        return;
      }
      const retry = isRetryable(result.kind);
      if (!retry) keys.clear();
      const text = failureText(result.kind, result.code, result.message);
      const onAccount =
        result.code === "EXPENSE_CUSTODY_MISMATCH" ||
        result.code === "CURRENCY_MISMATCH" ||
        result.code === "INSUFFICIENT_THIRD_PARTY_FUNDS";
      if (onAccount) {
        form.setError("cashAccountId", { message: text });
      } else {
        setBanner({ text, retry });
      }
    } catch {
      // La respuesta no llego: el pago pudo registrarse. Se conserva la clave: reenviar es seguro.
      setUnconfirmed(true);
    }
  }

  return (
    <form noValidate className="space-y-4" onSubmit={form.handleSubmit(send)}>
      <p className="text-sm">{t.intro(formatMoney(expense.amount, expense.currency))}</p>
      {accounts === null ? (
        <Alert variant="warning">{t.accountsUnavailable}</Alert>
      ) : options.length === 0 ? (
        <Alert variant="warning">{t.noAccounts}</Alert>
      ) : (
        <FormField
          id="pago-caja"
          label={t.account}
          hint={own ? t.hintOwn : t.hintThird}
          error={errors.cashAccountId?.message}
        >
          {(control) => (
            <Select {...control} {...form.register("cashAccountId")}>
              <option value="">{t.chooseAccount}</option>
              {options.map((account) => (
                <option key={account.id} value={account.id}>
                  {`${account.name} · ${formatMoney(account.balance, account.currency)}`}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      )}
      <FormField id="pago-fecha" label={t.paidOn} error={errors.paidOn?.message}>
        {(control) => <Input type="date" max={today} {...control} {...form.register("paidOn")} />}
      </FormField>
      {banner ? (
        <Alert variant="error">
          {banner.text}
          {banner.retry ? ` ${t.retryNote}` : ""}
        </Alert>
      ) : null}
      {unconfirmed ? <Alert variant="warning">{t.unconfirmed}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isSubmitting || accounts === null || options.length === 0}>
          {isSubmitting ? t.working : t.submit}
        </Button>
      </div>
    </form>
  );
}
