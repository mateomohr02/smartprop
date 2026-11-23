import { LISTING_LOCALES, POST_STATUSES, type UserLookupDto } from "@smartprop/shared";
import type { ColumnSpec } from "@/components/ui/table-controls";
import { LOCALE_LABELS, MESSAGES, POST_STATUS_LABELS } from "../messages";

/** Columnas de la lista del blog con encabezado (`locale` es la columna "Idiomas"). */
export const POST_HEADER_COLUMNS = ["title", "status", "locale", "updatedAt"] as const;

/** Columnas sin encabezado: su menú vive siempre en la barra de la tabla. */
export const POST_EXTRA_COLUMNS = ["author", "publishedAt", "createdAt"] as const;

/** D40: columnas de la lista del blog con orden y filtro (el autor usa los compañeros de `/users/lookup`). */
export function postColumns(authors: readonly UserLookupDto[]): ColumnSpec[] {
  const c = MESSAGES.list.columns;
  return [
    { name: "title", label: c.title },
    {
      name: "status",
      label: c.status,
      options: POST_STATUSES.map((value) => ({ value, label: POST_STATUS_LABELS[value] })),
    },
    {
      name: "locale",
      label: c.locales,
      options: LISTING_LOCALES.map((value) => ({ value, label: LOCALE_LABELS[value] })),
    },
    { name: "updatedAt", label: c.updatedAt },
    {
      name: "author",
      label: c.author,
      options: authors.map((a) => ({ value: a.id, label: a.name })),
    },
    { name: "publishedAt", label: c.publishedAt },
    { name: "createdAt", label: c.createdAt },
  ];
}
