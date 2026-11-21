import type { UnmetDemandDto } from "@smartprop/shared";
import Link from "next/link";
import { formatCount } from "../lib/format";
import { isMissing } from "../lib/labels";
import { unmetParts, unmetSummary } from "../lib/unmet";
import { MESSAGES } from "../messages";

/** Top 5 de P1: lo que la gente busca y no encuentra. */
export function UnmetTopList({ unmet }: { unmet: UnmetDemandDto }) {
  const t = MESSAGES.home;
  if (unmet.items.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.unmetEmpty}</p>;
  }
  return (
    <ol className="divide-y divide-border text-sm">
      {unmet.items.slice(0, 5).map((item, index) => (
        <li key={index} className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
          <span className="min-w-0 break-words">{unmetSummary(item)}</span>
          <span className="sr-only">:</span>
          <strong className="num shrink-0 rounded-full bg-primary-soft px-2.5 py-1 text-xs text-primary">
            {formatCount(item.zeroResults)}
          </strong>
        </li>
      ))}
    </ol>
  );
}

/** Detalle de P6: una fila por combinacion. Con el plan basico es solo el top, sin paginas. */
export function UnmetTable({
  unmet,
  pageHref,
}: {
  unmet: UnmetDemandDto;
  /** Arma el link a una pagina del detalle (solo con el plan completo). */
  pageHref: (page: number) => string;
}) {
  const t = MESSAGES.report;
  if (unmet.items.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.unmetEmpty}</p>;
  }
  const totalPages = Math.max(1, Math.ceil(unmet.total / unmet.pageSize));
  const cols = t.unmetColumns;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {t.unmetTotal(unmet.total)}.{" "}
        {unmet.isLimited && unmet.limit !== null ? t.unmetLimited(unmet.limit) : null}
      </p>
      <div
        role="region"
        tabIndex={0}
        aria-label={MESSAGES.shared.tableOf(t.unmetTitle)}
        className="relative stack-wrap overflow-x-auto card"
      >
        <table className="stack-table w-full min-w-[40rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.unmetTitle}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {cols.operation}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {cols.type}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {cols.zone}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {cols.bedrooms}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {cols.price}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {cols.searches}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {cols.zero}
              </th>
            </tr>
          </thead>
          <tbody>
            {unmet.items.map((item, index) => {
              const parts = unmetParts(item);
              return (
                <tr key={index} className="border-t border-border">
                  <td
                    data-label={cols.operation}
                    data-empty={item.operation === null}
                    className="px-3 py-2"
                  >
                    {parts.operation}
                  </td>
                  <td
                    data-label={cols.type}
                    data-empty={isMissing(item.propertyType)}
                    className="px-3 py-2"
                  >
                    {parts.type}
                  </td>
                  <td
                    data-label={cols.zone}
                    data-empty={isMissing(item.location)}
                    className="px-3 py-2"
                  >
                    {parts.zone}
                  </td>
                  <td
                    data-label={cols.bedrooms}
                    data-empty={item.bedrooms === "any"}
                    className="px-3 py-2"
                  >
                    {parts.bedrooms}
                  </td>
                  <td
                    data-label={cols.price}
                    data-empty={isMissing(item.price)}
                    className="px-3 py-2"
                  >
                    {parts.price}
                  </td>
                  <td data-label={cols.searches} className="px-3 py-2 text-right">
                    {formatCount(item.searches)}
                  </td>
                  <td data-label={cols.zero} className="px-3 py-2 text-right font-medium">
                    {formatCount(item.zeroResults)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!unmet.isLimited && totalPages > 1 ? (
        <nav
          aria-label={t.unmetTitle}
          className="flex flex-wrap items-center justify-between gap-2 text-sm"
        >
          <p>{t.page(unmet.page, totalPages)}</p>
          <div className="flex gap-3">
            {unmet.page > 1 ? (
              <Link
                href={pageHref(unmet.page - 1)}
                className="text-primary underline underline-offset-2"
              >
                {t.pagePrev}
              </Link>
            ) : null}
            {unmet.page < totalPages ? (
              <Link
                href={pageHref(unmet.page + 1)}
                className="text-primary underline underline-offset-2"
              >
                {t.pageNext}
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
