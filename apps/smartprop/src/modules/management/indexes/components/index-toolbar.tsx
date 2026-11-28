import { INDEX_SERIES, type IndexSeries } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatLocalDay } from "../lib/dates";
import { indexesHref, INDEXES_ROUTE, type IndexSearch } from "../lib/search";
import { INDEXES_MESSAGES, SERIES_DESCRIPTIONS, SERIES_LABELS } from "../messages";

const t = INDEXES_MESSAGES;

/** Selector de serie: enlaces (sin JavaScript) que conservan el rango. La serie actual lleva `aria-current`. */
export function SeriesNav({ search }: { search: IndexSearch }) {
  return (
    <nav aria-label={t.seriesNav} className="flex gap-2">
      {INDEX_SERIES.map((series) => {
        const current = series === search.series;
        return (
          <Link
            key={series}
            href={indexesHref(series, search)}
            aria-current={current ? "page" : undefined}
            className={cn(buttonVariants({ variant: current ? "default" : "outline" }), "min-w-20")}
          >
            {SERIES_LABELS[series]}
          </Link>
        );
      })}
    </nav>
  );
}

export interface SeriesStatusProps {
  series: IndexSeries;
  lastProviderValueDate: string | null;
  overdue: number;
  awaiting: number;
}

/** Estado de la serie: ultimo valor del proveedor y cuantos faltan (vencidos o todavia en plazo, O-35). */
export function SeriesStatus({
  series,
  lastProviderValueDate,
  overdue,
  awaiting,
}: SeriesStatusProps) {
  return (
    <section aria-label={SERIES_LABELS[series]} className="card space-y-2 p-4">
      <p className="text-sm text-muted-foreground">{SERIES_DESCRIPTIONS[series]}</p>
      <p className="text-sm font-medium">
        {lastProviderValueDate
          ? t.lastProvider(formatLocalDay(lastProviderValueDate))
          : t.noProviderYet}
      </p>
      <div className="flex flex-wrap gap-2">
        {overdue > 0 ? <Badge tone="err">{t.status.overdue(overdue)}</Badge> : null}
        {awaiting > 0 ? <Badge tone="warn">{t.status.awaiting(awaiting)}</Badge> : null}
        {overdue === 0 && awaiting === 0 ? <Badge tone="ok">{t.status.upToDate}</Badge> : null}
      </div>
    </section>
  );
}

/** Rango de fechas: formulario GET (la serie y el rango viajan en la URL). */
export function RangeForm({ search }: { search: IndexSearch }) {
  const hasRange = search.fromParam !== "" || search.toParam !== "";
  return (
    <form
      method="get"
      aria-label={t.rangeTitle}
      className="card flex flex-wrap items-end gap-3 p-4"
    >
      <input type="hidden" name="serie" value={search.series} />
      <div className="min-w-40 flex-1">
        <label htmlFor="idx-from" className="mb-1 block text-xs font-medium">
          {t.from}
        </label>
        <Input id="idx-from" name="desde" type="date" defaultValue={search.fromParam} />
      </div>
      <div className="min-w-40 flex-1">
        <label htmlFor="idx-to" className="mb-1 block text-xs font-medium">
          {t.to}
        </label>
        <Input id="idx-to" name="hasta" type="date" defaultValue={search.toParam} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="outline">
          {t.applyRange}
        </Button>
        {hasRange ? (
          <Link
            href={`${INDEXES_ROUTE}?serie=${search.series}`}
            className={cn(buttonVariants({ variant: "ghost" }))}
          >
            {t.clearRange}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
