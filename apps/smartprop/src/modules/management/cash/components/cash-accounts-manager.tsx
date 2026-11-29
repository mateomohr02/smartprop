"use client";

import type { CashAccountDto, ManagementCurrency } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { cashAccountPath } from "@/modules/management/shared/routes";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import type { CreateCashAccountAction, UpdateCashAccountAction } from "../actions/cash.actions";
import { describeCashFailure } from "../lib/failure";
import { CASH_MESSAGES, CUSTODY_LABELS, KIND_LABELS } from "../messages";
import { CashAccountDialog } from "./cash-account-dialog";

const t = CASH_MESSAGES.list;

type DialogState =
  | { type: "create" }
  | { type: "edit"; account: CashAccountDto }
  | { type: "deactivate"; account: CashAccountDto }
  | null;

export interface CashAccountsManagerProps {
  accounts: readonly CashAccountDto[];
  /** Dueño y administrador. Solo ordena la pantalla: la API decide (a un agente le responde 403). */
  canManage: boolean;
  createAction: CreateCashAccountAction;
  updateAction: UpdateCashAccountAction;
}

/** Saldo total de las cajas activas, uno por moneda (nunca se suman monedas distintas). */
export function totalsByCurrency(
  accounts: readonly CashAccountDto[],
): { currency: ManagementCurrency; total: bigint }[] {
  const totals = new Map<ManagementCurrency, bigint>();
  for (const account of accounts) {
    if (!account.isActive) continue;
    totals.set(account.currency, (totals.get(account.currency) ?? 0n) + BigInt(account.balance));
  }
  return [...totals.entries()]
    .map(([currency, total]) => ({ currency, total }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** G10 · listado de cajas y bancos con su saldo, alta, edicion del nombre y activar o desactivar. */
export function CashAccountsManager({
  accounts,
  canManage,
  createAction,
  updateAction,
}: CashAccountsManagerProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [isPending, startTransition] = useTransition();
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function close() {
    setDialog(null);
    setDeactivateError(null);
  }

  function saved() {
    close();
    router.refresh();
  }

  function setActive(account: CashAccountDto, isActive: boolean) {
    setNotice(null);
    setDeactivateError(null);
    startTransition(async () => {
      const result = await updateAction(account.id, { isActive });
      if (result.ok) {
        saved();
        return;
      }
      const view = describeCashFailure(result, isActive ? "save" : "deactivate");
      const text = view.general ?? view.name ?? "";
      if (isActive) setNotice(text);
      else setDeactivateError(text);
    });
  }

  const totals = totalsByCurrency(accounts);
  const createButton = canManage ? (
    <Button type="button" onClick={() => setDialog({ type: "create" })}>
      {t.create}
    </Button>
  ) : null;

  return (
    <div className="space-y-4">
      {createButton ? <div className="flex justify-end">{createButton}</div> : null}
      {notice ? <Alert variant="error">{notice}</Alert> : null}

      {accounts.length === 0 ? (
        <StateCard icon={<NavIcon name="card" className="size-7" />} title={t.emptyTitle}>
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          {totals.length > 0 ? (
            <section aria-labelledby="caja-totales" className="card p-4">
              <h2 id="caja-totales" className="text-base font-semibold">
                {t.totalsTitle}
              </h2>
              <dl className="mt-2 flex flex-wrap gap-x-8 gap-y-2">
                {totals.map((entry) => (
                  <div key={entry.currency}>
                    <dt className="text-xs text-muted-foreground">{entry.currency}</dt>
                    <dd className="num-display text-xl font-bold whitespace-nowrap">
                      {formatMoney(entry.total, entry.currency)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-1 text-xs text-muted-foreground">{t.totalsHint}</p>
            </section>
          ) : null}

          <div className="stack-wrap relative card">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.title}</caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.name}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.kind}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.custody}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.currency}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.balance}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.status}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.actions}
                  </th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <AccountRow
                    key={account.id}
                    account={account}
                    canManage={canManage}
                    disabled={isPending}
                    onEdit={() => setDialog({ type: "edit", account })}
                    onDeactivate={() => setDialog({ type: "deactivate", account })}
                    onActivate={() => setActive(account, true)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {accounts.some((account) => !account.isActive) ? (
            <p className="text-xs text-muted-foreground">{t.inactiveNote}</p>
          ) : null}
        </>
      )}

      <CashAccountDialog
        open={dialog?.type === "create" || dialog?.type === "edit"}
        account={dialog?.type === "edit" ? dialog.account : null}
        createAction={createAction}
        updateAction={updateAction}
        onClose={close}
        onSaved={saved}
      />
      <ConfirmDialog
        open={dialog?.type === "deactivate"}
        title={
          dialog?.type === "deactivate" ? CASH_MESSAGES.deactivate.title(dialog.account.name) : ""
        }
        confirmLabel={CASH_MESSAGES.deactivate.confirm}
        danger
        pending={isPending}
        onCancel={close}
        onConfirm={() => {
          if (dialog?.type === "deactivate") setActive(dialog.account, false);
        }}
      >
        <p>{CASH_MESSAGES.deactivate.text}</p>
        {deactivateError ? (
          <Alert variant="error" className="mt-2">
            {deactivateError}
          </Alert>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

interface AccountRowProps {
  account: CashAccountDto;
  canManage: boolean;
  disabled: boolean;
  onEdit: () => void;
  onDeactivate: () => void;
  onActivate: () => void;
}

function AccountRow({
  account,
  canManage,
  disabled,
  onEdit,
  onDeactivate,
  onActivate,
}: AccountRowProps) {
  const bank = t.bankLine(account.bankName, account.accountLast4);
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="px-3 py-3 font-normal">
        <span className="font-medium break-words">{account.name}</span>
        {bank ? <p className="text-xs break-words text-muted-foreground">{bank}</p> : null}
      </th>
      <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.kind}>
        {KIND_LABELS[account.kind]}
      </td>
      <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.custody}>
        {CUSTODY_LABELS[account.custody]}
      </td>
      <td
        className="px-3 py-3 whitespace-nowrap"
        data-label={t.columns.currency}
        data-mobile="hide"
      >
        {account.currency}
      </td>
      <td
        className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
        data-label={t.columns.balance}
      >
        {formatMoney(account.balance, account.currency)}
      </td>
      <td className="px-3 py-3" data-label={t.columns.status}>
        <Badge tone={account.isActive ? "ok" : "muted"}>
          {account.isActive ? t.active : t.inactive}
        </Badge>
      </td>
      <td className="px-3 py-3" data-label="">
        <div className="flex flex-wrap gap-2">
          <Link
            href={cashAccountPath(account.id)}
            aria-label={t.movementsOf(account.name)}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            {t.movements}
          </Link>
          {canManage ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={t.editOf(account.name)}
                onClick={onEdit}
                disabled={disabled}
              >
                {t.edit}
              </Button>
              {account.isActive ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t.deactivateOf(account.name)}
                  onClick={onDeactivate}
                  disabled={disabled}
                >
                  {t.deactivate}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t.activateOf(account.name)}
                  onClick={onActivate}
                  disabled={disabled}
                >
                  {t.activate}
                </Button>
              )}
            </>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
