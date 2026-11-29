"use client";

import type { CashAccountDto, CashTransferDto, CoverageDto, UserRole } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ReversalDialog } from "@/modules/management/shared/components/reversal-dialog";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import type {
  CreateCashTransferAction,
  ReverseCashTransferAction,
} from "../actions/transfers.actions";
import {
  TRANSFER_KIND_LABELS,
  TRANSFER_MESSAGES,
  TRANSFER_STATUS_LABELS,
  TRANSFER_STATUS_TONES,
  transferFailureText,
} from "../transfer-messages";
import { TransferDialog, type TransferDialogMode } from "./transfer-dialog";

const t = TRANSFER_MESSAGES.list;

/** El aviso del alta depende de lo que se movio: honorarios (pasan a ser ingreso), fondos propios ya reconocidos, o ambos. */
function createdNotice(transfer: CashTransferDto): string {
  if (transfer.kind !== "own_funds_withdrawal") return t.created;
  const fees = transfer.feesRecognizedAmount > 0;
  const own = transfer.ownFundsAmount > 0;
  if (fees && own) return t.createdWithdrawalMixed;
  return fees ? t.createdWithdrawal : t.createdWithdrawalOwnFunds;
}

export interface TransfersManagerProps {
  transfers: readonly CashTransferDto[];
  accounts: readonly CashAccountDto[];
  /** `null` si no se pudo leer la cobertura. */
  coverage: CoverageDto | null;
  role: UserRole;
  today: string;
  /** El filtro de fechas deja la lista vacia: se explica distinto que cuando todavia no hay traspasos. */
  filtered: boolean;
  createAction: CreateCashTransferAction;
  reverseAction: ReverseCashTransferAction;
}

/**
 * G10 · traspasos entre cajas: lista, alta, retiro de fondos propios y reversa. Solo ordena la pantalla: la API decide
 * siempre (el retiro y la reversa son del dueño; al administrador le responde 403 aunque el boton no se le ofrezca).
 */
export function TransfersManager({
  transfers,
  accounts,
  coverage,
  role,
  today,
  filtered,
  createAction,
  reverseAction,
}: TransfersManagerProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<TransferDialogMode | null>(null);
  const [reversing, setReversing] = useState<CashTransferDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isOwner = role === "owner";

  function done(transfer: CashTransferDto) {
    setDialog(null);
    setNotice(createdNotice(transfer));
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" onClick={() => setDialog("transfer")}>
          {t.newTransfer}
        </Button>
        {isOwner ? (
          <Button type="button" variant="outline" onClick={() => setDialog("withdrawal")}>
            {t.withdraw}
          </Button>
        ) : null}
      </div>
      {!isOwner ? <p className="text-xs text-muted-foreground">{t.ownerOnlyNote}</p> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {transfers.length === 0 ? (
        filtered ? (
          <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
            {t.noResultsText}
          </StateCard>
        ) : (
          <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
            {t.emptyText}
          </StateCard>
        )
      ) : (
        <div className="stack-wrap relative card">
          <table className="stack-table w-full border-collapse text-left text-sm">
            <caption className="sr-only">{t.title}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.columns.date}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.columns.kind}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.columns.route}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.columns.amount}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.columns.status}
                </th>
                {isOwner ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.actions}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {transfers.map((transfer) => {
                const day = formatLocalDay(transfer.occurredOn);
                return (
                  <tr key={transfer.id} className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-3 font-normal whitespace-nowrap">
                      {day}
                    </th>
                    <td className="px-3 py-3" data-label={t.columns.kind}>
                      <div className="min-w-0 break-words">
                        {TRANSFER_KIND_LABELS[transfer.kind]}
                        {transfer.reference ? (
                          <p className="text-xs text-muted-foreground">{transfer.reference}</p>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-3" data-label={t.columns.route}>
                      <div className="min-w-0 break-words">
                        {t.route(transfer.from.name, transfer.to.name)}
                      </div>
                    </td>
                    <td className="px-3 py-3 md:text-right" data-label={t.columns.amount}>
                      <div className="min-w-0">
                        <span className="font-medium whitespace-nowrap">
                          {formatMoney(transfer.amount, transfer.currency)}
                        </span>
                        {transfer.kind === "own_funds_withdrawal" ? (
                          <p className="text-xs break-words text-muted-foreground">
                            {`${t.columns.fees}: ${formatMoney(transfer.feesRecognizedAmount, transfer.currency)}`}
                            {transfer.ownFundsAmount > 0
                              ? ` · ${t.ownFunds(formatMoney(transfer.ownFundsAmount, transfer.currency))}`
                              : ""}
                          </p>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-3" data-label={t.columns.status}>
                      <Badge tone={TRANSFER_STATUS_TONES[transfer.status]}>
                        {TRANSFER_STATUS_LABELS[transfer.status]}
                      </Badge>
                    </td>
                    {isOwner ? (
                      <td className="px-3 py-3" data-label="">
                        {transfer.status === "posted" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={t.reverseOf(day)}
                            onClick={() => setReversing(transfer)}
                          >
                            {t.reverse}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <TransferDialog
        open={dialog !== null}
        mode={dialog ?? "transfer"}
        accounts={accounts}
        coverage={coverage}
        today={today}
        createAction={createAction}
        onClose={() => setDialog(null)}
        onDone={done}
      />
      <ReversalDialog
        open={reversing !== null}
        title={TRANSFER_MESSAGES.reverse.title}
        warning={TRANSFER_MESSAGES.reverse.warning}
        submitLabel={TRANSFER_MESSAGES.reverse.submit}
        onClose={() => setReversing(null)}
        onSubmit={async (reasonCode) => {
          if (reversing === null) return null;
          const result = await reverseAction(reversing.id, { reasonCode });
          if (result.ok) {
            setReversing(null);
            setNotice(t.reversed);
            router.refresh();
            return null;
          }
          if (result.code === "INSUFFICIENT_THIRD_PARTY_FUNDS") {
            return TRANSFER_MESSAGES.failure.reverseNoFunds;
          }
          return transferFailureText(result.kind, result.code, result.message);
        }}
      />
    </div>
  );
}
