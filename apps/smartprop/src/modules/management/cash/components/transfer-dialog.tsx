"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  canonicalCashTransferRequest,
  type CashAccountDto,
  type CashTransferDto,
  type CashTransferKind,
  type CoverageDto,
} from "@smartprop/shared";
import { useEffect, useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useAttemptKeys } from "@/modules/management/leases/lib/idempotency";
import { formatMoney, minorToInput } from "@/modules/management/shared/lib/money";
import type { CreateCashTransferAction } from "../actions/transfers.actions";
import { CUSTODY_LABELS, KIND_LABELS } from "../messages";
import {
  accountOptions,
  coverageAdvice,
  createTransferFormSchema,
  fundsFailureText,
  toTransferBody,
  type TransferFormContext,
  type TransferFormField,
  type TransferFormValues,
} from "../lib/transfer-form";
import {
  TRANSFER_KIND_LABELS,
  TRANSFER_MESSAGES,
  isRetryableFailure,
  transferFailureText,
} from "../transfer-messages";

const t = TRANSFER_MESSAGES.form;
const advice = TRANSFER_MESSAGES.withdrawAdvice;

const FIELDS: readonly TransferFormField[] = [
  "kind",
  "fromCashAccountId",
  "toCashAccountId",
  "amount",
  "fees",
  "occurredOn",
  "reference",
];

/** A que campo va un error de dominio de la API. */
const CODE_FIELD: Record<string, TransferFormField> = {
  CURRENCY_MISMATCH: "toCashAccountId",
  CASH_ACCOUNT_CUSTODY_INVALID: "toCashAccountId",
  ACCOUNT_KIND_INVALID: "toCashAccountId",
  BACKDATE_NOT_ALLOWED: "occurredOn",
};

/** Nombre del campo de la API -> nombre del campo del formulario. */
const API_FIELD: Record<string, TransferFormField> = { feesRecognizedAmount: "fees" };

export type TransferDialogMode = "transfer" | "withdrawal";

export interface TransferDialogProps {
  open: boolean;
  mode: TransferDialogMode;
  accounts: readonly CashAccountDto[];
  /** `null` si no se pudo leer la cobertura: el retiro se puede enviar igual (la API decide). */
  coverage: CoverageDto | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
  createAction: CreateCashTransferAction;
  onClose: () => void;
  onDone: (transfer: CashTransferDto) => void;
}

/**
 * Alta de un traspaso entre cajas o retiro de fondos propios (G10, L18-22..24). Modal con React Hook Form y las reglas del
 * contrato: los errores salen por campo antes de enviar. La `Idempotency-Key` se genera una vez por intento (mismo cuerpo,
 * misma clave): un doble clic o un reintento tras un corte no duplican el asiento. En el retiro se muestra lo retirable
 * segun la cobertura y, si la API lo rechaza (409 `INSUFFICIENT_THIRD_PARTY_FUNDS`), se explica por que (D48 O-61).
 */
export function TransferDialog(props: TransferDialogProps) {
  const { open, mode, onClose } = props;
  const title = mode === "withdrawal" ? t.withdrawTitle : t.transferTitle;
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <TransferForm {...props} />
    </Modal>
  );
}

