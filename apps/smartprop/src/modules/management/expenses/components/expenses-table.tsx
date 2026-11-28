import type { ExpenseSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { expensePath } from "../lib/paths";
import {
  CATEGORY_LABELS,
  CHARGED_TO_LABELS,
  EXPENSE_MESSAGES,
  STATUS_LABELS,
  STATUS_TONES,
} from "../messages";

const t = EXPENSE_MESSAGES.list;

/**
 * Gastos registrados. En el celular cada fila pasa a tarjeta apilada (`stack-table`): nunca scroll horizontal. Un gasto
 * anulado se muestra tachado y con su estado: no se oculta.
 */
export function ExpensesTable({ items }: { items: readonly ExpenseSummaryDto[] }) {
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.date}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.concept}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.chargedTo}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.detail}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.amount}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const day = formatLocalDay(item.incurredOn);
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={expensePath(item.id)}
                    aria-label={t.openDetail(day, item.description)}
                    className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {day}
                  </Link>
                </th>
                <td className="px-3 py-3" data-label={t.columns.concept}>
                  <p
                    className={item.status === "void" ? "break-words line-through" : "break-words"}
                  >
                    {item.description}
                  </p>
                  <p className="text-xs text-muted-foreground">{CATEGORY_LABELS[item.category]}</p>
                </td>
                <td className="px-3 py-3" data-label={t.columns.chargedTo}>
                  {CHARGED_TO_LABELS[item.chargedTo]}
                </td>
                <td className="px-3 py-3" data-label={t.columns.detail}>
                  <p className="break-words">{item.property?.address ?? t.noProperty}</p>
                  {item.supplier ? (
                    <p className="text-xs break-words text-muted-foreground">
                      {item.supplier.name}
                    </p>
                  ) : null}
                </td>
                <td
                  className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
                  data-label={t.columns.amount}
                >
                  {formatMoney(item.amount, item.currency)}
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <Badge tone={STATUS_TONES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
