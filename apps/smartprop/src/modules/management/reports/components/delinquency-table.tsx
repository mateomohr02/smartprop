import Link from "next/link";
import type { DelinquencyRowDto } from "@smartprop/shared";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { REPORT_MESSAGES } from "../messages";

const t = REPORT_MESSAGES.delinquency;

/** Contratos con deuda vencida. En el celular cada fila pasa a tarjeta apilada (`stack-table`): sin scroll horizontal. */
export function DelinquencyTable({ items }: { items: readonly DelinquencyRowDto[] }) {
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.caption}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.contract}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.lessee}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.oldest}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.days}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.capital}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.lateFee}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.total}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.lastPayment}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.contractId} className="border-t border-border">
              <th scope="row" className="px-3 py-3 font-normal">
                <Link
                  href={`${MANAGEMENT_ROUTES.contracts}/${row.contractId}`}
                  aria-label={t.openContract(row.contractNumber)}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2"
                >
                  {t.contractLabel(row.contractNumber)}
                </Link>
                <span className="block break-words text-xs text-muted-foreground">
                  {row.property.address}
                </span>
              </th>
              <td className="px-3 py-3 break-words" data-label={t.columns.lessee}>
                {row.lessee.name}
              </td>
              <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.oldest}>
                {formatLocalDay(row.oldestDueDate)}
              </td>
              <td className="px-3 py-3 whitespace-nowrap md:text-right" data-label={t.columns.days}>
                {row.daysOverdue}
                <span className="text-xs text-muted-foreground">
                  {` · ${t.columns.installments.toLowerCase()}: ${row.overdueInstallments}`}
                </span>
              </td>
              <td
                className="px-3 py-3 whitespace-nowrap md:text-right"
                data-label={t.columns.capital}
              >
                {formatMoney(row.capitalOverdue, row.currency)}
              </td>
              <td
                className="px-3 py-3 whitespace-nowrap md:text-right"
                data-label={t.columns.lateFee}
              >
                {formatMoney(row.lateFeeAccrued, row.currency)}
              </td>
              <td
                className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
                data-label={t.columns.total}
              >
                {formatMoney(row.totalDue, row.currency)}
              </td>
              <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.lastPayment}>
                {row.lastPaymentOn ? formatLocalDay(row.lastPaymentOn) : t.neverPaid}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
