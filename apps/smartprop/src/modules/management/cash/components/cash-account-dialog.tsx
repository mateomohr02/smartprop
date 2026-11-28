"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  CASH_ACCOUNT_KINDS,
  CASH_CUSTODIES,
  CashAccountCreateSchema,
  CashAccountUpdateSchema,
  MANAGEMENT_CURRENCIES,
  type CashAccountDto,
} from "@smartprop/shared";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import type { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import type { CreateCashAccountAction, UpdateCashAccountAction } from "../actions/cash.actions";
import { describeCashFailure } from "../lib/failure";
import { CASH_MESSAGES, CURRENCY_LABELS, CUSTODY_LABELS, KIND_LABELS } from "../messages";

const t = CASH_MESSAGES.form;

type CreateInput = z.input<typeof CashAccountCreateSchema>;
type CreateOutput = z.output<typeof CashAccountCreateSchema>;
type UpdateInput = z.input<typeof CashAccountUpdateSchema>;
type UpdateOutput = z.output<typeof CashAccountUpdateSchema>;

export interface CashAccountDialogProps {
  /** `null` = alta; una caja = edicion de su nombre. */
  account: CashAccountDto | null;
  open: boolean;
  createAction: CreateCashAccountAction;
  updateAction: UpdateCashAccountAction;
  onClose: () => void;
  onSaved: () => void;
}

/** Alta y edicion de una caja en un dialogo. El contenido solo existe abierto: el formulario se reinicia al reabrir. */
export function CashAccountDialog(props: CashAccountDialogProps) {
  const { account, open, onClose } = props;
  return (
    <Modal open={open} title={account ? t.editTitle : t.createTitle} onClose={onClose}>
      {account ? <EditForm {...props} account={account} /> : <CreateForm {...props} />}
    </Modal>
  );
}

function CreateForm({ createAction, onClose, onSaved }: CashAccountDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError: setFieldError,
    formState: { errors },
  } = useForm<CreateInput, unknown, CreateOutput>({
    resolver: zodResolver(CashAccountCreateSchema),
    defaultValues: {
      name: "",
      kind: "cash",
      custody: "third_party",
      currency: "ARS",
      bankName: "",
      accountLast4: "",
    },
  });
  const isBank = useWatch({ control, name: "kind" }) === "bank";

  const onSubmit = handleSubmit((values) => {
    setError(null);
    // Un efectivo no tiene banco ni cuenta: no se envian aunque se hayan escrito antes de cambiar la clase.
    const body = isBank ? values : { ...values, bankName: undefined, accountLast4: undefined };
    startTransition(async () => {
      const result = await createAction(body);
      if (result.ok) {
        onSaved();
        return;
      }
      const view = describeCashFailure(result, "save");
      if (view.name) setFieldError("name", { type: "server", message: view.name });
      setError(view.general);
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField id="cash-name" label={t.name} hint={t.nameHint} error={errors.name?.message}>
        {(control) => (
          <Input {...control} type="text" autoComplete="off" maxLength={80} {...register("name")} />
        )}
      </FormField>
      <FormField id="cash-kind" label={t.kind} error={errors.kind?.message}>
        {(control) => (
          <Select {...control} {...register("kind")}>
            {CASH_ACCOUNT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        id="cash-custody"
        label={t.custody}
        hint={t.custodyHint}
        error={errors.custody?.message}
      >
        {(control) => (
          <Select {...control} {...register("custody")}>
            {CASH_CUSTODIES.map((custody) => (
              <option key={custody} value={custody}>
                {CUSTODY_LABELS[custody]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField id="cash-currency" label={t.currency} error={errors.currency?.message}>
        {(control) => (
          <Select {...control} {...register("currency")}>
            {MANAGEMENT_CURRENCIES.map((currency) => (
              <option key={currency} value={currency}>
                {CURRENCY_LABELS[currency]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {isBank ? (
        <>
          <FormField
            id="cash-bank"
            label={t.bankName}
            hint={t.bankNameHint}
            error={errors.bankName?.message}
          >
            {(control) => (
              <Input
                {...control}
                type="text"
                autoComplete="off"
                maxLength={80}
                {...register("bankName")}
              />
            )}
          </FormField>
          <FormField
            id="cash-last4"
            label={t.last4}
            hint={t.last4Hint}
            error={errors.accountLast4?.message}
          >
            {(control) => (
              <Input
                {...control}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                {...register("accountLast4")}
              />
            )}
          </FormField>
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">{t.immutableHint}</p>
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending ? t.saving : t.save}
        </Button>
      </div>
    </form>
  );
}

function EditForm({
  account,
  updateAction,
  onClose,
  onSaved,
}: CashAccountDialogProps & { account: CashAccountDto }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors },
  } = useForm<UpdateInput, unknown, UpdateOutput>({
    resolver: zodResolver(CashAccountUpdateSchema),
    defaultValues: { name: account.name },
  });

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await updateAction(account.id, { name: values.name });
      if (result.ok) {
        onSaved();
        return;
      }
      const view = describeCashFailure(result, "save");
      if (view.name) setFieldError("name", { type: "server", message: view.name });
      setError(view.general);
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField id="cash-name" label={t.name} hint={t.nameHint} error={errors.name?.message}>
        {(control) => (
          <Input {...control} type="text" autoComplete="off" maxLength={80} {...register("name")} />
        )}
      </FormField>
      <p className="text-xs text-muted-foreground">{t.immutableHint}</p>
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending ? t.saving : t.save}
        </Button>
      </div>
    </form>
  );
}
