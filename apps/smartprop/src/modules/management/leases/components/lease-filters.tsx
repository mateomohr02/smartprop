import { LEASE_STATUSES } from "@smartprop/shared";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { hasLeaseFilters, type LeaseFilters as Filters } from "../lib/list-query";
import { LEASES_PATH } from "../lib/paths";
import { MESSAGES, STATUS_LABELS } from "../messages";

/** Filtros de G4: formulario GET (viajan en la URL, funcionan sin JavaScript). */
export function LeaseFilters({ filters }: { filters: Filters }) {
  const t = MESSAGES.list;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid gap-3 card p-4 sm:grid-cols-[2fr_1fr_auto]"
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
      </div>
      <div>
        <label htmlFor="f-estado" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="f-estado" name="estado" defaultValue={filters.status}>
          <option value="">{t.allStatuses}</option>
          {LEASE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      {filters.lesseeId ? (
        <>
          <input type="hidden" name="inquilino" value={filters.lesseeId} />
          <p className="text-sm text-muted-foreground sm:col-span-3">{t.filteredByLessee}</p>
        </>
      ) : null}
      <div className="flex items-end gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {hasLeaseFilters(filters) ? (
          <Link href={LEASES_PATH} className={cn(buttonVariants({ variant: "ghost" }))}>
            {t.clearFilters}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
