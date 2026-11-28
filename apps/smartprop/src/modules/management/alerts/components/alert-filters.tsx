import {
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  ALERT_STATUSES,
  ALERT_TYPES,
  ALERT_TYPE_LABELS,
} from "@smartprop/shared";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FilterBar } from "@/modules/management/shared/components/filter-bar";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { hasAlertFilters, type AlertFilters as Filters } from "../lib/list-query";
import { MESSAGES, STATUS_LABELS } from "../messages";

/**
 * Filtros de G12 (estado, gravedad y tipo): formulario GET, asi viajan en la URL y funcionan sin JavaScript. En el celular
 * quedan detras del boton «Filtros» (hoja inferior) para que la bandeja ocupe la pantalla.
 */
export function AlertFilters({ filters }: { filters: Filters }) {
  const t = MESSAGES;
  return (
    <FilterBar active={hasAlertFilters(filters)}>
      <form
        method="get"
        role="search"
        aria-label={t.filtersLabel}
        className="grid gap-3 card p-4 sm:grid-cols-[1fr_1fr_1fr_auto]"
      >
        <div>
          <label htmlFor="f-estado" className="mb-1 block text-xs font-medium">
            {t.statusFilter}
          </label>
          <Select id="f-estado" name="estado" defaultValue={filters.status}>
            {ALERT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="f-gravedad" className="mb-1 block text-xs font-medium">
            {t.severityFilter}
          </label>
          <Select id="f-gravedad" name="gravedad" defaultValue={filters.severity}>
            <option value="">{t.allSeverities}</option>
            {[...ALERT_SEVERITIES].reverse().map((severity) => (
              <option key={severity} value={severity}>
                {ALERT_SEVERITY_LABELS[severity]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="f-tipo" className="mb-1 block text-xs font-medium">
            {t.typeFilter}
          </label>
          <Select id="f-tipo" name="tipo" defaultValue={filters.type}>
            <option value="">{t.allTypes}</option>
            {ALERT_TYPES.map((type) => (
              <option key={type} value={type}>
                {ALERT_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit">{t.filterButton}</Button>
          {hasAlertFilters(filters) ? (
            <Link
              href={MANAGEMENT_ROUTES.alerts}
              className={cn(buttonVariants({ variant: "ghost" }))}
            >
              {t.clearFilters}
            </Link>
          ) : null}
        </div>
      </form>
    </FilterBar>
  );
}
