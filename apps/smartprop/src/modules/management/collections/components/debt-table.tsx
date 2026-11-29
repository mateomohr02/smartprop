import type { ContractDebtDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { COLLECTION_MESSAGES } from "../messages";

export interface DebtTableProps {
  debt: ContractDebtDto;
}

const t = COLLECTION_MESSAGES.debt;

/**
 * Deuda del contrato a la fecha de la consulta: una fila por cuota con algo para cobrar (las mas viejas primero), con
 * el capital, los punitorios devengados y el total. En el celular cada fila pasa a tarjeta apilada (`stack-table`).
 */
export function DebtTable({ debt }: DebtTableProps) {
  const money = (amount: number) => formatMoney(amount, debt.currency);
  return (
    <section aria-label={t.caption} className="space-y-3">
      <div className="stack-wrap relative card">
        <table className="stack-table w-full border-collapse text-left text-sm">
          <caption className="sr-only">{`${t.caption}. ${t.asOf(formatLocalDay(debt.asOf))}`}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t.columns.period}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t.columns.dueDate}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t.columns.status}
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
            </tr>
          </thead>
          <tbody>
            {debt.installments.map((item) => (
              <tr key={item.installmentId} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-medium">
                  {formatPeriod(item.periodMonth)}
                </th>
                <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.dueDate}>
                  {formatLocalDay(item.dueDate)}
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.daysOverdue > 0 ? (
                      <Badge tone="err">{t.overdue(item.daysOverdue)}</Badge>
                    ) : (
                      <Badge tone="neutral">{t.upcoming}</Badge>
                    )}
                    {item.status === "partial" ? <Badge tone="warn">{t.partial}</Badge> : null}
                  </div>
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap md:text-right"
                  data-label={t.columns.capital}
                >
                  {money(item.capitalPending)}
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap md:text-right"
                  data-label={t.columns.lateFee}
                >
                  {money(item.lateFeeDue)}
                </td>
                <td
                  className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
                  data-label={t.columns.total}
                >
                  {money(item.totalDue)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="card grid gap-3 p-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t.capitalTotal}</dt>
          <dd className="font-medium tabular-nums">{money(debt.capitalPending)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.lateFeeTotal}</dt>
          <dd className="font-medium tabular-nums">{money(debt.lateFeeDue)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.grandTotal}</dt>
          <dd className="text-lg font-bold tabular-nums">{money(debt.totalDue)}</dd>
        </div>
      </dl>
    </section>
  );
}
