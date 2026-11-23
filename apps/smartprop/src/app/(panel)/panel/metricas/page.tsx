import {
  METRICS_PRESETS,
  daysInclusive,
  unmetDemandTable,
  type MetricsGranularity,
} from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { loadListingOptions } from "@/modules/lead/server/loaders";
import { FunnelTable } from "@/modules/metric/components/funnel";
import { LeadsMetrics } from "@/modules/metric/components/leads-metrics";
import { LiveRefresh } from "@/modules/metric/components/live-refresh";
import {
  BlogSummary,
  ContactIntentTable,
  TopListings,
} from "@/modules/metric/components/overview-sections";
import {
  KpiCard,
  LockedCard,
  PanelCard,
  SectionError,
} from "@/modules/metric/components/panel-card";
import { RangeForm } from "@/modules/metric/components/range-form";
import { RejectionsTable } from "@/modules/metric/components/rejections-table";
import { GeoTable, TrafficTable } from "@/modules/metric/components/traffic-tables";
import { UnmetTable } from "@/modules/metric/components/unmet-demand";
import { ChannelVisits, PageViewsByPage } from "@/modules/metric/components/visits-sources";
import { VisitsChart } from "@/modules/metric/components/visits-chart";
import { formatCount, formatDay, formatPercent } from "@/modules/metric/lib/format";
import { parseMetricsSearch, PERIOD_PRESETS, rangeHref } from "@/modules/metric/lib/range";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { MESSAGES } from "@/modules/metric/messages";
import {
  loadFunnel,
  loadLeadMetrics,
  loadOverview,
  loadRejections,
  loadTraffic,
  loadUnmet,
  type MetricLoaded,
} from "@/modules/metric/server/loaders";

