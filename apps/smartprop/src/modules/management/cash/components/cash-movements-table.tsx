import type { LedgerLineDto } from "@smartprop/shared";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { CASH_MESSAGES, TRANSACTION_KIND_LABELS } from "../messages";

const t = CASH_MESSAGES.movements;

export interface CashMovementsTableProps {
  items: readonly LedgerLineDto[];
  caption: string;
}

/**
 * Movimientos de una caja (G10). La caja es una cuenta de activo: un debito es plata que entra y un credito, plata que
 * sale. En el celular cada fila pasa a tarjeta apilada (`stack-table`): nunca scroll horizontal.
 */
export function CashMovementsTable({ items, caption }: CashMovementsTableProps) {
  return (
    <div className="stack-wrap relative card">
      <table className="stack-table w-full border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.date}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.concept}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.in}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.out}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((line) => {
            const amount = formatMoney(line.amount, line.currency);
            return (
              <tr key={`${line.transactionId}-${line.lineNo}`} className="border-t border-border">
                <th scope="row" className="px-3 py-3 font-normal whitespace-nowrap">
                  {formatLocalDay(line.occurredOn)}
                </th>
                <td className="px-3 py-3 break-words" data-label={t.columns.concept}>
                  {TRANSACTION_KIND_LABELS[line.kind]}
                </td>
                <td className="px-3 py-3 whitespace-nowrap md:text-right" data-label={t.columns.in}>
                  {line.direction === "debit" ? amount : ""}
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap md:text-right"
                  data-label={t.columns.out}
                >
                  {line.direction === "credit" ? amount : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
