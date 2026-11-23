import { LEAD_SOURCES, LEAD_STATUSES, type UserLookupDto } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox, Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { TableStateFields } from "@/components/ui/table-state-fields";
import { hasLeadFilters, type LeadFilters } from "../lib/list-query";
import { MESSAGES, SOURCE_LABELS, STATUS_LABELS } from "../messages";

export interface LeadFiltersProps {
  filters: LeadFilters;
  /** Compañeros activos del tenant (`GET /users/lookup`, tambien para el rol agente). */
  agents: readonly UserLookupDto[];
}

/**
 * Filtros de P4. Es un formulario GET: los filtros viajan en la URL (se comparten, el boton "atras" funciona y
 * no hace falta JavaScript). Los nombres de los parametros estan en `lib/list-query.ts`. El filtro por
 * publicacion se conserva como campo oculto (se elige desde P2).
 */
export function LeadFiltersForm({ filters, agents }: LeadFiltersProps) {
  const t = MESSAGES.list;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid grid-cols-2 gap-3 card p-4 [&>*:first-child]:col-span-2 [&>*:last-child]:col-span-2 sm:[&>*:first-child]:col-span-1 sm:[&>*:last-child]:col-span-1 sm:grid-cols-2 lg:grid-cols-4"
    >
      {filters.listingId ? (
        <input type="hidden" name="publicacion" value={filters.listingId} />
      ) : null}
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
        <label htmlFor="f-estado" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="f-estado" name="estado" defaultValue={filters.status}>
          <option value="">{t.allStatuses}</option>
          {LEAD_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-origen" className="mb-1 block text-xs font-medium">
          {t.sourceLabel}
        </label>
        <Select id="f-origen" name="origen" defaultValue={filters.source}>
          <option value="">{t.allSources}</option>
          {LEAD_SOURCES.map((source) => (
            <option key={source} value={source}>
              {SOURCE_LABELS[source]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-asignado" className="mb-1 block text-xs font-medium">
          {t.assigneeLabel}
        </label>
        <Select id="f-asignado" name="asignado" defaultValue={filters.assignee}>
          <option value="">{t.allAssignees}</option>
          <option value="me">{t.mine}</option>
          <option value="unassigned">{t.unassigned}</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-desde" className="mb-1 block text-xs font-medium">
          {t.fromLabel}
        </label>
        <Input id="f-desde" name="desde" type="date" defaultValue={filters.from} />
      </div>
      <div>
        <label htmlFor="f-hasta" className="mb-1 block text-xs font-medium">
          {t.toLabel}
        </label>
        <Input id="f-hasta" name="hasta" type="date" defaultValue={filters.to} />
      </div>
      <div className="flex items-end pb-2">
        <Checkbox name="nuevos" value="1" defaultChecked={filters.unseen} label={t.unseenLabel} />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {hasLeadFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link href={ROUTES.leads}>{t.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
