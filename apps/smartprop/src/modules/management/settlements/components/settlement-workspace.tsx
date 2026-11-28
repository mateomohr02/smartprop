"use client";

import {
  settlementLabel,
  type CashAccountDto,
  type SettlementDetailDto,
  type UserRole,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ActionResult } from "@/modules/management/leases/types/action-result";
import { formatInstant, formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import {
  issueSettlementAction,
  resendSettlementEmailAction,
  voidSettlementAction,
} from "../actions/settlements.actions";
import {
  SETTLEMENT_MESSAGES,
  SETTLEMENT_STATUS_LABELS,
  SETTLEMENT_STATUS_TONES,
  WARNING_TEXTS,
  failureText,
  type SettlementOperation,
} from "../messages";
import { ExclusionsEditor } from "./exclusions-editor";
import { PayDialog } from "./pay-dialog";
import { ReversePaymentDialog } from "./reverse-payment-dialog";
import { SettlementLines, SettlementTotals } from "./settlement-lines";
import { SettlementPdfButton } from "./settlement-pdf-button";

const t = SETTLEMENT_MESSAGES.detail;

export interface SettlementWorkspaceProps {
  settlement: SettlementDetailDto;
  role: UserRole;
  timeZone: string;
  /** Cajas del tenant; `null` si no se pudieron leer. Solo se usan al pagar. */
  cashAccounts: readonly CashAccountDto[] | null;
  /** Hoy en la zona de la inmobiliaria (`AAAA-MM-DD`). */
  today: string;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

type Dialog = "issue" | "void" | "pay" | "reverse" | null;

/**
 * G8 · Detalle de una liquidación: vista previa (líneas por inmueble, honorarios, arrastre y neto), edición de ítems del
 * borrador, y las acciones del estado (emitir, pagar o cerrar, reenviar el email, PDF, anular, revertir el pago). Los avisos
 * viven en este componente, que sigue montado tras `router.refresh()`: no se pierden al recargar los datos. El rol solo ordena
 * qué botones se ofrecen; cada acción la decide la API (dueño y admin; revertir el pago, solo el dueño).
 */
export function SettlementWorkspace({
  settlement,
  role,
  timeZone,
  cashAccounts,
  today,
}: SettlementWorkspaceProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const money = (amount: number) => formatMoney(amount, settlement.currency);
  const label = settlementLabel(settlement.number);
  const { status } = settlement;
  const withoutEmail = settlement.warnings.includes("owner_without_email");

  function done(text: string) {
    setError(null);
    setNotice(text);
    setDialog(null);
    router.refresh();
  }

  function fail(text: string, conflict: boolean) {
    setNotice(null);
    setError(text);
    if (conflict) router.refresh();
  }

  async function run<T>(
    operation: SettlementOperation,
    call: () => Promise<ActionResult<T>>,
    success: (data: T) => string,
  ) {
    setBusy(true);
    setError(null);
    try {
      const result = await call();
      if (result.ok) {
        done(success(result.data));
      } else {
        setDialog(null);
        fail(
          failureText(result.kind, result.code, result.message, operation),
          result.kind === "conflict",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {status === "void" ? (
        <Alert variant="warning">
          <p className="font-semibold">{t.voidedMark}</p>
          <p>{t.voidedText}</p>
        </Alert>
      ) : null}
      {settlement.carriedInto ? (
        <Alert variant="info">
          {t.carriedInto(settlementLabel(settlement.carriedInto.number))}
        </Alert>
      ) : null}
      {status !== "void"
        ? settlement.warnings.map((code) => (
            <Alert key={code} variant="warning">
              {WARNING_TEXTS[code]}
            </Alert>
          ))
        : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      <section aria-labelledby="liq-resumen" className="card space-y-3 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="liq-resumen" className="text-base font-semibold md:text-lg">
            {label}
          </h2>
          <Badge tone={SETTLEMENT_STATUS_TONES[status]}>{SETTLEMENT_STATUS_LABELS[status]}</Badge>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Row label={t.owner}>{settlement.owner.name}</Row>
          <Row label={t.currency}>{settlement.currency}</Row>
          <Row label={t.cutoff}>{formatLocalDay(settlement.cutoffDate)}</Row>
          {settlement.issuedOn ? (
            <Row label={t.issuedOn}>{formatLocalDay(settlement.issuedOn)}</Row>
          ) : null}
          {settlement.paidOn ? (
            <Row label={t.paidOn}>{formatLocalDay(settlement.paidOn)}</Row>
          ) : null}
          {settlement.paidCashAccount ? (
            <Row label={t.paidCash}>{settlement.paidCashAccount.name}</Row>
          ) : null}
          {settlement.paymentReference ? (
            <Row label={t.paymentReference}>{settlement.paymentReference}</Row>
          ) : null}
          {status === "issued" || status === "paid" ? (
            <Row label={t.emailedAt}>
              {settlement.emailedAt
                ? formatInstant(settlement.emailedAt, timeZone)
                : t.emailNotSent}
            </Row>
          ) : null}
        </dl>
        {status === "draft" ? (
          <p className="text-sm text-muted-foreground">{t.previewNote}</p>
        ) : null}
      </section>

      {status === "draft" ? (
        <ExclusionsEditor
          key={settlement.excludedItems.map((item) => item.referenceId).join(",")}
          settlement={settlement}
          onApplied={done}
          onFailure={fail}
        />
      ) : null}

      <SettlementLines settlement={settlement} />
      <SettlementTotals settlement={settlement} />

      <p className="text-xs text-muted-foreground">{t.legend}</p>

      <section aria-label="Acciones" className="flex flex-wrap gap-2">
        {status === "draft" ? (
          <Button type="button" disabled={busy} onClick={() => setDialog("issue")}>
            {SETTLEMENT_MESSAGES.issue.open}
          </Button>
        ) : null}
        {status === "issued" ? (
          <Button type="button" disabled={busy} onClick={() => setDialog("pay")}>
            {settlement.netAmount > 0
              ? SETTLEMENT_MESSAGES.pay.open
              : SETTLEMENT_MESSAGES.pay.openClose}
          </Button>
        ) : null}
        {(status === "issued" || status === "paid") && settlement.number !== null ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                "resend",
                () => resendSettlementEmailAction(settlement.id),
                () => SETTLEMENT_MESSAGES.resend.done,
              )
            }
          >
            {busy ? SETTLEMENT_MESSAGES.resend.working : SETTLEMENT_MESSAGES.resend.open}
          </Button>
        ) : null}
        {settlement.hasPdf && settlement.number !== null ? (
          <SettlementPdfButton settlementId={settlement.id} label={label} />
        ) : null}
        {status === "paid" && role === "owner" && settlement.carriedInto === null ? (
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => setDialog("reverse")}
          >
            {SETTLEMENT_MESSAGES.reverse.open}
          </Button>
        ) : null}
        {status === "draft" || status === "issued" ? (
          <Button type="button" variant="danger" disabled={busy} onClick={() => setDialog("void")}>
            {SETTLEMENT_MESSAGES.void.open}
          </Button>
        ) : null}
      </section>
      {status === "paid" && settlement.carriedInto ? (
        <p className="text-sm text-muted-foreground">
          {SETTLEMENT_MESSAGES.reverse.blockedCarried(
            settlementLabel(settlement.carriedInto.number),
          )}
        </p>
      ) : null}

      <ConfirmDialog
        open={dialog === "issue"}
        title={SETTLEMENT_MESSAGES.issue.title}
        confirmLabel={busy ? SETTLEMENT_MESSAGES.issue.working : SETTLEMENT_MESSAGES.issue.confirm}
        cancelLabel={SETTLEMENT_MESSAGES.issue.cancel}
        pending={busy}
        onConfirm={() =>
          void run(
            "issue",
            () => issueSettlementAction(settlement.id),
            (data) => SETTLEMENT_MESSAGES.issue.done(settlementLabel(data.number)),
          )
        }
        onCancel={() => setDialog(null)}
      >
        <div className="space-y-2">
          <p>{SETTLEMENT_MESSAGES.issue.text(money(settlement.netAmount))}</p>
          {withoutEmail ? <p>{SETTLEMENT_MESSAGES.issue.textNoEmail}</p> : null}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "void"}
        title={SETTLEMENT_MESSAGES.void.title}
        confirmLabel={busy ? SETTLEMENT_MESSAGES.void.working : SETTLEMENT_MESSAGES.void.confirm}
        cancelLabel={SETTLEMENT_MESSAGES.void.cancel}
        danger
        pending={busy}
        onConfirm={() =>
          void run(
            "void",
            () => voidSettlementAction(settlement.id),
            () => SETTLEMENT_MESSAGES.void.done,
          )
        }
        onCancel={() => setDialog(null)}
      >
        {SETTLEMENT_MESSAGES.void.text}
      </ConfirmDialog>

      <PayDialog
        settlement={settlement}
        cashAccounts={cashAccounts}
        today={today}
        open={dialog === "pay"}
        onClose={() => setDialog(null)}
        onDone={done}
      />
      <ReversePaymentDialog
        settlementId={settlement.id}
        open={dialog === "reverse"}
        onClose={() => setDialog(null)}
        onDone={done}
        onConflict={() => router.refresh()}
      />
    </div>
  );
}
