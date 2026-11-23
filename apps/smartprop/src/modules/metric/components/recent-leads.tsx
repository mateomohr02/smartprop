import type { LeadListItemDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { leadPath } from "@/config/routes";
import { originLabel, statusText } from "@/modules/lead/messages";
import { formatAge } from "../lib/format";
import { MESSAGES } from "../messages";

const TONES = {
  new: "ok",
  contacted: "neutral",
  visit_scheduled: "neutral",
  visited: "neutral",
  negotiating: "neutral",
  won: "ok",
  lost: "muted",
} as const;

/** Ultimas consultas de P1 (D6, D35: las 5 mas recientes que el rol puede ver, con antiguedad): contacto, propiedad, origen y estado. Nombre y titulo vienen de la API: se muestran como texto. */
export function RecentLeads({
  items,
  now,
  timeZone,
}: {
  items: readonly LeadListItemDto[];
  now: Date;
  timeZone: string;
}) {
  const t = MESSAGES.home;
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(t.recentTitle)}
      className="relative stack-wrap overflow-x-auto card"
    >
      <table className="stack-table w-full min-w-[32rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.recentTitle}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.contact}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.property}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.origin}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.age}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-t border-border">
              <th scope="row" className="px-3 py-2 font-normal">
                <Link
                  href={leadPath(item.id)}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {item.contact.name}
                </Link>
              </th>
              <td data-label={t.columns.property} className="px-3 py-2 break-words">
                {item.listing?.title ?? t.noListing}
              </td>
              <td data-label={t.columns.origin} className="px-3 py-2">
                {originLabel(item)}
              </td>
              <td data-label={t.columns.status} className="px-3 py-2">
                <Badge tone={TONES[item.status]}>{statusText(item.status, item.lostReason)}</Badge>
              </td>
              <td data-label={t.columns.age} className="px-3 py-2 whitespace-nowrap">
                <time dateTime={item.createdAt} title={item.createdAt}>
                  {formatAge(item.createdAt, now, timeZone)}
                </time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
