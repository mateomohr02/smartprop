import type { ListingListItemDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ROUTES, propertyEditPath } from "@/config/routes";
import { formatMoney } from "../lib/money";
import { CLOSED_LABELS, MESSAGES, OPERATION_LABELS, STATUS_LABELS } from "../messages";
import { ListingActions } from "./listing-actions";

export function statusLabel(item: Pick<ListingListItemDto, "status" | "closedReason">): string {
  if (item.status === "closed" && item.closedReason) return CLOSED_LABELS[item.closedReason];
  return STATUS_LABELS[item.status];
}

const TONES = { draft: "muted", published: "ok", paused: "warn", closed: "muted" } as const;

export interface ListingsTableProps {
  items: readonly ListingListItemDto[];
  role: UserRole;
  /**
   * "Visitas 30d" por publicacion, ya formateadas (ver `lib/listing-views`). `null` si las metricas no se pudieron
   * cargar: la columna sigue, con "—", y la tabla no se rompe.
   */
  views?: Readonly<Record<string, string>> | null;
}

/**
 * Filas de P2: una por publicacion. "Leads" enlaza al listado de P4 filtrado por esa publicacion (M5-05); el
 * numero de leads no esta en `ListingListItemDto` (pedido de contrato). "Visitas 30d" sale del resumen de metricas.
 */
export function ListingsTable({ items, role, views = null }: ListingsTableProps) {
  const columns = MESSAGES.list.columns;
  return (
    <div className="relative overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[54rem] border-collapse text-left text-sm">
        <caption className="sr-only">{MESSAGES.list.title}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.property}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.operation}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.price}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.status}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.views30d}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {columns.leads}
            </th>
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
                        href={propertyEditPath(item.propertyId, { listing: item.id })}
                        className="font-medium text-primary underline-offset-2 hover:underline"
                      >
                        {title}
                      </Link>
                      {item.isFeatured ? (
                        <span className="ml-1" title={MESSAGES.list.featured}>
                          <span aria-hidden="true">⭐</span>
                          <span className="sr-only">{MESSAGES.list.featured}</span>
                        </span>
                      ) : null}
                      {item.locality ? (
                        <p className="text-xs text-muted-foreground">{item.locality.name}</p>
                      ) : null}
                    </div>
                  </div>
                </th>
                <td className="px-3 py-3">{OPERATION_LABELS[item.operation]}</td>
                <td className="px-3 py-3 whitespace-nowrap">
                  {formatMoney(item.priceAmount, item.priceCurrency, item.priceVisible)}
                </td>
                <td className="px-3 py-3">
                  <Badge tone={TONES[item.status]}>{statusLabel(item)}</Badge>
                  {item.status === "closed" && item.daysOnMarket !== null ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {MESSAGES.list.daysOnMarket(item.daysOnMarket)}
                    </p>
                  ) : null}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-column="views30d">
                  {views?.[item.id] ?? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">{MESSAGES.list.viewsNone}</span>
                    </>
                  )}
                </td>
                <td className="px-3 py-3">
                  {item.status === "draft" ? (
                    <span aria-hidden="true">—</span>
                  ) : (
                    <Link
                      href={`${ROUTES.leads}?publicacion=${item.id}`}
                      aria-label={MESSAGES.list.leadsLinkFor(title)}
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      {MESSAGES.list.leadsLink}
                    </Link>
                  )}
                </td>
                <td className="px-3 py-3">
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
