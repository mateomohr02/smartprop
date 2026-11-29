"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  PAYMENT_METHODS,
  canonicalLeasePaymentRequest,
  isLocalDay,
  type ContractDebtDto,
  type LeasePaymentCreate,
  type LeasePaymentDto,
  type UserRole,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAttemptKeys } from "@/modules/management/leases/lib/idempotency";
import type { CashAccountOption } from "@/modules/management/leases/types/cash-account";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney, minorToInput } from "@/modules/management/shared/lib/money";
import { createPaymentAction } from "../actions/collections.actions";
import {
  accountsForMethod,
  createPaymentFormSchema,
  evaluatePaymentForm,
  toPaymentBody,
  type PaymentFormContext,
  type PaymentFormField,
  type PaymentFormValues,
} from "../lib/payment-form";
import { debtAsOf } from "../lib/preview";
import { COLLECTION_MESSAGES, METHOD_LABELS, failureText, isRetryable } from "../messages";
import { PaymentDone } from "./payment-done";
import { PaymentPreview } from "./payment-preview";

const t = COLLECTION_MESSAGES.form;
const FIELDS: readonly PaymentFormField[] = [
  "receivedOn",
  "amount",
  "method",
  "cashAccountId",
  "reference",
];

/** A que campo del formulario va un error de dominio de la API. */
const CODE_FIELD: Record<string, PaymentFormField> = {
  PAYMENT_EXCEEDS_DEBT: "amount",
  NOTHING_TO_ALLOCATE: "amount",
  BACKDATE_NOT_ALLOWED: "receivedOn",
  CURRENCY_MISMATCH: "cashAccountId",
  CASH_ACCOUNT_CUSTODY_INVALID: "cashAccountId",
};

