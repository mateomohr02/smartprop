import { PERSON_ROLES } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox, Select } from "@/components/ui/select";
import { MANAGEMENT_ROUTES } from "../../shared/routes";
import { hasPeopleFilters, type PeopleFilters } from "../lib/list-query";
import { PEOPLE_MESSAGES, ROLE_LABELS } from "../messages";

/**
 * Filtros de G2: formulario GET (los filtros viajan en la URL, se comparten y «atras» funciona sin JavaScript). Lo
 * envuelve `FilterBar`: en linea desde 768 px y en una hoja inferior en el movil.
 */
export function PeopleFiltersForm({ filters }: { filters: PeopleFilters }) {
  const t = PEOPLE_MESSAGES.list;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid gap-3 card p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_auto_auto]"
    >
      <div>
        <label htmlFor="pf-q" className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id="pf-q"
          name="q"
          type="search"
          maxLength={80}
          defaultValue={filters.q}
          placeholder={t.searchPlaceholder}
        />
      </div>
      <div>
        <label htmlFor="pf-rol" className="mb-1 block text-xs font-medium">
          {t.roleLabel}
        </label>
        <Select id="pf-rol" name="rol" defaultValue={filters.role}>
          <option value="">{t.allRoles}</option>
          {PERSON_ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-end pb-1">
        <Checkbox
          name="archivadas"
          value="1"
          defaultChecked={filters.archived}
          label={t.archivedLabel}
          className="min-h-11 items-center"
        />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {hasPeopleFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link href={MANAGEMENT_ROUTES.people}>{t.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
