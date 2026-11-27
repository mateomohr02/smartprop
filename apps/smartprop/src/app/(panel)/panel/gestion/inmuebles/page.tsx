import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { ManagedPropertiesTable } from "@/modules/management/people/components/managed-properties-table";
import { PropertySearchForm } from "@/modules/management/people/components/property-search-form";
import {
  apiPropertiesQuery,
  parsePropertiesSearch,
  propertiesHref,
} from "@/modules/management/people/lib/properties-query";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";
import { loadManagedProperties } from "@/modules/management/people/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Inmuebles administrados",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G3 · Inmuebles administrados: los que tienen al menos un titular cargado, con sus porcentajes y el contrato vigente.
 * La busqueda y la pagina viajan en la URL. La API decide el rol y la feature.
 */
export default async function ManagedPropertiesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = PEOPLE_MESSAGES.properties;
  const search = parsePropertiesSearch(await searchParams);
  const returnTo = propertiesHref(search, search.page);
  const properties = await loadManagedProperties(apiPropertiesQuery(search), returnTo);

  if (!properties.ok && isFeatureOff(properties)) return <FeatureUnavailable />;
  if (!properties.ok && properties.statusCode === 403) return <NoPermission />;

  const addHref = `${MANAGEMENT_ROUTES.properties}/agregar`;
  return (
    <section className="space-y-4" aria-labelledby="titulo-inmuebles">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="titulo-inmuebles" className="text-2xl font-bold md:text-3xl">
            {t.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.lead}</p>
        </div>
        <Link href={addHref} className={cn(buttonVariants())}>
          {t.addButton}
        </Link>
      </div>

      {!properties.ok ? (
        <LoadError href={returnTo} />
      ) : properties.data.total === 0 && search.q === "" ? (
        <StateCard
          icon={<NavIcon name="building" className="size-7" />}
          title={t.emptyTitle}
          action={
            <Link href={addHref} className={cn(buttonVariants())}>
              {t.emptyCta}
            </Link>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <PropertySearchForm
            q={search.q}
            clearHref={MANAGEMENT_ROUTES.properties}
            inputId="mp-q"
          />
          {properties.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <ManagedPropertiesTable items={properties.data.items} />
          )}
          <ListPagination
            page={properties.data.page}
            totalPages={properties.data.totalPages}
            total={properties.data.total}
            hrefFor={(target) => propertiesHref(search, target)}
          />
        </>
      )}
    </section>
  );
}
