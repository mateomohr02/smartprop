import type { ListingListItemDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ColumnHeader, type ColumnSpec } from "@/components/ui/table-controls";
import { ROUTES, propertyPath } from "@/config/routes";
import { formatCount } from "@/modules/metric/lib/format";
import { formatMoney } from "../lib/money";
import { LISTING_HEADER_COLUMNS } from "../lib/table-columns";
import { CLOSED_LABELS, MESSAGES, OPERATION_LABELS, STATUS_LABELS } from "../messages";
import { ListingActions } from "./listing-actions";

export function statusLabel(item: Pick<ListingListItemDto, "status" | "closedReason">): string {
  if (item.status === "closed" && item.closedReason) return CLOSED_LABELS[item.closedReason];
  return STATUS_LABELS[item.status];
}

const PLAIN_LABELS = {
  title: MESSAGES.list.columns.property,
  operation: MESSAGES.list.columns.operation,
  price: MESSAGES.list.columns.price,
  status: MESSAGES.list.columns.status,
  visits30d: MESSAGES.list.columns.views30d,
  leadCount: MESSAGES.list.columns.leads,
} as const;

const TONES = { draft: "muted", published: "ok", paused: "warn", closed: "muted" } as const;

export interface ListingsTableProps {
  items: readonly ListingListItemDto[];
  role: UserRole;
  /** D40: columnas con orden y filtro (`listingColumns`). */
  columns?: readonly ColumnSpec[];
}

/**
 * Filas de P2: una por publicacion. "Leads" (`leadCount`) y "Visitas 30d" (`visits30d`) vienen en cada item de la API,
 * con el numero exacto; `null` (o ausente) se muestra como "—", nunca como 0. El numero de leads enlaza al listado de P4
 * filtrado por esa publicacion.
 */
export function ListingsTable({ items, role, columns: specs = [] }: ListingsTableProps) {
  const columns = MESSAGES.list.columns;
  return (
    <div className="stack-wrap relative overflow-x-auto card">
      <table className="stack-table w-full min-w-[46rem] border-collapse text-left text-sm">
        <caption className="sr-only">{MESSAGES.list.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            {LISTING_HEADER_COLUMNS.map((name) => {
              const spec = specs.find((c) => c.name === name);
              return spec ? (
                <ColumnHeader key={name} table="listing" spec={spec} />
              ) : (
                <th key={name} scope="col" className="px-3 py-2 font-medium">
                  {PLAIN_LABELS[name]}
                </th>
              );
            })}
            <th scope="col" className="px-3 py-2 font-medium">
              {MESSAGES.list.actionsHeader}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const title = item.title ?? MESSAGES.list.untitled;
            return (
              <tr key={item.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <div className="flex items-start gap-3">
                    {item.coverThumbnailUrl ? (
                      // Las fotos salen del CDN de Cloudinary; el alt de la portada lo edita la persona en P3.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.coverThumbnailUrl}
                        alt=""
                        width={56}
                        height={42}
                        loading="lazy"
                        className="h-[42px] w-14 shrink-0 rounded object-cover"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <Link
                        href={propertyPath(item.propertyId, { listing: item.id })}
                        className="font-medium text-primary underline-offset-2 hover:underline"
                      >
                        {title}
                      </Link>
                      {item.isFeatured ? (
                        <span className="ml-1" title={MESSAGES.list.featured}>
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 24 24"
                            className="inline size-4 align-text-bottom fill-warn text-warn"
                          >
                            <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
                          </svg>
                          <span className="sr-only">{MESSAGES.list.featured}</span>
                        </span>
                      ) : null}
                      {item.locality ? (
                        <p className="text-xs text-muted-foreground">{item.locality.name}</p>
                      ) : null}
                    </div>
                  </div>
                </th>
                <td className="px-3 py-3" data-label={columns.operation}>
                  {OPERATION_LABELS[item.operation]}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-label={columns.price}>
                  {formatMoney(item.priceAmount, item.priceCurrency, item.priceVisible)}
                </td>
                <td className="px-3 py-3" data-label={columns.status}>
                  <Badge tone={TONES[item.status]}>{statusLabel(item)}</Badge>
                  {item.status === "closed" && item.daysOnMarket !== null ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {MESSAGES.list.daysOnMarket(item.daysOnMarket)}
                    </p>
                  ) : null}
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap"
                  data-column="views30d"
                  data-label={columns.views30d}
                >
                  {item.visits30d === null || item.visits30d === undefined ? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">{MESSAGES.list.viewsNone}</span>
                    </>
                  ) : (
                    formatCount(item.visits30d)
                  )}
                </td>
                <td
                  className="px-3 py-3 whitespace-nowrap"
                  data-column="leads"
                  data-label={columns.leads}
                >
                  {item.leadCount === null ||
                  item.leadCount === undefined ||
                  (item.status === "draft" && item.leadCount === 0) ? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">{MESSAGES.list.leadsNone}</span>
                    </>
                  ) : (
                    <Link
                      href={`${ROUTES.leads}?publicacion=${item.id}`}
                      aria-label={MESSAGES.list.leadsLinkFor(title, item.leadCount)}
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      {formatCount(item.leadCount)}
                    </Link>
                  )}
                </td>
                <td className="px-3 py-3" data-label="">
                  <ListingActions
                    role={role}
                    showEditAndDuplicate
                    listing={{
                      id: item.id,
                      propertyId: item.propertyId,
                      operation: item.operation,
                      status: item.status,
                      title,
                    }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
