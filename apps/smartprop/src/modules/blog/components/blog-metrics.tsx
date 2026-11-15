import { Alert } from "@/components/ui/alert";
import { formatCount } from "@/modules/metric/lib/format";
import { KpiCard, PanelCard } from "@/modules/metric/components/panel-card";
import { MESSAGES } from "../messages";
import type { PostMetrics } from "../types/metrics";

/**
 * Resumen de las metricas del blog (ultimos 30 dias): totales de lecturas, interacciones y compartidos de TODAS las
 * notas. El detalle por nota esta en las columnas de la tabla. Si no se pudieron cargar, se avisa sin tirar abajo la lista.
 */
export function BlogMetrics({ metrics }: { metrics: PostMetrics | null }) {
  const t = MESSAGES.metrics;
  return (
    <PanelCard id="blog-metricas" title={`${t.title} · ${t.period}`}>
      {metrics === null ? (
        <Alert variant="error">{t.errorText}</Alert>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <KpiCard label={t.views} value={formatCount(metrics.totals.views)} />
            <KpiCard label={t.interactions} value={formatCount(metrics.totals.interactions)} />
            <KpiCard label={t.shares} value={formatCount(metrics.totals.shares)} />
          </div>
          {metrics.totals.views === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">{t.empty}</p>
          ) : null}
          {metrics.hasMore ? <p className="mt-3 text-xs text-muted-foreground">{t.more}</p> : null}
        </>
      )}
    </PanelCard>
  );
}
