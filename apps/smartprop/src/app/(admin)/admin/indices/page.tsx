import type { AdminIndexSeriesDto } from "@smartprop/shared";
import type { Metadata } from "next";
import { currentTimeMs, ADMIN_TIMEZONE } from "@/modules/admin/lib/datetime";
import { LoadError } from "@/modules/admin/components/load-error";
import { saveIndexValueAction } from "@/modules/management/indexes/actions/indexes.actions";
import { IndexManager } from "@/modules/management/indexes/components/index-manager";
import {
  RangeForm,
  SeriesNav,
  SeriesStatus,
} from "@/modules/management/indexes/components/index-toolbar";
import { localDayOf } from "@/modules/management/indexes/lib/dates";
import { buildIndexRows } from "@/modules/management/indexes/lib/gaps";
import { indexesHref, parseIndexSearch } from "@/modules/management/indexes/lib/search";
import { INDEXES_MESSAGES } from "@/modules/management/indexes/messages";
import { loadIndexSeries } from "@/modules/management/indexes/server/loaders";

export const metadata: Metadata = {
  title: "Índices · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Tope de filas de la API (`ADMIN_INDEX_MAX_ROWS`): si llega, la lista puede estar cortada. */
const API_MAX_ROWS = 1000;

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * B5 · Indices (D47.4, D48): valores del ICL y el IPC, con los faltantes segun O-35 y la carga o correccion manual
 * del superadmin (L16-04, L16-05). Los indices son datos publicos y globales: no hay inmobiliaria ni datos de personas.
 */
export default async function AdminIndexesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = INDEXES_MESSAGES;
  const now = currentTimeMs();
  const today = localDayOf(now);
  const search = parseIndexSearch(await searchParams, today);
  const returnTo = indexesHref(search.series, search);
  const result = await loadIndexSeries(
    search.series,
    { from: search.from, to: search.to },
    returnTo,
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold md:text-3xl">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <SeriesNav search={search} />
      {!result.ok ? (
        <LoadError title={t.loadError.title} text={t.loadError.text} retryHref={returnTo} />
      ) : (
        <IndexesContent
          search={search}
          today={today}
          data={result.data}
          truncated={result.data.values.length >= API_MAX_ROWS}
        />
      )}
    </div>
  );
}

function IndexesContent({
  search,
  today,
  data,
  truncated,
}: {
  search: ReturnType<typeof parseIndexSearch>;
  today: string;
  data: AdminIndexSeriesDto;
  truncated: boolean;
}) {
  const { rows, overdue, awaiting } = buildIndexRows({
    series: search.series,
    values: data.values,
    from: search.from,
    to: search.to,
    today,
    truncated,
  });
  return (
    <>
      <SeriesStatus
        series={search.series}
        lastProviderValueDate={data.lastProviderValueDate}
        overdue={overdue}
        awaiting={awaiting}
      />
      <RangeForm search={search} />
      {truncated ? (
        <p role="status" className="text-sm text-warn">
          {INDEXES_MESSAGES.truncated(data.values.length)}
        </p>
      ) : null}
      <IndexManager
        // La serie cambia el formulario y la tabla: se reinicia el estado al cambiar de serie.
        key={search.series}
        series={search.series}
        today={today}
        rows={rows}
        saveAction={saveIndexValueAction}
        timeZone={ADMIN_TIMEZONE}
      />
    </>
  );
}
