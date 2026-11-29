import type { Metadata } from "next";
import type { ActiveContractsReportDto, DelinquencyReportDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { getSessionView } from "@/lib/auth/session";
import { ActiveContractsTable } from "@/modules/management/reports/components/active-contracts-table";
import { CsvDownloadLink } from "@/modules/management/reports/components/csv-download-link";
import { DelinquencyTable } from "@/modules/management/reports/components/delinquency-table";
import { LedgerExportForm } from "@/modules/management/reports/components/ledger-export-form";
import { ReportTotals } from "@/modules/management/reports/components/report-totals";
import {
  apiReportQuery,
  downloadHref,
  parseReportSearch,
  reportHref,
  type ReportSearch,
} from "@/modules/management/reports/lib/report-query";
import { REPORT_MESSAGES, type ReportKey } from "@/modules/management/reports/messages";
import { loadActiveContracts, loadDelinquency } from "@/modules/management/reports/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Reportes",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const t = REPORT_MESSAGES;

/**
 * G13 · Reportes: morosidad, contratos vigentes y libro diario en CSV. Los filtros viajan en la URL. Solo dueño y
 * administrador: la API decide (403 -> se explica). Los importes van por moneda. El CSV lo arma la API; aca solo se baja.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const search = parseReportSearch(await searchParams);
  const returnTo = reportHref(search, { page: search.page });
  const session = await getSessionView();
  const role = session?.profile.role ?? "agent";

  // Explicacion de pantalla: la decision de acceso es siempre de la API (el libro no se lee aca, solo se descarga).
  if (search.report === "libro" && role === "agent") return <NoPermission />;

  let body: React.ReactNode;
  if (search.report === "libro") {
    body = <LedgerSection search={search} />;
  } else {
    const loaded =
      search.report === "morosidad"
        ? await loadDelinquency(apiReportQuery(search), returnTo)
        : await loadActiveContracts(apiReportQuery(search), returnTo);
    if (isFeatureOff(loaded)) return <FeatureUnavailable />;
    if (!loaded.ok && loaded.statusCode === 403) return <NoPermission />;
    body = !loaded.ok ? (
      <LoadError href={returnTo} />
    ) : search.report === "morosidad" ? (
      <DelinquencySection search={search} data={loaded.data as DelinquencyData} />
    ) : (
      <ContractsSection search={search} data={loaded.data as ContractsData} />
    );
  }

  return (
    <section className="space-y-4" aria-labelledby="titulo-reportes">
      <div className="space-y-1">
        <h1 id="titulo-reportes" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <FilterChips
        label={t.tabsLabel}
        chips={(Object.keys(t.tabs) as ReportKey[]).map((key) => ({
          label: t.tabs[key],
          href: reportHref({ ...search, report: key, page: 1 }),
          active: key === search.report,
        }))}
      />
      {search.notice ? (
        <Alert variant={search.notice === "plan" ? "info" : "error"}>
          {t.notices[search.notice]}
        </Alert>
      ) : null}
      {body}
    </section>
  );
}

type DelinquencyData = DelinquencyReportDto;
type ContractsData = ActiveContractsReportDto;

function CurrencyChips({ search }: { search: ReportSearch }) {
  const c = t.currency;
  const options = [
    { value: "" as const, label: c.all },
    { value: "ARS" as const, label: c.ARS },
    { value: "USD" as const, label: c.USD },
  ];
  return (
    <FilterChips
      label={c.label}
      chips={options.map((option) => ({
        label: option.label,
        href: reportHref({ ...search, currency: option.value, page: 1 }),
        active: search.currency === option.value,
      }))}
    />
  );
}

function SectionHeader({ title, intro, line }: { title: string; intro: string; line: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{intro}</p>
      <p className="text-sm font-medium">{line}</p>
    </div>
  );
}

function DelinquencySection({ search, data }: { search: ReportSearch; data: DelinquencyData }) {
  const m = t.delinquency;
  const hasFilter = search.currency !== "" || search.minDays !== 1 || search.asOf !== "";
  return (
    <div className="space-y-4">
      <SectionHeader title={m.title} intro={m.intro} line={m.asOfLine(formatLocalDay(data.asOf))} />
      <CurrencyChips search={search} />
      <form
        method="get"
        role="search"
        aria-label={m.filterLabel}
        className="flex flex-wrap items-end gap-3"
      >
        <input type="hidden" name="reporte" value="morosidad" />
        {search.currency ? <input type="hidden" name="moneda" value={search.currency} /> : null}
        <FormField id="filtro-fecha" label={m.asOf} className="w-full sm:w-44">
          {(control) => <Input {...control} type="date" name="fecha" defaultValue={search.asOf} />}
        </FormField>
        <FormField id="filtro-dias" label={m.minDays} className="w-full sm:w-44">
          {(control) => (
            <Input
              {...control}
              type="number"
              name="dias"
              inputMode="numeric"
              min={0}
              max={3650}
              defaultValue={search.minDays}
            />
          )}
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline">
            {m.apply}
          </Button>
          {hasFilter ? (
            <Link
              href={reportHref({ ...search, currency: "", asOf: "", minDays: 1, page: 1 })}
              className={cn(buttonVariants({ variant: "ghost" }))}
            >
              {m.clear}
            </Link>
          ) : null}
        </div>
      </form>

      {data.items.length === 0 ? (
        hasFilter ? (
          <StateCard icon={<NavIcon name="search" className="size-7" />} title={m.noResultsTitle}>
            {m.noResultsText}
          </StateCard>
        ) : (
          <StateCard icon={<NavIcon name="list" className="size-7" />} title={m.emptyTitle}>
            {m.emptyText}
          </StateCard>
        )
      ) : (
        <>
          <ReportTotals
            note={m.totalsNote}
            items={data.totals.map((total) => ({
              currency: total.currency,
              count: m.totals.contracts(total.contracts),
              amounts: [
                { label: m.totals.capital, amount: total.capitalOverdue },
                { label: m.totals.lateFee, amount: total.lateFeeAccrued },
                { label: m.totals.total, amount: total.totalDue },
              ],
            }))}
          />
          <DelinquencyTable items={data.items} />
          <ListPagination
            page={data.page}
            totalPages={data.totalPages}
            total={data.total}
            hrefFor={(target) => reportHref(search, { page: target })}
          />
          <CsvDownloadLink href={downloadHref(search)} report={m.title} />
        </>
      )}
    </div>
  );
}

function ContractsSection({ search, data }: { search: ReportSearch; data: ContractsData }) {
  const m = t.contracts;
  const hasFilter = search.currency !== "";
  return (
    <div className="space-y-4">
      <SectionHeader title={m.title} intro={m.intro} line={m.asOfLine(formatLocalDay(data.asOf))} />
      <CurrencyChips search={search} />
      {data.rows.length === 0 ? (
        hasFilter ? (
          <StateCard icon={<NavIcon name="search" className="size-7" />} title={m.noResultsTitle}>
            {m.noResultsText}
          </StateCard>
        ) : (
          <StateCard icon={<NavIcon name="list" className="size-7" />} title={m.emptyTitle}>
            {m.emptyText}
          </StateCard>
        )
      ) : (
        <>
          <ReportTotals
            items={data.totals.map((total) => ({
              currency: total.currency,
              count: m.totals.contracts(total.contracts),
              amounts: [{ label: m.totals.rent, amount: total.currentRentTotal }],
            }))}
          />
          <ActiveContractsTable items={data.rows} />
          <CsvDownloadLink href={downloadHref(search)} report={m.title} />
        </>
      )}
    </div>
  );
}

function LedgerSection({ search }: { search: ReportSearch }) {
  const m = t.ledger;
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{m.title}</h2>
        <p className="text-sm text-muted-foreground">{m.intro}</p>
      </div>
      <LedgerExportForm from={search.from} to={search.to} showProblem={search.notice === "rango"} />
    </div>
  );
}
