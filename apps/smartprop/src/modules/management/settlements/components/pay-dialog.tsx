"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  canonicalSettlementPayRequest,
  type CashAccountDto,
  type SettlementDetailDto,
} from "@smartprop/shared";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useAttemptKeys } from "@/modules/management/leases/lib/idempotency";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { paySettlementAction } from "../actions/settlements.actions";
import {
  createPayFormSchema,
  payableCashAccounts,
  toPayBody,
  type PayFormContext,
  type PayFormField,
  type PayFormValues,
} from "../lib/pay-form";
import { SETTLEMENT_MESSAGES, failureText, isRetryable } from "../messages";

const t = SETTLEMENT_MESSAGES.pay;
const FIELDS: readonly PayFormField[] = ["cashAccountId", "paidOn", "reference"];

/** A qué campo va un error de dominio de la API. */
const CODE_FIELD: Record<string, PayFormField> = {
  INSUFFICIENT_THIRD_PARTY_FUNDS: "cashAccountId",
  CURRENCY_MISMATCH: "cashAccountId",
  CASH_ACCOUNT_CUSTODY_INVALID: "cashAccountId",
  ACCOUNT_INACTIVE: "cashAccountId",
  BACKDATE_NOT_ALLOWED: "paidOn",
};

export interface PayDialogProps {
  settlement: SettlementDetailDto;
  /** `null` si no se pudieron leer las cajas. */
  cashAccounts: readonly CashAccountDto[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
  open: boolean;
  onClose: () => void;
  onDone: (notice: string) => void;
}

/**
 * Pago de una liquidación emitida (L18, O-58). Con neto positivo la caja de terceros es obligatoria; con neto cero o negativo
 * no hay caja (se cierra sin transferencia y el negativo se arrastra). La `Idempotency-Key` se genera una vez por intento:
 * mismo cuerpo, misma clave, así un doble clic o un reintento tras un corte no paga dos veces. La API decide siempre.
 */
export function PayDialog({
  settlement,
  cashAccounts,
  today,
  open,
  onClose,
  onDone,
}: PayDialogProps) {
  const keys = useAttemptKeys();
  const [banner, setBanner] = useState<{ text: string; retry: boolean } | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const needsCash = settlement.netAmount > 0;
  const context = useMemo<PayFormContext>(() => ({ needsCash, today }), [needsCash, today]);
  const resolver = useMemo(() => zodResolver(createPayFormSchema(context)), [context]);
  const options = useMemo(
    () => payableCashAccounts(cashAccounts, settlement.currency),
    [cashAccounts, settlement.currency],
  );
  const form = useForm<PayFormValues>({
    resolver,
    mode: "onChange",
    defaultValues: { cashAccountId: "", paidOn: today, reference: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const money = (amount: number) => formatMoney(amount, settlement.currency);

  function close() {
    onClose();
    setBanner(null);
    setUnconfirmed(false);
    form.reset({ cashAccountId: "", paidOn: today, reference: "" });
  }

  async function submit(values: PayFormValues) {
    const body = toPayBody(values, context);
    if (body === null) {
      setBanner({ text: failureText("validation", undefined, ""), retry: false });
      return;
    }
    setBanner(null);
    setUnconfirmed(false);
    try {
      const key = keys.keyFor(canonicalSettlementPayRequest(body));
      const result = await paySettlementAction(settlement.id, body, key);
      if (result.ok) {
        keys.clear();
        onClose();
        form.reset({ cashAccountId: "", paidOn: today, reference: "" });
        onDone(needsCash ? t.done : t.doneClose);
        return;
      }
      if (!isRetryable(result.kind)) keys.clear();
      const text = failureText(result.kind, result.code, result.message, "pay");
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
      // La respuesta no llegó (corte de red): el servidor pudo registrar el pago. Se conserva la clave: reenviar es seguro.
      setUnconfirmed(true);
    }
  }

  return (
    <Modal
      open={open}
      title={needsCash ? t.title : t.titleClose}
      busy={isSubmitting}
      onClose={close}
    >
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit(submit)}>
        <p className="text-sm text-muted-foreground">
          {needsCash ? t.transferText(money(settlement.netAmount)) : t.closeText}
        </p>

        {needsCash ? (
          cashAccounts === null ? (
            <Alert variant="warning">{t.cashUnavailable}</Alert>
          ) : options.length === 0 ? (
            <Alert variant="warning">{t.noCash}</Alert>
          ) : (
            <FormField
              id="pago-caja"
              label={t.cash}
              hint={t.cashHint}
              error={errors.cashAccountId?.message}
            >
              {(control) => (
                <Select {...control} {...form.register("cashAccountId")}>
                  <option value="">{t.chooseCash}</option>
                  {options.map((account) => (
                    <option key={account.id} value={account.id}>
                      {t.cashOption(account.name, money(account.balance))}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          )
        ) : null}

        <FormField
          id="pago-fecha"
          label={t.paidOn}
          hint={t.paidOnHint}
          error={errors.paidOn?.message}
        >
          {(control) => <Input type="date" max={today} {...control} {...form.register("paidOn")} />}
        </FormField>

        <FormField
          id="pago-referencia"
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
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={close}>
            {t.cancel}
          </Button>
          <Button
            type="submit"
            disabled={
              isSubmitting || (needsCash && (cashAccounts === null || options.length === 0))
            }
          >
            {isSubmitting ? t.working : needsCash ? t.submit : t.submitClose}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
