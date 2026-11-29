import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { AlertFilters } from "@/modules/management/alerts/components/alert-filters";
import { AlertList } from "@/modules/management/alerts/components/alert-list";
import { AlertSummary } from "@/modules/management/alerts/components/alert-summary";
import {
  alertListHref,
  apiAlertQuery,
  hasAlertFilters,
  parseAlertSearch,
} from "@/modules/management/alerts/lib/list-query";
import { MESSAGES } from "@/modules/management/alerts/messages";
import { loadAlertSummary, loadAlerts } from "@/modules/management/alerts/server/loaders";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Alertas",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G12 · Alertas de la gestion: resumen de las abiertas, filtros por estado, gravedad y tipo en la URL y lista ordenada por
 * gravedad (la ordena la API). Solo dueño y admin: para un agente la API responde 403 y se explica.
 */
export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES;
  const { filters, page } = parseAlertSearch(await searchParams);
  const returnTo = alertListHref(filters, page);
  const [panel, alerts, summary] = await Promise.all([
    loadPanelSession(returnTo),
    loadAlerts(apiAlertQuery(filters, page), returnTo),
    loadAlertSummary(returnTo),
  ]);
  const timeZone = resolveTimezone(sessionTimezone(panel));

  return (
    <section className="space-y-4" aria-labelledby="titulo-alertas">
      <div className="space-y-1">
        <h1 id="titulo-alertas" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      {!alerts.ok && alerts.code === "FEATURE_NOT_AVAILABLE" ? (
        <FeatureUnavailable />
      ) : !alerts.ok && alerts.statusCode === 403 ? (
        <NoPermission />
      ) : !alerts.ok ? (
        <StateCard
          role="alert"
          tone="error"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.error.title}
          action={
            <Link href={returnTo} className={cn(buttonVariants())}>
              {t.error.retry}
            </Link>
          }
        >
          {t.error.text}
        </StateCard>
      ) : (
        <>
          {summary.ok ? <AlertSummary summary={summary.data} filters={filters} /> : null}
          <AlertFilters filters={filters} />
          {alerts.data.items.length === 0 ? (
            hasAlertFilters(filters) ? (
              <StateCard
                icon={<NavIcon name="search" className="size-7" />}
                title={t.emptyFiltered.title}
                action={
                  <Link
                    href={alertListHref({ status: "open", severity: "", type: "" })}
                    className={cn(buttonVariants({ variant: "outline" }))}
                  >
                    {t.emptyFiltered.clear}
                  </Link>
                }
              >
                {t.emptyFiltered.text}
              </StateCard>
            ) : (
              <StateCard icon={<NavIcon name="alert" className="size-7" />} title={t.empty.title}>
                {t.empty.text}
              </StateCard>
            )
          ) : (
            <>
              {filters.status === "open" ? (
                <p className="text-xs text-muted-foreground">{t.dismiss.hint}</p>
              ) : null}
              <AlertList items={alerts.data.items} timeZone={timeZone} />
            </>
          )}
          <ListPagination
            page={alerts.data.page}
            totalPages={alerts.data.totalPages}
            total={alerts.data.total}
            hrefFor={(target) => alertListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
