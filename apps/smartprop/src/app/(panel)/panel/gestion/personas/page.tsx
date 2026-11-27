import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { FilterBar } from "@/modules/management/shared/components/filter-bar";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { PeopleFiltersForm } from "@/modules/management/people/components/people-filters";
import { PeopleTable } from "@/modules/management/people/components/people-table";
import {
  apiPeopleQuery,
  hasPeopleFilters,
  parsePeopleSearch,
  peopleHref,
} from "@/modules/management/people/lib/list-query";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";
import { loadPeople } from "@/modules/management/people/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Personas",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G2 · Personas de la inmobiliaria (propietarios, inquilinos, garantes, proveedores): busqueda, filtro por rol y
 * archivadas en la URL. El documento y el CBU van enmascarados (SEC-38); la API decide el rol y la feature.
 */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = PEOPLE_MESSAGES.list;
  const { filters, page, query } = parsePeopleSearch(await searchParams);
  const returnTo = peopleHref(filters, page);
  const people = await loadPeople(apiPeopleQuery(query), returnTo);
  const filtered = hasPeopleFilters(filters);

  const newButton = (
    <Link href={MANAGEMENT_ROUTES.personNew} className={cn(buttonVariants())}>
      {t.newButton}
    </Link>
  );

  if (!people.ok && isFeatureOff(people)) return <FeatureUnavailable />;
  if (!people.ok && people.statusCode === 403) return <NoPermission />;

  return (
    <section className="space-y-4" aria-labelledby="titulo-personas">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="titulo-personas" className="text-2xl font-bold md:text-3xl">
            {t.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.lead}</p>
        </div>
        {newButton}
      </div>

      {!people.ok ? (
        <LoadError href={returnTo} />
      ) : people.data.total === 0 && !filtered ? (
        <StateCard
          icon={<NavIcon name="user" className="size-7" />}
          title={t.emptyTitle}
          action={
            <Link href={MANAGEMENT_ROUTES.personNew} className={cn(buttonVariants())}>
              {t.emptyCta}
            </Link>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <FilterBar active={filtered}>
            <PeopleFiltersForm filters={filters} />
          </FilterBar>
          {people.data.items.length === 0 ? (
            <StateCard
              icon={<NavIcon name="search" className="size-7" />}
              title={t.noResultsTitle}
              action={
                <Link
                  href={MANAGEMENT_ROUTES.people}
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  {t.clearFilters}
                </Link>
              }
            >
              {filters.archived && filters.q === "" && filters.role === ""
                ? t.noArchived
                : t.noResultsText}
            </StateCard>
          ) : (
            <PeopleTable items={people.data.items} />
          )}
          <ListPagination
            page={people.data.page}
            totalPages={people.data.totalPages}
            total={people.data.total}
            hrefFor={(target) => peopleHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
