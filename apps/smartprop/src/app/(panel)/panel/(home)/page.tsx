import {
  MetricsGranularitySchema,
  addDays,
  toDayKey,
  type MetricsGranularity,
} from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { StateCard } from "@/components/ui/state-card";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { loadLeads } from "@/modules/lead/server/loaders";
import { LiveRefresh } from "@/modules/metric/components/live-refresh";
import { KpiCard, PanelCard } from "@/modules/metric/components/panel-card";
import { RecentLeads } from "@/modules/metric/components/recent-leads";
import { MiniBars } from "@/modules/metric/components/mini-bars";
import { UnmetTopList } from "@/modules/metric/components/unmet-demand";
import { VisitsChart } from "@/modules/metric/components/visits-chart";
import { HOME_CHART_DAYS, visitPoints } from "@/modules/metric/lib/chart";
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

  const [kpi, chart, leadMetrics, unmet, recent, active, previous, allListings, unanswered] =
    await Promise.all([
      loadOverview("preset=last_7_days", "day", returnTo),
      loadOverview(`from=${chartFrom}&to=${today}`, granularity, returnTo),
      loadLeadMetrics("preset=last_7_days", returnTo),
      loadUnmet("preset=last_30_days", 1, 5, returnTo),
      loadLeads("?pageSize=5", returnTo),
      loadListings("?status=published&pageSize=1", returnTo),
      loadOverview(`from=${prevFrom}&to=${prevTo}`, "day", returnTo),
      loadListings("?pageSize=1", returnTo),
      loadLeads("?status=new&pageSize=1", returnTo),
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

  // Chips para agrupar la serie de visitas (diario, semanal, mensual): dentro de la tarjeta del grafico, con su
  // etiqueta visible, porque solo cambian ese grafico (los KPI son siempre de 7 dias).
  const granularityNav = (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-sm font-medium text-muted-foreground" aria-hidden="true">
        {t.granularityVisible}
      </span>
      <nav aria-label={t.granularityLabel} className="flex gap-2">
        {(["day", "week", "month"] as const).map((option) => (
          <Link
            key={option}
            href={
              option === "day" ? ROUTES.panelHome : `${ROUTES.panelHome}?granularidad=${option}`
            }
            aria-current={option === granularity ? "true" : undefined}
            className="chip"
          >
            {t.granularity[option]}
          </Link>
        ))}
      </nav>
    </div>
  );

  const totalListings = allListings.ok ? allListings.data.total : null;
  const toAnswer = unanswered.ok ? unanswered.data.total : 0;

  return (
    <section className="space-y-4" aria-labelledby="titulo-inicio">
      <h1 id="titulo-inicio" className="text-2xl font-bold md:text-3xl">
        {t.greeting(name)}
      </h1>

      {isNew ? (
        <StateCard
          icon={<NavIcon name="building" className="size-7" />}
          title={t.emptyTitle}
          action={
            <>
              <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
                {t.emptyPrimary}
              </Link>
              <Link href={ROUTES.utmLinks} className={cn(buttonVariants({ variant: "outline" }))}>
                {t.emptySecondary}
              </Link>
            </>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              icon={<NavIcon name="building" />}
              label={t.kpiListings}
              value={active.ok ? formatCount(active.data.total) : MESSAGES.shared.dash}
              suffix={
                active.ok && totalListings !== null && totalListings >= active.data.total
                  ? `/ ${formatCount(totalListings)}`
                  : undefined
              }
            />
            <KpiCard
              featured
              className="order-first col-span-2 lg:order-none lg:col-span-1"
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
            >
              {chart.ok ? (
                <MiniBars
                  onDark
                  points={visitPoints(chart.data.series, chart.data.range.granularity)}
                />
              ) : null}
            </KpiCard>
            <KpiCard
              icon={<NavIcon name="users" />}
              delta={leadsDelta}
              deltaLabel={t.deltaLabel}
              label={t.kpiLeads}
              value={kpi.ok ? formatCount(kpi.data.totals.leads) : MESSAGES.shared.dash}
              hint={toAnswer > 0 ? t.unanswered(formatCount(toAnswer)) : undefined}
            />
            <KpiCard
              inlineOnMobile
              className="col-span-2 lg:col-span-1"
              icon={<NavIcon name="clock" />}
              label={t.kpiResponse}
              value={responseValue}
              hint={responseHint}
            />
          </div>

          <div className="flex flex-col gap-4">
            <div className="order-2 grid gap-4 lg:order-1 lg:grid-cols-2">
              <PanelCard id="visitas" title={t.visitsTitle}>
                {granularityNav}
                {chart.ok ? <VisitsChart overview={chart.data} /> : sectionError}
              </PanelCard>

              <PanelCard id="busquedas" title={t.unmetTitle}>
                {unmet.ok ? (
                  <div className="space-y-2">
                    <UnmetTopList unmet={unmet.data} />
                    <Link
                      href={`${ROUTES.metrics}#demanda`}
                      className="text-sm font-medium text-primary underline underline-offset-2"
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
              className="order-1 lg:order-2"
              title={t.recentTitle}
              aside={
                <Link
                  href={ROUTES.leads}
                  className="text-sm font-medium text-primary underline underline-offset-2"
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
          </div>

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
          <p className="text-xs text-muted-foreground">{MESSAGES.shared.liveNotice}</p>
          {(kpi.ok && kpi.data.range.hasPendingDays) ||
          (chart.ok && chart.data.range.hasPendingDays) ? (
            <Alert variant="warning" data-testid="pending-days-notice">
              {MESSAGES.shared.pendingDays}
            </Alert>
          ) : null}
          <LiveRefresh />
        </>
      )}
    </section>
  );
}
