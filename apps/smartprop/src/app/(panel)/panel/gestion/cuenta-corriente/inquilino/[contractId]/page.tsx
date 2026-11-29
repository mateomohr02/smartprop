import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { StateCard } from "@/components/ui/state-card";
import { leasePath } from "@/modules/management/leases/lib/paths";
import { DateRangeFilter } from "@/modules/management/shared/components/date-range-filter";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { lesseeStatementPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import {
  StatementSections,
  statementHasActivity,
} from "@/modules/management/statements/components/statement-sections";
import {
  apiStatementQuery,
  lesseeStatementHref,
  parseStatementSearch,
} from "@/modules/management/statements/lib/query";
import { STATEMENT_MESSAGES } from "@/modules/management/statements/messages";
import { loadLesseeStatement } from "@/modules/management/statements/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cuenta corriente del inquilino",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G11 · cuenta corriente de un inquilino (la cuenta `1.4` del contrato): filas con debe, haber y saldo, y filtro por
 * fechas en la URL. La ven dueño, administrador y agente. Un contrato de otra inmobiliaria responde 404.
 */
export default async function LesseeStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ contractId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = STATEMENT_MESSAGES;
  const { contractId } = await params;
  if (!Id.safeParse(contractId).success) notFound();
  const { filters, rangeInvalid } = parseStatementSearch(await searchParams);
  const returnTo = lesseeStatementHref(contractId, filters);
  const statement = await loadLesseeStatement(
    contractId,
    apiStatementQuery(filters, false),
    returnTo,
  );

  if (!statement.ok && statement.statusCode === 404) notFound();
  if (isFeatureOff(statement)) return <FeatureUnavailable />;
  if (!statement.ok && statement.statusCode === 403) return <NoPermission />;
  if (!statement.ok) return <LoadError href={returnTo} />;

  const data = statement.data;
  const hasFilter = filters.from !== "" || filters.to !== "";
  const hasActivity = statementHasActivity(data.sections);
  return (
    <section className="space-y-4" aria-labelledby="titulo-cuenta">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={leasePath(contractId)}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.lessee.backToLease}
          </Link>
        </p>
        <h1 id="titulo-cuenta" className="text-2xl font-bold md:text-3xl">
          {t.lessee.title}
        </h1>
        <p className="text-sm break-words text-muted-foreground">
          {`${t.lessee.contract(data.contract.number)} · ${data.contract.property.address} · ${data.contract.lessee.name}`}
        </p>
        <p className="text-sm text-muted-foreground">{t.lessee.intro}</p>
        <p className="text-sm">
          <span className="text-muted-foreground">{t.lessee.balanceDue}: </span>
          <strong>{formatMoney(data.balanceDue, data.currency)}</strong>
        </p>
        {data.balanceDue < 0 ? (
          <p className="text-xs text-muted-foreground">{t.lessee.balanceDueHint}</p>
        ) : null}
      </div>

      <DateRangeFilter
        label={t.filterLabel}
        from={filters.from}
        to={filters.to}
        clearHref={lesseeStatementPath(contractId)}
        fromLabel={t.filterFrom}
        toLabel={t.filterTo}
        applyLabel={t.filterApply}
        clearLabel={t.filterClear}
      />
      {rangeInvalid ? <Alert variant="warning">{t.rangeInvalid}</Alert> : null}

      {hasActivity ? (
        <StatementSections sections={data.sections} />
      ) : hasFilter ? (
        <StateCard
          icon={<NavIcon name="search" className="size-7" />}
          title={t.empty.noResultsTitle}
        >
          {t.empty.noResultsText}
        </StateCard>
      ) : (
        <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.empty.title}>
          {t.empty.text}
        </StateCard>
      )}
    </section>
  );
}