export interface PaymentFormProps {
  leaseId: string;
  debt: ContractDebtDto;
  /** `null` si no se pudieron leer las cajas. */
  cashAccounts: readonly CashAccountOption[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
  role: UserRole;
  /**
   * Que se muestra cuando el contrato no tiene deuda (y no se acaba de cobrar). Lo arma la pagina; vive aca para que el
   * formulario siga montado cuando el `router.refresh()` deja la deuda en cero y la confirmacion no desaparezca (L17-23).
   */
  emptyState?: ReactNode;
}

/**
 * Registro de un cobro (G6, L17). Formulario con React Hook Form y las reglas del contrato (`evaluatePaymentForm`): los errores
 * salen por campo antes de enviar y la vista previa de la imputacion se calcula con `allocatePayment` mientras se escribe.
 * Al enviar pide confirmacion; la `Idempotency-Key` se genera una vez por intento (mismo cuerpo, misma clave), asi un doble
 * clic o un reintento tras un corte no crea dos cobros. Un 200 de reintento identico se trata como exito. La API decide
 * siempre (rol, caja, fechas): lo de aca solo ahorra idas y vueltas.
 */
export function PaymentForm({
  leaseId,
  debt,
  cashAccounts,
  today,
  role,
  emptyState = null,
}: PaymentFormProps) {
  const router = useRouter();
  const keys = useAttemptKeys();
  const sending = useRef(false);
  const [pending, setPending] = useState<LeasePaymentCreate | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [banner, setBanner] = useState<{ text: string; retry: boolean } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [done, setDone] = useState<LeasePaymentDto | null>(null);

  const context = useMemo<PaymentFormContext>(
    () => ({ debt, today, canBackdateBeyondLimit: role === "owner", cashAccounts }),
    [debt, today, role, cashAccounts],
  );
  const resolver = useMemo(() => zodResolver(createPaymentFormSchema(context)), [context]);
  const initial: PaymentFormValues = {
    receivedOn: today,
    amount: "",
    method: "bank_transfer",
    cashAccountId: "",
    reference: "",
  };
  const form = useForm<PaymentFormValues>({ resolver, mode: "onChange", defaultValues: initial });
  const { errors, isSubmitting } = form.formState;
  const watched = useWatch({ control: form.control });
  const values = useMemo<PaymentFormValues>(
    () => ({
      receivedOn: watched.receivedOn ?? "",
      amount: watched.amount ?? "",
      method: watched.method ?? "bank_transfer",
      cashAccountId: watched.cashAccountId ?? "",
      reference: watched.reference ?? "",
    }),
    [watched.receivedOn, watched.amount, watched.method, watched.cashAccountId, watched.reference],
  );

  const options = accountsForMethod(cashAccounts, context, values.method);
  const evaluation = useMemo(() => evaluatePaymentForm(values, context), [values, context]);
  const asOf = isLocalDay(values.receivedOn) ? values.receivedOn : today;
  const owed = useMemo(() => debtAsOf(debt, asOf), [debt, asOf]);

  // Si el medio cambia y la caja elegida ya no sirve (efectivo exige caja de efectivo), se limpia.
  useEffect(() => {
    if (values.cashAccountId && !options.some((account) => account.id === values.cashAccountId)) {
      form.setValue("cashAccountId", "", { shouldValidate: true });
    }
  }, [options, values.cashAccountId, form]);

  const money = (amount: number | bigint) => formatMoney(amount, debt.currency);
  const noAccounts = cashAccounts !== null && options.length === 0;
  const usableAnyMethod = accountsForMethod(cashAccounts, context, "bank_transfer").length > 0;

  function onValid(formValues: PaymentFormValues) {
    setBanner(null);
    const body = toPaymentBody(leaseId, formValues);
    if (body === null) {
      setBanner({ text: failureText("validation", undefined, ""), retry: false });
      return;
    }
    setPending(body);
  }

  async function send() {
    if (pending === null || sending.current) return;
    sending.current = true;
    setIsSending(true);
    setBanner(null);
    setUnconfirmed(false);
    try {
      const key = keys.keyFor(canonicalLeasePaymentRequest(pending));
      const result = await createPaymentAction(pending, key);
      if (result.ok) {
        keys.clear();
        setPending(null);
        setDone(result.data);
        router.refresh();
        return;
      }
      if (!isRetryable(result.kind)) keys.clear();
      setPending(null);
      const text = failureText(result.kind, result.code, result.message);
      let placed = false;
      for (const fieldError of result.fieldErrors) {
        const field = FIELDS.find((name) => name === fieldError.field);
        if (field) {
          form.setError(field, { message: fieldError.message });
          placed = true;
        }
      }
      const codeField = result.code ? CODE_FIELD[result.code] : undefined;
      if (codeField) {
        form.setError(codeField, { message: text });
        placed = true;
      }
      if (!placed || isRetryable(result.kind)) setBanner({ text, retry: isRetryable(result.kind) });
    } catch {
      // La respuesta no llego (corte de red): el servidor pudo registrar el cobro. La confirmacion sigue abierta con el aviso y
      // se conserva la clave: reenviar es seguro (misma clave, mismo cuerpo, mismo cobro con un 200).
      setUnconfirmed(true);
    } finally {
      sending.current = false;
      setIsSending(false);
    }
  }

  function another() {
    setDone(null);
    setBanner(null);
    form.reset(initial);
  }

  if (done) return <PaymentDone payment={done} onAnother={another} />;
  if (debt.installments.length === 0) return <>{emptyState}</>;

  return (
    <>
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit(onValid)}>
        <section aria-labelledby="cobro-datos" className="card space-y-4 p-4 md:p-5">
          <h2 id="cobro-datos" className="text-base font-semibold md:text-lg">
            {t.title}
          </h2>
          <FormField
            id="cobro-fecha"
            label={t.receivedOn}
            hint={t.receivedOnHint}
            error={errors.receivedOn?.message}
          >
            {(control) => (
              <Input type="date" max={today} {...control} {...form.register("receivedOn")} />
            )}
          </FormField>

          <dl className="grid gap-3 rounded-md bg-muted p-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">
                {COLLECTION_MESSAGES.debt.capitalTotal}
              </dt>
              <dd className="font-medium tabular-nums">{money(owed.capital)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {COLLECTION_MESSAGES.debt.lateFeeTotal}
              </dt>
              <dd className="font-medium tabular-nums">{money(owed.lateFee)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {COLLECTION_MESSAGES.debt.asOf(formatLocalDay(asOf))}
              </dt>
              <dd className="font-bold tabular-nums">{money(owed.total)}</dd>
            </div>
          </dl>

          <FormField
            id="cobro-monto"
            label={t.amount}
            hint={t.amountHint}
            error={errors.amount?.message}
          >
            {(control) => (
              <Input
                inputMode="decimal"
                autoComplete="off"
                {...control}
                {...form.register("amount")}
              />
            )}
          </FormField>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={owed.total <= 0n}
            onClick={() =>
              form.setValue("amount", minorToInput(Number(owed.total)), {
                shouldValidate: true,
                shouldDirty: true,
              })
            }
          >
            {t.useTotal}
          </Button>

          <FormField id="cobro-medio" label={t.method} error={errors.method?.message}>
            {(control) => (
              <Select {...control} {...form.register("method")}>
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {METHOD_LABELS[method]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          {cashAccounts === null ? (
            <Alert variant="warning">{t.accountsUnavailable}</Alert>
          ) : noAccounts ? (
            <Alert variant="warning">{usableAnyMethod ? t.noCashBox : t.noAccounts}</Alert>
          ) : (
            <FormField
              id="cobro-caja"
              label={t.account}
              hint={t.accountHint}
              error={errors.cashAccountId?.message}
            >
              {(control) => (
                <Select {...control} {...form.register("cashAccountId")}>
                  <option value="">{t.chooseAccount}</option>
                  {options.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          )}

          <FormField
            id="cobro-referencia"
            label={t.reference}
            hint={t.referenceHint}
            error={errors.reference?.message}
          >
            {(control) => <Input autoComplete="off" {...control} {...form.register("reference")} />}
          </FormField>
        </section>

        <PaymentPreview preview={evaluation.preview} currency={debt.currency} />

        {banner ? (
          <Alert variant="error">
            {banner.text}
            {banner.retry ? ` ${t.retryNote}` : ""}
          </Alert>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="submit"
            disabled={isSubmitting || isSending || cashAccounts === null || noAccounts}
          >
            {isSending ? t.working : t.submit}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={pending !== null}
        title={COLLECTION_MESSAGES.confirm.title}
        confirmLabel={isSending ? t.working : COLLECTION_MESSAGES.confirm.confirm}
        cancelLabel={COLLECTION_MESSAGES.confirm.cancel}
        pending={isSending}
        onConfirm={() => void send()}
        onCancel={() => {
          setPending(null);
          setUnconfirmed(false);
        }}
      >
        {pending ? (
          <div className="space-y-3">
            <p>
              {COLLECTION_MESSAGES.confirm.text(
                money(pending.amount),
                formatLocalDay(pending.receivedOn),
              )}
            </p>
            {unconfirmed ? <Alert variant="warning">{t.unconfirmed}</Alert> : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