export const metadata: Metadata = {
  title: "Métricas",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNMET_PAGE_SIZE = 20;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** Un dia por barra hasta un mes; semanas hasta seis meses; meses despues. */
function granularityFor(days: number): MetricsGranularity {
  if (days <= 31) return "day";
  if (days <= 180) return "week";
  return "month";
}

/** Distingue "el plan no la incluye" (estado de la pantalla) de un error de verdad, y lo dibuja. */
function Section<T>({
  id,
  title,
  result,
  retryHref,
  children,
}: {
  id: string;
  title: string;
  /** `null`: ni se pidio, porque el plan (segun `access` del resumen) no la incluye. */
  result: MetricLoaded<T> | null;
  retryHref: string;
  children: (data: T) => React.ReactNode;
}) {
  if (result === null || (!result.ok && result.locked)) return <LockedCard id={id} title={title} />;
  if (!result.ok) return <SectionError id={id} title={title} retryHref={retryHref} />;
  return (
    <PanelCard id={id} title={title}>
      {children(result.data)}
    </PanelCard>
  );
}

/**
 * P6 · Metricas: periodo en la URL, visitas, intencion de contacto, origen del trafico (plan con `metrics.segmented`),
 * embudo por publicacion (`metrics.funnel`), leads, demanda insatisfecha (completa con `search.unmet.full`) y eventos
 * descartados. El plan lo decide la API: el panel pide solo lo que `access` dice que hay, y si de todos modos la API
 * responde 403 `FEATURE_NOT_AVAILABLE` muestra "disponible en otro plan" (nunca un error crudo).
 */
export default async function MetricsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.report;
  const raw = await searchParams;
  const search = parseMetricsSearch(raw);
  const listingParam = UUID.test(first(raw.publicacion)) ? first(raw.publicacion) : "";
  const pageParam = Number.parseInt(first(raw.pagina), 10);
  const unmetPage = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1;
  // D40: orden y filtros de la tabla de demanda insatisfecha.
  const unmetQs = unmetDemandTable.serialize(unmetDemandTable.parseSearch(raw));
  const tableParam = unmetQs === "" ? "" : `&${unmetQs}`;

  const days = search.custom
    ? daysInclusive(search.custom.from, search.custom.to)
    : METRICS_PRESETS[PERIOD_PRESETS[search.period]];
  const query = search.apiQuery;
  const baseHref = `${ROUTES.metrics}?${rangeHref(search)}`;
  const returnTo = `${baseHref}${listingParam ? `&publicacion=${listingParam}` : ""}${tableParam}${unmetPage > 1 ? `&pagina=${unmetPage}` : ""}`;

  const [overview, listingOptions] = await Promise.all([
    loadOverview(query, granularityFor(days), returnTo),
    loadListingOptions(returnTo),
  ]);

  if (!overview.ok) {
    return (
      <section className="space-y-4" aria-labelledby="titulo-metricas">
        <h1 id="titulo-metricas" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <RangeForm search={search} listingId={listingParam} />
        <Alert variant="error" className="space-y-2">
          <p className="font-medium">{MESSAGES.shared.errorTitle}</p>
          <p>{MESSAGES.shared.errorText}</p>
          <Link
            href={returnTo}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground")}
          >
            {MESSAGES.shared.retry}
          </Link>
        </Alert>
      </section>
    );
  }

  const data = overview.data;
  const { access } = data;
  const analyzable = listingOptions.filter((listing) => listing.status !== "draft");
  const defaultListing = data.topListings[0]?.listingId ?? analyzable[0]?.id ?? "";
  const funnelId = analyzable.some((listing) => listing.id === listingParam)
    ? listingParam
    : analyzable.some((listing) => listing.id === defaultListing)
      ? defaultListing
      : "";

  const [traffic, channels, geo, leads, unmet, rejections, funnel] = await Promise.all([
    access.segmented ? loadTraffic(query, "channel,platform,campaign", returnTo) : null,
    access.segmented ? loadTraffic(query, "channel", returnTo) : null,
    access.segmented ? loadTraffic(query, "country,device", returnTo) : null,
    loadLeadMetrics(query, returnTo),
    loadUnmet(query, unmetPage, UNMET_PAGE_SIZE, returnTo, unmetQs),
    loadRejections(query, returnTo),
    access.funnel && funnelId !== "" ? loadFunnel(funnelId, query, returnTo) : null,
  ]);

  const { totals } = data;
  // D33: visitas = entradas al sitio. Una API anterior no manda `visits`: se cae a las paginas vistas.
  const visits = totals.visits ?? totals.pageViews;
  const conversion = formatPercent(totals.leads, visits);
  const unmetHref = (page: number) => `${baseHref}${tableParam}&pagina=${page}#demanda`;

  return (
    <section className="space-y-4" aria-labelledby="titulo-metricas">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 id="titulo-metricas" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <RangeForm search={search} listingId={funnelId} />
      </div>

      {search.invalidRange ? <Alert variant="warning">{t.invalidRange}</Alert> : null}
      <p className="text-sm text-muted-foreground">
        {t.rangeShown(formatDay(data.range.from), formatDay(data.range.to), data.range.timezone)}{" "}
        {MESSAGES.shared.liveNotice}
      </p>
      {data.range.hasPendingDays ? (
        <Alert variant="warning" data-testid="pending-days-notice">
          {MESSAGES.shared.pendingDays}
        </Alert>
      ) : null}
      <LiveRefresh />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard
          featured
          icon={<NavIcon name="chart" />}
          label={t.kpiVisits}
          value={formatCount(visits)}
          hint={t.visitsHint}
        />
        <KpiCard
          icon={<NavIcon name="eye" />}
          label={t.kpiPageViews}
          value={formatCount(totals.pageViews)}
          hint={t.pageViewsHint}
        />
        <KpiCard
          icon={<NavIcon name="eye" />}
          label={t.kpiUnique}
          value={formatCount(totals.uniqueVisitors)}
        />
        <KpiCard
          icon={<NavIcon name="users" />}
          label={t.kpiLeads}
          value={formatCount(totals.leads)}
        />
        <KpiCard
          icon={<NavIcon name="link" />}
          label={t.kpiConversion}
          value={conversion ?? MESSAGES.shared.dash}
          hint={t.conversionHint}
        />
      </div>

      <PanelCard id="visitas" title={t.visitsTitle}>
        <VisitsChart overview={data} />
      </PanelCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard id="intencion" title={t.intentTitle}>
          <div className="space-y-4">
            <ContactIntentTable intent={data.contactIntent} />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t.blogTitle}</h3>
              <BlogSummary blog={data.blog} />
            </div>
          </div>
        </PanelCard>
        <PanelCard id="mas-vistas" title={t.topTitle}>
          <TopListings items={data.topListings} />
        </PanelCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard id="paginas" title={t.pagesTitle}>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t.pagesIntro}</p>
            {data.pageViewsByPage ? (
              <PageViewsByPage rows={data.pageViewsByPage} />
            ) : (
              <p className="text-sm text-muted-foreground">{t.pagesEmpty}</p>
            )}
          </div>
        </PanelCard>
        <Section id="canales" title={t.channelVisitsTitle} result={channels} retryHref={returnTo}>
          {(d) => (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t.channelVisitsIntro}</p>
              <ChannelVisits traffic={d} />
            </div>
          )}
        </Section>
      </div>

      <Section id="trafico" title={t.trafficTitle} result={traffic} retryHref={returnTo}>
        {(d) => <TrafficTable traffic={d} />}
      </Section>
      <Section id="geografia" title={t.geoTitle} result={geo} retryHref={returnTo}>
        {(d) => <GeoTable traffic={d} />}
      </Section>

      {access.funnel && funnel === null ? (
        <PanelCard id="embudo" title={t.funnelTitle}>
          <p className="text-sm text-muted-foreground">{t.funnelNone}</p>
        </PanelCard>
      ) : (
        <Section id="embudo" title={t.funnelTitle} result={funnel} retryHref={returnTo}>
          {(d) => (
            <div className="space-y-3">
              <form method="get" className="flex flex-wrap items-end gap-3">
                {search.custom ? (
                  <>
                    <input type="hidden" name="desde" value={search.custom.from} />
                    <input type="hidden" name="hasta" value={search.custom.to} />
                  </>
                ) : (
                  <input type="hidden" name="periodo" value={search.period} />
                )}
                <div className="min-w-0">
                  <label htmlFor="m-publicacion" className="mb-1 block text-xs font-medium">
                    {t.funnelLabel}
                  </label>
                  <Select
                    id="m-publicacion"
                    name="publicacion"
                    defaultValue={funnelId}
                    className="max-w-xs"
                  >
                    {analyzable.map((listing) => (
                      <option key={listing.id} value={listing.id}>
                        {listing.title ?? t.untitled}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button type="submit" variant="outline">
                  {t.funnelApply}
                </Button>
              </form>
              <FunnelTable funnel={d} />
            </div>
          )}
        </Section>
      )}

      <Section id="leads" title={t.leadsTitle} result={leads} retryHref={returnTo}>
        {(d) => <LeadsMetrics leads={d} />}
      </Section>

      <Section id="demanda" title={t.unmetTitle} result={unmet} retryHref={returnTo}>
        {(d) => (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t.unmetIntro}</p>
            <UnmetTable unmet={d} pageHref={unmetHref} tableQs={unmetQs} />
          </div>
        )}
      </Section>

      <Section id="rechazos" title={t.rejectionsTitle} result={rejections} retryHref={returnTo}>
        {(d) => (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t.rejectionsIntro}</p>
            <RejectionsTable rejections={d} />
          </div>
        )}
      </Section>
    </section>
  );
}
