import type { ManagedPropertyDto } from "@smartprop/shared";
import { BASIS_POINTS_TOTAL } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatBp } from "../../shared/lib/money";
import { formatLocalDay } from "../../shared/lib/dates";
import { managedPropertyPath } from "../../shared/routes";
import { PEOPLE_MESSAGES } from "../messages";

/**
 * Filas de G3: inmueble, titulares con su porcentaje y contrato vigente. Un inmueble cuyos porcentajes no suman 100 %
 * se marca (no se puede activar un contrato sobre el).
 */
export function ManagedPropertiesTable({ items }: { items: readonly ManagedPropertyDto[] }) {
  const t = PEOPLE_MESSAGES.properties;
  return (
    <div className="stack-wrap overflow-x-auto card">
      <table className="stack-table w-full min-w-[40rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.property}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.owners}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.contract}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.propertyId} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-3 font-normal">
                <Link
                  href={managedPropertyPath(item.propertyId)}
                  className="inline-flex min-h-11 flex-col justify-center font-medium break-words text-primary underline-offset-2 hover:underline"
                >
                  {item.address}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {[item.propertyType.name, item.locality?.name].filter(Boolean).join(" · ")}
                </span>
              </th>
              <td className="px-3 py-3" data-label={t.columns.owners}>
                {item.owners.length === 0 ? (
                  t.noOwners
                ) : (
                  <ul className="space-y-0.5 text-left md:text-left">
                    {item.owners.map((owner) => (
                      <li key={owner.person.id} className="break-words">
                        {owner.person.name} ·{" "}
                        <span className="tabular-nums">{formatBp(owner.shareBp)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {item.owners.length > 0 && item.totalBp !== BASIS_POINTS_TOTAL ? (
                  <Badge tone="warn" className="mt-1">
                    {t.incomplete}
                  </Badge>
                ) : null}
              </td>
              <td className="px-3 py-3" data-label={t.columns.contract}>
                {item.activeContract ? (
                  <span>
                    {t.contractUntil(
                      item.activeContract.number,
                      formatLocalDay(item.activeContract.endDate),
                    )}
                    <span className="block text-xs text-muted-foreground">
                      {t.lessee(item.activeContract.lessee.name)}
                    </span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t.noContract}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
