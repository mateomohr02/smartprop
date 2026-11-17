import {
  MetricsGranularitySchema,
  addDays,
  toDayKey,
  type MetricsGranularity,
} from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { loadLeads } from "@/modules/lead/server/loaders";
import { KpiCard, PanelCard } from "@/modules/metric/components/panel-card";
import { RecentLeads } from "@/modules/metric/components/recent-leads";
import { UnmetTopList } from "@/modules/metric/components/unmet-demand";
import { VisitsChart } from "@/modules/metric/components/visits-chart";
import { HOME_CHART_DAYS } from "@/modules/metric/lib/chart";
import { formatCount, formatDay, formatDuration } from "@/modules/metric/lib/format";
import { MESSAGES } from "@/modules/metric/messages";
import { loadLeadMetrics, loadOverview, loadUnmet } from "@/modules/metric/server/loaders";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { loadListings } from "@/modules/property/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Inicio",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function granularityOf(raw: string | string[] | undefined): MetricsGranularity {
  const one = Array.isArray(raw) ? raw[0] : raw;
  const parsed = MetricsGranularitySchema.safeParse(one);
  return parsed.success ? parsed.data : "day";
}

/**
 * P1 · Inicio: KPIs de los ultimos 7 dias, grafico de visitas (diario, semanal o mensual), lo que buscan y no hay,
 * ultimas consultas y accesos. Cada tarjeta carga por separado: si una falla, las demas siguen. El pago vencido lo
 * avisa el shell (banner) y el panel bloqueado por falta de pago no llega a esta pantalla.
 */
