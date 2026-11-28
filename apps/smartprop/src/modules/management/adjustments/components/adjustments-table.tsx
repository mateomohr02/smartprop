import type { RentAdjustmentSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { adjustmentPath } from "@/modules/management/shared/routes";
import { MESSAGES, STATUS_LABELS, STATUS_TONES } from "../messages";

export interface AdjustmentsTableProps {
  items: readonly RentAdjustmentSummaryDto[];
}

/** Filas de G7. En el celular cada fila pasa a tarjeta apilada (`stack-table`): nunca scroll horizontal. */
export function AdjustmentsTable({ items }: AdjustmentsTableProps) {
  const t = MESSAGES.list;
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.property}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.lessee}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.period}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.amount}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-3 font-normal">
                <Link
                  href={adjustmentPath(item.id)}
                  aria-label={t.open(item.property.address)}
                  className="inline-flex min-h-11 items-center font-medium break-words text-primary underline-offset-2 hover:underline"
                >
                  {item.property.address}
                </Link>
                <p className="text-xs text-muted-foreground">{`Contrato N.º ${item.contractNumber}`}</p>
              </th>
              <td className="px-3 py-3 break-words" data-label={t.columns.lessee}>
                {item.lessee.name}
              </td>
              <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.period}>
                {formatPeriod(item.effectivePeriod)}
              </td>
              <td className="px-3 py-3" data-label={t.columns.amount}>
                <span className="whitespace-nowrap">
                  {formatMoney(item.previousAmount, item.currency)}
                  {" → "}
                  {item.newAmount === null ? (
                    <span className="text-muted-foreground">{t.noNewAmount}</span>
                  ) : (
                    formatMoney(item.newAmount, item.currency)
                  )}
                </span>
              </td>
              <td className="px-3 py-3" data-label={t.columns.status}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={STATUS_TONES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
                  {item.blocksInstallment ? <Badge tone="err">{t.blocks}</Badge> : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
