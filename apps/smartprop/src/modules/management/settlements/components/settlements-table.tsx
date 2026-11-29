import { settlementLabel, type SettlementSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { settlementPath } from "../lib/paths";
import {
  SETTLEMENT_MESSAGES,
  SETTLEMENT_STATUS_LABELS,
  SETTLEMENT_STATUS_TONES,
} from "../messages";

const t = SETTLEMENT_MESSAGES.list;

/**
 * Liquidaciones a propietarios. En el celular cada fila pasa a tarjeta apilada (`stack-table`). El neto puede ser negativo
 * (el propietario le debe a la inmobiliaria) y se muestra con su signo.
 */
export function SettlementsTable({ items }: { items: readonly SettlementSummaryDto[] }) {
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.number}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.owner}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.cutoff}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.net}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.email}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const label = settlementLabel(item.number);
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={settlementPath(item.id)}
                    aria-label={t.openDetail(label, item.owner.name)}
                    className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {label}
                  </Link>
                </th>
                <td className="px-3 py-3 break-words" data-label={t.columns.owner}>
                  {item.owner.name}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.cutoff}>
                  {formatLocalDay(item.cutoffDate)}
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap tabular-nums md:text-right"
                  data-label={t.columns.net}
                >
                  {formatMoney(item.netAmount, item.currency)}
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <Badge tone={SETTLEMENT_STATUS_TONES[item.status]}>
                    {SETTLEMENT_STATUS_LABELS[item.status]}
                  </Badge>
                </td>
                <td className="px-3 py-3" data-label={t.columns.email}>
                  {item.status === "issued" || item.status === "paid"
                    ? item.emailedAt
                      ? t.emailSent
                      : t.emailPending
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