export default async function PanelHomePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.home;
  const granularity = granularityOf((await searchParams).granularidad);
  const returnTo = `${ROUTES.panelHome}${granularity === "day" ? "" : `?granularidad=${granularity}`}`;

  const [session, panelSession] = await Promise.all([getSessionView(), loadPanelSession(returnTo)]);
  const name = session?.profile.name.split(" ")[0] ?? "";
  const timeZone = resolveTimezone(sessionTimezone(panelSession));
  const today = toDayKey(new Date(), timeZone);
  const chartFrom = addDays(today, 1 - HOME_CHART_DAYS[granularity]);

  // Periodo anterior (los 7 dias previos) para la variacion de los KPI.
  const prevTo = addDays(today, -7);
  const prevFrom = addDays(today, -13);

  const [kpi, chart, leadMetrics, unmet, recent, active, previous] = await Promise.all([
    loadOverview("preset=last_7_days", "day", returnTo),
    loadOverview(`from=${chartFrom}&to=${today}`, granularity, returnTo),
    loadLeadMetrics("preset=last_7_days", returnTo),
    loadUnmet("preset=last_30_days", 1, 5, returnTo),
    loadLeads("?pageSize=5", returnTo),
    loadListings("?status=published&pageSize=1", returnTo),
    loadOverview(`from=${prevFrom}&to=${prevTo}`, "day", returnTo),
  ]);
  const variation = (current: number | undefined, before: number | undefined): number | null =>
    current === undefined || before === undefined || before <= 0
      ? null
      : ((current - before) / before) * 100;
  const visitsDelta =
    kpi.ok && previous.ok
      ? variation(kpi.data.totals.pageViews, previous.data.totals.pageViews)
      : null;
  const leadsDelta =
    kpi.ok && previous.ok ? variation(kpi.data.totals.leads, previous.data.totals.leads) : null;

  const retry = (
    <Link
      href={returnTo}
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground")}
    >
      {MESSAGES.shared.retry}
    </Link>
  );
  const sectionError = (
    <Alert variant="error" className="space-y-2">
      <p>{MESSAGES.shared.sectionError}</p>
      {retry}
    </Alert>
  );

  // Inmobiliaria recien creada: sin publicaciones activas, sin visitas y sin consultas.
  const isNew =
    kpi.ok &&
    active.ok &&
    recent.ok &&
    active.data.total === 0 &&
    kpi.data.totals.pageViews === 0 &&
    recent.data.total === 0;

  // 1.ª respuesta: la API la manda en `null` si el plan no tiene `metrics.funnel` (no es un error ni un cero).
  let responseValue: string = MESSAGES.shared.dash;
  let responseHint: string | undefined;
  if (leadMetrics.ok) {
    const response = leadMetrics.data.firstResponse;
    if (response === null) responseHint = t.responseLocked;
    else if (response.averageSeconds === null) responseHint = t.responseEmpty;
    else responseValue = formatDuration(response.averageSeconds);
  }

  const unmetFull = kpi.ok ? kpi.data.access.unmetFull : false;

  return (
    <section className="space-y-4" aria-labelledby="titulo-inicio">
      <h1 id="titulo-inicio" className="text-2xl font-semibold md:text-3xl">
        {t.greeting(name)}
      </h1>

      {isNew ? (
        <div className="rounded-lg border border-dashed border-input bg-surface p-8 text-center">
          <p className="text-base font-semibold">{t.emptyTitle}</p>
          <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">{t.emptyText}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
              {t.emptyPrimary}
            </Link>
            <Link href={ROUTES.utmLinks} className={cn(buttonVariants({ variant: "outline" }))}>
              {t.emptySecondary}
            </Link>
          </div>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{MESSAGES.shared.delayNotice}</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              icon={<NavIcon name="building" />}
              label={t.kpiListings}
              value={active.ok ? formatCount(active.data.total) : MESSAGES.shared.dash}
            />
            <KpiCard
              icon={<NavIcon name="chart" />}
              delta={visitsDelta}
              deltaLabel={t.deltaLabel}
              label={t.kpiVisits}
              value={kpi.ok ? formatCount(kpi.data.totals.pageViews) : MESSAGES.shared.dash}
              hint={
                kpi.ok
                  ? t.sectionRange(formatDay(kpi.data.range.from), formatDay(kpi.data.range.to))
                  : undefined
              }
            />
            <KpiCard
              icon={<NavIcon name="users" />}
              delta={leadsDelta}
              deltaLabel={t.deltaLabel}
              label={t.kpiLeads}
              value={kpi.ok ? formatCount(kpi.data.totals.leads) : MESSAGES.shared.dash}
            />
            <KpiCard
              icon={<NavIcon name="clock" />}
              label={t.kpiResponse}
              value={responseValue}
              hint={responseHint}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <PanelCard
              id="visitas"
              title={t.visitsTitle}
              aside={
                <nav
                  aria-label={t.granularityLabel}
                  className="flex gap-1 rounded-full bg-muted p-1 text-sm"
                >
                  {(["day", "week", "month"] as const).map((option) => (
                    <Link
                      key={option}
                      href={
                        option === "day"
                          ? ROUTES.panelHome
                          : `${ROUTES.panelHome}?granularidad=${option}`
                      }
                      aria-current={option === granularity ? "true" : undefined}
                      className={cn(
                        "flex min-h-9 items-center rounded-full px-3 transition-colors duration-150",
                        option === granularity
                          ? "bg-surface font-semibold text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t.granularity[option]}
                    </Link>
                  ))}
                </nav>
              }
            >
              {chart.ok ? <VisitsChart overview={chart.data} /> : sectionError}
            </PanelCard>

            <PanelCard id="busquedas" title={t.unmetTitle}>
              {unmet.ok ? (
                <div className="space-y-2">
                  <UnmetTopList unmet={unmet.data} />
                  <Link
                    href={`${ROUTES.metrics}#demanda`}
                    className="text-sm text-primary underline underline-offset-2"
                  >
                    {unmetFull ? t.unmetDetail : t.unmetLocked}
                  </Link>
                </div>
              ) : (
                sectionError
              )}
            </PanelCard>
          </div>

          <PanelCard
            id="consultas"
            title={t.recentTitle}
            aside={
              <Link
                href={ROUTES.leads}
                className="text-sm text-primary underline underline-offset-2"
              >
                {t.recentAll}
              </Link>
            }
          >
            {!recent.ok ? (
              sectionError
            ) : recent.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.recentEmpty}</p>
            ) : (
              <RecentLeads items={recent.data.items} />
            )}
          </PanelCard>

          <nav aria-label={t.shortcutsTitle} className="flex flex-wrap gap-2">
            <Link href={ROUTES.propertyNew} className={cn(buttonVariants({ variant: "outline" }))}>
              {t.shortcuts.newProperty}
            </Link>
            <Link href={ROUTES.leads} className={cn(buttonVariants({ variant: "outline" }))}>
              {t.shortcuts.leads}
            </Link>
            <Link href={ROUTES.metrics} className={cn(buttonVariants({ variant: "outline" }))}>
              {t.shortcuts.metrics}
            </Link>
            <Link href={ROUTES.utmLinks} className={cn(buttonVariants({ variant: "outline" }))}>
              {t.shortcuts.utm}
            </Link>
          </nav>
        </>
      )}
    </section>
  );
}
