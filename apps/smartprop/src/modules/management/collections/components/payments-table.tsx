import type { LeasePaymentSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { paymentPath } from "../lib/paths";
import {
  COLLECTION_MESSAGES,
  METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONES,
} from "../messages";

export interface PaymentsTableProps {
  items: readonly LeasePaymentSummaryDto[];
  /** En la pestaña de un contrato la columna «Contrato» sobra. */
  showContract?: boolean;
}

const t = COLLECTION_MESSAGES.list;

/**
 * Cobros registrados. En el celular cada fila pasa a tarjeta apilada (`stack-table`). Un cobro revertido muestra su
 * recibo como «ANULADO»: el numero se conserva y no se reutiliza.
 */
export function PaymentsTable({ items, showContract = true }: PaymentsTableProps) {
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.date}
            </th>
            {showContract ? (
              <th scope="col" className="px-3 py-2 font-medium">
                {t.columns.contract}
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.amount}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.method}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.receipt}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const day = formatLocalDay(item.receivedOn);
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={paymentPath(item.id)}
                    aria-label={t.openDetail(day, item.contractNumber)}
                    className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {day}
                  </Link>
                </th>
                {showContract ? (
                  <td className="px-3 py-3" data-label={t.columns.contract} data-title="true">
                    <p className="font-medium">{`N.º ${item.contractNumber}`}</p>
                    <p className="text-xs break-words text-muted-foreground">
                      {`${item.property.address} · ${item.lessee.name}`}
                    </p>
                  </td>
                ) : null}
                <td
                  className="px-3 py-3 whitespace-nowrap md:text-right"
                  data-label={t.columns.amount}
                >
                  {formatMoney(item.amount, item.currency)}
                  {item.lateFeeAmount > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {`${COLLECTION_MESSAGES.preview.lateFeeLine} ${formatMoney(item.lateFeeAmount, item.currency)}`}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-3" data-label={t.columns.method}>
                  {METHOD_LABELS[item.method]}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.receipt}>
                  {item.receipt ? (
                    <span className={item.receipt.isVoided ? "line-through" : undefined}>
                      {item.receipt.label}
                    </span>
                  ) : (
                    "—"
                  )}
                  {item.receipt?.isVoided ? (
                    <p className="text-xs font-semibold text-err">
                      {COLLECTION_MESSAGES.detail.voided}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <Badge tone={PAYMENT_STATUS_TONES[item.status]}>
                    {PAYMENT_STATUS_LABELS[item.status]}
                  </Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
