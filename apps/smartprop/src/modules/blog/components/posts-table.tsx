import type { PostListItemDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ColumnHeader, type ColumnSpec } from "@/components/ui/table-controls";
import { blogEditPath } from "@/config/routes";
import { formatDate } from "@/modules/lead/lib/datetime";
import { formatCount } from "@/modules/metric/lib/format";
import { LOCALE_LABELS, MESSAGES, POST_STATUS_LABELS } from "../messages";
import { POST_HEADER_COLUMNS } from "../lib/table-columns";
import type { PostMetricsRow } from "../types/metrics";

const TONES = { draft: "muted", published: "ok", archived: "muted" } as const;

export interface PostsTableProps {
  items: readonly PostListItemDto[];
  /** Metricas por nota (`postId` -> fila). `null` = no se pudieron cargar: las columnas muestran "—", nunca 0. */
  metrics: ReadonlyMap<string, PostMetricsRow> | null;
  timeZone: string;
  /** D40: columnas con orden y filtro (`postColumns`). */
  columns?: readonly ColumnSpec[];
}

/**
 * Lista de notas. Lecturas, interacciones y compartidos vienen de `GET /metrics/posts` (ultimos 30 dias, resumen
 * diario): una nota sin eventos en el periodo muestra 0 solo si las metricas cargaron; si no cargaron, "—".
 */
export function PostsTable({ items, metrics, timeZone, columns = [] }: PostsTableProps) {
  const t = MESSAGES.list;
  const count = (value: number | undefined) =>
    metrics === null ? t.noMetrics : formatCount(value ?? 0);
  return (
    <div className="relative stack-wrap overflow-x-auto card">
      <table className="stack-table w-full min-w-[52rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.tableCaption}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            {POST_HEADER_COLUMNS.map((name) => {
              const spec = columns.find((c) => c.name === name);
              const plain = {
                title: t.columns.title,
                status: t.columns.status,
                locale: t.columns.locales,
                updatedAt: t.columns.updatedAt,
              }[name];
              return spec ? (
                <ColumnHeader key={name} table="post" spec={spec} />
              ) : (
                <th key={name} scope="col" className="px-3 py-2 font-medium">
                  {plain}
                </th>
              );
            })}
            {[t.columns.views, t.columns.interactions, t.columns.shares].map((label) => (
              <th key={label} scope="col" className="px-3 py-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((post) => {
            const row = metrics?.get(post.id);
            const title = post.title ?? t.untitled;
            return (
              <tr key={post.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={blogEditPath(post.id)}
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    {title}
                  </Link>
                </th>
                <td data-label={t.columns.status} className="px-3 py-3">
                  <Badge tone={TONES[post.status]}>{POST_STATUS_LABELS[post.status]}</Badge>
                </td>
                <td data-label={t.columns.locales} className="px-3 py-3">
                  <ul className="flex flex-wrap gap-1">
                    {post.locales.map((entry) => (
                      <li key={entry.locale}>
                        <Badge tone={entry.status === "approved" ? "ok" : "muted"}>
                          {LOCALE_LABELS[entry.locale]}
                          {entry.status === "approved" ? "" : " (borrador)"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </td>
                <td data-label={t.columns.updatedAt} className="px-3 py-3 whitespace-nowrap">
                  {formatDate(post.updatedAt, timeZone)}
                </td>
                <td data-label={t.columns.views} className="px-3 py-3">
                  {count(row?.views)}
                </td>
                <td data-label={t.columns.interactions} className="px-3 py-3">
                  {count(row?.interactions)}
                </td>
                <td data-label={t.columns.shares} className="px-3 py-3">
                  {count(row?.shares)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
