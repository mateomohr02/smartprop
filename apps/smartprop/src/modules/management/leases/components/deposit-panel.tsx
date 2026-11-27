"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  LocalDaySchema,
  depositReturnSplitMatches,
  type LeaseContractDetailDto,
  type UserRole,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { minorToInput } from "@/modules/property/lib/money";
import { receiveDepositAction, returnDepositAction } from "../actions/lease.actions";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { useAttemptKeys, type AttemptKeys } from "../lib/idempotency";
import { DEPOSIT_LABELS, MESSAGES, failureText, isRetryable } from "../messages";
import { amountOf } from "../schemas/lease-form.schema";
import type { ActionResult } from "../types/action-result";
import type { CashAccountOption } from "../types/cash-account";
import { CashAccountField, usableCashAccounts } from "./cash-account-field";

const t = MESSAGES.deposit;
const d = MESSAGES.detail;

export interface DepositPanelProps {
  lease: LeaseContractDetailDto;
  role: UserRole;
  /** `null` si no se pudieron leer las cajas. */
  cashAccounts: readonly CashAccountOption[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`), para la fecha por defecto. */
  today: string;
}

/**
 * Deposito en garantia (G5): estado, recepcion y devolucion. Solo dueño y admin mueven el deposito (la API decide siempre; esto
 * solo evita ofrecer lo que va a rechazar). Cada intento de envio genera una `Idempotency-Key` y los reintentos la reusan: si
 * la conexion se corta despues de enviar, repetir no duplica el asiento.
 */
export function DepositPanel({ lease, role, cashAccounts, today }: DepositPanelProps) {
  const [open, setOpen] = useState<"receive" | "return" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const keys = useAttemptKeys();
  const money = (minor: number) => formatMoney(minor, lease.currency);
  const canManage = role !== "agent";
  const note =
    lease.depositStatus === "pending"
      ? d.depositPendingNote
      : lease.depositStatus === "held"
        ? d.depositHeldNote
        : lease.depositStatus === "returned"
          ? d.depositReturnedNote
          : d.depositNone;

  return (
    <section aria-labelledby="deposito-titulo" className="card space-y-3 p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="deposito-titulo" className="text-base font-semibold md:text-lg">
          {d.deposit}
        </h2>
        <Badge tone={lease.depositStatus === "held" ? "ok" : "muted"}>
          {DEPOSIT_LABELS[lease.depositStatus]}
        </Badge>
      </div>
      {lease.depositAmount > 0 ? (
        <p className="text-2xl font-bold tabular-nums">{money(lease.depositAmount)}</p>
      ) : null}
      <p className="text-sm text-muted-foreground">{note}</p>

      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {canManage && lease.depositStatus === "pending" && lease.status === "active" ? (
        <Button type="button" onClick={() => setOpen("receive")}>
          {d.depositReceive}
        </Button>
      ) : null}
      {canManage && lease.depositStatus === "held" ? (
        <Button type="button" variant="outline" onClick={() => setOpen("return")}>
          {d.depositReturn}
        </Button>
      ) : null}

      <Modal open={open === "receive"} title={t.receiveTitle} onClose={() => setOpen(null)}>
        <ReceiveForm
          lease={lease}
          cashAccounts={cashAccounts}
          today={today}
          keys={keys}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            setNotice(d.actionDone.depositReceived);
          }}
        />
      </Modal>
      <Modal open={open === "return"} title={t.returnTitle} onClose={() => setOpen(null)}>
        <ReturnForm
          lease={lease}
          cashAccounts={cashAccounts}
          today={today}
          keys={keys}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            setNotice(d.actionDone.depositReturned);
          }}
        />
      </Modal>
    </section>
  );
}

interface FormProps {
  lease: LeaseContractDetailDto;
  cashAccounts: readonly CashAccountOption[] | null;
  today: string;
  keys: AttemptKeys;
  onClose: () => void;
  onDone: () => void;
}

/** Cierra el intento si el fallo es definitivo; con un corte de red lo deja abierto para que el reintento reuse la clave. */
function settle(keys: AttemptKeys, result: ActionResult<unknown>) {
  if (result.ok || !isRetryable(result.kind)) keys.clear();
}

// ---------------------------------------------------------------------------------------------------------------
// Recepcion
// ---------------------------------------------------------------------------------------------------------------

const ReceiveFormSchema = z.object({
  cashAccountId: z.uuid("Elegí la caja donde se recibió"),
  receivedOn: LocalDaySchema,
});
type ReceiveValues = z.infer<typeof ReceiveFormSchema>;

function ReceiveForm({ lease, cashAccounts, today, keys, onClose, onDone }: FormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(false);
  const form = useForm<ReceiveValues>({
    resolver: zodResolver(ReceiveFormSchema),
    defaultValues: { cashAccountId: "", receivedOn: today },
  });
  const { errors, isSubmitting } = form.formState;
  const noAccounts = usableCashAccounts(cashAccounts, lease.currency).length === 0;

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const key = keys.keyFor(`receive:${lease.id}:${values.cashAccountId}:${values.receivedOn}`);
        const result = await receiveDepositAction(lease.id, values, key);
        settle(keys, result);
        if (result.ok) {
          router.refresh();
          onDone();
          return;
        }
        setRetry(isRetryable(result.kind));
        setError(failureText(result.kind, result.code, result.message));
      })}
    >
      <p className="text-sm text-muted-foreground">
        {t.confirmReceiveText(formatMoney(lease.depositAmount, lease.currency))}
      </p>
      <CashAccountField
        id="deposit-receive-account"
        accounts={cashAccounts}
        currency={lease.currency}
        registration={form.register("cashAccountId")}
        error={errors.cashAccountId?.message}
      />
      <FormField id="deposit-receive-date" label={t.receivedOn} error={errors.receivedOn?.message}>
        {(control) => <Input type="date" {...control} {...form.register("receivedOn")} />}
      </FormField>
      {error ? (
        <Alert variant="error">
          {error}
          {retry ? ` ${t.retryNote}` : ""}
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isSubmitting || noAccounts}>
          {isSubmitting ? t.working : t.submitReceive}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Devolucion
// ---------------------------------------------------------------------------------------------------------------

interface ReturnValues {
  cashAccountId: string;
  returnedOn: string;
  toLesseeAmount: string;
  toOwnersAmount: string;
}

function returnSchema(depositAmount: number, currencyTotal: string) {
  const amountText = (label: string) =>
    z.string().superRefine((text, ctx) => {
      const minor = amountOf(text);
      if (text.trim() === "" || minor === null) {
        ctx.addIssue({
          code: "custom",
          message: `${label}: escribí un monto (0 si no corresponde)`,
        });
      }
    });
  return z
    .object({
      cashAccountId: z.uuid("Elegí la caja de la que sale la devolución"),
      returnedOn: LocalDaySchema,
      toLesseeAmount: amountText("Al inquilino"),
      toOwnersAmount: amountText("A los propietarios"),
    })
    .superRefine((v, ctx) => {
      const toLessee = amountOf(v.toLesseeAmount);
      const toOwners = amountOf(v.toOwnersAmount);
      if (toLessee === null || toOwners === null) return;
      if (
        !depositReturnSplitMatches(depositAmount, {
          toLesseeAmount: toLessee,
          toOwnersAmount: toOwners,
        })
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["toOwnersAmount"],
          message: t.splitMismatch(currencyTotal),
        });
      }
    });
}

function ReturnForm({ lease, cashAccounts, today, keys, onClose, onDone }: FormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(false);
  const total = formatMoney(lease.depositAmount, lease.currency);
  const form = useForm<ReturnValues>({
    resolver: zodResolver(returnSchema(lease.depositAmount, total)),
    defaultValues: {
      cashAccountId: "",
      returnedOn: today,
      toLesseeAmount: minorToInput(lease.depositAmount),
      toOwnersAmount: "0",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const noAccounts = usableCashAccounts(cashAccounts, lease.currency).length === 0;

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const body = {
          cashAccountId: values.cashAccountId,
          returnedOn: values.returnedOn,
          toLesseeAmount: amountOf(values.toLesseeAmount) ?? 0,
          toOwnersAmount: amountOf(values.toOwnersAmount) ?? 0,
        };
        const key = keys.keyFor(`return:${lease.id}:${JSON.stringify(body)}`);
        const result = await returnDepositAction(lease.id, body, key);
        settle(keys, result);
        if (result.ok) {
          router.refresh();
          onDone();
          return;
        }
        setRetry(isRetryable(result.kind));
        setError(failureText(result.kind, result.code, result.message));
      })}
    >
      <p className="text-sm text-muted-foreground">{t.confirmReturnText(total)}</p>
      <CashAccountField
        id="deposit-return-account"
        accounts={cashAccounts}
        currency={lease.currency}
        registration={form.register("cashAccountId")}
        error={errors.cashAccountId?.message}
      />
      <FormField id="deposit-return-date" label={t.returnedOn} error={errors.returnedOn?.message}>
        {(control) => <Input type="date" {...control} {...form.register("returnedOn")} />}
      </FormField>
      <FormField
        id="deposit-to-lessee"
        label={t.toLessee}
        hint={t.splitHint(total)}
        error={errors.toLesseeAmount?.message}
      >
        {(control) => (
          <Input
            inputMode="decimal"
            autoComplete="off"
            {...control}
            {...form.register("toLesseeAmount")}
          />
        )}
      </FormField>
      <FormField id="deposit-to-owners" label={t.toOwners} error={errors.toOwnersAmount?.message}>
        {(control) => (
          <Input
            inputMode="decimal"
            autoComplete="off"
            {...control}
            {...form.register("toOwnersAmount")}
          />
        )}
      </FormField>
      {error ? (
        <Alert variant="error">
          {error}
          {retry ? ` ${t.retryNote}` : ""}
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isSubmitting || noAccounts}>
          {isSubmitting ? t.working : t.submitReturn}
        </Button>
      </div>
    </form>
  );
}
