import type { LeaseContractSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { leasePath } from "../lib/paths";
import { INDEX_LABELS, MESSAGES, STATUS_LABELS, STATUS_TONES } from "../messages";

export interface LeasesTableProps {
  items: readonly LeaseContractSummaryDto[];
}

/** Filas de G4. En el celular cada fila pasa a tarjeta apilada (clase `stack-table`): nunca scroll horizontal. */
export function LeasesTable({ items }: LeasesTableProps) {
  const columns = MESSAGES.list.columns;
  return (
    <div className="stack-wrap relative overflow-x-auto card">
      <table className="stack-table w-full min-w-[46rem] border-collapse text-left text-sm">
        <caption className="sr-only">{MESSAGES.list.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.property}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.lessee}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.term}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.rent}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-3 font-normal">
                <Link
                  href={leasePath(item.id)}
                  className="font-medium break-words text-primary underline-offset-2 hover:underline"
                >
                  {item.property.address}
                </Link>
                <p className="text-xs text-muted-foreground">{`Contrato N.º ${item.number}`}</p>
              </th>
              <td className="px-3 py-3 break-words" data-label={columns.lessee}>
                {item.lessee.name}
              </td>
              <td className="px-3 py-3 whitespace-nowrap" data-label={columns.term}>
                {formatLocalDay(item.startDate)} {MESSAGES.list.until}{" "}
                {formatLocalDay(item.terminatedOn ?? item.endDate)}
              </td>
              <td className="px-3 py-3" data-label={columns.rent}>
                <span className="whitespace-nowrap">
                  {formatMoney(item.currentRentAmount, item.currency)}
                </span>
                <p className="text-xs text-muted-foreground">{INDEX_LABELS[item.indexType]}</p>
              </td>
              <td className="px-3 py-3" data-label={columns.status}>
                <Badge tone={STATUS_TONES[item.status]}>{STATUS_LABELS[item.status]}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