function TransferForm({
  mode,
  accounts,
  coverage,
  today,
  createAction,
  onClose,
  onDone,
}: TransferDialogProps) {
  const keys = useAttemptKeys();
  const [banner, setBanner] = useState<{ text: string; retry: boolean } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const withdrawal = mode === "withdrawal";

  const context = useMemo<TransferFormContext>(() => ({ accounts, today }), [accounts, today]);
  const resolver = useMemo(() => zodResolver(createTransferFormSchema(context)), [context]);
  const form = useForm<TransferFormValues>({
    resolver,
    mode: "onChange",
    defaultValues: {
      kind: withdrawal ? "own_funds_withdrawal" : "between_accounts",
      fromCashAccountId: "",
      toCashAccountId: "",
      amount: "",
      fees: "",
      occurredOn: today,
      reference: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const watched = useWatch({ control: form.control });
  const kind = (watched.kind ?? "between_accounts") as CashTransferKind;
  const fromId = watched.fromCashAccountId ?? "";
  const toId = watched.toCashAccountId ?? "";

  const fromOptions = accountOptions(accounts, kind, "from", toId);
  const toOptions = accountOptions(accounts, kind, "to", fromId);
  const from = accounts.find((account) => account.id === fromId);
  const currency = from?.currency ?? null;
  const currencyCoverage =
    coverage?.currencies.find((entry) => entry.currency === currency) ?? null;

  // Si cambia el tipo y una caja elegida ya no sirve, se limpia.
  useEffect(() => {
    if (fromId && !fromOptions.some((a) => a.id === fromId)) {
      form.setValue("fromCashAccountId", "", { shouldValidate: true });
    }
    if (toId && !toOptions.some((a) => a.id === toId)) {
      form.setValue("toCashAccountId", "", { shouldValidate: true });
    }
  }, [fromOptions, toOptions, fromId, toId, form]);

  const previewBody = toTransferBody({
    kind,
    fromCashAccountId: fromId,
    toCashAccountId: toId,
    amount: watched.amount ?? "",
    fees: watched.fees ?? "",
    occurredOn: watched.occurredOn ?? "",
    reference: watched.reference ?? "",
  });
  const warning = previewBody ? coverageAdvice(previewBody, currencyCoverage) : null;
  const noCandidates = withdrawal
    ? !accounts.some((a) => a.isActive && a.custody === "third_party") ||
      !accounts.some((a) => a.isActive && a.custody === "own")
    : accounts.filter((a) => a.isActive).length < 2;

  async function send(values: TransferFormValues) {
    const body = toTransferBody(values);
    if (body === null) {
      setBanner({ text: transferFailureText("validation", undefined, ""), retry: false });
      return;
    }
    setBanner(null);
    setUnconfirmed(false);
    try {
      const key = keys.keyFor(canonicalCashTransferRequest(body));
      const result = await createAction(body, key);
      if (result.ok) {
        keys.clear();
        onDone(result.data);
        return;
      }
      const retry = isRetryableFailure(result.kind);
      if (!retry) keys.clear();
      let placed = false;
      for (const fieldError of result.fieldErrors) {
        const name = API_FIELD[fieldError.field] ?? fieldError.field;
        const field = FIELDS.find((candidate) => candidate === name);
        if (field) {
          form.setError(field, { message: fieldError.message });
          placed = true;
        }
      }
      const codeField = result.code ? CODE_FIELD[result.code] : undefined;
      if (result.code === "INSUFFICIENT_THIRD_PARTY_FUNDS") {
        setBanner({
          text: fundsFailureText(body, currencyCoverage, currency ?? "ARS"),
          retry: false,
        });
      } else if (result.kind === "forbidden" && withdrawal) {
        setBanner({ text: TRANSFER_MESSAGES.failure.forbiddenOwner, retry: false });
      } else if (codeField) {
        form.setError(codeField, {
          message: transferFailureText(result.kind, result.code, result.message),
        });
      } else if (!placed || retry) {
        setBanner({
          text: transferFailureText(result.kind, result.code, result.message),
          retry,
        });
      }
    } catch {
      // La respuesta no llego (corte de red): el servidor pudo registrar el traspaso. Se conserva la clave: reenviar es
      // seguro (misma clave, mismo cuerpo, mismo traspaso).
      setUnconfirmed(true);
    }
  }

  const label = (account: CashAccountDto) =>
    `${account.name} · ${account.currency} · ${formatMoney(account.balance, account.currency)}`;

  return (
    <form noValidate className="space-y-4" onSubmit={form.handleSubmit(send)}>
      {withdrawal ? <p className="text-sm text-muted-foreground">{t.withdrawIntro}</p> : null}

      {noCandidates ? (
        <Alert variant="warning">{withdrawal ? t.noWithdrawAccounts : t.noCandidates}</Alert>
      ) : null}

      {!withdrawal ? (
        <FormField id="traspaso-tipo" label={t.kind} error={errors.kind?.message}>
          {(control) => (
            <Select {...control} {...form.register("kind")}>
              <option value="between_accounts">{TRANSFER_KIND_LABELS.between_accounts}</option>
              <option value="deposit">{TRANSFER_KIND_LABELS.deposit}</option>
            </Select>
          )}
        </FormField>
      ) : null}

      <FormField
        id="traspaso-origen"
        label={t.from}
        {...(kind === "deposit" ? { hint: t.kindDeposit } : {})}
        error={errors.fromCashAccountId?.message}
      >
        {(control) => (
          <Select {...control} {...form.register("fromCashAccountId")}>
            <option value="">{t.chooseAccount}</option>
            {fromOptions.map((account) => (
              <option key={account.id} value={account.id}>
                {label(account)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField id="traspaso-destino" label={t.to} error={errors.toCashAccountId?.message}>
        {(control) => (
          <Select {...control} {...form.register("toCashAccountId")}>
            <option value="">{t.chooseAccount}</option>
            {toOptions.map((account) => (
              <option key={account.id} value={account.id}>
                {label(account)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {from ? (
        <p className="text-xs text-muted-foreground">
          {`${CUSTODY_LABELS[from.custody]} · ${KIND_LABELS[from.kind]}`}
        </p>
      ) : null}

      {withdrawal && currencyCoverage ? (
        <section
          aria-label={advice.title(currencyCoverage.currency)}
          className="space-y-2 rounded-md bg-muted p-3"
        >
          <h3 className="text-sm font-semibold">{advice.title(currencyCoverage.currency)}</h3>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{advice.withdrawable}</dt>
              <dd className="font-bold tabular-nums">
                {formatMoney(currencyCoverage.withdrawable, currencyCoverage.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{advice.feesToWithdraw}</dt>
              <dd className="font-medium tabular-nums">
                {formatMoney(currencyCoverage.feesToWithdraw, currencyCoverage.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{advice.ownFunds}</dt>
              <dd className="font-medium tabular-nums">
                {formatMoney(currencyCoverage.ownFundsInCash, currencyCoverage.currency)}
              </dd>
            </div>
          </dl>
          {!currencyCoverage.covered ? (
            <Alert variant="error">
              <p className="font-medium">{advice.deficitTitle}</p>
              <p>
                {advice.deficitText(
                  formatMoney(currencyCoverage.deficit, currencyCoverage.currency),
                )}
              </p>
            </Alert>
          ) : null}
        </section>
      ) : null}

      <FormField
        id="traspaso-monto"
        label={t.amount}
        hint={t.amountHint}
        error={errors.amount?.message}
      >
        {(control) => (
          <Input inputMode="decimal" autoComplete="off" {...control} {...form.register("amount")} />
        )}
      </FormField>

      {withdrawal ? (
        <>
          <FormField
            id="traspaso-honorarios"
            label={t.fees}
            hint={t.feesHint}
            error={errors.fees?.message}
          >
            {(control) => (
              <Input
                inputMode="decimal"
                autoComplete="off"
                {...control}
                {...form.register("fees")}
              />
            )}
          </FormField>
          {currencyCoverage && currencyCoverage.feesToWithdraw > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                form.setValue("fees", minorToInput(currencyCoverage.feesToWithdraw), {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
            >
              {t.useFees}
            </Button>
          ) : null}
        </>
      ) : null}

      {warning && warning.type === "exceeds" && currency ? (
        <Alert variant="warning">{advice.exceeds(formatMoney(warning.max, currency))}</Alert>
      ) : null}
      {warning && warning.type === "fees" && currency ? (
        <Alert variant="warning">{advice.feesExceed(formatMoney(warning.max, currency))}</Alert>
      ) : null}

      <FormField id="traspaso-fecha" label={t.occurredOn} error={errors.occurredOn?.message}>
        {(control) => (
          <Input type="date" max={today} {...control} {...form.register("occurredOn")} />
        )}
      </FormField>
      <FormField
        id="traspaso-referencia"
        label={t.reference}
        hint={t.referenceHint}
        error={errors.reference?.message}
      >
        {(control) => <Input autoComplete="off" {...control} {...form.register("reference")} />}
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
        <Button type="submit" disabled={isSubmitting || noCandidates}>
          {isSubmitting ? t.working : withdrawal ? t.submitWithdraw : t.submit}
        </Button>
      </div>
    </form>
  );
}
