import type { ContactIntent, MetricsOverviewDto } from "@smartprop/shared";
import { formatCount, formatPercent } from "../lib/format";
import { MESSAGES } from "../messages";

const th = "px-3 py-2 font-medium";

/** Intencion de contacto: cantidad y porcentaje por tipo (una tabla, nunca solo color). */
export function ContactIntentTable({ intent }: { intent: ContactIntent }) {
  const t = MESSAGES.report;
  const rows = [
    { key: "whatsapp", label: t.intentRows.whatsapp, count: intent.whatsappClicks },
    { key: "form", label: t.intentRows.form, count: intent.leadSubmits },
    { key: "phone", label: t.intentRows.phone, count: intent.phoneClicks },
    { key: "contact", label: t.intentRows.contact, count: intent.contactClicks },
  ];
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  if (total === 0) return <p className="text-sm text-muted-foreground">{t.intentEmpty}</p>;
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(t.intentTitle)}
      className="relative overflow-x-auto rounded-md border border-border bg-surface"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.intentTitle}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              {t.columnsIntent.type}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.columnsIntent.count}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.columnsIntent.share}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-border">
              <th scope="row" className="px-3 py-2 font-normal">
                {row.label}
              </th>
              <td className="px-3 py-2 text-right">{formatCount(row.count)}</td>
              <td className="px-3 py-2 text-right">{formatPercent(row.count, total) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BlogSummary({ blog }: { blog: MetricsOverviewDto["blog"] }) {
  return (
    <p className="text-sm">
      {MESSAGES.report.blogText(formatCount(blog.postViews), formatCount(blog.postShares))}
    </p>
  );
}

/** Publicaciones mas vistas del rango. El titulo viene de la API: se muestra como texto. */
export function TopListings({ items }: { items: MetricsOverviewDto["topListings"] }) {
  const t = MESSAGES.report;
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{t.topEmpty}</p>;
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(t.topTitle)}
      className="relative overflow-x-auto rounded-md border border-border bg-surface"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.topTitle}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              {t.topColumns.listing}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.topColumns.views}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.listingId} className="border-t border-border">
              <th scope="row" className="px-3 py-2 font-normal break-words">
                {item.title ?? t.untitled}
              </th>
              <td className="px-3 py-2 text-right">{formatCount(item.views)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
