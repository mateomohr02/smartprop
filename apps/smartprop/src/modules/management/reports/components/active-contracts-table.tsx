import Link from "next/link";
import type { ActiveContractRowDto } from "@smartprop/shared";
import { INDEX_LABELS } from "@/modules/management/leases/messages";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatBp, formatMoney } from "@/modules/management/shared/lib/money";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { REPORT_MESSAGES } from "../messages";

const t = REPORT_MESSAGES.contracts;

/** Contratos vigentes. En el celular cada fila pasa a tarjeta apilada (`stack-table`): sin scroll horizontal. */
export function ActiveContractsTable({ items }: { items: readonly ActiveContractRowDto[] }) {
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
              {t.columns.owners}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.term}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.rent}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.index}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.columns.fee}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.contractId} className="border-t border-border">
              <th scope="row" className="px-3 py-3 font-normal">
                <Link
                  href={`${MANAGEMENT_ROUTES.contracts}/${row.contractId}`}
                  aria-label={REPORT_MESSAGES.delinquency.openContract(row.contractNumber)}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2"
                >
                  {REPORT_MESSAGES.delinquency.contractLabel(row.contractNumber)}
                </Link>
                <span className="block break-words text-xs text-muted-foreground">
                  {row.property.address}
                </span>
              </th>
              <td className="px-3 py-3 break-words" data-label={t.columns.lessee}>
                {row.lessee.name}
              </td>
              <td className="px-3 py-3 break-words" data-label={t.columns.owners}>
                {row.owners.length === 0
                  ? "—"
                  : row.owners
                      .map((owner) => `${owner.person.name} (${formatBp(owner.shareBp)})`)
                      .join(" · ")}
              </td>
              <td className="px-3 py-3" data-label={t.columns.term}>
                {t.termLine(formatLocalDay(row.startDate), formatLocalDay(row.endDate))}
              </td>
              <td
                className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
                data-label={t.columns.rent}
              >
                {formatMoney(row.currentRentAmount, row.currency)}
              </td>
              <td className="px-3 py-3" data-label={t.columns.index}>
                {INDEX_LABELS[row.indexType]}
              </td>
              <td className="px-3 py-3 whitespace-nowrap md:text-right" data-label={t.columns.fee}>
                {formatBp(row.adminFeeBp)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
