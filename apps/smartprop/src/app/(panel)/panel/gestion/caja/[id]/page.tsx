import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StateCard } from "@/components/ui/state-card";
import { CashMovementsTable } from "@/modules/management/cash/components/cash-movements-table";
import {
  apiMovementQuery,
  movementListHref,
  parseMovementSearch,
} from "@/modules/management/cash/lib/movements-query";
import { CASH_MESSAGES, CUSTODY_LABELS, KIND_LABELS } from "@/modules/management/cash/messages";
import { loadCashAccounts, loadCashMovements } from "@/modules/management/cash/server/loaders";
import { DateRangeFilter } from "@/modules/management/shared/components/date-range-filter";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { MANAGEMENT_ROUTES, cashAccountPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Movimientos de caja",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G10 · movimientos de una caja, paginados y con filtro por fechas en la URL. El nombre y el saldo salen de la lista de
 * cajas (la API no tiene un detalle). Una caja de otra inmobiliaria responde 404, nunca 403.
 */
export default async function CashMovementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = CASH_MESSAGES.movements;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const { filters, page, rangeInvalid } = parseMovementSearch(await searchParams);
  const returnTo = movementListHref(id, filters, page);

  const [accounts, movements] = await Promise.all([
    loadCashAccounts(returnTo),
    loadCashMovements(id, apiMovementQuery(filters, page), returnTo),
  ]);
  if (!movements.ok && movements.statusCode === 404) notFound();
  if (isFeatureOff(accounts) || isFeatureOff(movements)) return <FeatureUnavailable />;
  if (
    (!accounts.ok && accounts.statusCode === 403) ||
    (!movements.ok && movements.statusCode === 403)
  ) {
    return <NoPermission />;
  }
  if (!accounts.ok || !movements.ok) return <LoadError href={returnTo} />;
  const account = accounts.data.find((item) => item.id === id);
  if (!account) notFound();

  const hasFilter = filters.from !== "" || filters.to !== "";
  return (
    <section className="space-y-4" aria-labelledby="titulo-movimientos">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={MANAGEMENT_ROUTES.cashBox}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.back}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="titulo-movimientos" className="text-2xl font-bold break-words md:text-3xl">
            {t.title(account.name)}
          </h1>
          {account.isActive ? null : <Badge tone="muted">{CASH_MESSAGES.list.inactive}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          {`${KIND_LABELS[account.kind]} · ${CUSTODY_LABELS[account.custody]} · ${account.currency}`}
        </p>
        <p className="text-sm">
          <span className="text-muted-foreground">{t.balance}: </span>
          <strong>{formatMoney(account.balance, account.currency)}</strong>
        </p>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      <DateRangeFilter
        label={t.filterLabel}
        from={filters.from}
        to={filters.to}
        clearHref={cashAccountPath(id)}
        fromLabel={t.filterFrom}
        toLabel={t.filterTo}
        applyLabel={t.filterApply}
        clearLabel={t.filterClear}
      />
      {rangeInvalid ? <Alert variant="warning">{t.rangeInvalid}</Alert> : null}

      {movements.data.items.length === 0 ? (
        hasFilter ? (
          <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
            {t.noResultsText}
          </StateCard>
        ) : (
          <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
            {t.emptyText}
          </StateCard>
        )
      ) : (
        <>
          <CashMovementsTable items={movements.data.items} caption={t.title(account.name)} />
          <ListPagination
            page={movements.data.page}
            totalPages={movements.data.totalPages}
            total={movements.data.total}
            hrefFor={(target) => movementListHref(id, filters, target)}
          />
        </>
      )}
    </section>
  );
}
