import { MANAGEMENT_CURRENCIES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { StateCard } from "@/components/ui/state-card";
import { DateRangeFilter } from "@/modules/management/shared/components/date-range-filter";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { personPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import {
  StatementSections,
  statementHasActivity,
} from "@/modules/management/statements/components/statement-sections";
import {
  apiStatementQuery,
  ownerStatementHref,
  parseStatementSearch,
} from "@/modules/management/statements/lib/query";
import { STATEMENT_MESSAGES } from "@/modules/management/statements/messages";
import { loadOwnerStatement } from "@/modules/management/statements/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cuenta corriente del propietario",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G11 · cuenta corriente de un propietario en una moneda (cuentas `2.1` y `2.2`): un saldo por moneda, que se cambia
 * desde la URL, y filtro por fechas. Solo dueño y administrador: para un agente la API responde 403 y se explica.
 */
export default async function OwnerStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ personId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = STATEMENT_MESSAGES;
  const { personId } = await params;
  if (!Id.safeParse(personId).success) notFound();
  const { filters, rangeInvalid } = parseStatementSearch(await searchParams);
  const returnTo = ownerStatementHref(personId, filters);
  const statement = await loadOwnerStatement(personId, apiStatementQuery(filters, true), returnTo);

  if (!statement.ok && statement.statusCode === 404) notFound();
  if (isFeatureOff(statement)) return <FeatureUnavailable />;
  if (!statement.ok && statement.statusCode === 403) return <NoPermission />;
  if (!statement.ok) return <LoadError href={returnTo} />;

  const data = statement.data;
  const hasFilter = filters.from !== "" || filters.to !== "";
  const hasActivity = statementHasActivity(data.sections);
  const chips = MANAGEMENT_CURRENCIES.map((currency) => ({
    label: t.currencyChip[currency],
    href: ownerStatementHref(personId, { ...filters, currency }),
    active: filters.currency === currency,
  }));
  return (
    <section className="space-y-4" aria-labelledby="titulo-cuenta">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={personPath(personId)}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.owner.backToPerson}
          </Link>
        </p>
        <h1 id="titulo-cuenta" className="text-2xl font-bold md:text-3xl">
          {t.owner.title}
        </h1>
        <p className="text-sm break-words text-muted-foreground">{data.owner.name}</p>
        <p className="text-sm text-muted-foreground">{t.owner.intro}</p>
        <p className="text-sm">
          <span className="text-muted-foreground">{t.owner.payable}: </span>
          <strong>{formatMoney(data.payable, data.currency)}</strong>
        </p>
        <p className="text-xs text-muted-foreground">{t.owner.payableHint}</p>
      </div>

      <FilterChips label={t.currencyLabel} chips={chips} />
      <DateRangeFilter
        label={t.filterLabel}
        from={filters.from}
        to={filters.to}
        clearHref={ownerStatementHref(personId, { from: "", to: "", currency: filters.currency })}
        hidden={filters.currency === "ARS" ? {} : { moneda: filters.currency }}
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
