import { METRICS_PRESETS, addDays, toDayKey } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES, propertyEditPath, propertyPath } from "@/config/routes";
import { cn } from "@/lib/utils";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { ListingMetrics } from "@/modules/metric/components/listing-metrics";
import { LiveRefresh } from "@/modules/metric/components/live-refresh";
import { LockedCard, PanelCard, SectionError } from "@/modules/metric/components/panel-card";
import { RangeForm } from "@/modules/metric/components/range-form";
import { parseMetricsSearch, PERIOD_PRESETS } from "@/modules/metric/lib/range";
import { MESSAGES as METRIC_MESSAGES } from "@/modules/metric/messages";
import { loadListingMetrics } from "@/modules/metric/server/loaders";
import {
  ListingFacts,
  PropertyFacts,
  PropertyGallery,
} from "@/modules/property/components/property-detail";
import {
  CLOSED_LABELS,
  MESSAGES,
  OPERATION_LABELS,
  STATUS_LABELS,
} from "@/modules/property/messages";
import { loadListing, loadProperty } from "@/modules/property/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Propiedad",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const Id = z.uuid();
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const TONES = { draft: "muted", published: "ok", paused: "warn", closed: "muted" } as const;

/**
 * D34 · Ficha de la propiedad: datos completos del inmueble y de la publicacion elegida (`?publicacion=`), fotos,
 * estado, boton "Editar" y las metricas de la publicacion para el periodo elegido (`?periodo=` o `?desde=&hasta=`).
 * Un id que no es de este tenant responde 404 desde la API y aca se muestra "no encontrado" (nunca 403).
 */
export default async function PropertyDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.detail;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const query = await searchParams;
  const requested = one(query.publicacion);
  const search = parseMetricsSearch(query);
  const returnTo = propertyPath(id, requested ? { listing: requested } : {});

  const [panelSession, property] = await Promise.all([
    loadPanelSession(returnTo),
    loadProperty(id, returnTo),
  ]);
  if (!property.ok && property.statusCode === 404) notFound();
  if (!property.ok) {
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{MESSAGES.list.errorTitle}</p>
        <p>{MESSAGES.list.errorText}</p>
        <Link href={returnTo} className="font-medium underline underline-offset-2">
          {MESSAGES.list.retry}
        </Link>
        <p>
          <Link href={ROUTES.properties} className="underline underline-offset-2">
            Volver a propiedades
          </Link>
        </p>
      </Alert>
    );
  }

  const data = property.data;
  const timeZone = resolveTimezone(sessionTimezone(panelSession));
  const summaries = data.listings;
  const chosen =
    summaries.find((listing) => listing.id === requested) ??
    summaries.find((listing) => listing.status !== "closed") ??
    summaries[0] ??
    null;
  const listing = chosen ? await loadListing(chosen.id, returnTo) : null;
  if (listing && !listing.ok && listing.statusCode === 404) notFound();

  const today = toDayKey(new Date(), timeZone);
  const range = search.custom ?? {
    from: addDays(today, 1 - METRICS_PRESETS[PERIOD_PRESETS[search.period]]),
    to: today,
  };
  const metrics = chosen
    ? await loadListingMetrics(chosen.id, range.from, range.to, returnTo)
    : null;

  const title =
    chosen?.title ??
    (listing?.ok
      ? listing.data.translations.find((item) => item.locale === "es")?.title
      : undefined) ??
    data.address;
  const status = chosen?.status;
  const metricsTitle = METRIC_MESSAGES.listingMetrics.title;

  return (
    <section className="space-y-4" aria-labelledby="titulo-ficha">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm">
            <Link href={ROUTES.properties} className="text-primary underline underline-offset-2">
              {t.back}
            </Link>
          </p>
          <h1 id="titulo-ficha" className="mt-1 text-2xl font-bold break-words md:text-3xl">
            {title}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {chosen ? <span>{OPERATION_LABELS[chosen.operation]}</span> : null}
            {status ? (
              <Badge tone={TONES[status]}>
                {status === "closed" && listing?.ok && listing.data.closedReason
                  ? CLOSED_LABELS[listing.data.closedReason]
                  : STATUS_LABELS[status]}
              </Badge>
            ) : null}
            <span>{data.address}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chosen ? (
            <Link
              href={`${ROUTES.leads}?publicacion=${chosen.id}`}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              {t.seeLeads}
            </Link>
          ) : null}
          <Link
            href={propertyEditPath(data.id, chosen ? { listing: chosen.id } : {})}
            className={cn(buttonVariants())}
          >
            {t.edit}
          </Link>
        </div>
      </div>

      {summaries.length > 1 ? (
        <nav aria-label={t.listingsNav} className="flex flex-wrap gap-2 text-sm">
          {summaries.map((summary) => (
            <Link
              key={summary.id}
              href={propertyPath(data.id, { listing: summary.id })}
              aria-current={summary.id === chosen?.id ? "true" : undefined}
              className="chip"
            >
              {OPERATION_LABELS[summary.operation]} · {STATUS_LABELS[summary.status]}
            </Link>
          ))}
        </nav>
      ) : null}

      <PropertyGallery media={data.media} title={title} />

      <div className="grid gap-4 lg:grid-cols-2">
        <PropertyFacts property={data} />
        {listing === null ? (
          <section aria-labelledby="ficha-publicacion-title" className="card p-4 md:p-5">
            <h2 id="ficha-publicacion-title" className="text-base font-semibold md:text-lg">
              {t.listing}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{t.noListings}</p>
            <Link
              href={propertyEditPath(data.id, { listing: "nueva", step: 2 })}
              className={cn(buttonVariants({ variant: "outline" }), "mt-3")}
            >
              {t.createListing}
            </Link>
          </section>
        ) : listing.ok ? (
          <ListingFacts listing={listing.data} timeZone={timeZone} />
        ) : (
          <SectionError id="ficha-publicacion" title={t.listing} retryHref={returnTo} />
        )}
      </div>

      {chosen && metrics ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-xl font-bold md:text-2xl">{metricsTitle}</h2>
            <RangeForm search={search} listingId={chosen.id} />
          </div>
          {search.invalidRange ? (
            <Alert variant="warning">{METRIC_MESSAGES.report.invalidRange}</Alert>
          ) : null}
          {!metrics.ok && metrics.locked ? (
            <LockedCard id="metricas-publicacion" title={metricsTitle} />
          ) : !metrics.ok ? (
            <SectionError id="metricas-publicacion" title={metricsTitle} retryHref={returnTo} />
          ) : (
            <PanelCard id="metricas-publicacion" title={metricsTitle}>
              <p className="mb-3 text-sm text-muted-foreground">
                {METRIC_MESSAGES.listingMetrics.intro}
              </p>
              <ListingMetrics metrics={metrics.data} />
              {metrics.data.range.hasPendingDays ? (
                <Alert variant="warning" className="mt-3" data-testid="pending-days-notice">
                  {METRIC_MESSAGES.shared.pendingDays}
                </Alert>
              ) : null}
            </PanelCard>
          )}
          <p className="text-xs text-muted-foreground">{METRIC_MESSAGES.shared.liveNotice}</p>
          <LiveRefresh />
        </>
      ) : null}
    </section>
  );
}
