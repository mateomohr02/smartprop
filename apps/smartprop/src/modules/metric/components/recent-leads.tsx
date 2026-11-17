import type { LeadListItemDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { leadPath } from "@/config/routes";
import { originLabel, statusText } from "@/modules/lead/messages";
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

/** Ultimas consultas de P1 (D6): contacto, propiedad, origen y estado. Nombre y titulo vienen de la API: se muestran como texto. */
export function RecentLeads({ items }: { items: readonly LeadListItemDto[] }) {
  const t = MESSAGES.home;
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(t.recentTitle)}
      className="relative stack-wrap bg-surface overflow-x-auto rounded-md border border-border"
    >
      <table className="stack-table w-full min-w-[32rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.recentTitle}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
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
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
