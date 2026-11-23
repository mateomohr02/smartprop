import type { PropertyTypeDto } from "@smartprop/shared";
import { LISTING_OPERATIONS, LISTING_STATUSES } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { TableStateFields } from "@/components/ui/table-state-fields";
import { hasFilters, type ListFilters } from "../lib/list-query";
import { MESSAGES, OPERATION_LABELS, STATUS_LABELS } from "../messages";

/**
 * Filtros de P2. Es un formulario GET: los filtros viajan en la URL (se comparten, el boton "atras" funciona y
 * no hace falta JavaScript). Los nombres de los parametros estan en `lib/list-query.ts`.
 */
export function ListingFilters({
  filters,
  propertyTypes,
}: {
  filters: ListFilters;
  propertyTypes: readonly PropertyTypeDto[];
}) {
  const t = MESSAGES.list;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid grid-cols-2 gap-3 card p-4 [&>*:first-child]:col-span-2 [&>*:last-child]:col-span-2 sm:[&>*:first-child]:col-span-1 sm:[&>*:last-child]:col-span-1 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
    >
      <div>
        <label htmlFor="f-q" className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id="f-q"
          name="q"
          type="search"
          maxLength={80}
          defaultValue={filters.q}
          placeholder={t.searchPlaceholder}
        />
        <TableStateFields qs={filters.table ?? ""} />
      </div>
      <div>
        <label htmlFor="f-status" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="f-status" name="status" defaultValue={filters.status}>
          <option value="">{t.allStatuses}</option>
          {LISTING_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-operation" className="mb-1 block text-xs font-medium">
          {t.operationLabel}
        </label>
        <Select id="f-operation" name="operation" defaultValue={filters.operation}>
          <option value="">{t.allOperations}</option>
          {LISTING_OPERATIONS.map((operation) => (
            <option key={operation} value={operation}>
              {OPERATION_LABELS[operation]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-type" className="mb-1 block text-xs font-medium">
          {t.typeLabel}
        </label>
        <Select id="f-type" name="tipo" defaultValue={filters.propertyTypeId}>
          <option value="">{t.allTypes}</option>
          {propertyTypes.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {hasFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link href={ROUTES.properties}>{t.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
