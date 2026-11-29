import type { LeasePaymentDto, UserRole } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LATE_FEE_DESTINATION_LABELS } from "@/modules/management/leases/messages";
import { LINE_KIND_LABELS } from "@/modules/management/installments/messages";
import { Fact, Facts } from "@/modules/management/shared/components/facts";
import {
  formatInstantDay,
  formatLocalDay,
  formatPeriod,
} from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import {
  COLLECTION_MESSAGES,
  METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONES,
  REVERSAL_REASON_LABELS,
} from "../messages";
import { ReceiptPdfButton } from "./receipt-pdf-button";
import { ReversePayment } from "./reverse-payment";

const t = COLLECTION_MESSAGES.detail;

export interface PaymentDetailProps {
  payment: LeasePaymentDto;
  role: UserRole;
  timeZone: string;
}

/**
 * Detalle de un cobro: resumen, recibo (con «ANULADO» si el cobro se revirtio), imputacion y reparto a propietarios. El agente
 * no ve honorarios (O-46): la API le devuelve el reparto vacio y aca tampoco se ofrece; la reversa es solo de dueño y admin
 * (la API vuelve a decidir).
 */
export function PaymentDetail({ payment, role, timeZone }: PaymentDetailProps) {
  const money = (amount: number) => formatMoney(amount, payment.currency);
  const voided = payment.status === "reversed";
  const canReverse = role !== "agent" && payment.status === "posted";
  const showShares = role !== "agent" && payment.ownerShares.length > 0;

  return (
    <div className="space-y-4">
      {voided ? (
        <Alert variant="warning">
          <p className="font-semibold">{t.voided}</p>
          <p>{t.voidedText}</p>
        </Alert>
      ) : null}

      <section aria-labelledby="cobro-resumen" className="card space-y-3 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cobro-resumen" className="text-base font-semibold md:text-lg">
            {t.summary}
          </h2>
          <Badge tone={PAYMENT_STATUS_TONES[payment.status]}>
            {PAYMENT_STATUS_LABELS[payment.status]}
          </Badge>
        </div>
        <p className="num-display text-2xl font-bold">{money(payment.amount)}</p>
        <Facts>
          <Fact label={t.contract}>
            {`N.º ${payment.contractNumber} · ${payment.property.address}`}
          </Fact>
          <Fact label={t.lessee}>{payment.lessee.name}</Fact>
          <Fact label={t.method}>{METHOD_LABELS[payment.method]}</Fact>
          <Fact label={t.account}>{payment.cashAccountName}</Fact>
          {payment.reference ? <Fact label={t.reference}>{payment.reference}</Fact> : null}
          <Fact label={t.toCapital}>{money(payment.principalAmount)}</Fact>
          <Fact label={t.toLateFee}>{money(payment.lateFeeAmount)}</Fact>
          {payment.lateFeeAmount > 0 ? (
            <Fact label={t.lateFeeTo}>
              {LATE_FEE_DESTINATION_LABELS[payment.lateFeeDestination]}
            </Fact>
          ) : null}
        </Facts>
      </section>

      <section aria-labelledby="cobro-recibo" className="card space-y-3 p-4 md:p-5">
        <h2 id="cobro-recibo" className="text-base font-semibold md:text-lg">
          {t.receipt}
        </h2>
        {payment.receipt ? (
          <>
            <p className="flex flex-wrap items-center gap-2 text-xl font-bold tabular-nums">
              <span className={payment.receipt.isVoided ? "line-through" : undefined}>
                {payment.receipt.label}
              </span>
              {payment.receipt.isVoided ? <Badge tone="err">{t.voided}</Badge> : null}
            </p>
            <ReceiptPdfButton receiptId={payment.receipt.id} label={payment.receipt.label} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">—</p>
        )}
      </section>

      <section aria-labelledby="cobro-imputacion" className="card space-y-3 p-4 md:p-5">
        <h2 id="cobro-imputacion" className="text-base font-semibold md:text-lg">
          {t.allocations}
        </h2>
        <div className="stack-wrap relative">
          <table className="stack-table w-full border-collapse text-left text-sm">
            <caption className="sr-only">{t.allocations}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.allocationColumns.period}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.allocationColumns.concept}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.allocationColumns.amount}
                </th>
              </tr>
            </thead>
            <tbody>
              {payment.allocations.map((allocation) => (
                <tr key={allocation.id} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-normal">
                    {formatPeriod(allocation.periodMonth)}
                  </th>
                  <td className="px-3 py-2" data-label={t.allocationColumns.concept}>
                    {allocation.lineKind === null
                      ? t.lateFeeConcept
                      : LINE_KIND_LABELS[allocation.lineKind]}
                  </td>
                  <td
                    className="px-3 py-2 whitespace-nowrap tabular-nums md:text-right"
                    data-label={t.allocationColumns.amount}
                  >
                    {money(allocation.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showShares ? (
        <section aria-labelledby="cobro-reparto" className="card space-y-3 p-4 md:p-5">
          <h2 id="cobro-reparto" className="text-base font-semibold md:text-lg">
            {t.shares}
          </h2>
          <div className="stack-wrap relative">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.shares}</caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.sharesColumns.owner}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.sharesColumns.gross}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.sharesColumns.lateFee}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.sharesColumns.fee}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.sharesColumns.net}
                  </th>
                </tr>
              </thead>
              <tbody>
                {payment.ownerShares.map((share) => (
                  <tr key={share.id} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-normal">
                      {share.owner.name}
                    </th>
                    <td
                      className="px-3 py-2 whitespace-nowrap md:text-right"
                      data-label={t.sharesColumns.gross}
                    >
                      {money(share.grossAmount)}
                    </td>
                    <td
                      className="px-3 py-2 whitespace-nowrap md:text-right"
                      data-label={t.sharesColumns.lateFee}
                    >
                      {money(share.lateFeeAmount)}
                    </td>
                    <td
                      className="px-3 py-2 whitespace-nowrap md:text-right"
                      data-label={t.sharesColumns.fee}
                    >
                      {money(share.feeAmount)}
                    </td>
                    <td
                      className="px-3 py-2 font-medium whitespace-nowrap md:text-right"
                      data-label={t.sharesColumns.net}
                    >
                      {money(share.netAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {voided ? (
        <section aria-labelledby="cobro-reversa" className="card space-y-3 p-4 md:p-5">
          <h2 id="cobro-reversa" className="text-base font-semibold md:text-lg">
            {t.reversal}
          </h2>
          <dl className="grid gap-3 sm:grid-cols-2">
            {payment.reversedAt ? (
              <Fact label={t.reversedOn}>{formatInstantDay(payment.reversedAt, timeZone)}</Fact>
            ) : null}
            {payment.reversalReasonCode ? (
              <Fact label={t.reversalReason}>
                {REVERSAL_REASON_LABELS[payment.reversalReasonCode]}
              </Fact>
            ) : null}
            {payment.reversalNote ? (
              <Fact label={t.reversalNote}>{payment.reversalNote}</Fact>
            ) : null}
          </dl>
        </section>
      ) : null}

      {canReverse ? <ReversePayment paymentId={payment.id} /> : null}
    </div>
  );
}

export function paymentTitle(payment: Pick<LeasePaymentDto, "receivedOn">): string {
  return t.title(formatLocalDay(payment.receivedOn));
}
