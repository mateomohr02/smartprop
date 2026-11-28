import type { InstallmentSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { installmentPath } from "@/modules/management/shared/routes";
import { MESSAGES, REVIEW_REASON_TEXTS, STATUS_LABELS, STATUS_TONES } from "../messages";

export interface InstallmentsTableProps {
  leaseId: string;
  items: readonly InstallmentSummaryDto[];
}

/** Cuotas de un contrato. En el celular cada fila pasa a tarjeta apilada (`stack-table`): nunca scroll horizontal. */
export function InstallmentsTable({ leaseId, items }: InstallmentsTableProps) {
  const t = MESSAGES.list;
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.period}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.dueDate}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.total}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.balance}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const period = formatPeriod(item.periodMonth);
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={installmentPath(leaseId, item.id)}
                    aria-label={t.openDetail(period)}
                    className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {period}
                  </Link>
                </th>
                <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.dueDate}>
                  {formatLocalDay(item.dueDate)}
                </td>
                <td className="px-3 py-3" data-label={t.columns.total}>
                  <span className="whitespace-nowrap">
                    {formatMoney(item.totalAmount, item.currency)}
                  </span>
                  {item.status === "draft" ? (
                    <p className="text-xs text-muted-foreground">Provisorio</p>
                  ) : null}
                </td>
                <td className="px-3 py-3" data-label={t.columns.balance}>
                  <span className="whitespace-nowrap">
                    {item.status === "draft" || item.status === "void"
                      ? "—"
                      : formatMoney(item.balanceAmount, item.currency)}
                  </span>
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS_TONES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
                    {item.isOverdue ? (
                      <Badge tone="err">{t.overdue(item.daysOverdue)}</Badge>
                    ) : null}
                  </div>
                  {item.status === "draft" && item.reviewReason ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {REVIEW_REASON_TEXTS[item.reviewReason].label}
                    </p>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
