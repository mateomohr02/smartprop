import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES, managedPropertyPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { PropertySearchForm } from "@/modules/management/people/components/property-search-form";
import {
  apiPropertiesQuery,
  parsePropertiesSearch,
  propertiesHref,
} from "@/modules/management/people/lib/properties-query";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";
import { loadPortfolioProperties } from "@/modules/management/people/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cargar titulares",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const BASE = `${MANAGEMENT_ROUTES.properties}/agregar`;

/**
 * G3 · Elegir un inmueble de la cartera para cargarle sus titulares. Un inmueble pasa a ser «administrado» cuando tiene
 * al menos un titular: esta lista lleva a la ficha de titulares de cualquier inmueble de la inmobiliaria.
 */
export default async function AddManagedPropertyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = PEOPLE_MESSAGES.properties;
  const search = parsePropertiesSearch(await searchParams);
  const returnTo = propertiesHref(search, search.page, BASE);
  const properties = await loadPortfolioProperties(apiPropertiesQuery(search), returnTo);

  if (!properties.ok && isFeatureOff(properties)) return <FeatureUnavailable />;
  if (!properties.ok && properties.statusCode === 403) return <NoPermission />;

  return (
    <section className="space-y-4" aria-labelledby="titulo-agregar-inmueble">
      <p>
        <Link
          href={MANAGEMENT_ROUTES.properties}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {PEOPLE_MESSAGES.owners.back}
        </Link>
      </p>
      <div>
        <h1 id="titulo-agregar-inmueble" className="text-2xl font-bold md:text-3xl">
          {t.pickTitle}
        </h1>
        <p className="text-sm text-muted-foreground">{t.pickLead}</p>
      </div>

      {!properties.ok ? (
        <LoadError href={returnTo} />
      ) : properties.data.total === 0 && search.q === "" ? (
        <StateCard
          icon={<NavIcon name="building" className="size-7" />}
          title={t.pickEmptyTitle}
          action={
            <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
              {t.pickEmptyCta}
            </Link>
          }
        >
          {t.pickEmptyText}
        </StateCard>
      ) : (
        <>
          <PropertySearchForm q={search.q} clearHref={BASE} inputId="ap-q" />
          {properties.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <ul className="space-y-2">
              {properties.data.items.map((property) => (
                <li key={property.id}>
                  <Link
                    href={managedPropertyPath(property.id)}
                    className="card flex min-h-11 flex-wrap items-center justify-between gap-2 p-4 hover:bg-primary-soft"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{property.address}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[property.propertyType.name, property.locality?.name]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Badge tone="neutral">{t.pickAction}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <ListPagination
            page={properties.data.page}
            totalPages={properties.data.totalPages}
            total={properties.data.total}
            hrefFor={(target) => propertiesHref(search, target, BASE)}
          />
        </>
      )}
    </section>
  );
}
