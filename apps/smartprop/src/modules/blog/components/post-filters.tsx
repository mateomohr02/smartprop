import { TableStateFields } from "@/components/ui/table-state-fields";
import { LISTING_LOCALES, POST_STATUSES } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { hasPostFilters, type PostFilters } from "../lib/list-query";
import { LOCALE_LABELS, MESSAGES, POST_STATUS_LABELS } from "../messages";

/** Filtros de la lista: un formulario GET (los filtros viajan en la URL; `lib/list-query.ts` los lee). */
export function PostFiltersForm({ filters }: { filters: PostFilters }) {
  const t = MESSAGES.list;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid grid-cols-2 gap-3 card p-4 [&>*:first-child]:col-span-2 [&>*:last-child]:col-span-2 sm:[&>*:first-child]:col-span-1 sm:[&>*:last-child]:col-span-1 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]"
    >
      <div>
        <label htmlFor="b-q" className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id="b-q"
          name="q"
          type="search"
          maxLength={80}
          defaultValue={filters.q}
          placeholder={t.searchPlaceholder}
        />
        <TableStateFields qs={filters.table ?? ""} />
      </div>
      <div>
        <label htmlFor="b-status" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="b-status" name="estado" defaultValue={filters.status}>
          <option value="">{t.allStatuses}</option>
          {POST_STATUSES.map((status) => (
            <option key={status} value={status}>
              {POST_STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="b-locale" className="mb-1 block text-xs font-medium">
          {t.localeLabel}
        </label>
        <Select id="b-locale" name="idioma" defaultValue={filters.locale}>
          <option value="">{t.allLocales}</option>
          {LISTING_LOCALES.map((locale) => (
            <option key={locale} value={locale}>
              {LOCALE_LABELS[locale]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {hasPostFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link href={ROUTES.blog}>{t.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
