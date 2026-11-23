import type { LeadListItemDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ColumnHeader, type ColumnSpec } from "@/components/ui/table-controls";
import { leadPath } from "@/config/routes";
import { formatDateTime } from "../lib/datetime";
import type { LEAD_HEADER_COLUMNS } from "../lib/table-columns";
import { MESSAGES, originLabel, statusText } from "../messages";

const TONES = {
  new: "ok",
  contacted: "neutral",
  visit_scheduled: "neutral",
  visited: "neutral",
  negotiating: "neutral",
  won: "ok",
  lost: "muted",
} as const;

export interface LeadsTableProps {
  items: readonly LeadListItemDto[];
  /** `Tenant.timezone`: las fechas se muestran en la zona de la inmobiliaria. */
  timeZone: string;
  /** D40: columnas con orden y filtro (`leadColumns`). */
  columns?: readonly ColumnSpec[];
}

/**
 * Filas de P4. La lista no trae email ni telefono (`LeadListItemDto`): solo el nombre; el resto esta en el
 * detalle. El punto de "no leido" lleva su texto para lectores de pantalla.
 */
export function LeadsTable({ items, timeZone, columns: specs = [] }: LeadsTableProps) {
  const columns = MESSAGES.list.columns;
  const header = (name: (typeof LEAD_HEADER_COLUMNS)[number], plain: string) => {
    const spec = specs.find((c) => c.name === name);
    return spec ? (
      <ColumnHeader key={name} table="lead" spec={spec} />
    ) : (
      <th key={name} scope="col" className="px-3 py-2 font-medium">
        {plain}
      </th>
    );
  };
  return (
    <div className="stack-wrap overflow-x-auto card">
      <table className="stack-table w-full min-w-[46rem] border-collapse text-left text-sm">
        <caption className="sr-only">{MESSAGES.list.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="w-8 px-3 py-2 font-medium">
              <span className="sr-only">{columns.unseen}</span>
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.contact}
            </th>
            {header("listing", columns.property)}
            {header("source", columns.origin)}
            {header("assignedUser", columns.assigned)}
            {header("status", columns.status)}
            {header("createdAt", columns.received)}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const unseen = item.seenAt === null;
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <td className="px-3 py-3">
                  {unseen ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="inline-block size-2.5 rounded-full bg-primary"
                      />
                      <span className="sr-only">{MESSAGES.list.unseenMark}</span>
                    </>
                  ) : null}
                </td>
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={leadPath(item.id)}
                    className={`text-primary underline-offset-2 hover:underline ${unseen ? "font-semibold" : "font-medium"}`}
                  >
                    {item.contact.name}
                  </Link>
                </th>
                <td className="px-3 py-3" data-label={columns.property}>
                  {item.listing?.title ?? MESSAGES.list.noListing}
                </td>
                <td className="px-3 py-3" data-label={columns.origin}>
                  {originLabel(item)}
                </td>
                <td className="px-3 py-3" data-label={columns.assigned}>
                  {item.assignedUser?.name ?? MESSAGES.list.noAssignee}
                </td>
                <td className="px-3 py-3" data-label={columns.status}>
                  <Badge tone={TONES[item.status]}>
                    {statusText(item.status, item.lostReason)}
                  </Badge>
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-label={columns.received}>
                  <time dateTime={item.createdAt}>{formatDateTime(item.createdAt, timeZone)}</time>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
